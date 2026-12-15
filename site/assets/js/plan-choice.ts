import { announceChange } from "./changed";
import { canonical, canonicalSession, isContent, sessionProblemsOf } from "./plan-content";
import type { CheckinRecord } from "./checkin";
import { MAX_EDITS, MAX_EDITS_BYTES, MAX_MOVES, MAX_STEP, MAX_STEPS, parseDay, pruneAdjust, pruneMoves } from "./schedule";
import type { PlanContent, Planned, Weekday } from "./schedule";
import { KEYS } from "./store-keys";

/*
 * What the singer plans, with no DOM: the planned instances, each one library plan (a template) the singer follows, kept in
 * localStorage under KEYS.planned as one JSON list,
 * `[{"id":"range-builder","plan":"range-builder","start":"2026-12-07","days":[1,3,5,0]}]`. An instance is what the scheduler
 * reads (schedule.ts) and what sync carries, one item each (sync.ts). Several may exist at once, overlapping on the same days
 * and made from the same plan. The check-ins that count toward an instance are in IndexedDB and are not kept here: a session
 * of an instance is a check-in whose `played` is `plan/<its id>`, so stopping an instance never loses the history.
 *
 * An instance has an id of its own: lowercase words joined by hyphens, at most 64 characters, which is the API's item id and
 * stays a valid `played` for the versions that know only plan ids. A new one gets a generated id (`newPlannedId`). The one
 * migrated from the single plan of older versions has the plan's id as its own, so that the check-ins it already had, whose
 * `played` is `plan/<plan id>`, still count for it, at the same session and level, with nothing rewritten.
 *
 * Older versions kept one choice under KEYS.plan, `{"plan":"range-builder","start":"2026-12-07","days":[1,3,5,0]}`.
 * `migrateChoice` turns it into an instance and `migratePlan` does it in the storage, on the first read after the update; the
 * old key is removed once the instance is stored.
 *
 * An instance may also hold a `time` (`"19:30"`, the local time of day the singer plans to sing) and `moves` (`{"5":"2026-12-20"}`, sessions
 * moved to another day, by session number: schedule.ts). Both are left out of the record when unset, so an instance the singer never
 * gave a time or moved is the four keys it always was, which every version of the site reads. A version before them reads a record with
 * either as not usable (below), so it is written only once the singer sets one.
 *
 * It may also hold `content`, the plan the singer changed: its own copy of the weeks, the sessions a week, the session and the rules (plan-content.ts), which the
 * instance follows instead of the library's plan. It is left out until the singer changes something and again when they put it back, for the same
 * reason as `time` and `moves`: a version before it reads a record that has it as not usable. A copy is checked as a plan is
 * (`isContent`, with no library: the store never knows it) when it is stored, restored and synced.
 *
 * And `steps` (`{"5":-1}`, a level step from a session on, by session number) and `edits` (`{"5":{"items":[...],"later":true}}`, the items of a session the singer
 * changed, for it alone or with `later` from it on), which the scheduler applies (schedule.ts). Both are keyed by session number, as `moves` is, are bounded (MAX_STEPS,
 * MAX_EDITS and MAX_EDITS_BYTES) and are left out when there are none, for the same reason as the others: a version before them reads a record that has them as not usable.
 * The items of an edit are checked as the content's session is, with no library.
 *
 * `isPlannedList` is the validator of the store (storage.ts) and of the reader: a value that is not a list of this shape, or a
 * start that is not a day of the calendar, is not usable. A reader treats it as no instance, and a restore drops it without
 * refusing the rest of the backup. An instance of a plan the library no longer has is kept, and not shown.
 */

/** The weekdays as `Date.getDay` numbers them, Monday first as a week is written on the page. */
export const WEEK: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

/** The most instances a singer plans at once: the list is one value of localStorage and each instance is one item of the account. */
export const MAX_PLANNED = 20;

/** The practice days a plan starts with, by its sessions a week, spread through the week. */
const DEFAULT_DAYS: Readonly<Record<number, readonly Weekday[]>> = {
  1: [3],
  2: [2, 5],
  3: [1, 3, 5],
  4: [1, 3, 5, 0],
  5: [1, 2, 4, 5, 0],
  6: [1, 2, 3, 4, 5, 6],
  7: [1, 2, 3, 4, 5, 6, 0],
};

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The longest instance id: the API's item id. */
const MAX_ID = 64;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isWeekday = (value: unknown): value is Weekday => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6;

/** What older versions kept under KEYS.plan: one plan, the day it starts and the weekdays, with no id. */
export interface LegacyChoice {
  plan: string;
  start: string;
  days: readonly Weekday[];
}

