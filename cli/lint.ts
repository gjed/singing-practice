import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { defaultSettings, formatNote, parse, parseNote, settingProblem, VOICES } from "@singing-practice/engine";
import type { DirectiveNode, Exercise } from "@singing-practice/engine";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import type { Document, Node, YAMLMap } from "yaml";
import { lintI18n } from "./i18n.js";

export interface Finding {
  /** Path relative to the repository root, with forward slashes. */
  file: string;
  line: number;
  column: number;
  severity: "error" | "warning";
  message: string;
}

export interface LintOptions {
  /** The repository root: where `exercises/`, `collections/`, `plans/` and `site/data/` live. */
  root: string;
  /** Files to lint, relative to `cwd`. Without them, every exercise, collection and plan under `root`. */
  paths?: string[];
  /** What relative `paths` are resolved against. Defaults to the process working directory. */
  cwd?: string;
}

export const FACETS = ["focus", "technique", "level", "voice"] as const;
type Facet = (typeof FACETS)[number];
/** Facets the build computes from the pattern. They are labelled in facets.yaml but never written in a .vex file. */
export const COMPUTED_FACETS = ["span", "length"] as const;

/** The labels of one parameter: its control, and each value it lists, by language code. */
export interface ParamLabels {
  label: Record<string, string>;
  values: Map<string, Record<string, string>>;
}

interface Vocabulary {
  languages: string[];
  facets: Record<Facet, Set<string>>;
  params: Map<string, ParamLabels>;
}

type Add = (line: number, column: number, severity: Finding["severity"], message: string) => void;

const EXERCISE_FILE = /^\d{2}-([a-z0-9]+(?:-[a-z0-9]+)*)\.vex$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TRANSLATABLE = ["title", "description"] as const;

const toPosix = (p: string) => p.split(path.sep).join("/");
const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** `range/01-major-arpeggio.vex` -> `range/major-arpeggio`; undefined when the path has another shape. */
export function exerciseId(relativeToExercises: string): string | undefined {
  const parts = relativeToExercises.split("/");
  if (parts.length !== 2) return undefined;
  const [category, file] = parts as [string, string];
  const slug = EXERCISE_FILE.exec(file)?.[1];
  if (!KEBAB.test(category) || slug === undefined) return undefined;
  return `${category}/${slug}`;
}

export function yamlPosition(lc: LineCounter, node: Node | null | undefined): { line: number; column: number } {
  const offset = node?.range?.[0];
  if (offset === undefined) return { line: 1, column: 1 };
  const { line, col } = lc.linePos(offset);
  return { line, column: col };
}

function parseYaml(text: string, add: Add): { doc: Document.Parsed; lc: LineCounter } | undefined {
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  for (const error of doc.errors) {
    const { line, col } = lc.linePos(error.pos[0]);
    add(line, col, "error", error.message.split("\n")[0] ?? "invalid YAML");
  }
  return doc.errors.length > 0 ? undefined : { doc, lc };
}

