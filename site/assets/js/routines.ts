import { announceChange } from "./changed";
import { KEYS } from "./store-keys";
import { LIBRARY_ID } from "./submit";

/*
 * User routines: the lists of exercises a singer builds, kept on the device. A routine has an id, a title and items, and an
 * item is what a library collection's item is (`SiteCollectionItem` in cli/build-data.ts, without its derived seconds): an
 * exercise id with the settings it plays with, as text by key, or a pause with its whole seconds. So the session queue
 * plays a user routine and a library one the same way (queue.ts). The settings are only those the singer set away from the
 * exercise's own defaults; none are stored for an exercise left as it is.
 *
 * No DOM here, and nothing that pulls in the engine, so the library, the routine page and the player can all import it.
 * Every change is a function from the list to the list: create, rename, add an item or a pause, move, remove, delete. A
 * change that would pass a bound (routines, items, title length, pause length) is refused with a reason and the list is as it
 * was, never trimmed. `updateRoutines` runs a change against what the device holds and refuses to overwrite what is stored
 * but cannot be read.
 *
 * An exercise id is never dropped for being unknown: the library may lose an exercise and get it back, so a routine keeps
 * the item and the queue skips it (`queue.ts`). Only removing the item deletes it.
 */

/** The most routines a device holds. A singer has a handful; the bounds only keep a restored file from storing without end. */
export const MAX_ROUTINES = 50;
/** The most items, pauses included, in one routine. */
export const MAX_ITEMS = 100;
/** The longest title, in characters. */
export const MAX_TITLE = 80;
/** The longest pause, in seconds. */
export const MAX_PAUSE = 600;

const MAX_SETTINGS = 24;
const MAX_SETTING_TEXT = 64;

/** What an id of a routine looks like: lowercase words, so a check-in can name the routine as what was played (checkin.ts). */
const ROUTINE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A settings key: a setting name or the name of an exercise's `{param}`. */
const SETTING_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

export type RoutineItem =
  | {
      kind: "exercise";
      id: string;
      /** Only what the singer set away from the exercise's defaults, as text by key: `{ tempo: "90" }`. Left out for none. */
      settings?: Record<string, string>;
    }
  | { kind: "pause"; seconds: number };

export interface UserRoutine {
  id: string;
  title: string;
  items: RoutineItem[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isSettings = (value: unknown): value is Record<string, string> =>
  isObject(value) &&
  Object.keys(value).length <= MAX_SETTINGS &&
  Object.entries(value).every(([key, text]) => SETTING_KEY.test(key) && typeof text === "string" && text.length <= MAX_SETTING_TEXT);

/** Whether `value` is an item a routine can hold. */
export function isRoutineItem(value: unknown): value is RoutineItem {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  if (value["kind"] === "pause") {
    const { seconds } = value;
    return keys.length === 2 && typeof seconds === "number" && Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_PAUSE;
  }
  if (value["kind"] !== "exercise") return false;
  const { id, settings } = value;
  return (
    keys.every((key) => key === "kind" || key === "id" || key === "settings") &&
    typeof id === "string" &&
    LIBRARY_ID.test(id) &&
    (!Object.hasOwn(value, "settings") || isSettings(settings))
  );
}

/** A title as the store holds it: not blank, no longer than MAX_TITLE. */
const isTitle = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= MAX_TITLE;

const isRoutine = (value: unknown): value is UserRoutine => {
  if (!isObject(value) || Object.keys(value).length !== 3) return false;
  const { id, title, items } = value;
  return typeof id === "string" && id.length <= 64 && ROUTINE_ID.test(id) && isTitle(title) && Array.isArray(items) && items.length <= MAX_ITEMS && items.every(isRoutineItem);
};

/** Whether `value` is a list this store can hold: routines within the bounds, each id once. */
export const isRoutines = (value: unknown): value is UserRoutine[] =>
  Array.isArray(value) && value.length <= MAX_ROUTINES && value.every(isRoutine) && new Set(value.map((routine: UserRoutine) => routine.id)).size === value.length;

type Reader = Pick<Storage, "getItem">;
type Keeper = Reader & Pick<Storage, "setItem">;

/** The routines, in the order they were made; none when nothing usable is stored or the storage cannot be read. */
export function loadRoutines(storage?: Reader): UserRoutine[] {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.routines);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    return isRoutines(value) ? value : [];
  } catch {
    return [];
  }
}

/** Why a change was refused. `storage`: what is stored cannot be read or written. */
export type RoutineError = "storage" | "title" | "too-many-routines" | "too-many-items" | "missing" | "invalid" | "stale";

/** The list after a change, and the routine it was about (none for a delete); or why it was refused. */
export type Change = { ok: true; routines: UserRoutine[]; routine?: UserRoutine } | { ok: false; error: RoutineError };

const withRoutine = (routines: readonly UserRoutine[], id: string, edit: (routine: UserRoutine) => Change | UserRoutine): Change => {
  const at = routines.findIndex((routine) => routine.id === id);
  const routine = routines[at];
  if (!routine) return { ok: false, error: "missing" };
  const edited = edit(routine);
  if ("ok" in edited) return edited;
  return { ok: true, routines: routines.map((other, index) => (index === at ? edited : other)), routine: edited };
};

/** A new routine at the end of the list, with no items. The title is trimmed. */
export function createRoutine(routines: readonly UserRoutine[], title: string, id: string): Change {
  const trimmed = title.trim();
  if (!isTitle(trimmed)) return { ok: false, error: "title" };
  if (routines.length >= MAX_ROUTINES) return { ok: false, error: "too-many-routines" };
  if (id.length > 64 || !ROUTINE_ID.test(id) || routines.some((routine) => routine.id === id)) return { ok: false, error: "invalid" };
  const routine: UserRoutine = { id, title: trimmed, items: [] };
  return { ok: true, routines: [...routines, routine], routine };
}

