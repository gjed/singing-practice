/*
 * A one-line way for a writer of a synced store (favourites, routines, saved exercises, the plan, check-ins) to say "something I keep
 * changed", so the sync (sync.ts) looks soon after the page's own write instead of at the next visit. It is a hint and nothing more:
 * the sync finds what changed by comparing the stores with what it last synced, so a write that does not announce itself is still
 * synced, at the next load, when the tab is shown again or when another tab's write arrives. No imports, so any writer can use it.
 */

/** Fired on `document` after a store that syncs was written on this page. */
export const CHANGED = "singing-practice:changed";

export const announceChange = (): void => {
  if (typeof document !== "undefined") document.dispatchEvent(new Event(CHANGED));
};
