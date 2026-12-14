import { formatNote } from "@singing-practice/engine";
import type { Exercise, SettingsLayer } from "@singing-practice/engine";
import type { CheckinRecord } from "./checkin";
import { planRange } from "./layers";
import type { QueueItem } from "./queue";
import { NOTE_MAX, NOTE_MIN } from "./range";
import { planPlayed, schedule } from "./schedule";
import type { Planned, Schedule, ScheduledItem, SitePlan } from "./schedule";

/*
 * A session of a plan as the player's queue (queue.ts), with no DOM. The scheduler (schedule.ts) says which items are next
 * and the offsets the level adds to each exercise: `progress.end` semitones on the end note and `progress.tempo` bpm on the
 * tempo, already times the level. It does not know the range, because a plan item never sets `start`, `end` or `voice`: a plan
 * runs in the singer's saved range (layers.ts `savedRange`, the layer the player reads), and only the offsets move it.
 *
 * So the offsets are applied here, on what the exercise plays with when only the saved range and the item's own settings are
 * set (what the player runs, `planRange`): `end` is that run's end plus the offset, `tempo` is that run's tempo plus the offset, each written into the settings of
 * the queue item as text, the item layer of the resolution order. The start is never written, so it stays the saved one,
 * and an item with no offset on a setting leaves that setting to the layers as they are. A saved range too narrow for the
 * exercise leaves the `end` unwritten, so the exercise keeps playing in its own range and the page says why. With no saved range the base is the
 * exercise's own `{defaults}` range, which is what an exercise page plays in too. The URL and the panel still win over the
 * item, as in a routine, so a singer who changes a setting during the session changes it for the rest of it.
 */

const TEMPO_MIN = 20;
const TEMPO_MAX = 300;

const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * The queue items of the scheduler's `items`. An exercise gets its own settings and, where the level moves them, an `end` and
 * a `tempo`, resolved against `saved`, the singer's saved range as a layer. An exercise that is not in `exercises` passes
 * through as it is: the player leaves out one it cannot play.
 */
export function planItems(items: readonly ScheduledItem[], exercises: ReadonlyMap<string, Exercise>, saved: SettingsLayer): QueueItem[] {
  return items.map((item): QueueItem => {
    if (item.kind === "pause") return { kind: "pause", seconds: item.seconds };
    const settings: Record<string, string> = { ...item.settings };
    const exercise = exercises.get(item.id);
    if (exercise !== undefined && (item.offsets.end !== 0 || item.offsets.tempo !== 0)) {
      // What the player would run with these layers: when the saved range is too narrow for the exercise it is dropped (layers.ts
      // `planRange`) and the exercise plays in its own range with a notice. The climb is not written then, because an `end` in
      // the item layer would take the place of the saved range and hide that notice; the tempo still moves.
      const { settings: base, notice } = planRange(exercise, { saved, item: settings });
      if (item.offsets.end !== 0 && notice?.kind !== "saved") settings["end"] = formatNote(within(base.end + item.offsets.end, NOTE_MIN, NOTE_MAX));
      if (item.offsets.tempo !== 0) settings["tempo"] = String(within(base.tempo + item.offsets.tempo, TEMPO_MIN, TEMPO_MAX));
    }
    return { kind: "exercise", id: item.id, settings };
  });
}

/** What the player plays for a plan: the queue, and what the check-in at the end says was played. */
export interface PlanSession {
  schedule: Schedule;
  /** `plan/<instance id>`: the value of `played` that the scheduler counts for the instance. */
  played: string;
  items: QueueItem[];
}

/**
 * The next session of planned instance `planned` of `plan` as of `now`, in the singer's saved range. It is the next one, whether or not it is for
 * today: the page decides whether to offer it. A plan that is finished has no items.
 */
export function planSession(
  plan: SitePlan,
  planned: Planned,
  checkins: readonly CheckinRecord[],
  now: Date,
  exercises: ReadonlyMap<string, Exercise>,
  saved: SettingsLayer,
): PlanSession {
  const next = schedule(plan, planned, checkins, now);
  return { schedule: next, played: planPlayed(planned.id), items: planItems(next.items, exercises, saved) };
}
