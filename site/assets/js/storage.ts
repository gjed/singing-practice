import { parse, parseNote } from "@singing-practice/engine";
import { announceChange } from "./changed";
import { isCheckins, readCheckins } from "./checkin";
import { OBJECT_STORES, getAll, replaceAll } from "./db";
import type { Factory } from "./db";
import { isFavourites } from "./favourites";
import { isMyExercises, loadMyExercises, MAX_TEXT } from "./my-exercises";
import type { MyExercise } from "./my-exercises";
import { isMyPlans } from "./my-plans";
import { isNudgeDismissed } from "./nudge-dismissed";
import { isCheckWanted } from "./pitch-setting";
import { isChoice, isChoiceShape, isPlannedList, isPlannedListShape, migrateChoice, migratePlan } from "./plan-choice";
import { isRoutines } from "./routines";
import { KEYS } from "./store-keys";

export { KEYS, MAX_TEXT, loadMyExercises };
export type { MyExercise };

/*
 * Everything the site keeps on the visitor's device, in one place: each `singing-practice.*` localStorage key, how to
 * tell whether what it holds is usable, and the backup file that carries all of it to another device.
 *
 * A store has a `name`, which is what the backup file calls it, and a `key`, which is where localStorage keeps it.
 * The file holds validated values under the names, never the keys or the stored text, so the place a store is kept
 * can change without changing the files people already have.
 *
 * One store is not in STORES: the check-ins. They are too many for localStorage and live in the site's IndexedDB
 * database (db.ts), one record each; `KEYS.checkins` is only the place older versions kept them, which `loadCheckins`
 * moves (checkin.ts) and a restore clears. The backup carries them under the name `checkins` like the others, as one list,
 * so files made before the move restore unchanged. The takes and backing tracks of Phase 7 will be more object stores of
 * that database.
 *
 * A feature that keeps something small and new on the device adds its key to KEYS and one entry to STORES: favourites (#15)
 * and user routines (#161) did that. The backup, the restore and the tests all go through STORES, so a store listed there
 * is backed up and restored without anything else changing. Each reader keeps its own parsing next to the code that
 * uses it and takes its key from store-keys.ts, which has no imports: this module pulls in the engine's parser, and the
 * readers that run on every page or in the head before first paint must not. The inline script in theme-init.html
 * cannot import anything and keeps its keys as text; storage.test.ts checks that they match.
 */

/** What a value can be checked against that only the page knows: the languages and palettes this build ships, and the ids of the library's plans. */
export interface Context {
  languages?: readonly string[];
  palettes?: readonly string[];
  plans?: readonly string[];
}

