import { announceChange } from "./changed";
import { LIBRARY_ID } from "./submit";
import { KEYS } from "./store-keys";

/*
 * Favourites: the library exercises a singer has starred, kept on the device as a list of exercise ids in the order they
 * were starred (`["range/major-arpeggio","warm-up/siren"]`). The library's Favourites tab shows them in that order.
 * No DOM here, and nothing that pulls in the engine, so the library and the player page can both import it.
 *
 * An id is never dropped for being unknown: an exercise the library no longer has is skipped when the list is shown
 * (`known`), and starred again if it comes back. Only unstarring removes an id.
 */

/** The most ids a list holds. The library has far fewer exercises; the cap only keeps a restored file from storing without bound. */
export const MAX_FAVOURITES = 1000;

/** Whether `value` is a list this store can hold: library ids, each once. */
export const isFavourites = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= MAX_FAVOURITES &&
  value.every((id) => typeof id === "string" && LIBRARY_ID.test(id)) &&
  new Set(value).size === value.length;

type Reader = Pick<Storage, "getItem">;
type Keeper = Reader & Pick<Storage, "setItem">;

/** The starred ids, oldest star first; none when nothing usable is stored or the storage cannot be read. */
export function loadFavourites(storage?: Reader): string[] {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.favourites);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    return isFavourites(value) ? value : [];
  } catch {
    return [];
  }
}

export type ToggleResult = { ok: true; ids: string[]; starred: boolean } | { ok: false };

/**
 * Stars `id`, at the end of the list, or unstars it. What is stored but cannot be read is never overwritten, and an id
 * that is no library id, or a list that is full, is refused; the list is as it was when `ok` is false.
 */
export function toggleFavourite(id: string, storage?: Keeper): ToggleResult {
  if (!LIBRARY_ID.test(id)) return { ok: false };
  const target = storage ?? localStorage;
  let ids: string[];
  try {
    const raw = target.getItem(KEYS.favourites);
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    if (!isFavourites(value)) return { ok: false };
    ids = value;
  } catch {
    return { ok: false };
  }
  const starred = !ids.includes(id);
  const next = starred ? [...ids, id] : ids.filter((other) => other !== id);
  if (!isFavourites(next)) return { ok: false };
  try {
    target.setItem(KEYS.favourites, JSON.stringify(next));
  } catch {
    return { ok: false };
  }
  announceChange();
  return { ok: true, ids: next, starred };
}

/** The starred ids that `known` (the ids of the library) still has, in starred order. */
export const knownFavourites = (ids: readonly string[], known: ReadonlySet<string>): string[] => ids.filter((id) => known.has(id));
