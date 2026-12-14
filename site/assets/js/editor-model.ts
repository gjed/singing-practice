import { parse, print } from "@singing-practice/engine";
import type {
  Chord,
  ChordOff,
  ChordQuality,
  Conditional,
  Duration,
  Exercise,
  Note,
  ParseResult,
  PatternItem,
  Pitch,
  Rest,
  Span,
} from "@singing-practice/engine";

/*
 * The grid view of the editor, as data. The editor holds one parsed Exercise; this module says how the grid
 * draws its pattern and how each change the grid offers rewrites that pattern. Nothing here touches the page.
 *
 * Time is counted in quarter beats (`quarters`), the finest length the format has, so every length and every
 * position is a whole number. A grid cell is 1, 2 or 4 quarters wide (`unit`).
 *
 * The pattern is one voice: notes and rests follow each other, and a chord or a bar line sits between two of
 * them, so it has the time at which the next note or rest starts. The grid draws a gap as a rest. A change
 * returns new items, or `undefined` when the grid cannot make it (a note in the way, a length over 64 beats);
 * the editor then leaves the exercise as it was. A change that the grid allows can still break a rule that
 * needs the whole file, such as the bars of a `{meter}`, so the editor prints the result and parses it again
 * (`reparse`) before it takes it over.
 *
 * What the grid cannot draw stays in the pattern untouched and is shown locked: an `{if}` block is a lane of
 * its own, and a stretch where two chords start at the same time keeps its chord lane locked. Everything
 * is editable in the text view.
 */

export const MAX_QUARTERS = 64 * 4;
/** The rows the grid can place a new note on: three octaves below the root to three above, as `5,,,` to `7'''`. */
export const MIN_STEP = -21;
export const MAX_STEP = 27;

export const quartersOf = (d: Duration): number => (d.numerator * 4) / d.denominator;

/** The shortest way the format writes a length: `1`, `3/2`, `1/4`. */
export function durationOf(quarters: number): Duration {
  if (quarters % 4 === 0) return { numerator: quarters / 4, denominator: 1 };
  if (quarters % 2 === 0) return { numerator: quarters / 2, denominator: 2 };
  return { numerator: quarters, denominator: 4 };
}

/** Scale steps above the root: degree 1 is 0, 3 is 2, 8 is 7, and `1'` is also 7. */
export const stepOf = (pitch: Pitch): number => pitch.degree - 1 + 7 * pitch.octave;

const lineSpan = (line: number): Span => ({ line, column: 1, endLine: line, endColumn: 1 });
const lineOf = (item: PatternItem | undefined): number => (item ? item.span.line : 1);

/** The pitch a new note gets on a row: degrees 1 to 10 in the middle octave, then the degree and its octave marks. */
export function pitchOfStep(step: number, alter: -1 | 0 | 1, line: number): Pitch {
  if (step >= 0 && step <= 9) return { alter, degree: step + 1, octave: 0, span: lineSpan(line) };
  const octave = Math.floor(step / 7);
  return { alter, degree: step - 7 * octave + 1, octave, span: lineSpan(line) };
}

// ---------------------------------------------------------------------------------------------------
// Segments: which part of the pattern the grid draws and which part it locks
// ---------------------------------------------------------------------------------------------------

export type Segment =
  | { kind: "grid"; /** Index of the first item in `exercise.pattern`. */ start: number; items: PatternItem[] }
  | { kind: "locked"; index: number; item: Conditional };

/** The pattern cut at its `{if}` blocks: a grid for each run of items between them, a locked lane for each block. */
export function segmentsOf(exercise: Exercise): Segment[] {
  const segments: Segment[] = [];
  let run: PatternItem[] = [];
  let start = 0;
  exercise.pattern.forEach((item, index) => {
    if (item.kind === "conditional") {
      if (run.length > 0) segments.push({ kind: "grid", start, items: run });
      segments.push({ kind: "locked", index, item });
      run = [];
      start = index + 1;
    } else run.push(item);
  });
  if (run.length > 0 || segments.length === 0) segments.push({ kind: "grid", start, items: run });
  return segments;
}