function readOptional(root: string, relative: string): string | undefined {
  const file = path.join(root, relative);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** Reads the shipped languages. Problems are reported against the file and leave the list incomplete. */
function loadLanguages(root: string, add: Add): string[] {
  const languages: string[] = [];
  const text = readOptional(root, "site/data/languages.yaml");
  if (text === undefined) {
    add(1, 1, "error", "file is missing: it lists the languages the site ships");
    return languages;
  }
  const parsed = parseYaml(text, add);
  if (!parsed) return languages;
  const { doc, lc } = parsed;
  if (!isSeq(doc.contents)) {
    add(1, 1, "error", "expected a list of language codes");
    return languages;
  }
  for (const item of doc.contents.items as Node[]) {
    const { line, column } = yamlPosition(lc, item);
    const code = isScalar(item) ? item.value : undefined;
    if (typeof code !== "string" || !/^[a-z]{2,3}$/.test(code)) {
      add(line, column, "error", "expected a language code of two or three lowercase letters");
    } else if (languages.includes(code)) {
      add(line, column, "error", `language "${code}" is listed twice`);
    } else {
      languages.push(code);
    }
  }
  if (!languages.includes("en")) add(1, 1, "error", 'the list must include "en", the plain directive text');
  return languages;
}

function loadFacets(root: string, languages: string[], add: Add): Record<Facet, Set<string>> {
  const facets: Record<Facet, Set<string>> = { focus: new Set(), technique: new Set(), level: new Set(), voice: new Set() };
  const text = readOptional(root, "site/data/facets.yaml");
  if (text === undefined) {
    add(1, 1, "error", "file is missing: it holds the facet vocabulary");
    return facets;
  }
  const parsed = parseYaml(text, add);
  if (!parsed) return facets;
  const { doc, lc } = parsed;
  if (!isMap(doc.contents)) {
    add(1, 1, "error", "expected a map with one entry per facet");
    return facets;
  }
  const top = doc.contents;
  for (const facet of [...FACETS, ...COMPUTED_FACETS]) {
    const node = top.get(facet, true) as Node | undefined;
    if (!isMap(node)) {
      const { line, column } = yamlPosition(lc, node ?? top);
      add(line, column, "error", `missing facet "${facet}": expected a map of values to labels`);
      continue;
    }
    for (const pair of node.items) {
      const { line, column } = yamlPosition(lc, pair.key as Node);
      const value = isScalar(pair.key) ? pair.key.value : undefined;
      if (typeof value !== "string") {
        add(line, column, "error", `a ${facet} value must be text`);
        continue;
      }
      if (facet !== "span" && facet !== "length") facets[facet].add(value);
      const labels = pair.value as Node | null;
      if (!isMap(labels)) {
        add(line, column, "error", `"${value}" needs a label for each language (${languages.join(", ")})`);
        continue;
      }
      for (const language of languages) {
        if (!isNonEmptyString(labels.get(language))) add(line, column, "error", `"${value}" has no ${language} label`);
      }
      for (const label of labels.items) {
        const code = isScalar(label.key) ? label.key.value : undefined;
        if (typeof code !== "string" || !languages.includes(code)) {
          const at = yamlPosition(lc, label.key as Node);
          add(at.line, at.column, "error", `"${String(code)}" is not a shipped language`);
        }
      }
    }
  }
  return facets;
}

/** A map of language code to non-empty label. Anything else is reported at its position and left out. */
function readLabels(node: Node | null | undefined, languages: string[], lc: LineCounter, what: string, add: Add): Record<string, string> {
  const labels: Record<string, string> = {};
  if (!isMap(node)) {
    const { line, column } = yamlPosition(lc, node);
    add(line, column, "error", `${what} needs a map of language to label`);
    return labels;
  }
  for (const pair of node.items) {
    const at = yamlPosition(lc, pair.key as Node);
    const code = isScalar(pair.key) ? pair.key.value : undefined;
    const text = isScalar(pair.value) ? pair.value.value : undefined;
    if (typeof code !== "string" || !languages.includes(code)) {
      add(at.line, at.column, "error", `"${String(code)}" is not a shipped language`);
    } else if (!isNonEmptyString(text)) {
      add(at.line, at.column, "error", `the ${code} label of ${what} must be non-empty text`);
    } else {
      labels[code] = text;
    }
  }
  return labels;
}

/**
 * Reads site/data/params.yaml. The file is optional: without it every parameter an exercise declares has no label.
 * A missing language is not an error here; the exercise that uses the parameter gets the warning.
 */
export function loadParams(root: string, languages: string[], add: Add): Map<string, ParamLabels> {
  const params = new Map<string, ParamLabels>();
  const text = readOptional(root, "site/data/params.yaml");
  if (text === undefined) return params;
  const parsed = parseYaml(text, add);
  if (!parsed) return params;
  const { doc, lc } = parsed;
  if (doc.contents === null) return params;
  if (!isMap(doc.contents)) {
    add(1, 1, "error", "expected a map with one entry per parameter");
    return params;
  }
  for (const pair of doc.contents.items) {
    const at = yamlPosition(lc, pair.key as Node);
    const name = isScalar(pair.key) ? pair.key.value : undefined;
    if (typeof name !== "string") {
      add(at.line, at.column, "error", "a parameter name must be text");
      continue;
    }
    const entry = pair.value as Node | null;
    if (!isMap(entry)) {
      add(at.line, at.column, "error", `"${name}" needs a label and, for a parameter that lists values, a values map`);
      continue;
    }
    for (const item of entry.items) {
      const key = isScalar(item.key) ? item.key.value : undefined;
      if (key === "label" || key === "values") continue;
      const where = yamlPosition(lc, item.key as Node);
      add(where.line, where.column, "error", `unknown key "${String(key)}" (known: label, values)`);
    }
    const labelNode = entry.get("label", true) as Node | undefined;
    const label = labelNode === undefined ? {} : readLabels(labelNode, languages, lc, `parameter "${name}"`, add);
    if (labelNode === undefined) add(at.line, at.column, "error", `"${name}" needs a label`);
    const values = new Map<string, Record<string, string>>();
    const valuesNode = entry.get("values", true) as Node | undefined;
    if (valuesNode !== undefined) {
      if (!isMap(valuesNode)) {
        const position = yamlPosition(lc, valuesNode);
        add(position.line, position.column, "error", `the values of "${name}" need a map of value to labels`);
      } else {
        for (const item of valuesNode.items) {
          const value = isScalar(item.key) ? String(item.key.value) : undefined;
          if (value === undefined) continue;
          values.set(value, readLabels(item.value as Node | null, languages, lc, `value "${value}" of "${name}"`, add));
        }
      }
    }
    params.set(name, { label, values });
  }
  return params;
}

function loadVocabulary(root: string, findings: Finding[]): Vocabulary | undefined {
  const before = findings.length;
  const addTo =
    (file: string): Add =>
    (line, column, severity, message) =>
      findings.push({ file, line, column, severity, message });
  const languages = loadLanguages(root, addTo("site/data/languages.yaml"));
  const facets = loadFacets(root, languages, addTo("site/data/facets.yaml"));
  const params = loadParams(root, languages, addTo("site/data/params.yaml"));
  return findings.length > before ? undefined : { languages, facets, params };
}

function listFiles(dir: string, match: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map(toPosix)
    .filter((name) => match(path.posix.basename(name)))
    .sort();
}

function checkFacetValue(facet: Facet, value: string, vocabulary: Vocabulary): string | undefined {
  if (vocabulary.facets[facet].has(value)) return undefined;
  return `unknown ${facet} value "${value}" (known: ${[...vocabulary.facets[facet]].join(", ")})`;
}

/** Columns (1-based) of each value in a facet directive's text, found left to right after the `:`. */
function facetColumns(lineText: string, directive: DirectiveNode, values: string[]): number[] {
  let cursor = lineText.indexOf(":", directive.span.column - 1) + 1;
  return values.map((value) => {
    const found = lineText.indexOf(value, cursor);
    if (found < 0) return directive.span.column;
    cursor = found + value.length;
    return found + 1;
  });
}

interface Library {
  category: string;
}

/** A value that is a whole number reads the same in every language, so it needs no label. */
const isNumeric = (value: string) => /^\d+$/.test(value);

/** Warns when `labels` lacks the English label or a shipped language's; `what` names the thing, `at` where it is written. */
function checkLabels(labels: Record<string, string> | undefined, what: string, at: { line: number; column: number }, vocabulary: Vocabulary, add: Add): void {
  if (labels?.["en"] === undefined) {
    add(at.line, at.column, "warning", `${what} has no label in site/data/params.yaml, the site shows it as written`);
    return;
  }
  for (const language of vocabulary.languages) {
    if (language === "en" || labels[language] !== undefined) continue;
    add(at.line, at.column, "warning", `${what} has no ${language} label in site/data/params.yaml, the site falls back to English`);
  }
}

/** Every `{param}` needs a label for its name, and a list parameter one for each value that is not a number. */
function lintParamLabels(exercise: Exercise, lines: string[], vocabulary: Vocabulary, add: Add): void {
  for (const param of exercise.params) {
    const entry = vocabulary.params.get(param.name);
    checkLabels(entry?.label, `parameter "${param.name}"`, param.nameSpan, vocabulary, add);
    if (param.kind !== "options") continue;
    const text = lines[param.span.line - 1] ?? "";
    let cursor = text.indexOf("=", param.nameSpan.column - 1) + 1;
    for (const value of param.values) {
      const found = text.indexOf(value, cursor);
      const column = found < 0 ? param.span.column : found + 1;
      if (found >= 0) cursor = found + value.length;
      if (isNumeric(value)) continue;
      checkLabels(entry?.values.get(value), `value "${value}" of parameter "${param.name}"`, { line: param.span.line, column }, vocabulary, add);
    }
  }
}

function lintExerciseSemantics(exercise: Exercise, text: string, vocabulary: Vocabulary, library: Library | undefined, add: Add): void {
  const lines = text.split(/\r?\n/);
  const lineOf = (directive: DirectiveNode) => lines[directive.span.line - 1] ?? "";
  const find = (name: string) => exercise.directives.find((d) => d.name === name && d.lang === undefined);

  for (const facet of FACETS) {
    const directive = find(facet);
    const raw = exercise.facets[facet];
    const values = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    if (!directive || values.length === 0) continue;
    const columns = facetColumns(lineOf(directive), directive, values);
    values.forEach((value, index) => {
      const problem = checkFacetValue(facet, value, vocabulary);
      if (problem) add(directive.span.line, columns[index] ?? directive.span.column, "error", problem);
    });
  }

  for (const directive of exercise.directives) {
    if (directive.lang === undefined || vocabulary.languages.includes(directive.lang)) continue;
    const dot = lineOf(directive).indexOf(".", directive.span.column - 1);
    add(
      directive.span.line,
      dot < 0 ? directive.span.column : dot + 1,
      "error",
      `language "${directive.lang}" is not shipped by the site (${vocabulary.languages.join(", ")})`,
    );
  }

  for (const name of TRANSLATABLE) {
    const directive = find(name);
    if (!directive || (name === "description" && exercise.description === undefined)) continue;
    for (const language of vocabulary.languages) {
      if (language === "en" || exercise.translations[name][language] !== undefined) continue;
      add(directive.span.line, directive.span.column, "warning", `missing ${name}.${language} translation, the site falls back to English`);
    }
  }

  lintParamLabels(exercise, lines, vocabulary, add);

  if (!library) return;
  const focus = find("focus");
  const first = exercise.facets.focus[0];
  if (!focus || first === undefined) {
    add(1, 1, "error", "missing {focus}: every library exercise needs at least one focus value");
  } else if (first !== library.category) {
    const [column] = facetColumns(lineOf(focus), focus, [first]);
    add(
      focus.span.line,
      column ?? focus.span.column,
      "error",
      `the first focus value "${first}" decides the folder, but the file is in "${library.category}/"`,
    );
  }
}

function lintExerciseFile(file: string, text: string, vocabulary: Vocabulary, ids: Map<string, string[]>, add: Add): void {
  const result = parse(text);
  for (const error of result.errors) add(error.line, error.column, "error", error.message);

  let library: Library | undefined;
  if (file.startsWith("exercises/")) {
    const id = exerciseId(file.slice("exercises/".length));
    if (id === undefined) {
      add(1, 1, "error", "a library exercise lives at exercises/<category>/NN-slug.vex, with a kebab-case category and slug");
    } else {
      library = { category: id.split("/")[0] as string };
      const others = (ids.get(id) ?? []).filter((owner) => owner !== file);
      if (others.length > 0) add(1, 1, "error", `exercise id "${id}" is also used by ${others.join(", ")}`);
    }
  }
  if (result.ok) lintExerciseSemantics(result.exercise, text, vocabulary, library, add);
}

/** The problem with the `<base>.<language>` key of a translatable field, or undefined when it is fine. */
function translationKeyProblem(key: string, base: string, language: string, vocabulary: Vocabulary): string | undefined {
  if (language === "en") return `"${key}" is not allowed: the plain ${base} is the English text`;
  if (!vocabulary.languages.includes(language)) {
    return `language "${language}" is not shipped by the site (${vocabulary.languages.join(", ")})`;
  }
  return undefined;
}

const CATEGORY_TEXT = ["name", "description"] as const;
const CATEGORY_KEYS: string[] = [...CATEGORY_TEXT];

function lintCategoryFile(text: string | undefined, vocabulary: Vocabulary, add: Add): void {
  if (text === undefined) {
    add(1, 1, "error", "missing category.yaml: every folder under exercises/ needs one");
    return;
  }
  const parsed = parseYaml(text, add);
  if (!parsed) return;
  const { doc, lc } = parsed;
  const report = (node: Node | null | undefined, severity: Finding["severity"], message: string) => {
    const { line, column } = yamlPosition(lc, node);
    add(line, column, severity, message);
  };
  if (!isMap(doc.contents)) {
    add(1, 1, "error", "a category.yaml is a map with a name and a description");
    return;
  }
  const keys = new Map<string, { key: Node; value: Node | null }>();
  for (const pair of doc.contents.items) {
    const key = isScalar(pair.key) ? pair.key.value : undefined;
    const keyNode = pair.key as Node;
    const value = pair.value as Node | null;
    if (typeof key !== "string") {
      report(keyNode, "error", "keys must be text");
      continue;
    }
    keys.set(key, { key: keyNode, value });
    if (CATEGORY_KEYS.includes(key)) continue;
    const translation = /^(name|description)\.(.*)$/.exec(key);
    if (!translation) {
      report(keyNode, "error", `unknown key "${key}" (known: ${CATEGORY_KEYS.join(", ")}, name.<lang>, description.<lang>)`);
      continue;
    }
    const [, base, language] = translation as unknown as [string, string, string];
    const problem = translationKeyProblem(key, base, language, vocabulary);
    if (problem) report(keyNode, "error", problem);
    else if (!isNonEmptyString(isScalar(value) ? value.value : undefined)) report(value ?? keyNode, "error", `${key} must be non-empty text`);
  }

  for (const name of CATEGORY_TEXT) {
    const entry = keys.get(name);
    if (!entry) {
      add(1, 1, "error", `missing ${name}`);
      continue;
    }
    if (!isNonEmptyString(isScalar(entry.value) ? entry.value.value : undefined)) {
      report(entry.value ?? entry.key, "error", `${name} must be non-empty text`);
    }
    for (const language of vocabulary.languages) {
      if (language !== "en" && !keys.has(`${name}.${language}`)) {
        report(entry.key, "warning", `missing ${name}.${language} translation, the site falls back to English`);
      }
    }
  }
}

/** A collection's `{pause: 20s}`: whole seconds, the number in the first group. */
export const PAUSE = /^([1-9][0-9]*)s$/;

/** The ratings of a check-in, as `RATINGS` in site/assets/js/checkin.ts. The CLI does not import site code, so keep the two lists the same. */
export const RATINGS = ["easy", "comfortable", "a-bit-hard", "too-hard"] as const;

type Report = (node: Node | null | undefined, severity: Finding["severity"], message: string) => void;
type Entry = { key: Node; value: Node | null };

const isText = (node: Node | null | undefined): node is Node => isScalar(node) && isNonEmptyString(node.value);

/** A plan item's value as written: YAML reads an unquoted `+2` as the number 2, and the settings take the text. */
export const scalarText = (node: Node | null | undefined): string | undefined =>
  isScalar(node) && node.value !== null && typeof node.value !== "object" ? (node.source ?? String(node.value)) : undefined;

/** The top-level keys of a collection or plan with their nodes. Checks the `title.<lang>` keys and the title and description texts. */
function readTextKeys(map: YAMLMap, vocabulary: Vocabulary, report: Report, add: Add): Map<string, Entry> {
  const keys = new Map<string, Entry>();
  for (const pair of map.items) {
    const key = isScalar(pair.key) ? pair.key.value : undefined;
    const keyNode = pair.key as Node;
    if (typeof key !== "string") {
      report(keyNode, "error", "keys must be text");
      continue;
    }
    keys.set(key, { key: keyNode, value: pair.value as Node | null });
    const translation = /^([a-z]+)\.(.*)$/.exec(key);
    if (!translation) continue;
    const [, base, language] = translation as unknown as [string, string, string];
    const problem = translationKeyProblem(key, base, language, vocabulary);
    if (!(TRANSLATABLE as readonly string[]).includes(base)) {
      report(keyNode, "error", `only title and description can be translated, not "${base}"`);
    } else if (problem) {
      report(keyNode, "error", problem);
    } else if (!isText(pair.value as Node | null)) {
      report((pair.value as Node | null) ?? keyNode, "error", `${key} must be non-empty text`);
    }
  }

  const title = keys.get("title");
  const description = keys.get("description");
  if (!title) add(1, 1, "error", "missing title");
  for (const [name, entry] of [["title", title], ["description", description]] as const) {
    if (!entry) continue;
    if (!isText(entry.value)) report(entry.value ?? entry.key, "error", `${name} must be non-empty text`);
    for (const language of vocabulary.languages) {
      if (language !== "en" && !keys.has(`${name}.${language}`)) {
        report(entry.key, "warning", `missing ${name}.${language} translation, the site falls back to English`);
      }
    }
  }
  return keys;
}

/** What a plan item may carry that a collection item may not: settings checked against the exercise, and `progress`. */
interface PlanContext {
  exerciseOf: (id: string) => Exercise | undefined;
}

/** `progress` is what one level adds to an item: `end` in semitones and `tempo` in bpm, signed whole numbers. */
const PROGRESS_KEYS = ["end", "tempo"] as const;

function lintProgress(node: Node | null | undefined, item: Node, report: Report): void {
  if (!isMap(node)) {
    report(node ?? item, "error", "progress is a map with end (semitones), tempo (bpm) or both, such as { end: +1, tempo: +4 }");
    return;
  }
  if (node.items.length === 0) report(node, "error", "progress needs end (semitones), tempo (bpm) or both");
  for (const pair of node.items) {
    const key = isScalar(pair.key) ? pair.key.value : undefined;
    const value = pair.value as Node | null;
    if (!(PROGRESS_KEYS as readonly unknown[]).includes(key)) {
      report(pair.key as Node, "error", `unknown key "${String(key)}" in progress (known: ${PROGRESS_KEYS.join(", ")})`);
    } else if (!isScalar(value) || typeof value.value !== "number" || !Number.isInteger(value.value)) {
      const unit = key === "end" ? "semitones" : "bpm";
      report(value ?? (pair.key as Node), "error", `progress.${String(key)} is a signed whole number of ${unit}, such as ${key === "end" ? "+1" : "+4"}`);
    }
  }
}

/**
 * The items of a collection or a plan session: an exercise id, an `{id: …}` map with settings, or a `{pause: …}` map.
 * With a `plan`, a settings key must be one the exercise takes, with a value it takes, a pause carries nothing else,
 * and an exercise may carry `progress`.
 */
function lintItems(items: Node[], ids: Set<string>, report: Report, plan?: PlanContext): void {
  for (const item of items) {
    let idNode: Node | null | undefined;
    if (isScalar(item)) {
      idNode = item;
    } else if (isMap(item)) {
      const hasPause = item.has("pause");
      const hasId = item.has("id");
      if (hasPause === hasId) {
        report(item, "error", hasId ? "an item is either an id or a pause, not both" : "an item needs an id or a pause");
        continue;
      }
      if (hasPause) {
        const pause = item.get("pause", true) as Node | null | undefined;
        if (!isScalar(pause) || typeof pause.value !== "string" || !PAUSE.test(pause.value)) {
          report(pause ?? item, "error", "a pause is a whole number of seconds, such as 20s");
        }
        if (plan) {
          for (const pair of item.items) {
            if (!isScalar(pair.key) || pair.key.value !== "pause") report(pair.key as Node, "error", "a pause has only its seconds: no settings and no progress");
          }
        }
        continue;
      }
      idNode = item.get("id", true) as Node | undefined;
    } else {
      report(item, "error", "an item is an exercise id, an {id: …} map or a {pause: …} map");
      continue;
    }
    const id = isScalar(idNode) ? idNode.value : undefined;
    if (typeof id !== "string") {
      report(idNode ?? item, "error", "an exercise id must be text");
      continue;
    }
    if (!ids.has(id)) {
      report(idNode, "error", `unknown exercise id "${id}": no file under exercises/ has it`);
      continue;
    }
    if (!plan || !isMap(item)) continue;
    const exercise = plan.exerciseOf(id);
    const given = new Map<string, { key: Node; text: string }>();
    for (const pair of item.items) {
      const key = isScalar(pair.key) ? pair.key.value : undefined;
      const value = pair.value as Node | null;
      if (key === "id") continue;
      if (key === "progress") {
        lintProgress(value, item, report);
        continue;
      }
      const text = scalarText(value);
      if (typeof key !== "string") report(pair.key as Node, "error", "keys must be text");
      else if (text === undefined) report(value ?? (pair.key as Node), "error", `"${key}" takes a single value`);
      else {
        const problem = exercise && settingProblem(exercise, key, text);
        if (problem) report(pair.key as Node, "error", problem);
        else given.set(key, { key: pair.key as Node, text });
      }
    }
    if (exercise) lintItemRange(exercise, given, report);
  }
}

/**
 * `resolveSettings` keeps an item's `start` and `end` only when start is not above end, after the voice preset and over
 * the exercise's own range; otherwise it drops the pair and the plan would run at the singer's own range.
 */
function lintItemRange(exercise: Exercise, given: Map<string, { key: Node; text: string }>, report: Report): void {
  const defaults = defaultSettings(exercise);
  let { start, end } = defaults;
  const voice = given.get("voice")?.text;
  if (voice !== undefined && Object.hasOwn(VOICES, voice)) {
    start = VOICES[voice as keyof typeof VOICES].lowest;
    end = VOICES[voice as keyof typeof VOICES].highest;
  }
  for (const name of ["start", "end"] as const) {
    const midi = parseNote(given.get(name)?.text ?? "");
    if (midi === undefined) continue;
    if (name === "start") start = midi;
    else end = midi;
  }
  const at = given.get("start") ?? given.get("end");
  if (at && start > end) {
    report(at.key, "error", `start ${formatNote(start)} is above end ${formatNote(end)}, so the run ignores both and uses the singer's own range`);
  }
}

function lintCollectionFile(text: string, vocabulary: Vocabulary, ids: Set<string>, add: Add): void {
  const parsed = parseYaml(text, add);
  if (!parsed) return;
  const { doc, lc } = parsed;
  const report: Report = (node, severity, message) => {
    const { line, column } = yamlPosition(lc, node);
    add(line, column, severity, message);
  };

  if (!isMap(doc.contents)) {
    add(1, 1, "error", "a collection is a map with a title and a list of items");
    return;
  }
  const keys = readTextKeys(doc.contents, vocabulary, report, add);

  for (const facet of FACETS) {
    const entry = keys.get(facet);
    if (!entry) continue;
    const nodes = isSeq(entry.value) ? (entry.value.items as Node[]) : [entry.value];
    for (const node of nodes) {
      if (!isScalar(node) || typeof node.value !== "string") {
        report(node ?? entry.key, "error", `${facet} must be text or a list of text`);
        continue;
      }
      const values = isSeq(entry.value) ? [node.value] : node.value.split(",").map((v) => v.trim());
      for (const value of values) {
        const problem = checkFacetValue(facet, value, vocabulary);
        if (problem) report(node, "error", problem);
      }
    }
  }

  const items = keys.get("items");
  if (!items) {
    add(1, 1, "error", "missing items");
    return;
  }
  if (!isSeq(items.value) || items.value.items.length === 0) {
    report(items.value ?? items.key, "error", "items must be a non-empty list");
    return;
  }
  lintItems(items.value.items as Node[], ids, report);
}

const PLAN_KEYS = ["title", "description", "weeks", "sessionsPerWeek", "session", "rules"];
const RULE_KEYS = ["advance", "hold"] as const;

/** A whole number written in the file, `min` to `max`; reported at its value otherwise. */
function lintWholeNumber(entry: Entry, name: string, min: number, max: number, report: Report): void {
  const value = isScalar(entry.value) ? entry.value.value : undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    report(entry.value ?? entry.key, "error", max === Infinity ? `${name} must be a whole number, ${min} or more` : `${name} must be a whole number from ${min} to ${max}`);
  }
}

