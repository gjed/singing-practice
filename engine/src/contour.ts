import type { Exercise } from "./ast.js";
import { expand } from "./expand.js";
import { defaultSettings, type Settings } from "./settings.js";

/**
 * The contour of an exercise as plain data, for the cover of a tile drawn by the page: the notes and glides of the first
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
 * The contour of the first repetition at the exercise's default settings, as data (see `ContourV2`). Durations
 * are as written: the engine's staccato cut is left out, so `staccato` says what to draw, not what plays.
 * An exercise is staccato when its technique lists `staccato` or its default `articulation` is `staccato`.
 * Chords, the cue and the count-in are not part of the contour, and an exercise with no sung note is empty.
 */
export function contourV2(exercise: Exercise): ContourV2 {
  const settings = firstRepetitionSettings(exercise);
  const technique = exercise.facets.technique;
  const staccato = technique.includes("staccato") || settings.params["articulation"] === "staccato";

  const notes: ContourV2["notes"] = [];
  const glides: ContourV2["glides"] = [];
  for (const event of expand(exercise, settings, { written: true })) {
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
