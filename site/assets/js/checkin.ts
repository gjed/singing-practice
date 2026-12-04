import { formatNote, parseNote } from "@singing-practice/engine";
import type { Direction, Event, Settings } from "@singing-practice/engine";
import { LIBRARY_ID } from "./submit";
import { KEYS } from "./store-keys";

/*
 * The check-in, with no DOM: what a session leaves behind once the singer says how it felt. A session is the queue of the
 * player page (queue.ts); the player keeps a `Sung` for each exercise item while it plays, from the events that fired, and
 * when the queue plays to its end it turns them into one record with `checkin` and stores it with `addCheckin`.
 *
 * A record holds what the plan scheduler (#114) and the range history (#115) read, and nothing else: when the session
 * ended, what was played, the rating, and for each exercise that was sung the settings it was played with and the lowest
 * and highest note actually sung. The notes are the ones that sounded, not the configured range: an exercise left half way
 * has only the repetitions that were reached, and an item skipped before a note sounded is not in the record.
 *
 *   { "at": "2026-12-04T16:30:00.000Z", "played": "warm-up/siren", "rating": "comfortable",
 *     "items": [{ "id": "warm-up/siren", "tempo": 100, "start": "C3", "end": "C4", "direction": "up", "lowest": "C3", "highest": "G4" }] }
 *
 * `played` is the exercise id on an exercise page (it has a slash), the routine id on a routine page (`daily-warm-up`)
 * `mine/<id>` on a singer's own routine (routines.ts `playedOf`) and `favourites` on the Favourites routine. Notes are names the engine reads (`formatNote`), like the saved range.
 */

export const RATINGS = ["easy", "comfortable", "a-bit-hard", "too-hard"] as const;
export type Rating = (typeof RATINGS)[number];

/** The ratings at which a session counts as sung without strain: what the range history takes (#115). */
export const COMFORTABLE_OR_EASIER: readonly Rating[] = ["easy", "comfortable"];

/**
 * The most records the store keeps. SIMPLIFIED: localStorage holds a few MB for the whole origin, and a record is a few
 * hundred bytes, so the oldest records are dropped once there are more than this. The upgrade path is the move of the
 * personal data to IndexedDB in #115, which has room for the whole history.
 */
export const MAX_CHECKINS = 500;

/** The most items one record holds: a routine of this many exercises is far longer than any session. */
export const MAX_ITEMS = 100;

export interface CheckinItem {
  /** The exercise id. */
  id: string;
  tempo: number;
  /** The range the exercise was played with, as note names. */
  start: string;
  end: string;
  direction: Direction;
  /** The lowest and the highest note that sounded, as note names. */
  lowest: string;
  highest: string;
}

export interface CheckinRecord {
  /** When the session ended, ISO 8601 in UTC. */
  at: string;
  /** What was played: an exercise id, a routine id or `favourites`. */
  played: string;
  rating: Rating;
  items: CheckinItem[];
}

/** What the player keeps of an exercise while it plays: its settings, and the MIDI notes that have sounded, if any. */
export interface Sung {
  id: string;
  settings: Pick<Settings, "tempo" | "start" | "end" | "direction">;
  lowest?: number;
  highest?: number;
}

const pick = ({ tempo, start, end, direction }: Settings): Sung["settings"] => ({ tempo, start, end, direction });

/**
 * The tally for a run of exercise `id` with `settings`. A run of an exercise that was sung before goes on from what was
 * sung: the lowest and the highest note are of every run, the settings are the latest ones.
 */
export const beginSung = (before: Sung | undefined, id: string, settings: Settings): Sung => {
  const next: Sung = { id, settings: pick(settings) };
  if (before?.lowest !== undefined) next.lowest = before.lowest;
  if (before?.highest !== undefined) next.highest = before.highest;
  return next;
};

/** The tally after `event` sounded: only a note or a glide is sung, a click or a chord is not. */
export function hear(sung: Sung, event: Event): Sung {
  if (event.kind !== "note" && event.kind !== "glide") return sung;
  const notes = typeof event.midi === "number" ? [event.midi] : event.midi;
  return { ...sung, lowest: Math.min(sung.lowest ?? Infinity, ...notes), highest: Math.max(sung.highest ?? -Infinity, ...notes) };
}

