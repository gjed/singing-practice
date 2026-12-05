import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { contourV2, parse, resolveSettings } from "@singing-practice/engine";
import type { ContourV2, Exercise } from "@singing-practice/engine";
import { isMap, isScalar, parse as parseYaml, parseDocument } from "yaml";
import type { Node, YAMLSeq } from "yaml";
import { computeFacets, secondsAt } from "./computed.js";
import type { ComputedFacets } from "./computed.js";
import { exerciseId, lint, PAUSE, scalarText } from "./lint.js";
import type { Finding, RATINGS } from "./lint.js";

/** Where `vex build-data` writes, relative to the repository root. Hugo reads it as `site.Data.exercises`. */
export const OUTPUT = "site/data/exercises.json";

/**
 * The dropdowns of the filter bar, in order. "Fits my range" is not here: it depends on the singer. `span` is
 * computed and carries labels in facets.yaml, but the bar does not filter on it.
 */
const FILTER_FACETS = ["focus", "level", "technique", "voice", "length"] as const;

type Translations = Record<string, Record<string, string>>;

export interface SiteCategory {
  id: string;
  name: string;
  description: string;
  /** `translations.name.it`, `translations.description.it`, … */
  translations: Translations;
}

export type SiteParam =
  | { name: string; kind: "options"; values: string[] }
  | { name: string; kind: "range"; min: number; max: number };

export interface SiteExercise {
  /** The file path minus the number prefix and extension: `range/major-arpeggio`. */
  id: string;
  category: string;
  title: string;
  description?: string;
  translations: Exercise["translations"];
  facets: Exercise["facets"];
  /** Span and length, worked out from the pattern (see computed.ts). */
  computed: ComputedFacets;
  /** The notes and glides of one repetition, which the page draws as the cover of the tile (see engine/src/contour.ts). */
  contour: ContourV2;
  /** The `{defaults}` pairs as written, `{ start: "C3", tempo: "100" }`. */
  defaults: Record<string, string>;
  params: SiteParam[];
  /** The raw `.vex` text. The player parses it in the browser, so the page and the linter cannot disagree. */
  source: string;
}

/** One entry of a collection, in the order written. Seconds are whole, at the item's settings, count-in included. */
export type SiteCollectionItem =
  | {
      kind: "exercise";
      id: string;
      /** The keys of the `{id: …, tempo: 90}` map next to `id`, as text; left out when there are none. */
      settings?: Record<string, string>;
      seconds: number;
    }
  | { kind: "pause"; seconds: number };

/** A library collection, the Routines of the library page. */
export interface SiteCollection {
  /** The file name of `collections/` without its extension: `daily-warm-up`. */
  id: string;
  title: string;
  description?: string;
  /** `translations.title.it`, `translations.description.it`. */
  translations: Translations;
  items: SiteCollectionItem[];
  /** How many items are exercises: a pause is not counted. */
  exercises: number;
  /** The sum of the seconds of the items, pauses included. */
  seconds: number;
}

/** A check-in rating, as in `RATINGS` of site/assets/js/checkin.ts. */
export type Rating = (typeof RATINGS)[number];

/** One entry of a plan's session, in the order written. Seconds are as for a collection item: at the item's own settings, level 0. */
export type SitePlanItem =
  | {
      kind: "exercise";
      id: string;
      /** The keys of the `{id: …, tempo: 90}` map next to `id`, as text; left out when there are none. */
      settings?: Record<string, string>;
      /** What one level adds to the item: `end` in semitones and `tempo` in bpm, signed. Left out when the item does not climb. */
      progress?: { end?: number; tempo?: number };
      seconds: number;
    }
  | { kind: "pause"; seconds: number };

/** A library plan: a session template a singer follows for some weeks, a little harder each level. */
export interface SitePlan {
  /** The file name of `plans/` without its extension: `range-builder`. */
  id: string;
  title: string;
  description?: string;
  /** `translations.title.it`, `translations.description.it`. */
  translations: Translations;
  /** Left out for an ongoing plan. */
  weeks?: number;
  sessionsPerWeek: number;
  session: SitePlanItem[];
  /** Always lists, `hold` empty when the file has none. */
  rules: { advance: Rating[]; hold: Rating[] };
}

/** One facet of the filter bar with its values in the order of `site/data/facets.yaml`. */
export interface SiteFacet {
  id: (typeof FILTER_FACETS)[number];
  values: { id: string; labels: Record<string, string> }[];
}

/** The labels of one `{param}` in the order of `site/data/params.yaml`: its control, and each value it lists. */
export interface SiteParamLabels {
  label: Record<string, string>;
  values: Record<string, Record<string, string>>;
}