/** `advance` and `hold` each take a rating or a list of them, from `RATINGS`, and no rating may be in both. */
function lintRules(entry: Entry, report: Report): void {
  const rules = entry.value;
  if (!isMap(rules)) {
    report(rules ?? entry.key, "error", "rules is a map with advance and, optionally, hold");
    return;
  }
  const seen = new Map<string, string>();
  for (const pair of rules.items) {
    const key = isScalar(pair.key) ? pair.key.value : undefined;
    if (!(RULE_KEYS as readonly unknown[]).includes(key)) {
      report(pair.key as Node, "error", `unknown key "${String(key)}" in rules (known: ${RULE_KEYS.join(", ")})`);
    }
  }
  if (!rules.has("advance")) report(rules, "error", "rules needs advance: the ratings that move the plan on");
  for (const name of RULE_KEYS) {
    if (!rules.has(name)) continue;
    const value = rules.get(name, true) as Node | null;
    const nodes = isSeq(value) ? (value.items as Node[]) : [value];
    if (isSeq(value) && nodes.length === 0 && name === "advance") report(value, "error", "advance needs at least one rating");
    for (const node of nodes) {
      const rating = isScalar(node) ? node.value : undefined;
      if (typeof rating !== "string" || !(RATINGS as readonly string[]).includes(rating)) {
        report(node ?? (rules.items.find((p) => isScalar(p.key) && p.key.value === name)?.key as Node), "error", `unknown rating "${String(rating)}" (known: ${RATINGS.join(", ")})`);
      } else if (seen.get(rating) === name) {
        report(node, "error", `rating "${rating}" is listed twice in ${name}`);
      } else if (seen.has(rating)) {
        report(node, "error", `rating "${rating}" is in both ${seen.get(rating)} and ${name}: it cannot move the plan on and hold it`);
      } else {
        seen.set(rating, name);
      }
    }
  }
}