const hasWhen = (plan: unknown, start: unknown, days: unknown): boolean =>
  typeof plan === "string" &&
  ID.test(plan) &&
  typeof start === "string" &&
  DAY.test(start) &&
  Array.isArray(days) &&
  days.length <= 7 &&
  days.every(isWeekday) &&
  new Set(days).size === days.length;

/** Whether `value` has the shape of the old single choice: a plan id, a start as `YYYY-MM-DD` and a list of different weekdays, 0 to 6. Whether the start is a real day and the plan exists is `isChoice`'s. */
export function isChoiceShape(value: unknown): value is LegacyChoice {
  return isObject(value) && Object.keys(value).length === 3 && hasWhen(value["plan"], value["start"], value["days"]);
}

/** Whether `value` is an old single choice the scheduler could read: its shape, a start that is a day of the calendar and, given `plans` (the ids of the library's), one of them. */
export const isChoice = (value: unknown, plans?: readonly string[]): value is LegacyChoice =>
  isChoiceShape(value) && parseDay(value.start) !== undefined && (plans === undefined || plans.includes(value.plan));

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A session number: 1 to 9999, written with no leading zero. */
const SESSION = /^[1-9]\d{0,3}$/;

/** Whether `value` is the `moves` of an instance: at most MAX_MOVES session numbers, each with a day written as `YYYY-MM-DD`. Whether the day is a real one is `isPlanned`'s. */
const isMovesShape = (value: unknown): value is Record<string, string> =>
  isObject(value) && Object.keys(value).length <= MAX_MOVES && Object.entries(value).every(([session, day]) => SESSION.test(session) && typeof day === "string" && DAY.test(day));

/** Whether `value` is the `steps` of an instance: at most MAX_STEPS session numbers, each with a whole number other than 0, up to MAX_STEP either way. */
const isStepsShape = (value: unknown): value is Record<string, number> =>
  isObject(value) &&
  Object.keys(value).length <= MAX_STEPS &&
  Object.entries(value).every(([session, step]) => SESSION.test(session) && typeof step === "number" && Number.isInteger(step) && step !== 0 && Math.abs(step) <= MAX_STEP);

const encoder = new TextEncoder();

/** Whether `value` is the `edits` of an instance: at most MAX_EDITS session numbers, each with items a session may have and, when set, `later` as `true`, all in at most MAX_EDITS_BYTES of JSON. */
const isEditsShape = (value: unknown): value is Record<string, unknown> =>
  isObject(value) &&
  Object.keys(value).length <= MAX_EDITS &&
  Object.entries(value).every(
    ([session, edit]) =>
      SESSION.test(session) &&
      isObject(edit) &&
      Object.keys(edit).every((key) => key === "items" || key === "later") &&
      (!("later" in edit) || edit["later"] === true) &&
      sessionProblemsOf(edit["items"]).length === 0,
  ) &&
  encoder.encode(JSON.stringify(value)).length <= MAX_EDITS_BYTES;

const OPTIONAL = ["time", "moves", "content", "steps", "edits"];

/** Whether `value` has the shape of an instance: an id, a plan id, a start as `YYYY-MM-DD` and a list of different weekdays, and the time of day, the moves, the content, the level steps and the edits when it has them. Whether the days are real ones is `isPlanned`'s. */
export function isPlannedShape(value: unknown): value is Planned {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  if (keys.length < 4 || keys.length > 9 || !keys.every((key) => ["id", "plan", "start", "days", ...OPTIONAL].includes(key))) return false;
  const { id, time, moves, content, steps, edits } = value;
  return (
    typeof id === "string" &&
    id.length <= MAX_ID &&
    ID.test(id) &&
    hasWhen(value["plan"], value["start"], value["days"]) &&
    (!("time" in value) || (typeof time === "string" && TIME.test(time))) &&
    (!("moves" in value) || isMovesShape(moves)) &&
    (!("content" in value) || isContent(content)) &&
    (!("steps" in value) || isStepsShape(steps)) &&
    (!("edits" in value) || isEditsShape(edits))
  );
}

/** Whether `value` is an instance the scheduler can read: its shape, and a start and moved days that are days of the calendar. */
export const isPlanned = (value: unknown): value is Planned =>
  isPlannedShape(value) && parseDay(value.start) !== undefined && Object.values(value.moves ?? {}).every((day) => parseDay(day) !== undefined);

const listOf = (value: unknown, each: (element: unknown) => boolean): value is Planned[] =>
  Array.isArray(value) &&
  value.length <= MAX_PLANNED &&
  value.every(each) &&
  new Set(value.map((element: Planned) => element.id)).size === value.length;

