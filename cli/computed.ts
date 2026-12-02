import { defaultSettings, expand } from "@singing-practice/engine";
import type { Exercise, Settings } from "@singing-practice/engine";

/** Largest distance, in semitones, that still counts as "within a 3rd" (a major third), a 5th and an octave. */
export const SPAN_LIMITS = { third: 4, fifth: 7, octave: 12 } as const;

/** Run time limits in seconds: under two minutes is short, up to five is medium, anything longer is long. */
export const LENGTH_LIMITS = { short: 120, medium: 300 } as const;

export type SpanFacet = "third" | "fifth" | "octave" | "beyond";
export type LengthFacet = "short" | "medium" | "long";

/** The facets the engine works out from the pattern, so an author cannot get them wrong. */
export interface ComputedFacets {
  span: SpanFacet;
  length: LengthFacet;
  /** Semitones from the lowest to the highest sung note of the pattern, 0 for a single pitch or none. */
  semitones: number;
  /** The lowest and highest sung note as semitones from the root, negative below it; both 0 without a sung note. */
  lowest: number;
  highest: number;
  /** Seconds of a run at the exercise's default settings, count-in included. */
  seconds: number;
}

export function spanFacet(semitones: number): SpanFacet {
  if (semitones <= SPAN_LIMITS.third) return "third";
  if (semitones <= SPAN_LIMITS.fifth) return "fifth";
  return semitones <= SPAN_LIMITS.octave ? "octave" : "beyond";
}

export function lengthFacet(seconds: number): LengthFacet {
  if (seconds < LENGTH_LIMITS.short) return "short";
  return seconds <= LENGTH_LIMITS.medium ? "medium" : "long";
}

/**
 * The lowest and highest sung pitch, in semitones from each repetition's root so they do not depend on the
 * start and end. Cue and pattern chords do not count: the singer does not sing them. One run from a root with
 * room above and below holds the whole pattern.
 */
export function offsetsOf(exercise: Exercise): { lowest: number; highest: number } {
  const settings = { ...defaultSettings(exercise), start: 48, end: 108, step: 12, direction: "up" as const, cue: false, countIn: 0 };
  const offsets: number[] = [];
  for (const event of expand(exercise, settings)) {
    if (event.kind === "note") offsets.push(event.midi - event.root);
    else if (event.kind === "glide") offsets.push(event.midi[0] - event.root, event.midi[1] - event.root);
  }
  return offsets.length === 0 ? { lowest: 0, highest: 0 } : { lowest: Math.min(...offsets), highest: Math.max(...offsets) };
}

/** The length of a run at `settings`: the end of the last event, in beats, at their tempo. Unrounded. */
export function secondsAt(exercise: Exercise, settings: Settings): number {
  const beats = Math.max(0, ...expand(exercise, settings).map((event) => event.time + event.duration));
  return (beats * 60) / settings.tempo;
}

/** The length of a run at default settings. Unrounded. */
export const secondsOf = (exercise: Exercise): number => secondsAt(exercise, defaultSettings(exercise));

export function computeFacets(exercise: Exercise): ComputedFacets {
  const { lowest, highest } = offsetsOf(exercise);
  const semitones = highest - lowest;
  const seconds = secondsOf(exercise);
  return { span: spanFacet(semitones), length: lengthFacet(seconds), semitones, lowest, highest, seconds: Math.round(seconds) };
}