export interface SiteData {
  /** The filter vocabulary, one entry per facet in the order of the filter bar. Hugo sorts maps, so order lives here. */
  facets: SiteFacet[];
  /** The labels of the `{param}` controls by parameter name, from `site/data/params.yaml`; empty without that file. */
  params: Record<string, SiteParamLabels>;
  /** In the order of the focus vocabulary of `site/data/facets.yaml`, then alphabetical. */
  categories: SiteCategory[];
  /** Grouped by category in `categories` order, then by file name inside a category. */
  exercises: SiteExercise[];
  /** The library collections by file name. */
  collections: SiteCollection[];
  /** The library plans by file name. */
  plans: SitePlan[];
}

export type BuildResult = { ok: true; data: SiteData; findings: Finding[] } | { ok: false; findings: Finding[] };

const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

function readYaml(root: string, file: string): unknown {
  return parseYaml(readFileSync(path.join(root, file), "utf8"));
}

/** Splits `name.it`-style keys of a YAML map into `{ name.it }` translations of the base key. */
function translationsOf(map: Record<string, unknown>, bases: string[]): Translations {
  const out: Translations = Object.fromEntries(bases.map((base) => [base, {}]));
  for (const [key, value] of Object.entries(map)) {
    const [base, lang] = key.split(".") as [string, string | undefined];
    if (lang !== undefined && base in out && isNonEmptyString(value)) out[base]![lang] = value;
  }
  return out;
}

/** Reads a category.yaml. `lint` has already checked it, so name and description are both there. */
function loadCategory(root: string, id: string): SiteCategory {
  const fields = readYaml(root, `exercises/${id}/category.yaml`) as Record<string, string>;
  const { name, description } = fields as { name: string; description: string };
  return { id, name, description, translations: translationsOf(fields, ["name", "description"]) };
}

