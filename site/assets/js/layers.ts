import { VOICES, expand, formatNote, hasRepetition, parseNote, resolveSettings } from "@singing-practice/engine";
import type { Exercise, Settings, SettingsLayer, SettingsLayers } from "@singing-practice/engine";
import { KEYS } from "./store-keys";

/*
 * The two layers of the resolution order that come from the browser rather than from the panel: the URL
 * parameters and the singer's saved range. Both hand the engine plain text by key; the engine decides what
 * is a valid value and ignores the rest, and nothing here evaluates anything. A routine page adds a third from
 * its data, the settings of the collection item (queue.ts), which `planRange` takes with the others.
 */

/** The `localStorage` key of the saved range: JSON like `{"start":"A2","end":"E4"}`. The UI that sets it is separate. */
export const SAVED_RANGE_KEY = KEYS.range;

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

/**
 * The Loop toggle is a setting of the page, not of the engine (which ignores a key it does not know): a run's
 * passes are the player's business. `loop=1` is on; anything else, or no key, is off.
 */
export const LOOP_KEY = "loop";

/** Whether Loop is on in a layer, or in the URL layer under the panel's: `loopOf({ ...url, ...panel })`. */
export const loopOf = (layer: SettingsLayer): boolean => Object.hasOwn(layer, LOOP_KEY) && layer[LOOP_KEY] === "1";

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

/** The layer that decided a run's `start` and `end`: `defaults` when none of the layers above them set a range. */
export type RangeSource = "defaults" | "saved" | "item" | "url" | "panel";

/** The `start` or `end` a layer sets: its own note, or the edge of its voice preset. `undefined` when it sets none the engine reads. */
function layerNote(layer: SettingsLayer | undefined, key: "start" | "end"): number | undefined {
  if (!layer) return undefined;
  const voice = Object.hasOwn(layer, "voice") ? layer["voice"] : undefined;
  const preset = voice !== undefined && Object.hasOwn(VOICES, voice) ? VOICES[voice as keyof typeof VOICES] : undefined;
  const note = Object.hasOwn(layer, key) ? parseNote(layer[key] ?? "") : undefined;
  return note ?? (key === "start" ? preset?.lowest : preset?.highest);
}

/** Whether `layer`, over the settings below it, sets a range the engine takes: a voice, or a note, that leaves `start` at or under `end`. */
function setsRange(layer: SettingsLayer | undefined, below: Pick<Settings, "start" | "end">): boolean {
  const start = layerNote(layer, "start");
  const end = layerNote(layer, "end");
  if (start === undefined && end === undefined) return false;
  return (start ?? below.start) <= (end ?? below.end);
}

/** Which layer the range of `layers` comes from. */
export function rangeSource(exercise: Exercise, layers: SettingsLayers): RangeSource {
  const rungs = ["panel", "url", "item", "saved"] as const;
  const upTo: SettingsLayers[] = [{ saved: layers.saved, item: layers.item, url: layers.url }, { saved: layers.saved, item: layers.item }, { saved: layers.saved }, {}];
  for (const [index, name] of rungs.entries()) {
    if (setsRange(layers[name], resolveSettings(exercise, upTo[index] ?? {}))) return name;
  }
  return "defaults";
}

/**
 * The semitones from the root to the highest sung note of the exercise's pattern, which is the least `end - start`
 * that leaves a repetition: `expand` drops a root whose highest note would pass `end`.
 */
export function semitonesNeeded(exercise: Exercise, settings: Settings): number {
  const probe: Settings = { ...settings, start: 48, end: 127, step: 1, countIn: 0, cue: false, direction: "up" };
  let top = 0;
  for (const event of expand(exercise, probe)) {
    if (event.kind === "click" || event.repetition > 0) continue;
    if (event.kind === "note") top = Math.max(top, event.midi - event.root);
    else if (event.kind === "glide") top = Math.max(top, ...event.midi.map((m) => m - event.root));
  }
  return top;
}

/** What the page tells the singer when the range leaves no repetition. */
export interface RangeNotice {
  /** `saved`: My range was too narrow and was not used. `set`: a Start / End from the panel or the URL, kept as set. */
  kind: "saved" | "set";
  needed: number;
  /** The semitones of the range that was too narrow. */
  available: number;
}

export interface RangePlan {
  /** The settings to run: `{defaults}` range in place of a saved one that left no repetition. */
  settings: Settings;
  notice?: RangeNotice;
}

/** Whether `note` is one the engine reads, so a range moved to it can still be sung. */
const isNote = (note: number): boolean => parseNote(formatNote(note)) === note;

/**
 * The settings a run uses and the notice the page shows. When the singer sets one end in the panel or the URL
 * and the range then leaves no repetition, the other end moves to make room: End goes up to Start plus the
 * semitones the pattern needs, or Start down from End. A typed end that leaves no room for that (past the
 * top or the bottom of the notes the engine reads) is not applied. When the range is the saved My range and
 * leaves no repetition, that layer is dropped for this exercise so its own `{defaults}` range applies; the
 * other settings stay. A range set at both ends in the panel or the URL is never replaced: it keeps no
 * repetition, and the notice says so.
 */
export function planRange(exercise: Exercise, layers: SettingsLayers): RangePlan {
  const settings = resolveSettings(exercise, layers);
  if (hasRepetition(expand(exercise, settings))) return { settings };
  const needed = semitonesNeeded(exercise, settings);
  const available = settings.end - settings.start;
  if (needed <= available) return { settings };
  const typed = { start: layerNote(layers.panel, "start") ?? layerNote(layers.url, "start"), end: layerNote(layers.panel, "end") ?? layerNote(layers.url, "end") };
  if ((typed.start === undefined) !== (typed.end === undefined)) {
    const start = typed.start ?? (typed.end ?? 0) - needed;
    const end = typed.end ?? start + needed;
    if (isNote(start) && isNote(end)) return { settings: { ...settings, start, end } };
  }
  const source = rangeSource(exercise, layers);
  if (source !== "saved") return { settings, notice: { kind: "set", needed, available } };
  const fallback = resolveSettings(exercise, { item: layers.item, url: layers.url, panel: layers.panel });
  if (!hasRepetition(expand(exercise, fallback))) return { settings, notice: { kind: "set", needed, available } };
  return { settings: fallback, notice: { kind: "saved", needed, available } };
}
