import type { Exercise } from "./ast.js";
import { expand, SCALES } from "./expand.js";
import { defaultSettings, type Settings } from "./settings.js";

/**
 * The contour of an exercise: the melodic shape of one repetition, drawn on a five-line staff, as the cover of
 * its tile. It is plain data, so the build can store it and a page can draw it without the engine.
 */
export interface Contour {
  /** The height of the drawing's box, which is `0 0 100 height`: a wide, short cover that leaves room for the text of a tile. */
  height: number;
  /** The `y` of the five staff lines, bottom to top, in that box. */
  lines: number[];
  /** An SVG path in the same box; empty when the exercise has no sung note. A rest is a gap in the line. */
  path: string;
}

/**
 * The contour of an exercise as plain data, for a cover drawn by the page: the notes and glides of the first
 * repetition at the exercise's default settings, with the rests left out as gaps. Times and durations are in
 * beats from the start of the pattern, and pitches are semitones above the root, so the data depends only on
 * the pattern and never on the singer's range.
 */
export interface ContourV2 {
  /** The length of the pattern in beats, with trailing rests dropped. */
  total: number;
  /** The lowest and the highest sung pitch, in semitones from the root. */
  low: number;
  high: number;
  /** `dur` is the written duration. `staccato` marks a note of half a beat or less in a staccato exercise. */
  notes: { t: number; dur: number; s: number; staccato: boolean }[];
  glides: { t: number; dur: number; from: number; to: number }[];
  /** Whether the exercise is sung legato: its technique is legato, lip trill or siren. */
  legato: boolean;
}

const HEIGHT = 50;

/** Where the line starts and ends along the width, and the room kept above and below the highest and lowest note. */
const LEFT = 8;
const RIGHT = 92;
const MARGIN = 8;
/** The distance between two scale steps when the exercise fits the staff at its natural size. */
const STEP = 4;
/** The steps of the five staff lines, as in the player's staff: the degrees 1 3 5 7 and 9. */
const LINE_STEPS = [0, 2, 4, 6, 8] as const;

/**
 * Where a pitch `offset` semitones above its root falls on the scale: the `degree` as the pattern writes it
 * (above 7 for an octave up), the `accidental` (`b`, `#` or none) and the `octave` it is in. `step` counts
 * scale degrees from the root, so degree 1 is step 0, degree 3 step 2, and an octave below the root is step -7.
 * A staff places a note by `step`, whatever its accidental.
 */
export function degreePosition(
  offset: number,
  scale: readonly number[],
): { degree: number; accidental: "" | "b" | "#"; octave: number; step: number } {
  const octave = Math.floor(offset / 12);
  const within = offset - 12 * octave;
  const find = (target: number) => scale.indexOf(target);
  let index = find(within);
  let accidental: "" | "b" | "#" = "";
  if (index < 0) {
    index = find(within + 1);
    accidental = "b";
  }
  if (index < 0) {
    index = find(within - 1);
    accidental = "#";
  }
  return { degree: index + 1 + (octave > 0 ? 7 * octave : 0), accidental, octave, step: index + 7 * octave };
}

interface Segment {
  start: number;
  end: number;
  from: number;
  to: number;
}

const round = (n: number): string => String(Math.round(n * 10) / 10);

/** The settings of a run that sings the pattern once from a low root, with no cue and no count-in. */
function firstRepetitionSettings(exercise: Exercise): Settings {
  return {
    ...defaultSettings(exercise),
    start: 48,
    end: 108,
    step: 12,
    direction: "up",
    cue: false,
    countIn: 0,
  };
}

/** A staccato note is one of at most this many beats. */
const STACCATO_MAX = 0.5;
const LEGATO_TECHNIQUES = ["legato", "lip trill", "siren"];

