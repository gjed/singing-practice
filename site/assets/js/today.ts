import type { CheckinRecord } from "./checkin";
import type { Translate } from "./plan-text";
import { axisOf, minutesOf, summarise, weekStart } from "./progress";
import type { Axis, Week } from "./progress";
import type { MyRange } from "./range";
import { exerciseCount } from "./routines";
import type { UserRoutine } from "./routines";
import { addDays, dayOf, parseDay, planPlayed, sessionsOf } from "./schedule";
import type { Offsets, Planned, ScheduledItem, Weekday } from "./schedule";
import type { TakeInfo } from "./take";

/*
 * What the Today page shows that is not already decided by the Plan page (plan-view.ts, plan-text.ts) or the Progress page
 * (progress.ts), with no DOM and with `now` passed in; today-page.ts draws it. It holds the greeting by the hour, the strip of
 * today's session, what each item will be sung with, the week's dots, the figures of the range card, the choice of quick
 * routines and the last recording.
 */

export type Greeting = "morning" | "afternoon" | "evening";

/** The greeting for an hour of the day, 0 to 23: morning from 5, afternoon from noon, evening from 18 and through the night. */
export const greetingOf = (hour: number): Greeting => (hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening");

/** What the page knows of a library exercise: its title in the page language, its category, which gives the colour of its segment, and its `.vex` text, from which the length of an item of a plan the singer changed is worked out (plan-resolve.ts). */
export interface ExerciseInfo {
  title: string;
  category: string;
  source?: string;
}

// ---- today's session ----

/** One segment of the session strip: an exercise sized by its seconds, or a rest. The category of an exercise the library no longer has is `undefined`, a neutral segment. */
export type StripSegment = { kind: "exercise"; id: string; title: string; category: string | undefined; seconds: number } | { kind: "pause"; seconds: number };

/** The strip of a session: one segment for each item, in order. An exercise the library does not have keeps its id as its title. */
export const stripOf = (items: readonly ScheduledItem[], exercises: Readonly<Record<string, ExerciseInfo>>): StripSegment[] =>
  items.map((item): StripSegment => {
    if (item.kind === "pause") return { kind: "pause", seconds: item.seconds };
    const known = exercises[item.id];
    return { kind: "exercise", id: item.id, title: known?.title ?? item.id, category: known?.category, seconds: item.seconds };
  });

/** The words that name each segment for assistive technology: `Lip trill 3 min, Rest 20 s, Siren 2 min`. */
export const stripLabel = (segments: readonly StripSegment[], t: Translate): string =>
  segments.map((segment) => (segment.kind === "pause" ? t("planRest", { n: segment.seconds }) : `${segment.title} ${t("routineMinutes", { n: minutesOf(segment.seconds) })}`)).join(", ");

const TEMPO_MIN = 20;
const TEMPO_MAX = 300;

/**
 * What an exercise of today's session is sung with, beyond its title, as the plan says it: the tempo of the item moved by the level,
 * and what the level adds to the top note. A tempo the item does not set is the exercise's own, which the page does not know, so only
 * what the level adds to it is said. The range is the singer's saved one, which the player applies; it is not repeated here.
 */
export function itemDetail(item: Extract<ScheduledItem, { kind: "exercise" }>, t: Translate, climbText: (offsets: Offsets) => string): string {
  const tempo = Number(item.settings["tempo"]);
  const parts: string[] = [];
  let level: Offsets = item.offsets;
  if (item.settings["tempo"] !== undefined && Number.isFinite(tempo)) {
    parts.push(t("bpm", { n: Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, tempo + item.offsets.tempo)) }));
    level = { end: item.offsets.end, tempo: 0 };
  }
  const climb = climbText(level);
  if (climb !== "") parts.push(climb);
  return parts.join(" · ");
}

// ---- the week ----

/** `done`: a session of the plan was sung that day. `todo`: a practice day still to come, or today. `missed`: a practice day that passed with no session. `off`: not a practice day. */
export type DayState = "done" | "todo" | "missed" | "off";

export interface WeekDay {
  /** The local day as `YYYY-MM-DD`. */
  day: string;
  weekday: Weekday;
  state: DayState;
  today: boolean;
}

export interface WeekCard {
  /** Monday to Sunday of the week `now` is in. */
  days: WeekDay[];
  /** The sessions sung this week, and how many the week asks for: its practice days from the start of the plan on, or the sessions sung if that is more. */
  done: number;
  total: number;
  /** Today is a practice day still to sing and its session is the last the week needs. */
  completesToday: boolean;
}

/**
 * The calendar week of `now`, Monday first, in the singer's own days: a dot for each day, filled when a session of the plan counted
 * on it (`sessionsOf`: the first of a local day, from the start day on), a practice day otherwise. The plan's own week is a run of
 * sessions and not a calendar week (schedule.ts), so this is the week as the singer lives it, not the plan's "week 2 of 6".
 *
 * When a session still to come was moved or skipped (`planned.moves`), the days that ask for a session are where the scheduler puts the
 * sessions to come, `coming` (the days of the projection's coming sessions), and not the practice days; and a day already past with none
 * sung is not called missed, since the session may have been moved away from it. An instance with no such move is as it always was.
 */
