import { SCALES } from "@singing-practice/engine";
import type { Event, Settings } from "@singing-practice/engine";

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
  const { degree, accidental, octave } = degreePosition(offset, scale);
  return `${accidental}${degree}${octave < 0 ? ",".repeat(-octave) : ""}`;
}

/**
 * Where a pitch `offset` semitones above its root falls on the scale: the `degree` as the pattern writes it
 * (above 7 for an octave up), the `accidental` (`b`, `#` or none) and the `octave` it is in. `step` counts
 * scale degrees from the root, so degree 1 is step 0, degree 3 step 2, and an octave below the root is step -7.
 * The staff places a note by `step`, whatever its accidental.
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

/** The scale an exercise sings in under `settings`: its `scale` parameter, major without one. */
export const scaleOf = (settings: Settings): readonly number[] =>
  SCALES[settings.params["scale"] ?? "major"] ?? (SCALES["major"] as readonly number[]);

/** The root of every repetition of `events`, in the order they are sung. Each event carries its own. */
export function rootsOf(events: readonly Event[]): number[] {
  const roots: number[] = [];
  for (const event of events) if (event.kind !== "click") roots[event.repetition] = event.root;
  return roots;
}

/** What a sung event is called in `mode`, given the root of its repetition and the scale. */
export function eventLabel(event: Event, root: number, scale: readonly number[], mode: LabelMode): string {
  if (event.kind !== "note" && event.kind !== "glide") return "";
  const pitches = typeof event.midi === "number" ? [event.midi] : event.midi;
  const names = pitches.map((midi) => (mode === "degrees" ? degreeLabel(midi - root, scale) : pitchClass(midi, mode)));
  return names.join("→");
}
