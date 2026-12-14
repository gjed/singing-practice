import { parseNote } from "@singing-practice/engine";
import { COMFORTABLE_OR_EASIER } from "./checkin";
import type { CheckinRecord, Rating } from "./checkin";

/*
 * What the Progress page shows, with no DOM and no storage: the check-ins in, the figures out. Nothing is stored for it. The
 * history is computed from the check-ins every time the page loads, so a record that is added, restored or removed changes the
 * page with no second copy to keep in step.
 *
 * Time is in weeks that start on Monday, in the singer's own time zone: the week of a session is the one its local date falls
 * in. A period of `n` weeks is this week and the n - 1 before it, so it holds n bands; `all` runs from the week of the first
 * session to this one. A record dated after this week (a clock that was set forward) is left out.
 *
 * The range of a week is the lowest and the highest note of the items of its sessions that were rated at
 * COMFORTABLE_OR_EASIER; a session rated A bit hard or Too hard counts as a session, and as time sung, but moves no band. A
 * week with no such session is a gap. Notes are compared as MIDI numbers (`parseNote`), never by name.
 *
 * The time figures count only the records that carry their `seconds`. A record from before it was kept is a session, and is
 * shown in the recent ones, but it is left out of the minutes per session and the total time rather than counted as nothing.
 */

export const PERIODS = ["4w", "8w", "all"] as const;
export type Period = (typeof PERIODS)[number];

const WEEKS = { "4w": 4, "8w": 8 } as const;

/** The most recent sessions the page lists. */
export const RECENT = 5;

/** A week from its Monday: the notes of its comfortable sessions as MIDI numbers, none for a gap, and how many sessions it had of any rating. */
export interface Week {
  start: Date;
  lowest?: number;
  highest?: number;
  sessions: number;
}

export interface Recent {
  at: Date;
  played: string;
  rating: Rating;
  /** The highest note of the session, whatever its rating; none when no item can be read. */
  top?: number;
  seconds?: number;
}

/** A note at the start of the period and at its end, as MIDI numbers. */
export interface Move {
  from: number;
  to: number;
}

export interface Summary {
  weeks: Week[];
  /** How the top and the bottom of the band moved from the first week that has one to the last; none with fewer than two such weeks. */
  movement?: { top: Move; bottom: Move };
  /** The sessions in the period, of any rating. */
  sessions: number;
  /** The newest sessions of the period first, at most RECENT. */
  recent: Recent[];
  /** The time sung in the sessions that have a duration, in seconds, and how many of them there are. */
  seconds: number;
  timed: number;
}

/** The local midnight that starts the Monday of the week `date` is in. */
export function weekStart(date: Date): Date {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return day;
}

const addWeeks = (start: Date, weeks: number): Date => new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7 * weeks);

const topOf = (record: CheckinRecord): number | undefined => {
  const notes = record.items.map((item) => parseNote(item.highest)).filter((midi): midi is number => midi !== undefined);
  return notes.length === 0 ? undefined : Math.max(...notes);
};