/** The exercise with the items of a grid segment replaced. */
export function withSegment(exercise: Exercise, segment: Extract<Segment, { kind: "grid" }>, items: PatternItem[]): Exercise {
  return { ...exercise, pattern: [...exercise.pattern.slice(0, segment.start), ...items, ...exercise.pattern.slice(segment.start + segment.items.length)] };
}

// ---------------------------------------------------------------------------------------------------
// Layout: where each item of a segment sits in time
// ---------------------------------------------------------------------------------------------------

export interface PlacedNote {
  index: number;
  item: Note;
  at: number;
  length: number;
  step: number;
  /** The step a glide ends on. */
  toStep?: number;
}
export interface PlacedRest {
  index: number;
  item: Rest;
  at: number;
  length: number;
}
export interface PlacedChord {
  index: number;
  item: Chord | ChordOff;
  at: number;
}
export interface PlacedBar {
  index: number;
  at: number;
}

export interface Layout {
  notes: PlacedNote[];
  rests: PlacedRest[];
  chords: PlacedChord[];
  bars: PlacedBar[];
  /** Quarters from the start of the segment to the end of its last note or rest. */
  length: number;
  /** The lowest and highest step in use: the octave of degrees 1 to 8, or further for notes outside it. */
  low: number;
  high: number;
  /** Two chords start at the same time, which the chord lane cannot draw. */
  stacked: boolean;
}

export function layoutOf(items: readonly PatternItem[]): Layout {
  const layout: Layout = { notes: [], rests: [], chords: [], bars: [], length: 0, low: 0, high: 7, stacked: false };
  let at = 0;
  items.forEach((item, index) => {
    switch (item.kind) {
      case "note": {
        const length = quartersOf(item.duration);
        const placed: PlacedNote = { index, item, at, length, step: stepOf(item.pitch) };
        if (item.glideTo) placed.toStep = stepOf(item.glideTo);
        layout.notes.push(placed);
        layout.low = Math.min(layout.low, placed.step, placed.toStep ?? placed.step);
        layout.high = Math.max(layout.high, placed.step, placed.toStep ?? placed.step);
        at += length;
        break;
      }
      case "rest": {
        const length = quartersOf(item.duration);
        layout.rests.push({ index, item, at, length });
        at += length;
        break;
      }
      case "chord":
      case "chord-off":
        if (layout.chords.some((chord) => chord.at === at)) layout.stacked = true;
        layout.chords.push({ index, item, at });
        break;
      case "bar":
        layout.bars.push({ index, at });
        break;
      case "conditional":
        break;
    }
  });
  layout.length = at;
  return layout;
}

/**
 * The rows the grid shows: the rows of the layout and one empty row above and one below, so a singer can always
 * reach the next degree, up to the first and last row a note can take (`MIN_STEP`, `MAX_STEP`).
 */
export function rowRange(layout: Pick<Layout, "low" | "high">): { low: number; high: number } {
  return { low: Math.max(MIN_STEP, layout.low - 1), high: Math.min(MAX_STEP, layout.high + 1) };
}

/** The finest cell the segment needs, in quarters: 4 for whole beats, 2 for halves, 1 for quarters. */
export function neededUnit(layout: Layout): 1 | 2 | 4 {
  let unit: 1 | 2 | 4 = 4;
  for (const { length } of [...layout.notes, ...layout.rests]) {
    unit = Math.min(unit, length % 4 === 0 ? 4 : length % 2 === 0 ? 2 : 1) as 1 | 2 | 4;
  }
  return unit;
}

// ---------------------------------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------------------------------

type Items = PatternItem[];

const lengthOf = (item: PatternItem): number | undefined =>
  item.kind === "note" || item.kind === "rest" ? quartersOf(item.duration) : undefined;

const rest = (quarters: number, line: number): Rest => ({ kind: "rest", duration: durationOf(quarters), span: lineSpan(line) });