function lintPlanFile(file: string, text: string, vocabulary: Vocabulary, ids: Set<string>, exerciseOf: (id: string) => Exercise | undefined, add: Add): void {
  if (!file.endsWith(".yaml") || !KEBAB.test(path.posix.basename(file, ".yaml"))) {
    add(1, 1, "error", "a plan lives at plans/<id>.yaml, with a kebab-case id");
    if (!file.endsWith(".yaml")) return;
  }
  const parsed = parseYaml(text, add);
  if (!parsed) return;
  const { doc, lc } = parsed;
  const report: Report = (node, severity, message) => {
    const { line, column } = yamlPosition(lc, node);
    add(line, column, severity, message);
  };

  if (!isMap(doc.contents)) {
    add(1, 1, "error", "a plan is a map with a title, a session and rules");
    return;
  }
  const keys = readTextKeys(doc.contents, vocabulary, report, add);
  for (const [name, entry] of keys) {
    if (PLAN_KEYS.includes(name) || /^[a-z]+\./.test(name)) continue;
    report(entry.key, "error", `unknown key "${name}" (known: ${PLAN_KEYS.join(", ")}, title.<lang>, description.<lang>)`);
  }

  const weeks = keys.get("weeks");
  if (weeks) lintWholeNumber(weeks, "weeks", 1, Infinity, report);
  const perWeek = keys.get("sessionsPerWeek");
  if (perWeek) lintWholeNumber(perWeek, "sessionsPerWeek", 1, 7, report);
  else add(1, 1, "error", "missing sessionsPerWeek");

  const rules = keys.get("rules");
  if (rules) lintRules(rules, report);
  else add(1, 1, "error", "missing rules: advance names the ratings that move the plan on");

  const session = keys.get("session");
  if (!session) {
    add(1, 1, "error", "missing session");
  } else if (!isSeq(session.value) || session.value.items.length === 0) {
    report(session.value ?? session.key, "error", "session must be a non-empty list");
  } else {
    lintItems(session.value.items as Node[], ids, report, { exerciseOf });
  }
}

