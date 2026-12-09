import { announceChange } from "./changed";
import { parseDay } from "./schedule";
import type { Choice, Weekday } from "./schedule";
import { KEYS } from "./store-keys";

/*
 * What the singer chose on the Plan page, with no DOM: which library plan, the day it starts and the weekdays they practise,
 * kept in localStorage under KEYS.plan as one JSON object, `{"plan":"range-builder","start":"2026-12-07","days":[1,3,5,0]}`.
 * It is the `Choice` the scheduler reads (schedule.ts). The check-ins that count toward the plan are in IndexedDB and are not
 * kept here, so switching plan never loses the history.
 *
 * `isChoice` is the validator of the store (storage.ts) and of the reader: a value that is not an object of this shape, a
 * start that is not a day of the calendar, or, when the caller knows the library's plans, a plan the library no longer has,
 * is not usable. A reader treats it as no choice, and a restore drops it without refusing the rest of the backup.
 */

/** The weekdays as `Date.getDay` numbers them, Monday first as a week is written on the page. */
export const WEEK: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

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

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isWeekday = (value: unknown): value is Weekday => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6;

/** Whether `value` has the shape of a choice: a plan id, a start as `YYYY-MM-DD` and a list of different weekdays, 0 to 6. Whether the start is a real day and the plan exists is `isChoice`'s. */
export function isChoiceShape(value: unknown): value is Choice {
  if (!isObject(value) || Object.keys(value).length !== 3) return false;
  const { plan, start, days } = value;
  return (
    typeof plan === "string" &&
    ID.test(plan) &&
    typeof start === "string" &&
    DAY.test(start) &&
    Array.isArray(days) &&
    days.length <= 7 &&
    days.every(isWeekday) &&
    new Set(days).size === days.length
  );
}

/** Whether `value` is a choice the scheduler can read: its shape, a start that is a day of the calendar and, given `plans` (the ids of the library's), one of them. */
export const isChoice = (value: unknown, plans?: readonly string[]): value is Choice =>
  isChoiceShape(value) && parseDay(value.start) !== undefined && (plans === undefined || plans.includes(value.plan));

/** The practice days a new choice of a plan with `sessionsPerWeek` starts with. */
export const defaultDays = (sessionsPerWeek: number): Weekday[] => [...(DEFAULT_DAYS[Math.min(7, Math.max(1, Math.trunc(sessionsPerWeek)))] ?? [])];

const sorted = (days: readonly Weekday[]): Weekday[] => [...days].sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b));

/**
 * The choice of plan `plan` starting on `today`. A singer who already had a choice keeps their practice days; the first
 * choice starts with the days spread through the week for the plan's sessions a week.
 */
export const choose = (plan: { id: string; sessionsPerWeek: number }, today: string, previous?: Choice): Choice => ({
  plan: plan.id,
  start: today,
  days: previous ? sorted(previous.days) : defaultDays(plan.sessionsPerWeek),
});

/** `choice` with weekday `day` on or off. */
export const withDay = (choice: Choice, day: Weekday, on: boolean): Choice => ({
  ...choice,
  days: sorted(on ? [...new Set([...choice.days, day])] : choice.days.filter((other) => other !== day)),
});

/** `choice` starting on `start`. */
export const withStart = (choice: Choice, start: string): Choice => ({ ...choice, start });

/** The stored choice, or `undefined` when nothing usable is stored or the storage cannot be read. */
export function loadChoice(storage?: Pick<Storage, "getItem">): Choice | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.plan);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    return isChoice(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Stores `choice`. False when it is not usable or the browser refused it, and nothing is written then. */
export function saveChoice(choice: Choice, storage?: Pick<Storage, "setItem">): boolean {
  if (!isChoice(choice)) return false;
  try {
    (storage ?? localStorage).setItem(KEYS.plan, JSON.stringify({ plan: choice.plan, start: choice.start, days: sorted(choice.days) }));
    announceChange();
    return true;
  } catch {
    return false;
  }
}
