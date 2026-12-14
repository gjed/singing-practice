import { formatNote, parseNote } from "@singing-practice/engine";
import type { Direction, Event, Settings } from "@singing-practice/engine";
import { announceChange } from "./changed";
import { OBJECT_STORES, add, getAll, modify } from "./db";
import type { Factory } from "./db";
import { LIBRARY_ID } from "./submit";
import { KEYS } from "./store-keys";

/*
 * The check-in, with no DOM: what a session leaves behind once the singer says how it felt. A session is the queue of the
 * player page (queue.ts); the player keeps a `Sung` for each exercise item while it plays, from the events that fired, and
 * when the queue plays to its end it turns them into one record with `checkin` and stores it with `addCheckin`.
 *
 * A record holds what the plan scheduler (#114) and the range history (#115) read, and nothing else: when the session
 * ended, what was played, the rating, how long it was sung, and for each exercise that was sung the settings it was played
 * with and the lowest and highest note actually sung. The notes are the ones that sounded, not the configured range: an exercise left half way
 * has only the repetitions that were reached, and an item skipped before a note sounded is not in the record.
 *
 *   { "at": "2026-12-04T16:30:00.000Z", "played": "warm-up/siren", "rating": "comfortable", "seconds": 312,
 *     "items": [{ "id": "warm-up/siren", "tempo": 100, "start": "C3", "end": "C4", "direction": "up", "lowest": "C3", "highest": "G4" }] }
 *
 * `played` is the exercise id on an exercise page (it has a slash), the routine id on a routine page (`daily-warm-up`)
 * `mine/<id>` on a singer's own routine (routines.ts `playedOf`), `favourites` on the Favourites routine and `plan/<instance id>` for a
 * session of a planned instance of a plan (schedule.ts `planPlayed`). Notes are names the engine reads (`formatNote`), like the saved range.
 * `seconds` is how long the queue was sung, in whole seconds, and only records made since the Progress page have it: an older record is valid without it.
 */

export const RATINGS = ["easy", "comfortable", "a-bit-hard", "too-hard"] as const;
export type Rating = (typeof RATINGS)[number];

/** The ratings at which a session counts as sung without strain: what the range history takes (#115). */
export const COMFORTABLE_OR_EASIER: readonly Rating[] = ["easy", "comfortable"];

/** The longest a session can last, in seconds: a day. A record that claims more is refused. */
export const MAX_SECONDS = 24 * 60 * 60;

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
  /** What was played: an exercise id, a routine id, `mine/<id>`, `favourites` or `plan/<instance id>` for a session of a planned instance of a plan. */
  played: string;
  rating: Rating;
  /** How long the queue was sung, in whole seconds. Left out of a record made before it was kept. */
  seconds?: number;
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
 * of the queue, and `seconds` is how long it was sung when the caller knows: it is rounded, and held to MAX_SECONDS.
 */
export function checkin(played: string, rating: Rating, sung: Iterable<Sung>, at: Date, seconds?: number): CheckinRecord | undefined {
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
  if (items.length === 0) return undefined;
  const record: CheckinRecord = { at: at.toISOString(), played, rating, items };
  if (seconds !== undefined && Number.isFinite(seconds) && seconds >= 0) record.seconds = Math.min(Math.round(seconds), MAX_SECONDS);
  return record;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const hasKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const note = (value: unknown): number | undefined => (typeof value === "string" ? parseNote(value) : undefined);

/** An exercise id, a routine id (`daily-warm-up`), `mine/<id>` for a singer's own routine, `plan/<instance id>` for a session of a planned instance, or `favourites`. */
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
  const keys = ["at", "played", "rating", "items"];
  if (!isObject(value) || !hasKeys(value, Object.hasOwn(value, "seconds") ? [...keys, "seconds"] : keys)) return false;
  const { at, played, rating, items, seconds } = value;
  return (
    (!Object.hasOwn(value, "seconds") || (typeof seconds === "number" && Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SECONDS)) &&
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

/** Whether `value` is a list this store can hold: records of the shape above, oldest first. */
export const isCheckins = (value: unknown): value is CheckinRecord[] => Array.isArray(value) && value.every(isRecord);

/*
 * The history lives in IndexedDB (db.ts), one record per entry, oldest first, with no bound on how many: a record is a few
 * hundred bytes and a backup file is at most 8 MB. Before this, the list was one JSON text in localStorage under
 * KEYS.checkins, and `migrateCheckins` moves it. Nothing here throws into the page: a browser that will not open or write
 * IndexedDB reads as no history and reports a record as not kept.
 */

/** What the migration needs of localStorage: to read the old list and to remove it once it is moved. */
type Legacy = Pick<Storage, "getItem" | "removeItem">;

/**
 * Moves the list that older versions kept in localStorage into IndexedDB, and removes it only after the write succeeded. A
 * list that cannot be read is left as it is, and so is one that could not be moved. Safe to run again, and in two tabs at
 * once: the write happens in one transaction that skips the records already there, so none is added twice.
 */
export async function migrateCheckins(storage?: Legacy, idb?: Factory): Promise<void> {
  try {
    const target = storage ?? localStorage;
    const raw = target.getItem(KEYS.checkins);
    if (raw === null) return;
    const old: unknown = JSON.parse(raw);
    if (!isCheckins(old)) return;
    await modify<CheckinRecord>(
      OBJECT_STORES.checkins,
      (stored) => {
        const present = new Map<string, number>();
        for (const record of stored) {
          const text = JSON.stringify(record);
          present.set(text, (present.get(text) ?? 0) + 1);
        }
        const missing = old.filter((record) => {
          const text = JSON.stringify(record);
          const count = present.get(text) ?? 0;
          if (count > 0) present.set(text, count - 1);
          return count === 0;
        });
        return missing.length === 0 ? undefined : [...stored, ...missing];
      },
      idb,
    );
    target.removeItem(KEYS.checkins);
  } catch {
    // Left where it is: the next load tries again.
  }
}

/** The stored records, oldest first. Rejects when IndexedDB cannot be read, so a caller that must not lose the history can tell that from none. */
export async function readCheckins(storage?: Legacy, idb?: Factory): Promise<CheckinRecord[]> {
  await migrateCheckins(storage, idb);
  return (await getAll<unknown>(OBJECT_STORES.checkins, idb)).filter(isRecord);
}

/** The stored records, oldest first; none when nothing usable is stored or IndexedDB cannot be read. */
export async function loadCheckins(storage?: Legacy, idb?: Factory): Promise<CheckinRecord[]> {
  try {
    return await readCheckins(storage, idb);
  } catch {
    return [];
  }
}

/**
 * Adds `record` after the stored ones. A record that `isCheckins` refuses is not added, and a browser that will not store
 * it is not an error to the page: the result says whether it was kept.
 */
export async function addCheckin(record: CheckinRecord, storage?: Legacy, idb?: Factory): Promise<boolean> {
  if (!isRecord(record)) return false;
  await migrateCheckins(storage, idb);
  try {
    await add(OBJECT_STORES.checkins, record, idb);
    announceChange();
    return true;
  } catch {
    return false;
  }
}
