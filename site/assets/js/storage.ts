import { parse, parseNote } from "@singing-practice/engine";
import { KEYS } from "./store-keys";

export { KEYS };

/*
 * Everything the site keeps on the visitor's device, in one place: each `singing-practice.*` localStorage key, how to
 * tell whether what it holds is usable, and the backup file that carries all of it to another device.
 *
 * A store has a `name`, which is what the backup file calls it, and a `key`, which is where localStorage keeps it.
 * The file holds validated values under the names, never the keys or the stored text, so a later move of personal data
 * to IndexedDB (#115) changes this module and not the files people already have.
 *
 * A feature that keeps something new on the device adds its key to KEYS and one entry to STORES: favourites (#15)
 * and collections (#23) do that. The backup, the restore and the tests all go through STORES, so a store listed there
 * is backed up and restored without anything else changing. Each reader keeps its own parsing next to the code that
 * uses it and takes its key from store-keys.ts, which has no imports: this module pulls in the engine's parser, and the
 * readers that run on every page or in the head before first paint must not. The inline script in theme-init.html
 * cannot import anything and keeps its keys as text; storage.test.ts checks that they match.
 */

/** What a value can be checked against that only the page knows: the languages and palettes this build ships. */
export interface Context {
  languages?: readonly string[];
  palettes?: readonly string[];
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

/** The most `.vex` text the site stores or opens as one exercise. A library exercise is a few hundred bytes. */
export const MAX_TEXT = 64 * 1024;

/** An exercise saved from the editor. The library's Made by me tab lists them (#129). */
export interface MyExercise {
  id: string;
  /** The `.vex` text. */
  text: string;
  /** The title the text parsed to when it was saved. */
  title: string;
  /** When it was saved, as an ISO 8601 time. */
  savedAt: string;
}

// Whether `text` still parses is not checked here: a later parser can reject text it once took, and one such entry
// must not make the list unreadable, since saving over an unreadable list would lose the others. The editor shows the
// parser's errors when it opens an entry; `saveMyExercise` parses what it saves.
const isMyExercise = (value: unknown): value is MyExercise => {
  if (!isObject(value) || Object.keys(value).length !== 4) return false;
  const { id, text, title, savedAt } = value;
  return (
    typeof id === "string" &&
    /^[A-Za-z0-9_-]{1,64}$/.test(id) &&
    typeof text === "string" &&
    text.length <= MAX_TEXT &&
    typeof title === "string" &&
    typeof savedAt === "string" &&
    Number.isFinite(Date.parse(savedAt))
  );
};

const isMyExercises: Store["check"] = (value) =>
  Array.isArray(value) && value.every(isMyExercise) && new Set(value.map((entry: MyExercise) => entry.id)).size === value.length;

/** Every store, in the order a backup lists them. A new store is one more entry here and its key in KEYS. */
export const STORES: readonly Store[] = [
  textStore("language", KEYS.language, isLanguage),
  textStore("mode", KEYS.mode, oneOf("light", "dark", "system")),
  textStore("palette", KEYS.palette, isPalette),
  textStore("noteLabels", KEYS.noteLabels, oneOf("degrees", "solfege", "letters")),
  jsonStore("range", KEYS.range, isRange),
  jsonStore("myExercises", KEYS.myExercises, isMyExercises),
];

type Reader = Pick<Storage, "getItem">;
type Keeper = Reader & Pick<Storage, "setItem" | "removeItem">;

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

/** The exercises saved from the editor, oldest first; none when nothing usable is stored. */
export const loadMyExercises = (storage?: Reader): MyExercise[] => (readStore(myExercises, {}, storage) as MyExercise[] | undefined) ?? [];

const newId = (): string => `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export type SaveResult = { ok: true; exercise: MyExercise } | { ok: false; error: "invalid" | "too-large" | "storage" };

/**
 * Saves `.vex` text to My exercises with the title it parsed to. Text that does not parse, or is over MAX_TEXT, is not
 * saved. Saving the text of an exercise that is already saved renews its time instead of adding a copy.
 */
export function saveMyExercise(text: string, now: Date = new Date(), storage?: Keeper, id: () => string = newId): SaveResult {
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
  const same = all.find((entry) => entry.text === text);
  const exercise: MyExercise = { id: same?.id ?? id(), text, title: parsed.exercise.title, savedAt: now.toISOString() };
  const next = same ? all.map((entry) => (entry === same ? exercise : entry)) : [...all, exercise];
  try {
    (storage ?? localStorage).setItem(myExercises.key, myExercises.stringify(next));
  } catch {
    return { ok: false, error: "storage" };
  }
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

/** Every store that holds something usable, as a backup. What is not stored, or is unusable, is left out. */
export function createBackup(now: Date = new Date(), storage?: Reader): Backup {
  const data: Record<string, unknown> = {};
  for (const store of STORES) {
    const value = readStore(store, {}, storage);
    if (value !== undefined) data[store.name] = value;
  }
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

/** Reads backup text and checks all of it. Nothing is written: a file that is not good in every part is refused whole, except for a language or palette this build does not ship, which is left out. */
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
  for (const name of Object.keys(data)) {
    if (!STORES.some((store) => store.name === name)) return { ok: false, error: "unknown-key", name };
  }
  // A value that is well formed and that only this build's languages or palettes refuse has gone stale, as an unknown
  // stored one does: it is dropped and the rest is restored. A value that is malformed refuses the file.
  const kept: Record<string, unknown> = {};
  for (const store of STORES) {
    if (!Object.hasOwn(data, store.name)) continue;
    const value = data[store.name];
    if (store.check(value, context)) kept[store.name] = value;
    else if (!store.check(value, {})) return { ok: false, error: "invalid", name: store.name };
  }
  return { ok: true, data: kept };
}

/**
 * Replaces everything stored with a checked backup: a store the file holds gets its value, one it lacks is cleared.
 * If the browser refuses a write, what was stored before is put back.
 */
export function applyBackup(data: Record<string, unknown>, storage?: Keeper): Restore {
  const target = storage ?? localStorage;
  try {
    const before = STORES.map((store) => [store, target.getItem(store.key)] as const);
    try {
      for (const store of STORES) {
        if (Object.hasOwn(data, store.name)) target.setItem(store.key, store.stringify(data[store.name]));
        else target.removeItem(store.key);
      }
    } catch (error) {
      for (const [store, raw] of before) {
        try {
          if (raw === null) target.removeItem(store.key);
          else target.setItem(store.key, raw);
        } catch {
          // Nothing more can be done for this key.
        }
      }
      throw error;
    }
  } catch {
    return { ok: false, error: "storage" };
  }
  return { ok: true, data };
}

/** Checks backup text and, only when all of it is good, makes it what is stored. */
export function restoreBackup(text: string, context: Context = {}, storage?: Keeper): Restore {
  const checked = checkBackup(text, context);
  return checked.ok ? applyBackup(checked.data, storage) : checked;
}