export function weekOf(planned: Planned, checkins: readonly CheckinRecord[], now: Date, coming: readonly string[] = []): WeekCard {
  const today = dayOf(now);
  const monday = dayOf(weekStart(now));
  const counted = sessionsOf(planPlayed(planned.id), planned.start, checkins);
  const sung = new Set(counted.map((session) => session.day));
  const moved = Object.keys(planned.moves ?? {}).some((session) => Number(session) > counted.length);
  const days = Array.from({ length: 7 }, (_, index): WeekDay => {
    const day = addDays(monday, index);
    const weekday = (parseDay(day) as Date).getDay() as Weekday;
    const practice = moved ? coming.includes(day) : planned.days.includes(weekday) && day >= planned.start;
    const state: DayState = sung.has(day) ? "done" : !practice ? "off" : day < today ? "missed" : "todo";
    return { day, weekday, state, today: day === today };
  });
  const done = days.filter((day) => day.state === "done").length;
  const asked = days.filter((day) => day.state !== "off").length;
  const total = Math.max(asked, done);
  return { days, done, total, completesToday: days.some((day) => day.today && day.state === "todo") && done + 1 === total };
}

// ---- the range ----

/** The saved range on its axis, with where the top note stands this week and last week. All notes are MIDI numbers. */
export interface RangeCard {
  low: number;
  high: number;
  axis: Axis;
  /** The highest note sung at Easy or Comfortable in the sessions of this week, or last week: the top of the Progress page's band for that week. `undefined` when there is none. */
  thisWeek: number | undefined;
  lastWeek: number | undefined;
}

/**
 * The range card of the singer's saved range and the check-ins. The top notes are the ones the Progress page's bands show
 * (progress.ts `summarise`): a week is Monday to Sunday and only a session rated Easy or Comfortable counts, so the card never calls a
 * strained note the top. The axis holds the range and both notes, so none is drawn off the chart.
 */
export function rangeCard(range: Pick<MyRange, "low" | "high">, checkins: readonly CheckinRecord[], now: Date): RangeCard {
  const { weeks } = summarise(checkins, "4w", now);
  const thisWeek = weeks[weeks.length - 1]?.highest;
  const lastWeek = weeks[weeks.length - 2]?.highest;
  const held: Week[] = [{ start: now, sessions: 0, lowest: range.low, highest: range.high }];
  for (const top of [thisWeek, lastWeek]) if (top !== undefined) held.push({ start: now, sessions: 0, lowest: top, highest: top });
  // The range is always one band, so the axis exists.
  return { low: range.low, high: range.high, axis: axisOf(held) as Axis, thisWeek, lastWeek };
}

// ---- the quick routines ----

/** A library routine as the page carries it. */
export interface LibraryRoutine {
  id: string;
  title: string;
  /** The exercises it has and its length in seconds, pauses included. */
  exercises: number;
  seconds: number;
}

export type QuickRoutine =
  | { kind: "favourites"; exercises: number }
  | { kind: "mine"; id: string; title: string; exercises: number }
  | { kind: "library"; id: string; title: string; minutes: number };

/** How many routines Today lists. */
export const QUICK = 3;

/** The library routine Today offers to a singer who follows no plan (`collections/daily-warm-up.yaml`). */
export const DAILY_WARM_UP = "daily-warm-up";

/** The length of a library routine in whole minutes, at least one. */
export const routineMinutes = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

/**
 * A few ways to sing without the plan: the Favourites routine when something is starred, the newest of the singer's own routines, then
 * the library's routines in their order, up to QUICK. `known` is the exercises the library has: a favourite it no longer has is not
 * counted. `skip` leaves one library routine out, for the page that offers it already.
 */
export function quickRoutines(
  library: readonly LibraryRoutine[],
  mine: readonly UserRoutine[],
  favourites: readonly string[],
  known: ReadonlySet<string>,
  skip?: string,
): QuickRoutine[] {
  const picked: QuickRoutine[] = [];
  const starred = favourites.filter((id) => known.has(id)).length;
  if (starred > 0) picked.push({ kind: "favourites", exercises: starred });
  const own = mine[mine.length - 1];
  if (own !== undefined && exerciseCount(own) > 0) picked.push({ kind: "mine", id: own.id, title: own.title, exercises: exerciseCount(own) });
  for (const routine of library) {
    if (routine.id !== skip) picked.push({ kind: "library", id: routine.id, title: routine.title, minutes: routineMinutes(routine.seconds) });
  }
  return picked.slice(0, QUICK);
}

// ---- the last recording ----

/** The newest take by the day it was recorded, or `undefined` for none. */
export function latestTake(takes: readonly TakeInfo[]): TakeInfo | undefined {
  let newest: TakeInfo | undefined;
  for (const take of takes) if (newest === undefined || Date.parse(take.recordedAt) > Date.parse(newest.recordedAt)) newest = take;
  return newest;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The day a take was recorded as a singer says it: today and yesterday in words, the weekday for the days before in the last week, the date after that. */
export function takeDay(recordedAt: string, now: Date, lang?: string): string {
  const at = new Date(recordedAt);
  const midnight = (date: Date): number => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const ago = Math.round((midnight(now) - midnight(at)) / DAY_MS);
  if (ago <= 1 && ago >= 0) return new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(-ago, "day");
  if (ago > 1 && ago < 7) return new Intl.DateTimeFormat(lang, { weekday: "long" }).format(at);
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }).format(at);
}