/** Whether `value` is a list of well formed instances with different ids, at most MAX_PLANNED. A start that is not a day of the calendar is `isPlannedList`'s to refuse. */
export const isPlannedListShape = (value: unknown): value is Planned[] => listOf(value, isPlannedShape);

/** Whether `value` is a list the store can hold: instances with different ids and starts that are days of the calendar. The empty list is one. */
export const isPlannedList = (value: unknown): value is Planned[] => listOf(value, isPlanned);

/** The practice days a new instance of a plan with `sessionsPerWeek` starts with. */
export const defaultDays = (sessionsPerWeek: number): Weekday[] => [...(DEFAULT_DAYS[Math.min(7, Math.max(1, Math.trunc(sessionsPerWeek)))] ?? [])];

const sorted = (days: readonly Weekday[]): Weekday[] => [...days].sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b));

/**
 * A new id for an instance, one that is none of `taken`: `p` and a base 36 number made of the time and a random part, lowercase and
 * digits so that `plan/<id>` is a valid `played`. `taken` holds the ids of the instances and of the library's plans: the migrated
 * instance has its plan's id, and no new one may take it, or two instances would count each other's sessions.
 */
export function newPlannedId(taken: Iterable<string>, now: number = Date.now(), random: () => number = Math.random): string {
  const used = new Set(taken);
  let id: string;
  do id = `p${now.toString(36)}${Math.floor(random() * 36 ** 5).toString(36).padStart(5, "0")}`;
  while (used.has(id));
  return id;
}

/** A new instance of `plan` starting on `today`, with the days spread through the week for the plan's sessions a week. */
export const planFrom = (plan: { id: string; sessionsPerWeek: number }, today: string, id: string): Planned => ({
  id,
  plan: plan.id,
  start: today,
  days: defaultDays(plan.sessionsPerWeek),
});

/** `planned` with weekday `day` on or off. */
export const withDay = (planned: Planned, day: Weekday, on: boolean): Planned => ({
  ...planned,
  days: sorted(on ? [...new Set([...planned.days, day])] : planned.days.filter((other) => other !== day)),
});

/**
 * `planned` starting on `start`. Its moves, level steps and edits go: they are keyed by the number of the session, which counts the check-ins from the start day on, so
 * with another start they would pin sessions the singer never moved.
 */
export function withStart(planned: Planned, start: string): Planned {
  if (start === planned.start) return planned;
  const { moves: _moves, steps: _steps, edits: _edits, ...rest } = planned;
  return { ...rest, start };
}

/**
 * `planned` after its sessions a week went from `before` to `after`: the practice days follow when they are still the ones suggested for `before` sessions a week (`defaultDays`),
 * which the singer never chose; days the singer picked are left as they are, as are the days of a change that leaves the number as it was.
 */
export function followDays(planned: Planned, before: number, after: number): Planned {
  const suggested = sorted(defaultDays(before));
  const own = sorted(planned.days);
  if (before === after || own.length !== suggested.length || !own.every((day, index) => day === suggested[index])) return planned;
  return { ...planned, days: sorted(defaultDays(after)) };
}

/** Whether `planned` follows plan `plan` as it is written, with no copy of its own: an edit to the plan reaches it. */
const followsPlan = (planned: Planned, plan: string): boolean => planned.plan === plan && planned.content === undefined;

/** Whether an edit to plan `plan` that takes its sessions a week from `before` to `after` would move the practice days of an instance of `list` (`followDays`): one that follows the plan and still has the suggested days. */
export const daysWouldFollow = (list: readonly Planned[], plan: string, before: number, after: number): boolean =>
  list.some((one) => followsPlan(one, plan) && followDays(one, before, after).days.join() !== one.days.join());

/**
 * `list` after the singer saved an edit to plan `plan` of their own, `before` being its sessions a week until then. Every instance that follows the plan (no copy of its own) has the moves and
 * level steps that no longer point at a session dropped against the new plan (`pruneMoves`, `pruneAdjust`), whatever `moveDays` says; with `moveDays` its practice days also follow the new sessions a
 * week (`followDays`: days the singer picked stay). An instance of another plan, and one with a copy of its own, is returned as it is. Instances that change are new objects, the others the same ones.
 */
export function afterPlanEdit(list: readonly Planned[], plan: { id: string; content: PlanContent }, before: number, moveDays: boolean, checkins: readonly CheckinRecord[]): Planned[] {
  return list.map((one) => {
    if (!followsPlan(one, plan.id)) return one;
    const followed = moveDays ? followDays(one, before, plan.content.sessionsPerWeek) : one;
    return pruneAdjust(pruneMoves(followed, checkins, plan.content), checkins, plan.content);
  });
}

