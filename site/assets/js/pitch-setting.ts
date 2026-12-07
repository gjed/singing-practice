import { KEYS } from "./store-keys";

/*
 * Whether the singer wants the player to check their pitch by microphone, with no DOM: one boolean in localStorage under
 * KEYS.pitchCheck, `true` or `false`, off when nothing usable is stored. It is the singer's wish, not the browser's
 * permission: the browser owns that, and asks for it only when the singer presses Start the microphone in the player
 * (pitch-panel.ts), never because this says `true`. The Settings page and the player's switch both read and write it, and the
 * backup carries it (storage.ts).
 *
 * `isCheckWanted` is the validator of the store. A restore drops a value that is not a boolean, whatever it is, and restores the
 * rest of the file: the choice is one switch, and losing it costs one click, where refusing the file would cost the singer
 * their backup.
 */

/** Whether `value` is something `saveCheckWanted` writes. */
export const isCheckWanted = (value: unknown): value is boolean => typeof value === "boolean";

/** The part of `localStorage` used here, so a test can hand over its own. */
export interface Keeper {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The stored choice; `false` when nothing usable is stored or the browser will not give localStorage. */
export function loadCheckWanted(storage?: Pick<Keeper, "getItem">): boolean {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.pitchCheck);
    if (raw === null) return false;
    const value: unknown = JSON.parse(raw);
    return isCheckWanted(value) && value;
  } catch {
    return false;
  }
}

/** Keeps the choice, and says whether the browser took it: when it did not, the choice lasts until the page is left. */
export function saveCheckWanted(wanted: boolean, storage?: Pick<Keeper, "setItem">): boolean {
  try {
    (storage ?? localStorage).setItem(KEYS.pitchCheck, JSON.stringify(wanted));
    return true;
  } catch {
    return false;
  }
}
