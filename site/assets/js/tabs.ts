/*
 * The library's tabs, with no DOM so they can be tested. The tab is kept in the query of the address, `?tab=favourites`,
 * and the filters stay in the hash, `#focus=range`, so a link that has only a hash, as every filter link written before
 * the tabs does, opens the Exercises tab with its filters. The Exercises tab has no `tab` at all, which keeps its address
 * clean. The filters are shared by the tabs that show tiles.
 */

/** The tabs, in the order of the tab bar. */
export const TABS = ["exercises", "routines", "favourites", "mine"] as const;
export type TabId = (typeof TABS)[number];

/** The tab the address names; the Exercises tab for no `tab`, an unknown one, or the Exercises tab written out. */
export function tabOf(search: string): TabId {
  const name = new URLSearchParams(search).get("tab");
  return TABS.find((tab) => tab === name) ?? "exercises";
}

/** `search` (`""` or starting with `?`) with the tab set to `tab`, and every other parameter kept. */
export function searchWithTab(search: string, tab: TabId): string {
  const params = new URLSearchParams(search);
  if (tab === "exercises") params.delete("tab");
  else params.set("tab", tab);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** The tab an arrow key moves to from `current` (left and right wrap round), Home the first and End the last; `undefined` for any other key. */
export function tabAfter(current: TabId, key: string): TabId | undefined {
  const at = TABS.indexOf(current);
  switch (key) {
    case "ArrowRight":
      return TABS[(at + 1) % TABS.length];
    case "ArrowLeft":
      return TABS[(at - 1 + TABS.length) % TABS.length];
    case "Home":
      return TABS[0];
    case "End":
      return TABS[TABS.length - 1];
    default:
      return undefined;
  }
}
