import { expand, SCALES } from "@singing-practice/engine";
import type { Event, Exercise, Settings } from "@singing-practice/engine";

export type LabelMode = "degrees" | "solfege" | "letters";

const LETTERS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const SOLFEGE = ["DO", "DO#", "RE", "RE#", "MI", "FA", "FA#", "SOL", "SOL#", "LA", "LA#", "SI"];

const octaveOf = (midi: number) => Math.floor(midi / 12) - 1;

/** A note's name without its octave, in the labelling of `mode`. Degrees have no name, so they use letters. */
function pitchClass(midi: number, mode: LabelMode): string {
  return (mode === "solfege" ? SOLFEGE : LETTERS)[((midi % 12) + 12) % 12] as string;
}

/** The name of a root: `C3`, or `DO3` in solfège. A root has no degree, so degrees mode shows letters. */
export const rootLabel = (midi: number, mode: LabelMode): string => `${pitchClass(midi, mode)}${octaveOf(midi)}`;

/**
 * The degree of a pitch `offset` semitones above its root, as the pattern writes it: `1`, `b3`, `5`, `8` for
 * the root an octave up, `1,` for the root an octave down. A pitch off the scale is the nearest degree, a
 * flat of the one above before a sharp of the one below.
 */
export function degreeLabel(offset: number, scale: readonly number[]): string {
  const octave = Math.floor(offset / 12);
  const within = offset - 12 * octave;
  const find = (target: number) => scale.indexOf(target);
  let index = find(within);
  let accidental = "";
  if (index < 0) {
    index = find(within + 1);
    accidental = "b";
  }
  if (index < 0) {
    index = find(within - 1);
    accidental = "#";
  }
  const degree = index + 1 + (octave > 0 ? 7 * octave : 0);
  return `${accidental}${degree}${octave < 0 ? ",".repeat(-octave) : ""}`;
}

/** The scale an exercise sings in under `settings`: its `scale` parameter, major without one. */
export const scaleOf = (settings: Settings): readonly number[] =>
  SCALES[settings.params["scale"] ?? "major"] ?? (SCALES["major"] as readonly number[]);

/** The pitch that names an event for root-finding: the first tone of a chord, the start of a glide. */
function firstPitch(event: Exclude<Event, { kind: "click" }>): number {
  return typeof event.midi === "number" ? event.midi : (event.midi[0] as number);
}

/**
 * The root of every repetition of `events`, in the order they are sung.
 *
 * Events carry no root, only pitches. Expanding the same exercise once more with a start low enough that
 * nothing is dropped (root 60, repetition 0) shows how far above its root the first event of a repetition
 * sits; the same event in each repetition of the real run then gives that repetition's root.
 */
export function rootsOf(exercise: Exercise, settings: Settings, events: readonly Event[]): number[] {
  const probe = expand(exercise, { ...settings, start: 60, end: 127, step: 1, direction: "up", countIn: 0 });
  const anchor = probe[0];
  if (!anchor || anchor.kind === "click") return [];
  const offset = firstPitch(anchor) - 60;
  const roots: number[] = [];
  for (const event of events) {
    if (event.kind === "click" || roots[event.repetition] !== undefined) continue;
    roots[event.repetition] = firstPitch(event) - offset;
  }
  return roots;
}

/** What a sung event is called in `mode`, given the root of its repetition and the scale. */
export function eventLabel(event: Event, root: number, scale: readonly number[], mode: LabelMode): string {
  if (event.kind !== "note" && event.kind !== "glide") return "";
  const pitches = typeof event.midi === "number" ? [event.midi] : event.midi;
  const names = pitches.map((midi) => (mode === "degrees" ? degreeLabel(midi - root, scale) : pitchClass(midi, mode)));
  return names.join("→");
}