/** Joins rests that touch, so a gap is one rest however many changes made it. */
export function mergeRests(items: readonly PatternItem[]): Items {
  const out: Items = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (item.kind === "rest" && last?.kind === "rest" && quartersOf(last.duration) + quartersOf(item.duration) <= MAX_QUARTERS) {
      out[out.length - 1] = rest(quartersOf(last.duration) + quartersOf(item.duration), lineOf(last));
    } else out.push(item);
  }
  return out;
}

type Location =
  | { kind: "boundary"; /** The chords and bars at this time are `items[start..end)`. */ start: number; end: number }
  | { kind: "inside"; index: number; offset: number }
  | { kind: "beyond" };

/** What the pattern has at time `at`: a place between two notes or rests, the middle of one, or nothing yet. */
function locate(items: readonly PatternItem[], at: number): Location {
  let time = 0;
  let start = 0;
  for (const [index, item] of items.entries()) {
    const length = lengthOf(item);
    if (length === undefined) continue;
    if (time === at) return { kind: "boundary", start, end: index };
    if (time < at && at < time + length) return { kind: "inside", index, offset: at - time };
    time += length;
    start = index + 1;
  }
  return time === at ? { kind: "boundary", start, end: items.length } : { kind: "beyond" };
}

/** `at` as a place between two items, cutting a rest in two when it falls inside one; `undefined` inside a note. */
function boundaryAt(items: Items, at: number): { items: Items; start: number; end: number } | undefined {
  const location = locate(items, at);
  if (location.kind === "boundary") return { items, ...location };
  if (location.kind === "beyond") return undefined;
  const item = items[location.index];
  if (item?.kind !== "rest") return undefined;
  const whole = quartersOf(item.duration);
  const cut = [...items.slice(0, location.index), rest(location.offset, lineOf(item)), rest(whole - location.offset, lineOf(item)), ...items.slice(location.index + 1)];
  const next = locate(cut, at);
  return next.kind === "boundary" ? { items: cut, start: next.start, end: next.end } : undefined;
}

/** A note on the row `step` at time `at`, one `unit` long (less when the gap is shorter). `undefined` when a note is there. */
export function placeNote(items: readonly PatternItem[], at: number, step: number, unit: number): Items | undefined {
  if (step < MIN_STEP || step > MAX_STEP) return undefined;
  let working: Items = [...items];
  const total = layoutOf(working).length;
  if (at > total) working = [...working, rest(at - total, lineOf(working[working.length - 1]))];
  const place = boundaryAt(working, at);
  if (!place) return undefined;
  const { end } = place;
  const target = place.items[end];
  if (target !== undefined && target.kind !== "rest") return undefined;
  const room = target ? quartersOf(target.duration) : unit;
  const length = Math.min(unit, room);
  const line = lineOf(target ?? place.items[place.items.length - 1]);
  const note: Note = { kind: "note", pitch: pitchOfStep(step, 0, line), duration: durationOf(length), span: lineSpan(line) };
  const after = target && room > length ? [rest(room - length, line)] : [];
  return mergeRests([...place.items.slice(0, end), note, ...after, ...place.items.slice(target ? end + 1 : end)]);
}

function replaceAt(items: readonly PatternItem[], index: number, change: (note: Note) => Note): Items | undefined {
  const note = items[index];
  if (note?.kind !== "note") return undefined;
  return items.map((item, i) => (i === index ? change(note) : item));
}

/** Moves a note to another row, keeping its accidental. */
export function setNoteStep(items: readonly PatternItem[], index: number, step: number): Items | undefined {
  if (step < MIN_STEP || step > MAX_STEP) return undefined;
  return replaceAt(items, index, (note) =>
    stepOf(note.pitch) === step ? note : { ...note, pitch: pitchOfStep(step, note.pitch.alter, note.span.line) },
  );
}

export function setAlter(items: readonly PatternItem[], index: number, alter: -1 | 0 | 1): Items | undefined {
  return replaceAt(items, index, (note) => ({ ...note, pitch: { ...note.pitch, alter } }));
}

