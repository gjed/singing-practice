import type { Chord, ChordOff, Duration, Exercise, Note, PatternItem, Pitch } from "./ast.js";

/*
 * The printer: an Exercise AST back to `.vex` text (see docs/vex-format.md). `parse(print(x))` is the same AST
 * as `x`, apart from the source positions, so the visual editor can edit the AST and show its text without the
 * two drifting apart.
 *
 * The printer writes canonical text, not the text the AST was read from. Blanks, blank lines and the layout of a
 * directive are normalised, and nothing else survives: the format has no comments, so there are none to lose. The
 * AST does keep three things that the text then repeats exactly: the order of the directives, the way a duration
 * is written (`:2/2` stays `:2/2`) and the lines the pattern items sit on. A line end closes a bar when `{meter}`
 * is set, so the printer starts a new pattern line where the items' source lines change (`span.line`) and puts
 * items of one line on one line; an AST whose spans all say line 1 prints one pattern line.
 */

const escapeText = (value: string): string => value.replace(/[\\}]/g, (c) => `\\${c}`);

function duration(d: Duration, always: boolean): string {
  if (d.denominator === 1) return !always && d.numerator === 1 ? "" : `:${d.numerator}`;
  return `:${d.numerator}/${d.denominator}`;
}

function pitch(p: Pitch): string {
  const accidental = p.alter < 0 ? "b" : p.alter > 0 ? "#" : "";
  const marks = p.octave < 0 ? ",".repeat(-p.octave) : "'".repeat(p.octave);
  return `${accidental}${p.degree}${marks}`;
}

/** `[V7:2]`, `[-]`. A chord keeps its duration whenever it has one, even `:1`, because the AST tells the two apart. */
export function printChord(chord: Chord | ChordOff): string {
  if (chord.kind === "chord-off") return "[-]";
  return `[${chord.numeral}${chord.quality}${chord.duration ? duration(chord.duration, true) : ""}]`;
}

function printNote(note: Note): string {
  const glide = note.glideTo ? `~${pitch(note.glideTo)}` : "";
  const syllable = note.syllable === undefined ? "" : `/${note.syllable}`;
  return `${pitch(note.pitch)}${glide}${syllable}${duration(note.duration, false)}`;
}

interface Token {
  line: number;
  text: string;
}

function tokens(items: readonly PatternItem[], out: Token[]): void {
  for (const item of items) {
    switch (item.kind) {
      case "note":
        out.push({ line: item.span.line, text: printNote(item) });
        break;
      case "rest":
        out.push({ line: item.span.line, text: `r${duration(item.duration, false)}` });
        break;
      case "chord":
      case "chord-off":
        out.push({ line: item.span.line, text: printChord(item) });
        break;
      case "bar":
        out.push({ line: item.span.line, text: "|" });
        break;
      case "conditional":
        out.push({ line: item.ifSpan.line, text: `{if ${item.param}=${item.value}}` });
        tokens(item.then, out);
        if (item.else) {
          out.push({ line: item.elseSpan?.line ?? item.ifSpan.line, text: "{else}" });
          tokens(item.else, out);
        }
        out.push({ line: item.endSpan.line, text: "{end}" });
        break;
    }
  }
}

/** The pattern lines of `items`, `|` set apart by blanks the way the library writes it: `[I] 1 3 | 1:2 r:2`. */
export function printPattern(items: readonly PatternItem[]): string[] {
  const all: Token[] = [];
  tokens(items, all);
  const lines: string[] = [];
  let line: number | undefined;
  for (const token of all) {
    if (token.line === line) lines[lines.length - 1] += ` ${token.text}`;
    else lines.push(token.text);
    line = token.line;
  }
  return lines;
}

interface Directive {
  key: string;
  text: string;
}

/** Every directive the AST holds, in canonical order. `key` matches `DirectiveNode`: `title`, `title.it`, `param`. */
function directivesOf(exercise: Exercise): Directive[] {
  const out: Directive[] = [];
  const add = (name: string, value: string, lang?: string) =>
    out.push({ key: lang ? `${name}.${lang}` : name, text: `{${lang ? `${name}.${lang}` : name}: ${value}}` });
  const text = (name: "title" | "description" | "author", value: string | undefined) => {
    if (value !== undefined) add(name, escapeText(value));
  };
  const translations = (name: "title" | "description") => {
    for (const [lang, value] of Object.entries(exercise.translations[name])) add(name, escapeText(value), lang);
  };
  text("title", exercise.title);
  translations("title");
  text("description", exercise.description);
  translations("description");
  text("author", exercise.author);
  const { focus, technique, level, voice } = exercise.facets;
  if (focus.length > 0) add("focus", focus.join(", "));
  if (technique.length > 0) add("technique", technique.join(", "));
  if (level !== undefined) add("level", level);
  if (voice !== undefined) add("voice", voice);
  if (exercise.defaults.length > 0) add("defaults", exercise.defaults.map((pair) => `${pair.key}=${pair.value}`).join(" "));
  for (const param of exercise.params) {
    const values = param.kind === "options" ? param.values.join(" | ") : `${param.min}..${param.max}`;
    out.push({ key: "param", text: `{param: ${param.name} = ${values}}` });
  }
  if (exercise.vowel !== undefined) add("vowel", exercise.vowel);
  if (exercise.cue) add("cue", printChord(exercise.cue));
  if (exercise.meter !== undefined) add("meter", String(exercise.meter));
  return out;
}

/**
 * The `.vex` text of `exercise`: its directives in the order of `exercise.directives` (the ones that list does not
 * name come last), a blank line, then the pattern. The text ends with a line end.
 */
export function print(exercise: Exercise): string {
  const order = new Map<string, number>();
  exercise.directives.forEach((node, index) => {
    const key = node.lang ? `${node.name}.${node.lang}` : node.name;
    if (!order.has(key)) order.set(key, index);
  });
  // `param` may appear many times, one per node, so its nodes keep their own order in `directives`.
  const paramSlots = exercise.directives.flatMap((node, index) => (node.name === "param" ? [index] : []));
  let nextParam = 0;
  const ranked = directivesOf(exercise).map((directive, canonical) => {
    const slot = directive.key === "param" ? paramSlots[nextParam++] : order.get(directive.key);
    return { directive, rank: slot ?? Number.POSITIVE_INFINITY, canonical };
  });
  ranked.sort((a, b) => (a.rank === b.rank ? a.canonical - b.canonical : a.rank - b.rank));
  const head = ranked.map((entry) => entry.directive.text);
  const body = printPattern(exercise.pattern);
  return `${[...head, ...(head.length > 0 && body.length > 0 ? [""] : []), ...body].join("\n")}\n`;
}