export interface Store {
  /** The name in the backup file. Stable: it is never changed to follow a key. */
  readonly name: string;
  /** The localStorage key. */
  readonly key: string;
  /** The value that the stored text holds, as the backup file carries it. Throws on text that is not valid. */
  parse(raw: string): unknown;
  /** Whether `value` is one this store can hold. */
  check(value: unknown, context: Context): boolean;
  /**
   * Whether `value` is at least well formed. A restore refuses a file whose value is not, and drops one that is well formed but
   * that `check` refuses for what it names (a plan the library no longer has, a day that is not on the calendar). Left out, a
   * value is well formed when `check` passes it with no context.
   */
  shape?(value: unknown): boolean;
  /** The text to store for a value that `check` passed. */
  stringify(value: unknown): string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const textStore = (name: string, key: string, check: Store["check"]): Store => ({
  name,
  key,
  parse: (raw) => raw,
  check,
  stringify: (value) => String(value),
});

const jsonStore = (name: string, key: string, check: Store["check"]): Store => ({
  name,
  key,
  parse: (raw) => JSON.parse(raw) as unknown,
  check,
  stringify: (value) => JSON.stringify(value),
});

const withShape = (store: Store, shape: NonNullable<Store["shape"]>): Store => ({ ...store, shape });

const oneOf = (...values: string[]): Store["check"] => (value) => typeof value === "string" && values.includes(value);

/** A language code such as `en` or `pt-br`, and one of the build's languages when the page says which. */
const isLanguage: Store["check"] = (value, { languages }) =>
  typeof value === "string" && (languages ? languages.includes(value) : /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(value));

const isPalette: Store["check"] = (value, { palettes }) =>
  typeof value === "string" && (palettes ? palettes.includes(value) : /^[a-z0-9][a-z0-9-]*$/.test(value));

/** `{"start":"A2","end":"E4"}`: two note names the engine reads, the lower first. */
const isRange: Store["check"] = (value) => {
  if (!isObject(value) || Object.keys(value).length !== 2) return false;
  const { start, end } = value;
  if (typeof start !== "string" || typeof end !== "string") return false;
  const low = parseNote(start);
  const high = parseNote(end);
  return low !== undefined && high !== undefined && low <= high;
};

/** Every store, in the order a backup lists them. A new store is one more entry here and its key in KEYS. */
export const STORES: readonly Store[] = [
  textStore("language", KEYS.language, isLanguage),
  textStore("mode", KEYS.mode, oneOf("light", "dark", "system")),
  textStore("palette", KEYS.palette, isPalette),
  textStore("noteLabels", KEYS.noteLabels, oneOf("degrees", "solfege", "letters")),
  jsonStore("range", KEYS.range, isRange),
  jsonStore("myExercises", KEYS.myExercises, isMyExercises),
  jsonStore("favourites", KEYS.favourites, isFavourites),
  jsonStore("routines", KEYS.routines, isRoutines),
  // The planned instances, one list. An older backup has the single `plan` of older versions instead (LEGACY_PLAN).
  withShape(
    jsonStore("planned", KEYS.planned, (value) => isPlannedList(value)),
    isPlannedListShape,
  ),
  // The plans the singer wrote, one list: a list with a plan that is not valid is refused like one with a saved exercise that is not, so a restore never overwrites what is stored with part of a file.
  jsonStore("myPlans", KEYS.myPlans, isMyPlans),
  // One switch: a value that is not a boolean is dropped from a backup, never a reason to refuse the file.
  withShape(jsonStore("pitchCheck", KEYS.pitchCheck, isCheckWanted), () => true),
  // Whether the suggestion of an account is over on this device (nudge-dismissed.ts): backed up, never synced.
  withShape(jsonStore("accountNudge", KEYS.accountNudge, isNudgeDismissed), () => true),
];

type Reader = Pick<Storage, "getItem">;
type Keeper = Reader & Pick<Storage, "setItem" | "removeItem">;

/**
 * The name a backup made before the planned instances gives the single plan of those versions. It is read and never written: a
 * restore turns it into one instance, as the first load after the update does for the stored choice (plan-choice.ts).
 */
const LEGACY_PLAN = "plan";

/** The name of the check-ins in a backup. They are kept in IndexedDB, not listed in STORES. */
const CHECKINS = "checkins";

/** The usable value a store holds, or `undefined` when nothing usable is stored or the storage cannot be read. */
export function readStore(store: Store, context: Context = {}, storage?: Reader): unknown {
  try {
    const raw = (storage ?? localStorage).getItem(store.key);
    if (raw === null) return undefined;
    const value = store.parse(raw);
    return store.check(value, context) ? value : undefined;
  } catch {
    return undefined;
  }
}

// ---- my exercises -----------------------------------------------------------------------------------------

const myExercises = STORES.find((store) => store.name === "myExercises") as Store;

const newId = (): string => `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export type SaveResult = { ok: true; exercise: MyExercise } | { ok: false; error: "invalid" | "too-large" | "storage" };

/**
 * Saves `.vex` text to My exercises with the title it parsed to. Text that does not parse, or is over MAX_TEXT, is not
 * saved. Saving the text of an exercise that is already saved renews its time instead of adding a copy. With `replaceId`,
 * the entry of that id takes the new text and title and keeps its id and its place in the list, so editing a saved exercise
 * does not add another; an id that is no longer stored saves as a new entry.
 */
export function saveMyExercise(text: string, now: Date = new Date(), storage?: Keeper, id: () => string = newId, replaceId?: string): SaveResult {
  if (text.length > MAX_TEXT) return { ok: false, error: "too-large" };
  const parsed = parse(text);
  if (!parsed.ok) return { ok: false, error: "invalid" };
  // What is stored but cannot be read is never overwritten.
  let stored: string | null;
  try {
    stored = (storage ?? localStorage).getItem(myExercises.key);
  } catch {
    return { ok: false, error: "storage" };
  }
  const all = stored === null ? [] : (readStore(myExercises, {}, storage) as MyExercise[] | undefined);
  if (!all) return { ok: false, error: "storage" };
  // The same text wins over `replaceId`, so no two entries ever hold the same text.
  const same = all.find((entry) => entry.text === text) ?? all.find((entry) => entry.id === replaceId);
  const exercise: MyExercise = { id: same?.id ?? id(), text, title: parsed.exercise.title, savedAt: now.toISOString() };
  const next = same ? all.map((entry) => (entry === same ? exercise : entry)) : [...all, exercise];
  try {
    (storage ?? localStorage).setItem(myExercises.key, myExercises.stringify(next));
  } catch {
    return { ok: false, error: "storage" };
  }
  announceChange();
  return { ok: true, exercise };
}

// ---- back up and restore ----------------------------------------------------------------------------------

export const BACKUP_FORMAT = "singing-practice-backup";
export const BACKUP_VERSION = 1;

/** The backup file: what it is, which version of the format, when it was made, and each stored value under its store's name. */
export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  data: Record<string, unknown>;
}

/**
 * The check-ins for a backup. When IndexedDB cannot be read, the list an older version left in localStorage and that could not
 * be moved is what there is; with none, the backup is refused (the promise rejects) rather than made without a history it
 * could not read. A browser with no IndexedDB at all has no history to lose.
 */
async function historyOf(storage?: Reader & Pick<Storage, "removeItem">, idb?: Factory): Promise<unknown[]> {
  try {
    return await readCheckins(storage, idb);
  } catch (error) {
    try {
      const raw = (storage ?? localStorage).getItem(KEYS.checkins);
      const legacy: unknown = raw === null ? undefined : JSON.parse(raw);
      if (isCheckins(legacy) && legacy.length > 0) return legacy;
    } catch {
      // Nothing usable there.
    }
    if (idb === undefined && typeof indexedDB === "undefined") return [];
    throw error;
  }
}

/**
 * Every store that holds something usable, as a backup. What is not stored, or is unusable, is left out. Rejects when the
 * check-in history exists but cannot be read.
 */
export async function createBackup(now: Date = new Date(), storage?: Keeper, idb?: Factory): Promise<Backup> {
  // A plan of older versions that no page has moved yet is in the backup as the instance it becomes.
  migratePlan(storage);
  const data: Record<string, unknown> = {};
  for (const store of STORES) {
    const value = readStore(store, {}, storage);
    if (value !== undefined) data[store.name] = value;
  }
  const checkins = await historyOf(storage, idb);
  if (checkins.length > 0) data[CHECKINS] = checkins;
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

export type RestoreError =
  /** Not JSON, or not an object with a `data` object. */
  | "malformed"
  /** JSON, but not a backup of this site. */
  | "format"
  /** Made by a newer version of the site than this one reads. */
  | "newer"
  /** A name no store has. `name` says which. */
  | "unknown-key"
  /** A value its store refuses. `name` says which. */
  | "invalid"
  /** The browser would not take the values; what was stored is as it was. */
  | "storage";

export type Restore = { ok: true; data: Record<string, unknown> } | { ok: false; error: RestoreError; name?: string };

/** Reads backup text and checks all of it. Nothing is written: a file that is not good in every part is refused whole, except for a language, a palette or the single plan of older versions this build does not ship, or an instance start that is not a day, which is left out. A file of older versions with its one `plan` restores as one planned instance. */
export function checkBackup(text: string, context: Context = {}): Restore {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, error: "malformed" };
  }
  if (!isObject(file)) return { ok: false, error: "malformed" };
  if (file["format"] !== BACKUP_FORMAT) return { ok: false, error: "format" };
  const version = file["version"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return { ok: false, error: "malformed" };
  if (version > BACKUP_VERSION) return { ok: false, error: "newer" };
  const data = file["data"];
  if (!isObject(data) || typeof file["exportedAt"] !== "string") return { ok: false, error: "malformed" };
  const checks: Pick<Store, "name" | "check" | "shape">[] = [
    ...STORES,
    { name: CHECKINS, check: isCheckins },
    { name: LEGACY_PLAN, check: (value, { plans }) => isChoice(value, plans), shape: isChoiceShape },
  ];
  for (const name of Object.keys(data)) {
    if (!checks.some((store) => store.name === name)) return { ok: false, error: "unknown-key", name };
  }
  // A value that is well formed and that only this build's languages, palettes or plans refuse has gone stale, as an unknown
  // stored one does: it is dropped and the rest is restored. A value that is malformed refuses the file.
  const kept: Record<string, unknown> = {};
  for (const store of checks) {
    if (!Object.hasOwn(data, store.name)) continue;
    const value = data[store.name];
    if (store.check(value, context)) kept[store.name] = value;
    else if (!(store.shape ? store.shape(value) : store.check(value, {}))) return { ok: false, error: "invalid", name: store.name };
  }
  // The single plan of older versions is the one instance it stands for; a list of instances in the same file wins over it.
  if (Object.hasOwn(kept, LEGACY_PLAN)) {
    const instance = isChoice(kept[LEGACY_PLAN]) ? migrateChoice(kept[LEGACY_PLAN]) : undefined;
    delete kept[LEGACY_PLAN];
    if (instance !== undefined && !Object.hasOwn(data, "planned")) kept["planned"] = [instance];
  }
  return { ok: true, data: kept };
}

/**
 * Replaces everything stored with a checked backup: a store the file holds gets its value, one it lacks is cleared. The
 * check-ins are replaced in IndexedDB and the key older versions kept them under is cleared, so they are not moved back
 * on the next load. If the browser refuses a write, what was stored before is put back, in localStorage and in IndexedDB.
 *
 * A browser whose IndexedDB cannot be read has no history to replace, so a file without check-ins still restores there; one
 * with check-ins is refused.
 */
export async function applyBackup(data: Record<string, unknown>, storage?: Keeper, idb?: Factory): Promise<Restore> {
  const target = storage ?? localStorage;
  const keys = [...STORES.map((store) => store.key), KEYS.checkins, KEYS.plan];
  let before: (readonly [string, string | null])[];
  try {
    before = keys.map((key) => [key, target.getItem(key)] as const);
  } catch {
    return { ok: false, error: "storage" };
  }
  const history = Object.hasOwn(data, CHECKINS) ? (data[CHECKINS] as unknown[]) : [];
  let kept: unknown[] | undefined;
  try {
    kept = await getAll<unknown>(OBJECT_STORES.checkins, idb);
  } catch {
    if (history.length > 0) return { ok: false, error: "storage" };
  }
  let replaced = false;
  try {
    if (kept !== undefined && (kept.length > 0 || history.length > 0)) {
      await replaceAll(OBJECT_STORES.checkins, history, idb);
      replaced = true;
    }
    for (const store of STORES) {
      if (Object.hasOwn(data, store.name)) target.setItem(store.key, store.stringify(data[store.name]));
      else target.removeItem(store.key);
    }
    target.removeItem(KEYS.checkins);
    // The single plan of older versions is replaced like the rest: left in place, it would be moved into the list on the next load.
    target.removeItem(KEYS.plan);
  } catch {
    for (const [key, raw] of before) {
      try {
        if (raw === null) target.removeItem(key);
        else target.setItem(key, raw);
      } catch {
        // Nothing more can be done for this key.
      }
    }
    if (replaced && kept !== undefined) {
      try {
        await replaceAll(OBJECT_STORES.checkins, kept, idb);
      } catch {
        // Nothing more can be done for the history.
      }
    }
    return { ok: false, error: "storage" };
  }
  announceChange();
  return { ok: true, data };
}

/** Checks backup text and, only when all of it is good, makes it what is stored. */
export async function restoreBackup(text: string, context: Context = {}, storage?: Keeper, idb?: Factory): Promise<Restore> {
  const checked = checkBackup(text, context);
  return checked.ok ? applyBackup(checked.data, storage, idb) : checked;
}