interface Target {
  file: string;
  kind: "exercise" | "collection" | "plan" | "category";
}

function listCategories(root: string): string[] {
  const dir = path.join(root, "exercises");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function discover(root: string): Target[] {
  const exercises = listFiles(path.join(root, "exercises"), (n) => n.endsWith(".vex"));
  const collections = listFiles(path.join(root, "collections"), (n) => /\.ya?ml$/.test(n));
  // every file in plans/ is linted, so a plan saved as .yml is an error and not silently left out of the site
  const plansDir = path.join(root, "plans");
  const plans = existsSync(plansDir)
    ? readdirSync(plansDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort()
    : [];
  return [
    ...listCategories(root).map((c): Target => ({ file: `exercises/${c}/category.yaml`, kind: "category" })),
    ...exercises.map((f): Target => ({ file: `exercises/${f}`, kind: "exercise" })),
    ...collections.map((f): Target => ({ file: `collections/${f}`, kind: "collection" })),
    ...plans.map((f): Target => ({ file: `plans/${f}`, kind: "plan" })),
  ];
}

/**
 * Resolves the files to lint. A path under `exercises/<category>/` also lints that category's category.yaml.
 * A path that is neither under `exercises/` nor a collection or a file of `plans/` is skipped.
 */
function select(options: LintOptions, findings: Finding[]): Target[] {
  const { root, paths } = options;
  if (paths === undefined || paths.length === 0) return discover(root);
  const cwd = options.cwd ?? process.cwd();
  const targets: Target[] = [];
  const categories = new Set<string>();
  for (const given of paths) {
    const absolute = path.resolve(cwd, given);
    const file = toPosix(path.relative(root, absolute));
    const category = /^exercises\/([^/]+)\//.exec(file)?.[1];
    const categoryFile = category === undefined ? undefined : `exercises/${category}/category.yaml`;
    if (category !== undefined && categoryFile !== undefined && existsSync(path.join(root, "exercises", category)) && !categories.has(category)) {
      categories.add(category);
      targets.push({ file: categoryFile, kind: "category" });
    }
    if (file === categoryFile && category !== undefined && categories.has(category) && !existsSync(absolute)) continue;
    if (!existsSync(absolute) || !statSync(absolute).isFile()) {
      findings.push({ file: toPosix(given), line: 1, column: 1, severity: "error", message: "not a file" });
    } else if (/^exercises\/.+\.vex$/.test(file)) {
      targets.push({ file, kind: "exercise" });
    } else if (/^collections\/[^/]+\.ya?ml$/.test(file)) {
      targets.push({ file, kind: "collection" });
    } else if (/^plans\/[^/]+$/.test(file)) {
      targets.push({ file, kind: "plan" });
    }
  }
  return targets;
}

export function lint(options: LintOptions): Finding[] {
  const { root } = options;
  const findings: Finding[] = [];
  const targets = select(options, findings);

  const vocabulary = loadVocabulary(root, findings);
  if (!vocabulary) return findings;

  const ids = new Map<string, string[]>();
  for (const f of listFiles(path.join(root, "exercises"), (n) => n.endsWith(".vex"))) {
    const id = exerciseId(f);
    if (id !== undefined) ids.set(id, [...(ids.get(id) ?? []), `exercises/${f}`]);
  }
  const idSet = new Set(ids.keys());
  const parsedExercises = new Map<string, Exercise | undefined>();
  const exerciseOf = (id: string): Exercise | undefined => {
    if (!parsedExercises.has(id)) {
      const file = ids.get(id)?.[0];
      const result = file === undefined ? undefined : parse(readOptional(root, file) ?? "");
      parsedExercises.set(id, result?.ok ? result.exercise : undefined);
    }
    return parsedExercises.get(id);
  };

  for (const { file, kind } of targets) {
    const own: Finding[] = [];
    const add: Add = (line, column, severity, message) => own.push({ file, line, column, severity, message });
    const text = readOptional(root, file);
    if (kind === "category") lintCategoryFile(text, vocabulary, add);
    else if (kind === "exercise") lintExerciseFile(file, text ?? "", vocabulary, ids, add);
    else if (kind === "plan") lintPlanFile(file, text ?? "", vocabulary, idSet, exerciseOf, add);
    else lintCollectionFile(text ?? "", vocabulary, idSet, add);
    findings.push(...own.sort((a, b) => a.line - b.line || a.column - b.column));
  }
  // The UI strings belong to the whole site, not to one file: only a run over the whole library checks them.
  if (options.paths === undefined || options.paths.length === 0) findings.push(...lintI18n(root, vocabulary.languages));
  return findings;
}

export const format = (f: Finding) => `${f.file}:${f.line}:${f.column}: ${f.severity}: ${f.message}`;

const escapeData = (s: string) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

/** A GitHub Actions workflow command, which the runner shows as an annotation on the file. */
export const formatGithub = (f: Finding) =>
  `::${f.severity} file=${escapeProperty(f.file)},line=${f.line},col=${f.column}::${escapeData(f.message)}`;
