import { KEYS } from "./store-keys";

/*
 * Whether the suggestion to make an account (the banner of account-nudge.ts) is over on this device, with no DOM: one boolean in
 * localStorage under KEYS.accountNudge, `true` once the visitor dismissed the banner or was seen signed in, and not there before. It
 * is a choice of this device and does not sync (docs/sync.md); the backup carries it, like the microphone check (storage.ts), so a
 * restore on a device does not ask again what the singer has already answered.
 *
 * `isNudgeDismissed` is the validator of the store. A restore drops a value that is not a boolean and restores the rest of the file:
 * the cost of losing it is one more banner.
 */

/** Whether `value` is something `saveNudgeDismissed` writes. */
export const isNudgeDismissed = (value: unknown): value is boolean => typeof value === "boolean";

/** The part of `localStorage` used here, so a test can hand over its own. */
export interface Keeper {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Whether the banner is over; `false` when nothing usable is stored, and when the browser will not give localStorage. */
export function loadNudgeDismissed(storage?: Pick<Keeper, "getItem">): boolean {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.accountNudge);
    if (raw === null) return false;
    const value: unknown = JSON.parse(raw);
    return isNudgeDismissed(value) && value;
  } catch {
    return false;
  }
}

/** Keeps that the banner is over, and says whether the browser took it: when it did not, the banner is over until the page is left. */
export function saveNudgeDismissed(storage?: Pick<Keeper, "setItem">): boolean {
  try {
    (storage ?? localStorage).setItem(KEYS.accountNudge, JSON.stringify(true));
    return true;
  } catch {
    return false;
  }
}