function sortedDirs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** Category folders in the order of the `focus` vocabulary, so the library starts with warm-up. */
function categoryOrder(root: string, folders: string[]): string[] {
  const facets = readYaml(root, "site/data/facets.yaml") as { focus?: Record<string, unknown> } | null;
  const focus = Object.keys(facets?.focus ?? {});
  const rank = (id: string) => (focus.includes(id) ? focus.indexOf(id) : focus.length);
  return [...folders].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

function loadFacets(root: string): SiteFacet[] {
  const vocabulary = (readYaml(root, "site/data/facets.yaml") ?? {}) as Record<string, Record<string, Record<string, string>>>;
  return FILTER_FACETS.map((id) => ({
    id,
    values: Object.entries(vocabulary[id] ?? {}).map(([value, labels]) => ({ id: value, labels })),
  }));
}

function loadParamLabels(root: string): Record<string, SiteParamLabels> {
  if (!existsSync(path.join(root, "site/data/params.yaml"))) return {};
  const vocabulary = (readYaml(root, "site/data/params.yaml") ?? {}) as Record<string, Partial<SiteParamLabels>>;
  return Object.fromEntries(
    Object.entries(vocabulary).map(([name, { label = {}, values = {} }]) => [name, { label, values }]),
  );
}

/** Reads one `collections/*.yaml`. `lint` has already checked it, so the title, the items and every id are there. */
function loadCollection(root: string, file: string, parsed: Map<string, Exercise>): SiteCollection {
  const doc = parseDocument(readFileSync(path.join(root, `collections/${file}`), "utf8"));
  const fields = doc.toJS() as Record<string, unknown> & { items: unknown[] };
  const nodes = (doc.get("items") as YAMLSeq).items;
  const items = fields.items.map((entry, at): SiteCollectionItem => {
    if (typeof entry === "string") return exerciseItem(entry, {}, parsed);
    const { id, pause } = entry as Record<string, unknown>;
    if (typeof pause === "string") return { kind: "pause", seconds: Number.parseInt(PAUSE.exec(pause)?.[1] ?? "0", 10) };
    return exerciseItem(id as string, settingsOf(nodes[at]), parsed);
  });
  return {
    id: file.replace(/\.ya?ml$/, ""),
    title: fields["title"] as string,
    ...(isNonEmptyString(fields["description"]) ? { description: fields["description"] } : {}),
    translations: translationsOf(fields, ["title", "description"]),
    items,
    exercises: items.filter((item) => item.kind === "exercise").length,
    seconds: items.reduce((sum, item) => sum + item.seconds, 0),
  };
}

/** Reads one `plans/*.yaml`. `lint` has already checked it, so the title, the session, the rules and every id are there. */
function loadPlan(root: string, file: string, parsed: Map<string, Exercise>): SitePlan {
  const doc = parseDocument(readFileSync(path.join(root, `plans/${file}`), "utf8"));
  const fields = doc.toJS() as Record<string, unknown> & { session: unknown[]; rules: { advance: Rating | Rating[]; hold?: Rating | Rating[] } };
  const nodes = (doc.get("session") as YAMLSeq).items;
  const session = fields.session.map((entry, at): SitePlanItem => {
    if (typeof entry === "string") return exerciseItem(entry, {}, parsed);
    const { id, pause, progress } = entry as Record<string, unknown>;
    if (typeof pause === "string") return { kind: "pause", seconds: Number.parseInt(PAUSE.exec(pause)?.[1] ?? "0", 10) };
    const item = exerciseItem(id as string, settingsOf(nodes[at], ["id", "progress"]), parsed);
    return progress === undefined ? item : { ...item, progress: progress as { end?: number; tempo?: number } };
  });
  const ratings = (value: Rating | Rating[] | undefined): Rating[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
  return {
    id: file.replace(/\.yaml$/, ""),
    title: fields["title"] as string,
    ...(isNonEmptyString(fields["description"]) ? { description: fields["description"] } : {}),
    translations: translationsOf(fields, ["title", "description"]),
    ...(typeof fields["weeks"] === "number" ? { weeks: fields["weeks"] } : {}),
    sessionsPerWeek: fields["sessionsPerWeek"] as number,
    session,
    rules: { advance: ratings(fields.rules.advance), hold: ratings(fields.rules.hold) },
  };
}

/**
 * The settings next to the `id` of an item, as written: YAML reads an unquoted `step: +2` as the number 2, which is not the
 * syntax of the Settings table, so each value is its source text. `skip` names the keys that are not settings.
 */
function settingsOf(node: unknown, skip: string[] = ["id"]): Record<string, string> {
  if (!isMap(node)) return {};
  return Object.fromEntries(
    node.items
      .filter((pair) => !isScalar(pair.key) || !skip.includes(String(pair.key.value)))
      .map((pair) => [String(isScalar(pair.key) ? pair.key.value : pair.key), scalarText(pair.value as Node) ?? String(pair.value)]),
  );
}

function exerciseItem(id: string, settings: Record<string, string>, parsed: Map<string, Exercise>): Extract<SiteCollectionItem, { kind: "exercise" }> {
  const exercise = parsed.get(id) as Exercise;
  const seconds = Math.round(secondsAt(exercise, resolveSettings(exercise, { item: settings })));
  return { kind: "exercise", id, ...(Object.keys(settings).length === 0 ? {} : { settings }), seconds };
}

function siteParams(exercise: Exercise): SiteParam[] {
  return exercise.params.map((param) =>
    param.kind === "options"
      ? { name: param.name, kind: "options", values: param.values }
      : { name: param.name, kind: "range", min: param.min, max: param.max },
  );
}

/**
 * Reads every exercise, category, collection and plan under `root` into the site data. It lints the library first, because the
 * page has to be built from files that pass: any lint error stops it, and warnings come back in `findings`.
 * The result depends only on the files, so two runs give the same bytes.
 */
export function buildData(root: string): BuildResult {
  const findings = lint({ root });
  if (findings.some((f) => f.severity === "error")) return { ok: false, findings };

  const exercisesDir = path.join(root, "exercises");
  const folders = existsSync(exercisesDir) ? sortedDirs(exercisesDir) : [];
  const categories = categoryOrder(root, folders).map((id) => loadCategory(root, id));

  const exercises: SiteExercise[] = [];
  const parsed = new Map<string, Exercise>();
  for (const { id: category } of categories) {
    const files = readdirSync(path.join(exercisesDir, category))
      .filter((name) => name.endsWith(".vex"))
      .sort();
    for (const name of files) {
      const id = exerciseId(`${category}/${name}`);
      const source = readFileSync(path.join(exercisesDir, category, name), "utf8");
      const result = parse(source);
      // lint passed, so both hold; the checks narrow the types
      if (id === undefined || !result.ok) continue;
      const { exercise } = result;
      parsed.set(id, exercise);
      exercises.push({
        id,
        category,
        title: exercise.title,
        ...(exercise.description === undefined ? {} : { description: exercise.description }),
        translations: exercise.translations,
        facets: exercise.facets,
        computed: computeFacets(exercise),
        contour: contourV2(exercise),
        defaults: Object.fromEntries(exercise.defaults.map((pair) => [pair.key, pair.value])),
        params: siteParams(exercise),
        source,
      });
    }
  }
  const collectionsDir = path.join(root, "collections");
  const collections = (existsSync(collectionsDir) ? readdirSync(collectionsDir) : [])
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => loadCollection(root, name, parsed));
  const plansDir = path.join(root, "plans");
  const plans = (existsSync(plansDir) ? readdirSync(plansDir) : [])
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => loadPlan(root, name, parsed));
  return { ok: true, data: { facets: loadFacets(root), params: loadParamLabels(root), categories, exercises, collections, plans }, findings };
}

export const serialize = (data: SiteData): string => `${JSON.stringify(data, null, 2)}\n`;

/** Writes `site/data/exercises.json` under `root`. */
export function writeData(root: string, data: SiteData): string {
  const file = path.join(root, OUTPUT);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, serialize(data));
  return OUTPUT;
}