/**
 * The contour of the first repetition at the exercise's default settings. Each note is a level stroke at the
 * height of its scale step and a glide a slanted one; strokes that touch are joined, so a rest or a pause
 * leaves a gap. The staff keeps its five lines and its natural size unless the exercise reaches beyond it,
 * and then it shrinks to fit, so the picture depends only on the pattern, never on the singer's range.
 */
export function contour(exercise: Exercise): Contour {
  const settings = firstRepetitionSettings(exercise);
  const scale = SCALES[settings.params["scale"] ?? "major"] ?? (SCALES["major"] as readonly number[]);
  const stepOf = (midi: number, root: number) => degreePosition(midi - root, scale).step;

  const segments: Segment[] = [];
  for (const event of expand(exercise, settings)) {
    if ((event.kind !== "note" && event.kind !== "glide") || event.repetition !== 0) continue;
    const [from, to] = typeof event.midi === "number" ? [event.midi, event.midi] : event.midi;
    segments.push({ start: event.time, end: event.time + event.duration, from: stepOf(from, event.root), to: stepOf(to, event.root) });
  }

  const steps = segments.flatMap((s) => [s.from, s.to]);
  const lowest = Math.min(0, ...steps);
  const highest = Math.max(LINE_STEPS[4], ...steps);
  const room = HEIGHT - 2 * MARGIN;
  const size = Math.min(STEP, room / (highest - lowest));
  const bottom = HEIGHT / 2 + ((highest - lowest) * size) / 2;
  const y = (step: number) => bottom - (step - lowest) * size;
  const lines = LINE_STEPS.map((step) => Number(round(y(step))));

  if (segments.length === 0) return { height: HEIGHT, lines, path: "" };
  const first = Math.min(...segments.map((s) => s.start));
  const last = Math.max(...segments.map((s) => s.end));
  const x = (beat: number) => LEFT + ((beat - first) / (last - first)) * (RIGHT - LEFT);

  let path = "";
  let joined = -Infinity;
  for (const s of [...segments].sort((a, b) => a.start - b.start)) {
    path += `${s.start === joined ? "L" : "M"}${round(x(s.start))} ${round(y(s.from))}L${round(x(s.end))} ${round(y(s.to))}`;
    joined = s.end;
  }
  return { height: HEIGHT, lines, path };
}

/**
 * The contour of the first repetition at the exercise's default settings, as data (see `ContourV2`). Durations
 * are as written: the engine's own staccato cut is switched off, so `staccato` says what to draw, not what plays.
 * An exercise is staccato when its technique lists `staccato` or its default `articulation` is `staccato`.
 * Chords, the cue and the count-in are not part of the contour, and an exercise with no sung note is empty.
 */
export function contourV2(exercise: Exercise): ContourV2 {
  const base = firstRepetitionSettings(exercise);
  const settings = { ...base, params: { ...base.params, articulation: "legato" } };
  const technique = exercise.facets.technique;
  const staccato = technique.includes("staccato") || base.params["articulation"] === "staccato";

  const notes: ContourV2["notes"] = [];
  const glides: ContourV2["glides"] = [];
  for (const event of expand(exercise, settings)) {
    if (event.kind === "click" || event.repetition !== 0) continue;
    if (event.kind === "note") {
      notes.push({ t: event.time, dur: event.duration, s: event.midi - event.root, staccato: staccato && event.duration <= STACCATO_MAX });
    } else if (event.kind === "glide") {
      glides.push({ t: event.time, dur: event.duration, from: event.midi[0] - event.root, to: event.midi[1] - event.root });
    }
  }

  const pitches = [...notes.map((n) => n.s), ...glides.flatMap((g) => [g.from, g.to])];
  const total = Math.max(0, ...[...notes, ...glides].map((e) => e.t + e.dur));
  return {
    total,
    low: pitches.length > 0 ? Math.min(...pitches) : 0,
    high: pitches.length > 0 ? Math.max(...pitches) : 0,
    notes,
    glides,
    legato: technique.some((t) => LEGATO_TECHNIQUES.includes(t)),
  };
}