export function renameRoutine(routines: readonly UserRoutine[], id: string, title: string): Change {
  const trimmed = title.trim();
  if (!isTitle(trimmed)) return { ok: false, error: "title" };
  return withRoutine(routines, id, (routine) => ({ ...routine, title: trimmed }));
}

/** An item at the end of a routine: an exercise with the settings it plays with, or a pause. */
export function addItem(routines: readonly UserRoutine[], id: string, item: RoutineItem): Change {
  if (!isRoutineItem(item)) return { ok: false, error: "invalid" };
  const stored: RoutineItem = item.kind === "exercise" && item.settings !== undefined && Object.keys(item.settings).length === 0 ? { kind: "exercise", id: item.id } : item;
  return withRoutine(routines, id, (routine) =>
    routine.items.length >= MAX_ITEMS ? { ok: false, error: "too-many-items" } : { ...routine, items: [...routine.items, stored] },
  );
}

export const addPause = (routines: readonly UserRoutine[], id: string, seconds: number): Change => addItem(routines, id, { kind: "pause", seconds });

/** Whether the item at `at` is the one a page showed, `expected`: a page left open while the routine was changed elsewhere is stale. */
const isShown = (routine: UserRoutine, at: number, expected: RoutineItem | undefined): boolean =>
  expected === undefined || JSON.stringify(routine.items[at]) === JSON.stringify(expected);

/**
 * Moves the item at `at` one place up (`by` -1) or down (1). An item at an end cannot go past it. With `expected`, the item a
 * page showed there, the move is refused as `stale` when the stored item at `at` is another one.
 */
export function moveItem(routines: readonly UserRoutine[], id: string, at: number, by: 1 | -1, expected?: RoutineItem): Change {
  return withRoutine(routines, id, (routine) => {
    const to = at + by;
    if (!Number.isInteger(at) || at < 0 || at >= routine.items.length || to < 0 || to >= routine.items.length) return { ok: false, error: "invalid" };
    if (!isShown(routine, at, expected)) return { ok: false, error: "stale" };
    const items = [...routine.items];
    [items[at], items[to]] = [items[to] as RoutineItem, items[at] as RoutineItem];
    return { ...routine, items };
  });
}

/** Removes the item at `at`; with `expected`, refused as `stale` when the stored item there is not the one a page showed. */
export function removeItem(routines: readonly UserRoutine[], id: string, at: number, expected?: RoutineItem): Change {
  return withRoutine(routines, id, (routine) => {
    if (!Number.isInteger(at) || at < 0 || at >= routine.items.length) return { ok: false, error: "invalid" };
    return isShown(routine, at, expected) ? { ...routine, items: routine.items.filter((_, index) => index !== at) } : { ok: false, error: "stale" };
  });
}

export function deleteRoutine(routines: readonly UserRoutine[], id: string): Change {
  return routines.some((routine) => routine.id === id) ? { ok: true, routines: routines.filter((routine) => routine.id !== id) } : { ok: false, error: "missing" };
}

/**
 * Runs `change` on the stored routines and stores the result. What is stored but cannot be read is never overwritten, and a
 * result this store could not hold is refused; the stored list is as it was whenever `ok` is false.
 */
export function updateRoutines(change: (routines: UserRoutine[]) => Change, storage?: Keeper): Change {
  const target = storage ?? localStorage;
  let routines: UserRoutine[];
  try {
    const raw = target.getItem(KEYS.routines);
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    if (!isRoutines(value)) return { ok: false, error: "storage" };
    routines = value;
  } catch {
    return { ok: false, error: "storage" };
  }
  const changed = change(routines);
  if (!changed.ok) return changed;
  if (!isRoutines(changed.routines)) return { ok: false, error: "invalid" };
  try {
    target.setItem(KEYS.routines, JSON.stringify(changed.routines));
  } catch {
    return { ok: false, error: "storage" };
  }
  announceChange();
  return changed;
}

/** The message for a refusal, from `t` (i18n.ts), with the bounds in it: `routineError-<error>` in the language files. */
export const routineErrorText = (error: RoutineError, translate: (key: string, values?: Record<string, number>) => string): string =>
  translate(`routineError-${error}`, { routines: MAX_ROUTINES, items: MAX_ITEMS, title: MAX_TITLE });

/** A new routine id, like the ids of saved exercises. */
export const newRoutineId = (): string => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** What a check-in (checkin.ts) records as played for a user routine: `mine/<id>`, which no library routine id can equal since those have no slash. */
export const playedOf = (id: string): string => `mine/${id}`;

/** How many items of a routine are exercises; a pause is not counted. */
export const exerciseCount = (routine: UserRoutine): number => routine.items.filter((item) => item.kind === "exercise").length;

/** The query of the address of a user routine, on its player page and on its routine page: `?mine=<id>`. */
export const routineQuery = (id: string): string => `?mine=${encodeURIComponent(id)}`;

/** The routine `?mine=` names, or `undefined` when there is none, it is not an id, or no routine has that id. */
export function routineOf(search: string, routines: readonly UserRoutine[]): UserRoutine | undefined {
  const id = new URLSearchParams(search).get("mine");
  return id !== null && ROUTINE_ID.test(id) ? routines.find((routine) => routine.id === id) : undefined;
}