/** The tally with the tempo the panel moved to while the exercise played. */
export const withTempo = (sung: Sung, tempo: number): Sung => ({ ...sung, settings: { ...sung.settings, tempo } });

/**
 * The record of a session, or `undefined` when nothing was sung, so there is nothing to ask about. `sung` is in the order
 * of the queue.
 */
export function checkin(played: string, rating: Rating, sung: Iterable<Sung>, at: Date): CheckinRecord | undefined {
  const items: CheckinItem[] = [];
  for (const { id, settings, lowest, highest } of sung) {
    if (lowest === undefined || highest === undefined) continue;
    items.push({
      id,
      tempo: settings.tempo,
      start: formatNote(settings.start),
      end: formatNote(settings.end),
      direction: settings.direction,
      lowest: formatNote(lowest),
      highest: formatNote(highest),
    });
  }
  return items.length === 0 ? undefined : { at: at.toISOString(), played, rating, items };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const hasKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const note = (value: unknown): number | undefined => (typeof value === "string" ? parseNote(value) : undefined);

/** An exercise id, a routine id (`daily-warm-up`), `mine/<id>` for a singer's own routine, or `favourites`. */
const PLAYED = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const DIRECTIONS: readonly string[] = ["up", "down", "up-down", "down-up"];

function isItem(value: unknown): value is CheckinItem {
  if (!isObject(value) || !hasKeys(value, ["id", "tempo", "start", "end", "direction", "lowest", "highest"])) return false;
  const { id, tempo, direction } = value;
  const [start, end, lowest, highest] = [value["start"], value["end"], value["lowest"], value["highest"]].map(note);
  return (
    typeof id === "string" &&
    LIBRARY_ID.test(id) &&
    typeof tempo === "number" &&
    Number.isFinite(tempo) &&
    tempo > 0 &&
    tempo <= 1000 &&
    typeof direction === "string" &&
    DIRECTIONS.includes(direction) &&
    start !== undefined &&
    end !== undefined &&
    start <= end &&
    lowest !== undefined &&
    highest !== undefined &&
    lowest <= highest
  );
}

function isRecord(value: unknown): value is CheckinRecord {
  if (!isObject(value) || !hasKeys(value, ["at", "played", "rating", "items"])) return false;
  const { at, played, rating, items } = value;
  return (
    typeof at === "string" &&
    AT.test(at) &&
    !Number.isNaN(Date.parse(at)) &&
    typeof played === "string" &&
    PLAYED.test(played) &&
    typeof rating === "string" &&
    (RATINGS as readonly string[]).includes(rating) &&
    Array.isArray(items) &&
    items.length > 0 &&
    items.length <= MAX_ITEMS &&
    items.every(isItem)
  );
}

/** Whether `value` is a list this store can hold: records of the shape above, oldest first, at most MAX_CHECKINS. */
export const isCheckins = (value: unknown): value is CheckinRecord[] => Array.isArray(value) && value.length <= MAX_CHECKINS && value.every(isRecord);

type Reader = Pick<Storage, "getItem">;
type Keeper = Reader & Pick<Storage, "setItem">;

/** The stored records, oldest first; none when nothing usable is stored or the storage cannot be read. */
export function loadCheckins(storage?: Reader): CheckinRecord[] {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.checkins);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    return isCheckins(value) ? value : [];
  } catch {
    return [];
  }
}

/**
 * Adds `record` after the stored ones and drops the oldest beyond MAX_CHECKINS. What is stored but cannot be read is
 * never overwritten, a record that `isCheckins` refuses is not added, and a browser that will not store it is not an error to the page: the result says whether it was kept.
 */
export function addCheckin(record: CheckinRecord, storage?: Keeper): boolean {
  const target = storage ?? localStorage;
  try {
    const raw = target.getItem(KEYS.checkins);
    const stored: unknown = raw === null ? [] : JSON.parse(raw);
    // A record the store could not read back would make the whole list unreadable, so it is refused.
    if (!isCheckins(stored) || !isCheckins([record])) return false;
    target.setItem(KEYS.checkins, JSON.stringify([...stored, record].slice(-MAX_CHECKINS)));
    return true;
  } catch {
    return false;
  }
}
