import { KEYS } from "./store-keys";

/*
 * The exercises a singer saved from the editor, and how to read them back. Saving and the backup are in storage.ts; this
 * module is only the reader, with nothing but the key list as an import, so the library page can list them without the
 * engine's parser that storage.ts pulls in.
 */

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

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What an id of a saved exercise looks like. */
const MY_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Whether `text` still parses is not checked here: a later parser can reject text it once took, and one such entry
// must not make the list unreadable, since saving over an unreadable list would lose the others. The editor shows the
// parser's errors when it opens an entry; `saveMyExercise` parses what it saves.
const isMyExercise = (value: unknown): value is MyExercise => {
  if (!isObject(value) || Object.keys(value).length !== 4) return false;
  const { id, text, title, savedAt } = value;
  return (
    typeof id === "string" &&
    MY_ID.test(id) &&
    typeof text === "string" &&
    text.length <= MAX_TEXT &&
    typeof title === "string" &&
    typeof savedAt === "string" &&
    Number.isFinite(Date.parse(savedAt))
  );
};

/** Whether `value` is a list this store can hold: saved exercises with an id each. */
export const isMyExercises = (value: unknown): boolean =>
  Array.isArray(value) && value.every(isMyExercise) && new Set(value.map((entry: MyExercise) => entry.id)).size === value.length;

/** The exercises saved from the editor, oldest first; none when nothing usable is stored or the storage cannot be read. */
export function loadMyExercises(storage?: Pick<Storage, "getItem">): MyExercise[] {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.myExercises);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    return isMyExercises(value) ? (value as MyExercise[]) : [];
  } catch {
    return [];
  }
}

/** The link that opens a saved exercise in the editor, relative to the editor's address: `?mine=<id>`. */
export const mineQuery = (id: string): string => `?mine=${encodeURIComponent(id)}`;

/** The saved exercise `?mine=` names, or `undefined` when there is none, it is not an id, or nothing saved has that id. */
export function myExerciseOf(search: string, saved: readonly MyExercise[]): MyExercise | undefined {
  const id = new URLSearchParams(search).get("mine");
  return id !== null && MY_ID.test(id) ? saved.find((entry) => entry.id === id) : undefined;
}

/** Newest save first, for listing. */
export const newestFirst = (saved: readonly MyExercise[]): MyExercise[] =>
  [...saved].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
