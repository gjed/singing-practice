import type { SettingsLayer } from "@singing-practice/engine";

/*
 * The two layers of the resolution order that come from the browser rather than from the panel: the URL
 * parameters and the singer's saved range. Both hand the engine plain text by key; the engine decides what
 * is a valid value and ignores the rest, and nothing here evaluates anything.
 */

/** The `localStorage` key of the saved range: JSON like `{"start":"A2","end":"E4"}`. The UI that sets it is separate. */
export const SAVED_RANGE_KEY = "singing-practice.range";

/**
 * The URL layer from a query string, `?tempo=90&start=A2&scale=minor`. The first value of a key wins. A `+` in a
 * query string means a space, so `step=+2` arrives as ` 2`; the sign is put back for that one setting, and
 * `step=%2B2` works as written.
 */
export function urlLayer(search: string): SettingsLayer {
  const layer = new Map<string, string>();
  for (const [key, value] of new URLSearchParams(search)) {
    if (layer.has(key)) continue;
    layer.set(key, key === "step" && value.startsWith(" ") ? `+${value.trim()}` : value);
  }
  return Object.fromEntries(layer);
}

/** The query string after the panel layer is written over `search`: other parameters stay, panel values win. */
export function searchWith(search: string, panel: SettingsLayer): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(panel)) params.set(key, value);
  return params.toString();
}

/**
 * The saved range as a layer with `start` and `end`, or an empty layer when nothing usable is stored. A storage
 * that cannot be read, or text that is not JSON, counts as nothing saved; the engine checks the note names.
 */
export function savedRange(storage?: Pick<Storage, "getItem">): SettingsLayer {
  try {
    const raw = (storage ?? localStorage).getItem(SAVED_RANGE_KEY);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    if (typeof value !== "object" || value === null) return {};
    const range: Record<string, string> = {};
    for (const key of ["start", "end"] as const) {
      const note = (value as Record<string, unknown>)[key];
      if (typeof note === "string") range[key] = note;
    }
    return range;
  } catch {
    return {};
  }
}
