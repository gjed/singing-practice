import type { GlideEvent, NoteEvent } from "@singing-practice/engine";

/*
 * The pattern view of the player page, as numbers. A note's height is its pitch in semitones above the root of its
 * repetition, so the root is 0 whatever the key, and a note's width is its duration: one block per note, placed
 * by pitch. The axis always covers the root and the octave above it, and grows to fit the lowest and highest note
 * of the exercise, so the view stays the same size for every repetition of a run. A glide is a block at each end
 * joined by a slope. Nothing here touches the page: the player turns these numbers into elements.
 */

export type Sung = NoteEvent | GlideEvent;

/** The semitones the axis covers at least: the root and the octave above it. */
const OCTAVE = 12;

/** One sung event placed in the view. `left` and `width` are percentages of the notes' width, `y` and `toY` fractions of the pitch axis from its top (0) to its bottom (1). */
export interface PlacedNote {
  event: Sung;
  /** The pitch of the note, or of the start of a glide, in semitones above the root. */
  pitch: number;
  /** The pitch a glide ends on. */
  toPitch?: number;
  y: number;
  /** Where a glide ends. */
  toY?: number;
  left: number;
  width: number;
}

/** What one run's view needs, the same for all its repetitions. */
export interface PatternGeometry {
  /** The lowest and highest pitch the axis covers, in semitones above the root: never less than 0 and 12. */
  low: number;
  high: number;
  /** Beats from the first note of a repetition to the end of its last: the width of the notes' area. */
  span: number;
  /** Beat of the first note of each repetition. */
  starts: number[];
}

const pitchesOf = (event: Sung): number[] => (typeof event.midi === "number" ? [event.midi] : event.midi);

export function patternGeometry(sung: readonly Sung[]): PatternGeometry {
  let low = 0;
  let high = OCTAVE;
  const starts: number[] = [];
  const ends: number[] = [];
  for (const event of sung) {
    for (const midi of pitchesOf(event)) {
      low = Math.min(low, midi - event.root);
      high = Math.max(high, midi - event.root);
    }
    starts[event.repetition] = Math.min(starts[event.repetition] ?? Infinity, event.time);
    ends[event.repetition] = Math.max(ends[event.repetition] ?? -Infinity, event.time + event.duration);
  }
  let span = 0;
  starts.forEach((start, repetition) => {
    span = Math.max(span, (ends[repetition] as number) - start);
  });
  return { low, high, span, starts };
}

/** The fraction of the pitch axis, from its top, that `pitch` sits at. */
export const heightOf = (pitch: number, geometry: PatternGeometry): number => (geometry.high - pitch) / (geometry.high - geometry.low);

/** The notes of one repetition, each with its pitch and its place along the view. */
export function placeRepetition(sung: readonly Sung[], repetition: number, geometry: PatternGeometry): PlacedNote[] {
  const start = geometry.starts[repetition] ?? 0;
  const percent = (beats: number) => (geometry.span > 0 ? (beats / geometry.span) * 100 : 0);
  return sung
    .filter((event) => event.repetition === repetition)
    .map((event) => {
      const [from, to] = pitchesOf(event).map((midi) => midi - event.root) as [number, number | undefined];
      const note: PlacedNote = {
        event,
        pitch: from,
        y: heightOf(from, geometry),
        left: percent(event.time - start),
        width: percent(event.duration),
      };
      if (to !== undefined) {
        note.toPitch = to;
        note.toY = heightOf(to, geometry);
      }
      return note;
    });
}

/** The heights of the guide lines: the root and each octave of it the axis reaches. */
export function guideHeights(geometry: PatternGeometry): number[] {
  const heights: number[] = [];
  for (let pitch = Math.ceil(geometry.low / OCTAVE) * OCTAVE; pitch <= geometry.high; pitch += OCTAVE)
    heights.push(heightOf(pitch, geometry));
  return heights;
}

export type TickState = "done" | "current" | "todo";

/** One tick per repetition of the run: the ones sung, the one being sung and the ones to come. */
export function tickStates(total: number, repetition: number): TickState[] {
  return Array.from({ length: total }, (_, index) => (index < repetition ? "done" : index === repetition ? "current" : "todo"));
}

/** `3 / 20` for the repetition at index 2 of 20. */
export const positionText = (repetition: number, total: number): string => `${repetition + 1} / ${total}`;
