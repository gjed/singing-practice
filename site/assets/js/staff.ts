import type { GlideEvent, NoteEvent } from "@singing-practice/engine";
import { degreePosition } from "./labels";

/*
 * The staff of the player page, as numbers. A note's height is its scale step above the root of its
 * repetition (degree 1 is step 0, degree 3 step 2), so the five lines are steps 0, 2, 4, 6 and 8: the degrees 1 3 5 7
 * and 9, whatever the key. A flat or sharp degree sits on the place of its degree, and its label is spelled with
 * the flat or sharp (labels.ts).
 * A note below the root or above the top line hangs on ledger lines, so the staff grows to fit the exercise
 * and stays the same size for every repetition of a run. Nothing here touches the page: the player turns
 * these numbers into elements.
 */

export type Sung = NoteEvent | GlideEvent;

/** The steps of the five lines, bottom to top. */
export const STAFF_LINES: readonly number[] = [0, 2, 4, 6, 8];

/** One sung event placed on the staff. `left` and `width` are percentages of the notes' width. */
export interface StaffNote {
  event: Sung;
  /** The step of the note, or of the start of a glide. */
  step: number;
  /** The step a glide ends on. */
  toStep?: number;
  left: number;
  width: number;
}

/** What one run's staff needs, the same for all its repetitions. */
export interface StaffGeometry {
  /** The lowest and highest step any note reaches, never less than the five lines. */
  low: number;
  high: number;
  /** Beats from the first note of a repetition to the end of its last: the width of the notes' area. */
  span: number;
  /** Beat of the first note of each repetition. */
  starts: number[];
}

const pitchesOf = (event: Sung): number[] => (typeof event.midi === "number" ? [event.midi] : event.midi);

const stepOf = (midi: number, event: Sung, scale: readonly number[]): number =>
  degreePosition(midi - event.root, scale).step;

export function staffGeometry(sung: readonly Sung[], scale: readonly number[]): StaffGeometry {
  let low = STAFF_LINES[0] as number;
  let high = STAFF_LINES[STAFF_LINES.length - 1] as number;
  const starts: number[] = [];
  const ends: number[] = [];
  for (const event of sung) {
    for (const midi of pitchesOf(event)) {
      const step = stepOf(midi, event, scale);
      low = Math.min(low, step);
      high = Math.max(high, step);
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

/** The notes of one repetition, each with its step and its place along the staff. */
export function placeRepetition(
  sung: readonly Sung[],
  repetition: number,
  geometry: StaffGeometry,
  scale: readonly number[],
): StaffNote[] {
  const start = geometry.starts[repetition] ?? 0;
  const percent = (beats: number) => (geometry.span > 0 ? (beats / geometry.span) * 100 : 0);
  return sung
    .filter((event) => event.repetition === repetition)
    .map((event) => {
      const [from, to] = pitchesOf(event) as [number, number | undefined];
      const note: StaffNote = {
        event,
        step: stepOf(from, event, scale),
        left: percent(event.time - start),
        width: percent(event.duration),
      };
      if (to !== undefined) note.toStep = stepOf(to, event, scale);
      return note;
    });
}

/** The even steps that need a ledger line to carry a note at `step`: none inside the staff or just outside it. */
export function ledgerSteps(step: number): number[] {
  const bottom = STAFF_LINES[0] as number;
  const top = STAFF_LINES[STAFF_LINES.length - 1] as number;
  const steps: number[] = [];
  for (let line = bottom - 2; line >= step; line -= 2) steps.push(line);
  for (let line = top + 2; line <= step; line += 2) steps.push(line);
  return steps;
}

export type TickState = "done" | "current" | "todo";

/** One tick per repetition of the run: the ones sung, the one being sung and the ones to come. */
export function tickStates(total: number, repetition: number): TickState[] {
  return Array.from({ length: total }, (_, index) => (index < repetition ? "done" : index === repetition ? "current" : "todo"));
}

/** `3 / 20` for the repetition at index 2 of 20. */
export const positionText = (repetition: number, total: number): string => `${repetition + 1} / ${total}`;
