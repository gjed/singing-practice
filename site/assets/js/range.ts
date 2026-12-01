import { formatNote, parseNote } from "@singing-practice/engine";
import { SAVED_RANGE_KEY } from "./layers";

/*
 * My range: the singer's lowest and highest comfortable note, kept on the device under the key the player's
 * saved-range layer reads (layers.ts). No DOM here, so the library page can reuse it for a "Fits my range"
 * facet: `loadRange` is the one place that says whether a stored range is usable.
 */

/** Fired on `document` after this page saves or forgets the range, so the sidebar's range card follows (nav.ts). A change in another tab arrives as a `storage` event. */
export const RANGE_CHANGED = "singing-practice:range";
const announce = (): void => {
  if (typeof document !== "undefined") document.dispatchEvent(new Event(RANGE_CHANGED));
};

/** A usable range: note names in the stored form (sharps only) and their MIDI numbers, `low` not above `high`. */
export interface MyRange {
  start: string;
  end: string;
  low: number;
  high: number;
}

export type RangeError = "invalid-start" | "invalid-end" | "start-above-end";

export type RangeCheck = { ok: true; range: MyRange } | { ok: false; error: RangeError };

/** `c3` is meant as `C3` and a phone's `BB2` as `Bb2`; the engine reads note names exactly. */
const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

/** The lowest and highest MIDI notes `parseNote` accepts (`C-1` and `G9`): the bounds of any note a range holds. */
export const NOTE_MIN = 0;
export const NOTE_MAX = 127;

/** The MIDI note of typed text such as ` bb2 `, or `undefined` when it is no note name. */
export const parseNoteText = (text: string): number | undefined => parseNote(capitalised(text.trim()));

/** Checks a pair of note names with the engine's `parseNote`. Equal notes are allowed; a low above the high is not. */
export function checkRange(start: string, end: string): RangeCheck {
  const low = parseNoteText(start);
  if (low === undefined) return { ok: false, error: "invalid-start" };
  const high = parseNoteText(end);
  if (high === undefined) return { ok: false, error: "invalid-end" };
  if (low > high) return { ok: false, error: "start-above-end" };
  return { ok: true, range: { start: formatNote(low), end: formatNote(high), low, high } };
}

/**
 * The stored range, or `undefined` when nothing usable is stored: no entry, text that is not JSON, a note that
 * does not parse, a low above the high, or a storage that cannot be read.
 */
export function loadRange(storage?: Pick<Storage, "getItem">): MyRange | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(SAVED_RANGE_KEY);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    if (typeof value !== "object" || value === null) return undefined;
    const { start, end } = value as Record<string, unknown>;
    if (typeof start !== "string" || typeof end !== "string") return undefined;
    const check = checkRange(start, end);
    return check.ok ? check.range : undefined;
  } catch {
    return undefined;
  }
}

/** Saves a range as `{"start":"A2","end":"E4"}`. Returns the check; nothing is written unless it passed and the storage took it. */
export function saveRange(
  start: string,
  end: string,
  storage?: Pick<Storage, "setItem">,
): RangeCheck | { ok: false; error: "storage" } {
  const check = checkRange(start, end);
  if (!check.ok) return check;
  try {
    (storage ?? localStorage).setItem(SAVED_RANGE_KEY, JSON.stringify({ start: check.range.start, end: check.range.end }));
  } catch {
    return { ok: false, error: "storage" };
  }
  announce();
  return check;
}

/** Forgets the saved range, so every exercise uses its own start and end again. False when the storage refused. */
export function clearRange(storage?: Pick<Storage, "removeItem">): boolean {
  try {
    (storage ?? localStorage).removeItem(SAVED_RANGE_KEY);
    announce();
    return true;
  } catch {
    return false;
  }
}
