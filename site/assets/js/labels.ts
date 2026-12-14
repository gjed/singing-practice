import { degreePosition, SCALES } from "@singing-practice/engine";
import type { Event, Settings } from "@singing-practice/engine";
import { KEYS } from "./store-keys";

export { degreePosition };

export type LabelMode = "degrees" | "solfege" | "letters";

/** A mode from its name in the page's strings; an unknown name is `degrees`, the mode that needs no language. */
export const labelModeOf = (name: string): LabelMode => (name === "solfege" || name === "letters" ? name : "degrees");

/** Where the settings page keeps how the singer wants notes named; the player and the editor start from it. */
export const LABELS_KEY = KEYS.noteLabels;

/** The saved mode, or `undefined` when none is saved, the value is unknown or the storage cannot be read. */
export function savedLabelMode(storage?: Pick<Storage, "getItem">): LabelMode | undefined {
  try {
    const value = (storage ?? localStorage).getItem(LABELS_KEY);
    return value === "degrees" || value === "solfege" || value === "letters" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The mode a page starts in: the saved one, else the one `languageDefault` (the page language's `defaultNoteLabels`) names. */
export const startLabelMode = (languageDefault: string, storage?: Pick<Storage, "getItem">): LabelMode =>
  savedLabelMode(storage) ?? labelModeOf(languageDefault);

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const SOLFEGE = ["DO", "RE", "MI", "FA", "SOL", "LA", "SI"] as const;
/** Semitones of each natural note above C, indexed like `LETTERS`. */
const LETTER_PITCH = [0, 2, 4, 5, 7, 9, 11] as const;

const octaveOf = (midi: number) => Math.floor(midi / 12) - 1;
const mod = (n: number, m: number) => ((n % m) + m) % m;

/** A letter and its accidental in semitones: `{ letter: 2, alter: -1 }` is E flat. */
interface Spelling {
  letter: number;
  alter: number;
}

/** The distance in semitones, -6 to 5, from the natural `letter` up to the pitch class `pitch`. */
const alterOf = (pitch: number, letter: number): number => mod(pitch - (LETTER_PITCH[letter] as number) + 6, 12) - 6;

/** The index of the highest natural letter below the pitch class `pitch`, which is a black key. */
const letterBelow = (pitch: number): number => LETTER_PITCH.filter((natural) => natural < pitch).length - 1;

/** How `scale` is spelled from a root written as `root`: one letter per degree, so `C D E F G A B` in C major. */
function spellScale(root: Spelling, rootPitch: number, scale: readonly number[]): Spelling[] {
  return scale.map((offset, index) => {
    const letter = (root.letter + index) % 7;
    return { letter, alter: alterOf(rootPitch + offset, letter) };
  });
}

/**
 * How a root is written: a natural note as itself, a black key as the sharp or the flat that gives the scale
 * the fewer accidentals (Db, Eb, Ab and Bb major; C# and F# minor), a tie going to the sharp.
 */
function spellRoot(rootPitch: number, scale: readonly number[]): Spelling {
  const natural = LETTER_PITCH.indexOf(rootPitch as 0);
  if (natural >= 0) return { letter: natural, alter: 0 };
  const below = letterBelow(rootPitch);
  const candidates: Spelling[] = [
    { letter: below, alter: 1 },
    { letter: (below + 1) % 7, alter: -1 },
  ];
  const cost = (root: Spelling) =>
    spellScale(root, rootPitch, scale).reduce((total, note) => total + Math.abs(note.alter), 0);
  return cost(candidates[1] as Spelling) < cost(candidates[0] as Spelling) ? (candidates[1] as Spelling) : (candidates[0] as Spelling);
}

const nameOf = ({ letter, alter }: Spelling, mode: LabelMode): string =>
  `${(mode === "solfege" ? SOLFEGE : LETTERS)[letter]}${alter > 0 ? "#".repeat(alter) : "b".repeat(-alter)}`;

/**
 * A note's name without its octave, in the labelling of `mode`, following its degree: a flat degree gets a flat
 * name and a sharp degree a sharp name (`b3` at C is `Eb`, `#1` is `C#`, `b7` at D is `C`), and a natural
 * degree is spelled the way the scale is from its root (the scale of Bb has `Bb` and `Eb`, that of F# has
 * `E#`). Degrees mode has no names, so it uses letters. A degree two accidentals from its letter, such as a
 * flat third in a minor scale, falls back to a plain sharp or flat of the root's kind.
 */
function pitchClass(midi: number, root: number, scale: readonly number[], mode: LabelMode): string {
  const rootPitch = mod(root, 12);
  const spelled = spellRoot(rootPitch, scale);
  const { accidental, step } = degreePosition(midi - root, scale);
  const base = spellScale(spelled, rootPitch, scale)[mod(step, 7)] as Spelling;
  const alter = base.alter + (accidental === "b" ? -1 : accidental === "#" ? 1 : 0);
  if (Math.abs(alter) <= 1) return nameOf({ letter: base.letter, alter }, mode);
  const pitch = mod(midi, 12);
  const natural = LETTER_PITCH.indexOf(pitch as 0);
  if (natural >= 0) return nameOf({ letter: natural, alter: 0 }, mode);
  const below = letterBelow(pitch);
  return nameOf(spelled.alter < 0 ? { letter: (below + 1) % 7, alter: -1 } : { letter: below, alter: 1 }, mode);
}

/**
 * The name of a root: `C3`, or `DO3` in solfège, spelled for the scale it is the root of (`Bb2` rather than `A#2`
 * for a major scale). A root has no degree, so degrees mode shows letters.
 */
export const rootLabel = (midi: number, mode: LabelMode, scale: readonly number[] = SCALES["major"] as readonly number[]): string =>
  `${pitchClass(midi, midi, scale, mode)}${octaveOf(midi)}`;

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
 * The name, with its octave, of the pitch `step` scale steps above `root` (0 is the root, 7 the root an octave up, -3 the fifth
 * below), spelled as `rootLabel` and `eventLabel` spell it: `E3`, or `MI3` in solfège. Degrees mode has no names: `undefined`.
 */
export function stepName(step: number, root: number, scale: readonly number[], mode: LabelMode): string | undefined {
  if (mode === "degrees") return undefined;
  const midi = root + (scale[mod(step, 7)] as number) + 12 * Math.floor(step / 7);
  return `${pitchClass(midi, root, scale, mode)}${octaveOf(midi)}`;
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
  const names = pitches.map((midi) => (mode === "degrees" ? degreeLabel(midi - root, scale) : pitchClass(midi, root, scale, mode)));
  return names.join("→");
}
