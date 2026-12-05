import { expand } from "@singing-practice/engine";
import type { Exercise, Settings, SettingsLayer, SettingsLayers } from "@singing-practice/engine";
import { knownFavourites } from "./favourites";
import { planRange } from "./layers";
import { settingText } from "./panel";
import type { RoutineItem } from "./routines";
import { beatsToSeconds, runBeats } from "./session";

/*
 * The session queue, with no DOM: what a routine page plays and how it moves through it. A page plays a list of items,
 * one for an exercise page, the items of a library collection for a routine page, and the starred exercises for the
 * Favourites routine. An item is an exercise with the settings its collection gives it, or a pause, a timed rest.
 * The player (player.ts) wires these decisions to the page, and the strip of session.ts draws the items.
 *
 * - Auto-advance goes to the next item, pauses included: a pause is a rest that plays out, with its own segment.
 * - Next and previous go to the next or previous exercise and skip pauses, so a singer who goes back never lands on a
 *   rest. At the first and the last exercise there is nowhere to go. A pause that plays can be skipped with Next.
 * - Each exercise starts with its own count-in, from its settings, so the count-in is what separates two exercises.
 * - A pause plays once whatever Loop says: Loop repeats the exercise being sung (see run.ts `afterPass`), which holds
 *   the queue on it until Next or Stop.
 * - The panel shows the settings of the exercise at the current item, or of the exercise after a pause, so the singer
 *   can get ready for it.
 */

export interface ExerciseItem {
  kind: "exercise";
  id: string;
  /** The collection's settings for this item, as text by key like any layer: `{ tempo: "90" }`. Empty for none. */
  settings: SettingsLayer;
}

export interface PauseItem {
  kind: "pause";
  /** Whole seconds, as the collection writes `20s`. */
  seconds: number;
}

export type QueueItem = ExerciseItem | PauseItem;

/** The Favourites routine: the starred exercises the library still has, in the order they were starred, with no settings of their own. */
export function favouritesQueue(starred: readonly string[], known: ReadonlySet<string>): ExerciseItem[] {
  return knownFavourites(starred, known).map((id) => ({ kind: "exercise", id, settings: {} }));
}

/**
 * A user routine (routines.ts) as a queue: its items in order, the same as a library collection's. An exercise the library no
 * longer has is skipped and stays in the routine; a pause stays where it is.
 */
export const routineQueue = (items: readonly RoutineItem[], known: ReadonlySet<string>): QueueItem[] =>
  items.flatMap((item): QueueItem[] => {
    if (item.kind === "pause") return [{ kind: "pause", seconds: item.seconds }];
    return known.has(item.id) ? [{ kind: "exercise", id: item.id, settings: item.settings ?? {} }] : [];
  });

/**
 * The settings to keep with an exercise added to a routine: the tempo, the start and the end, the direction, the step, whether it is flipped and the exercise's
 * own `{param}` values, as text, for those that `shown` (what the panel plays) holds away from `base` (what the exercise
 * plays with nothing but the saved range). Anything else the panel holds, such as the count-in or Loop, is not kept.
 */
export function settingsAway(exercise: Exercise, shown: Settings, base: Settings): SettingsLayer {
  const away: Record<string, string> = {};
  for (const key of new Set(["start", "end", "tempo", "direction", "step", "flip", ...exercise.params.map((param) => param.name)])) {
    const text = settingText(shown, key);
    if (text !== undefined && text !== settingText(base, key)) away[key] = text;
  }
  return away;
}

/** The index of the item auto-advance goes to after `index`, or `undefined` when the queue is over. */
export const following = (items: readonly QueueItem[], index: number): number | undefined => (index + 1 < items.length ? index + 1 : undefined);

/** The exercise Next (`step` 1) or Previous (`step` -1) goes to from `index`, skipping pauses; `undefined` at the ends. */
export function neighbour(items: readonly QueueItem[], index: number, step: 1 | -1): number | undefined {
  for (let at = index + step; at >= 0 && at < items.length; at += step) if (items[at]?.kind === "exercise") return at;
  return undefined;
}

/** The exercise whose settings the panel shows at `index`: its own, or the next exercise after a pause, or the last one before it. */
export function exerciseAt(items: readonly QueueItem[], index: number): number | undefined {
  if (items[index]?.kind === "exercise") return index;
  return neighbour(items, index, 1) ?? neighbour(items, index, -1);
}

/** Where `index` is among the exercises, for "exercise 2 of 5"; `undefined` for a pause, which is not counted. */
export function position(items: readonly QueueItem[], index: number): { n: number; total: number } | undefined {
  if (items[index]?.kind !== "exercise") return undefined;
  const isExercise = (item: QueueItem): boolean => item.kind === "exercise";
  return { n: items.slice(0, index + 1).filter(isExercise).length, total: items.filter(isExercise).length };
}

/**
 * The layers one item plays with. The saved range and the URL belong to the page, the item's settings to the collection,
 * and the panel layer is the singer's: it is kept across the whole queue, so a change made in one exercise holds for the
 * ones after it (a value the next exercise cannot take is ignored there by the engine, like any layer). Resolution is
 * `{defaults}`, the saved range, the item, the URL, the panel.
 */
export const itemLayers = (item: ExerciseItem, below: Pick<SettingsLayers, "saved" | "url">, panel: SettingsLayer): SettingsLayers => ({
  ...below,
  item: item.settings,
  panel,
});

/** How long a run of `exercise` takes for `layers`, count-in included, at the tempo they give. */
export function exerciseSeconds(exercise: Exercise, layers: SettingsLayers): number {
  const { settings } = planRange(exercise, layers);
  return beatsToSeconds(runBeats(expand(exercise, settings)), settings.tempo);
}

/** The seconds of every item: a pause its own, an exercise its run as the layers resolve it, 0 for an exercise that is not in `exercises`. */
export function queueSeconds(
  items: readonly QueueItem[],
  exercises: ReadonlyMap<string, Exercise>,
  below: Pick<SettingsLayers, "saved" | "url">,
  panel: SettingsLayer,
): number[] {
  return items.map((item) => {
    if (item.kind === "pause") return item.seconds;
    const exercise = exercises.get(item.id);
    return exercise ? exerciseSeconds(exercise, itemLayers(item, below, panel)) : 0;
  });
}