/** `planned` at `time` of day, `HH:MM`; with no time, or one that is not, the instance has none and the key is left out. */
export function withTime(planned: Planned, time: string | undefined): Planned {
  const { time: _before, ...rest } = planned;
  return time !== undefined && TIME.test(time) ? { ...rest, time } : rest;
}

/** The instance an old single choice becomes, or `undefined` when its plan id is too long to be an id. Its id is the plan's, so its check-ins still count. */
export const migrateChoice = (choice: LegacyChoice): Planned | undefined =>
  choice.plan.length <= MAX_ID ? { id: choice.plan, plan: choice.plan, start: choice.start, days: sorted(choice.days) } : undefined;

type Reader = Pick<Storage, "getItem">;
type Writer = Reader & Pick<Storage, "setItem" | "removeItem">;

/** The value of the stored text under `key`: `undefined` for none, `null` for text that is not JSON. */
function stored(storage: Reader, key: string): unknown {
  const raw = storage.getItem(key);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/**
 * Moves the single choice of older versions into the list of instances, and removes the old key once the list is stored. The
 * instance is added unless the list already holds one with that id, which is then the one that stays; a choice that is not usable
 * is dropped with its key. Does nothing when the old key is not there, so it is safe to run on every read and in two tabs. A key
 * that cannot be read or written is left as it is, and the next read tries again. True when it stored something.
 */
export function migratePlan(storage?: Writer): boolean {
  try {
    const target = storage ?? localStorage;
    const old = stored(target, KEYS.plan);
    if (old === undefined) return false;
    const choice = isChoice(old) ? migrateChoice(old) : undefined;
    let wrote = false;
    if (choice !== undefined) {
      const list = stored(target, KEYS.planned);
      // What is stored but cannot be read is never overwritten: the old key waits.
      if (list !== undefined && !isPlannedList(list)) return false;
      if (list === undefined || !list.some((one) => one.id === choice.id)) {
        if ((list?.length ?? 0) < MAX_PLANNED) {
          target.setItem(KEYS.planned, JSON.stringify([...(list ?? []), choice]));
          wrote = true;
        }
      }
    }
    target.removeItem(KEYS.plan);
    if (wrote) announceChange();
    return wrote;
  } catch {
    return false;
  }
}

/** The stored instances, migrated from the old single choice when that is what is stored; none when nothing usable is stored or the storage cannot be read. */
export function loadPlanned(storage?: Writer): Planned[] {
  migratePlan(storage);
  try {
    const value = stored(storage ?? localStorage, KEYS.planned);
    return isPlannedList(value) ? value : [];
  } catch {
    return [];
  }
}

/** The record of an instance as it is stored: its four keys, and the time, the moves, the content, the steps and the edits only when it has them, so that an instance with none is what older versions read. */
const recordOf = (planned: Planned): Planned => ({
  id: planned.id,
  plan: planned.plan,
  start: planned.start,
  days: sorted(planned.days),
  ...(planned.time === undefined ? {} : { time: planned.time }),
  ...(planned.moves === undefined || Object.keys(planned.moves).length === 0 ? {} : { moves: planned.moves }),
  ...(planned.content === undefined ? {} : { content: canonical(planned.content) }),
  ...(planned.steps === undefined || Object.keys(planned.steps).length === 0 ? {} : { steps: planned.steps }),
  ...(planned.edits === undefined || Object.keys(planned.edits).length === 0
    ? {}
    : { edits: Object.fromEntries(Object.entries(planned.edits).map(([session, edit]) => [session, { items: canonicalSession(edit.items), ...(edit.later === true ? { later: true as const } : {}) }])) }),
});

/** Stores `list`, or removes the key for the empty list. False when it is not usable or the browser refused it, and nothing is written then. */
export function savePlanned(list: readonly Planned[], storage?: Pick<Storage, "setItem" | "removeItem">): boolean {
  if (!isPlannedList(list)) return false;
  try {
    const target = storage ?? localStorage;
    if (list.length === 0) target.removeItem(KEYS.planned);
    else target.setItem(KEYS.planned, JSON.stringify(list.map(recordOf)));
    announceChange();
    return true;
  } catch {
    return false;
  }
}

/** The query that makes the player's page for a plan play the session of instance `id`. */
export const plannedQuery = (id: string): string => `?planned=${encodeURIComponent(id)}`;

/**
 * The instance of `list` that `search` names with `?planned=`, or `undefined` when no instance has that id. A page with no `?planned=`
 * (a link made before there were several instances) plays the singer's one instance, and none when they have several or none.
 */
export function plannedOf(search: string, list: readonly Planned[]): Planned | undefined {
  const id = new URLSearchParams(search).get("planned");
  if (id === null) return list.length === 1 ? list[0] : undefined;
  return list.find((planned) => planned.id === id);
}