/** The note glides to the row `step`, or stops gliding for `undefined`. */
export function setGlide(items: readonly PatternItem[], index: number, step: number | undefined): Items | undefined {
  if (step !== undefined && (step < MIN_STEP || step > MAX_STEP)) return undefined;
  return replaceAt(items, index, (note) => {
    const { glideTo: _gone, ...plain } = note;
    return step === undefined ? plain : { ...plain, glideTo: pitchOfStep(step, 0, note.span.line) };
  });
}

/** The syllable of a note, or none for an empty text. The format decides whether the text is a syllable. */
export function setSyllable(items: readonly PatternItem[], index: number, text: string): Items | undefined {
  return replaceAt(items, index, (note) => {
    const { syllable: _gone, ...plain } = note;
    return text === "" ? plain : { ...plain, syllable: text };
  });
}

/** Takes a note out and leaves a rest of its length, so nothing after it moves. */
export function removeNote(items: readonly PatternItem[], index: number): Items | undefined {
  const note = items[index];
  if (note?.kind !== "note") return undefined;
  return mergeRests(items.map((item, i) => (i === index ? rest(quartersOf(note.duration), note.span.line) : item)));
}

/**
 * Makes a note `delta` quarters longer or shorter. A shorter note leaves a rest behind; a longer one takes the
 * rest after it (or the room at the end of the segment), and cannot take another note's place.
 */
export function resizeNote(items: readonly PatternItem[], index: number, delta: number): Items | undefined {
  const note = items[index];
  if (note?.kind !== "note") return undefined;
  const length = quartersOf(note.duration) + delta;
  if (length < 1 || length > MAX_QUARTERS) return undefined;
  const resized: Note = { ...note, duration: durationOf(length) };
  const before = items.slice(0, index);
  if (delta < 0) return mergeRests([...before, resized, rest(-delta, note.span.line), ...items.slice(index + 1)]);
  const following = items[index + 1];
  if (following?.kind === "rest") {
    const left = quartersOf(following.duration) - delta;
    if (left < 0) return undefined;
    return [...before, resized, ...(left > 0 ? [rest(left, lineOf(following))] : []), ...items.slice(index + 2)];
  }
  if (items.slice(index + 1).some((item) => lengthOf(item) !== undefined)) return undefined;
  return [...before, resized, ...items.slice(index + 1)];
}

/** Puts a bar line at time `at`, or takes the one there away. Not at the very start, not inside a note. */
export function toggleBar(items: readonly PatternItem[], at: number): Items | undefined {
  if (at <= 0) return undefined;
  const place = boundaryAt([...items], at);
  if (!place) return undefined;
  const { start, end } = place;
  const existing = place.items.slice(start, end).findIndex((item) => item.kind === "bar");
  if (existing >= 0) return mergeRests(place.items.filter((_, i) => i !== start + existing));
  const bar: PatternItem = { kind: "bar", span: lineSpan(lineOf(place.items[start - 1] ?? place.items[start])) };
  return [...place.items.slice(0, start), bar, ...place.items.slice(start)];
}

// ---------------------------------------------------------------------------------------------------
// Chords
// ---------------------------------------------------------------------------------------------------

const UPPER = ["I", "II", "III", "IV", "V", "VI", "VII"] as const;
const LOWER = ["i", "ii", "iii", "iv", "v", "vi", "vii"] as const;

export interface ChordChoice {
  /** The chord as the format writes it inside the brackets: `V7`, `viidim`. */
  value: string;
  numeral: string;
  degree: number;
  quality: ChordQuality;
}

const choicesOf = (numerals: readonly string[], qualities: readonly ChordQuality[]): ChordChoice[] =>
  numerals.flatMap((numeral, index) => qualities.map((quality) => ({ value: `${numeral}${quality}`, numeral, degree: index + 1, quality })));