/** The history of `records` over `period`, as of `now`. */
export function summarise(records: readonly CheckinRecord[], period: Period, now: Date): Summary {
  const current = weekStart(now);
  const end = addWeeks(current, 1).getTime();
  const dated = records.map((record) => ({ record, time: Date.parse(record.at) })).filter(({ time }) => time < end);
  const earliest = dated.reduce((least, { time }) => Math.min(least, time), Infinity);
  const first = period === "all" ? (earliest === Infinity ? current : weekStart(new Date(earliest))) : addWeeks(current, 1 - WEEKS[period]);

  const weeks: Week[] = [];
  const byStart = new Map<number, Week>();
  for (let start = first; start.getTime() <= current.getTime(); start = addWeeks(start, 1)) {
    const week: Week = { start, sessions: 0 };
    weeks.push(week);
    byStart.set(start.getTime(), week);
  }

  const inPeriod = dated.filter(({ time }) => time >= first.getTime());
  let seconds = 0;
  let timed = 0;
  for (const { record, time } of inPeriod) {
    const week = byStart.get(weekStart(new Date(time)).getTime()) as Week;
    week.sessions++;
    if (record.seconds !== undefined) {
      seconds += record.seconds;
      timed++;
    }
    if (!COMFORTABLE_OR_EASIER.includes(record.rating)) continue;
    for (const item of record.items) {
      const [low, high] = [parseNote(item.lowest), parseNote(item.highest)];
      if (low === undefined || high === undefined) continue;
      week.lowest = Math.min(week.lowest ?? Infinity, low);
      week.highest = Math.max(week.highest ?? -Infinity, high);
    }
  }

  const bands = weeks.filter((week): week is Week & { lowest: number; highest: number } => week.lowest !== undefined && week.highest !== undefined);
  const [head, last] = [bands[0], bands[bands.length - 1]];
  const movement =
    head && last && head !== last
      ? { top: { from: head.highest, to: last.highest }, bottom: { from: head.lowest, to: last.lowest } }
      : undefined;

  const recent = inPeriod
    .sort((a, b) => b.time - a.time)
    .slice(0, RECENT)
    .map(({ record, time }): Recent => {
      const entry: Recent = { at: new Date(time), played: record.played, rating: record.rating };
      const top = topOf(record);
      if (top !== undefined) entry.top = top;
      if (record.seconds !== undefined) entry.seconds = record.seconds;
      return entry;
    });

  const summary: Summary = { weeks, sessions: inPeriod.length, recent, seconds, timed };
  if (movement) summary.movement = movement;
  return summary;
}

/** The vertical scale of the chart: the notes it spans, and the notes that carry a label, from the top down. */
export interface Axis {
  low: number;
  high: number;
  ticks: number[];
}

const MIN_SPAN = 12;
const MAX_TICKS = 8;
const STEPS = [2, 3, 4, 6, 12];

/**
 * The scale that holds every band with two semitones around it, and at least an octave, so one week with a single note is
 * not stretched over the whole chart. The ticks are the multiples of the smallest step that gives no more than MAX_TICKS.
 * None when no week has a band.
 */
export function axisOf(weeks: readonly Week[]): Axis | undefined {
  const lows = weeks.map((week) => week.lowest).filter((midi): midi is number => midi !== undefined);
  const highs = weeks.map((week) => week.highest).filter((midi): midi is number => midi !== undefined);
  if (lows.length === 0 || highs.length === 0) return undefined;
  let low = Math.min(...lows) - 2;
  let high = Math.max(...highs) + 2;
  const missing = MIN_SPAN - (high - low);
  if (missing > 0) {
    low -= Math.floor(missing / 2);
    high += Math.ceil(missing / 2);
  }
  const multiples = (step: number): number[] => {
    const ticks: number[] = [];
    for (let note = Math.floor(high / step) * step; note >= low; note -= step) ticks.push(note);
    return ticks;
  };
  const step = STEPS.find((candidate) => multiples(candidate).length <= MAX_TICKS) ?? 12;
  return { low, high, ticks: multiples(step) };
}

/** Where `midi` sits on the axis, as the percentage down from the top. */
export const offsetOf = (axis: Axis, midi: number): number => ((axis.high - midi) / (axis.high - axis.low)) * 100;

/** Whole minutes of `seconds`, never less than one for any time at all. */
export const minutesOf = (seconds: number): number => (seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0);

export type PlayedKind = "exercise" | "routine" | "mine" | "plan" | "favourites";

/** What a record's `played` names (see checkin.ts): an exercise id has a slash, a singer's own routine is `mine/<id>`, a session of a planned instance of a plan is `plan/<instance id>`, the Favourites routine is `favourites`, any other id is a library routine. */
export function playedKind(played: string): PlayedKind {
  if (played === "favourites") return "favourites";
  if (played.startsWith("mine/")) return "mine";
  if (played.startsWith("plan/")) return "plan";
  return played.includes("/") ? "exercise" : "routine";
}