/** Every chord the format has: major numerals with `7` and `maj7`, minor ones with `7` and `dim`. */
export const MAJOR_CHORDS: readonly ChordChoice[] = choicesOf(UPPER, ["", "7", "maj7"]);
export const MINOR_CHORDS: readonly ChordChoice[] = choicesOf(LOWER, ["", "7", "dim"]);
const ALL_CHORDS = [...MAJOR_CHORDS, ...MINOR_CHORDS];

export const chordValue = (chord: Chord): string => `${chord.numeral}${chord.quality}`;

function chordOf(value: string, line: number, keep?: Duration): Chord | undefined {
  const choice = ALL_CHORDS.find((candidate) => candidate.value === value);
  if (!choice) return undefined;
  const chord: Chord = { kind: "chord", numeral: choice.numeral, degree: choice.degree, quality: choice.quality, span: lineSpan(line) };
  if (keep) chord.duration = keep;
  return chord;
}

/**
 * The chord at time `at`: a chord value (`V7`), `"off"` for `[-]`, or `undefined` for none. Works only where a
 * chord can sit, between two notes or rests (inside a rest, the rest is cut), and not at the end.
 */
export function setChord(items: readonly PatternItem[], at: number, value: string | "off" | undefined): Items | undefined {
  const place = boundaryAt([...items], at);
  if (!place || place.end >= place.items.length) return undefined;
  const { start, end } = place;
  const isChord = (item: PatternItem) => item.kind === "chord" || item.kind === "chord-off";
  const present = place.items.slice(start, end).findIndex(isChord);
  const line = lineOf(place.items[end]);
  if (value === undefined) return present < 0 ? undefined : mergeRests(place.items.filter((item, i) => !(i >= start && i < end && isChord(item))));
  const old = present >= 0 ? place.items[start + present] : undefined;
  const made: Chord | ChordOff | undefined =
    value === "off" ? { kind: "chord-off", span: lineSpan(line) } : chordOf(value, line, old?.kind === "chord" ? old.duration : undefined);
  if (!made) return undefined;
  if (present >= 0) return place.items.map((item, i) => (i === start + present ? made : item));
  return [...place.items.slice(0, end), made, ...place.items.slice(end)];
}

/** The `{cue}` chord: a chord value and how many quarters it sounds (a beat when `undefined`), or none. */
export function withCue(exercise: Exercise, value: string | undefined, quarters?: number): Exercise {
  const { cue: _gone, ...others } = exercise;
  if (value === undefined) return others;
  const keep = quarters === undefined || quarters === 4 ? undefined : durationOf(quarters);
  const cue = chordOf(value, 1, keep);
  return cue ? { ...others, cue } : others;
}

export const withTitle = (exercise: Exercise, title: string): Exercise => ({ ...exercise, title });

/** Prints an exercise and parses the text again: the editor takes a change over only when this succeeds. */
export const reparse = (exercise: Exercise): ParseResult => parse(print(exercise));

/** The position in `text` of a 1-based line and column, as the parser reports an error. */
export function offsetOf(text: string, line: number, column: number): number {
  let start = 0;
  for (let n = 1; n < line; n++) {
    const end = text.indexOf("\n", start);
    if (end < 0) break;
    start = end + 1;
  }
  return Math.min(text.length, start + column - 1);
}

/** How a row is named: the degree as the pattern writes it, `3`, `8`, `1'`, `5,`. */
export function rowLabel(step: number): string {
  const { degree, octave } = pitchOfStep(step, 0, 1);
  return `${degree}${octave < 0 ? ",".repeat(-octave) : "'".repeat(octave)}`;
}

/**
 * How a row is named to a screen reader: the same degree as `rowLabel`, with its octave in words. A comma or an apostrophe is
 * not spoken, so `5,` and `5` (and `4'` and `4`) would be read as the same row.
 */
export function spokenRow(step: number, say: (key: "rowLower" | "rowHigher", values: { degree: number; octave: number }) => string): string {
  const { degree, octave } = pitchOfStep(step, 0, 1);
  if (octave === 0) return rowLabel(step);
  return say(octave < 0 ? "rowLower" : "rowHigher", { degree, octave: Math.abs(octave) });
}
