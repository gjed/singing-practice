import type { CheckinRecord, Rating } from "./checkin";

/*
 * The plan scheduler, with no DOM, no storage and no clock of its own: from a library plan and one planned instance of it (which
 * plan, the day it started, the weekdays the singer practises), the check-ins and "now", it works out whether today is a practice
 * day, which session is next and at what level, how far the week has got, and the climb of every week. It runs once for each
 * planned instance, and each run knows nothing of the others: two instances, whether of two plans or of the same one, never see
 * each other's sessions. The Plan page (#176) draws it; the tests are in `site/test/schedule.test.ts`. The rules, in the words of
 * docs/player.md ("Plans"):
 *
 * - A session of an instance is a check-in whose `played` is `plan/<instance id>` (`planPlayed`), made on or after the start
 *   day. The instance migrated from the single plan of older versions has the plan's id as its own, so the check-ins it
 *   already had still count.
 *   Days are the singer's own local days. Of the sessions on one local day only the first counts: a plan asks for one
 *   session a day, so a second run the same day (or a catch-up) never moves it on twice.
 * - A plan week is not a calendar week. It is a run of `sessionsPerWeek` counted sessions, so it starts when the previous
 *   one is done, on whatever day that is, and a week with too few sessions is simply not over yet. There is no Monday or
 *   start-weekday boundary to fall on, and a start on a Saturday has no short first week.
 * - A session rated in `rules.hold` is sung but does not count toward the week, and it spoils the week it falls in: the
 *   next session is the same one again, and the level will not go up at the end of that week. Any other session counts.
 *   A session rated in `rules.advance` also keeps the week clean.
 * - When a week is done, the level goes up by one if the week was clean, which is when every session that counted in it
 *   was rated in `rules.advance` and none in it was rated in `rules.hold`. A session rated in neither list counts toward
 *   the week but spoils it too: the next week is sung at the same level again. So a harder rating never climbs sooner
 *   than a milder one. A level never goes down, and level 0 is the plan as written.
 * - A missed day rolls forward without any bookkeeping: which session is next depends only on how many have counted, and
 *   at most one is due on a day, so a session not sung on its day is due on the next practice day, never lost and never
 *   doubled. A session sung on a day that is not a practice day counts, and that day's session is done.
 * - A session may be moved to another day (`Planned.moves`, by the number of the session in the instance: the count of sessions sung plus
 *   one for the next, from 1). A move puts that session on the day it names, which need not be a practice day, and every later session
 *   after it, as a missed session does; a skip is a move to the next practice day. The level is unchanged, since it depends only on how
 *   many sessions counted, and nothing is lost or doubled. A session never goes before the day after the session before it, or before
 *   today (or tomorrow once a session was sung today) or the start day: a move that would is not honoured and the session falls on its
 *   practice day, as one missed. So a session moved away from today is not due today and one moved onto today is, and `schedule` and
 *   `project` agree on it. The moves of sessions already sung are ignored, and `pruneMoves` drops them when the instance is saved. An
 *   instance with no moves follows the rules above as they are.
 * - A plan with `weeks` is finished when its last week is done, whatever level it reached; a plan without is never.
 * - A start in the future: nothing is due, no check-in counts yet, and the next practice day is the first one on or after
 *   the start.
 *
 * The time of day (`Planned.time`) is for the calendar and the export of sessions: it never decides which session is due, which is due all of
 * its day.
 *
 * The projection (`project`) lays the coming sessions out with the same rules, for the Plan page's calendar (#245). It cannot know what
 * will be sung, so it assumes every coming session is sung on its practice day and every coming week goes up a level, which is
 * what `schedule` reports as the climb of the weeks to come. Its first coming session is the one `schedule` reports as next, and it
 * goes no further than the last week of the plan, or than `HORIZON_DAYS` from today, or from the start day when that is later.
 *
 * The plan the scheduler takes is the one the instance follows: its own copy of the content when the singer changed it, the library's plan when not
 * (plan-resolve.ts); the scheduler does not know which, and so every reader of the plan agrees.
 *
 * The level adds `progress.end` semitones and `progress.tempo` bpm per level to an exercise: they are returned as offsets
 * to apply on top of the item's own settings, and the voice range is not resolved here.
 */

/** A library plan as `vex build-data` writes it into `site/data/exercises.json`; `rules` always holds both lists, empty or not. */
export interface SitePlan {
  id: string;
  title: string;
  description?: string;
  translations: Record<string, Record<string, string>>;
  /** Absent: an ongoing plan. */
  weeks?: number;
  sessionsPerWeek: number;
  session: SitePlanItem[];
  rules: { advance: Rating[]; hold: Rating[] };
}

export type SitePlanItem =
  | { kind: "exercise"; id: string; settings?: Record<string, string>; progress?: { end?: number; tempo?: number }; seconds: number }
  | { kind: "pause"; seconds: number };

/** What a plan is without its name: the length, the session and the rules. The build computes the `seconds` of a library plan's items; a singer's copy in `Planned.content` leaves them out and the site works them out (plan-content.ts). */
export interface PlanContent {
  /** Absent: an ongoing plan. */
  weeks?: number;
  sessionsPerWeek: number;
  session: ContentItem[];
  rules: { advance: Rating[]; hold: Rating[] };
}

/** An item of a session as a singer's copy keeps it: a plan item with no `seconds`. */
export type ContentItem =
  | { kind: "exercise"; id: string; settings?: Record<string, string>; progress?: { end?: number; tempo?: number } }
  | { kind: "pause"; seconds: number };

/** A weekday as `Date.getDay` numbers it: 0 is Sunday, 1 is Monday, 6 is Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A planned instance: a library plan, which is a template, as the singer follows it. Several may exist at once, overlapping on
 * the same days and made from the same plan.
 */
export interface Planned {
  /** The id of the instance, lowercase words joined by hyphens, at most 64 characters; the API's item id and the name in `played`. */
  id: string;
  /** The id of the plan it was made from. */
  plan: string;
  /** The first day of the plan, a local date as `YYYY-MM-DD`. */
  start: string;
  /** The weekdays the singer practises on. */
  days: readonly Weekday[];
  /** The local time of day the singer plans to sing, `HH:MM` on 24 hours. Left out when unset. It never changes which session is due: a session is due all of its day. */
  time?: string;
  /**
   * Sessions moved to another day, by the number of the session in the instance (from 1, the count of sessions sung and to come, not the
   * week's) to the day it is moved to, `YYYY-MM-DD`; a skip is a move to the next practice day. Left out when nothing is moved.
   */
  moves?: Readonly<Record<string, string>>;
  /**
   * The plan the singer changed: its own copy of the content, which the instance follows instead of the template's. Left out while the
   * singer has changed nothing, and again when they put it back, so that an instance never changed follows the library's plan.
   */
  content?: PlanContent;
  /**
   * Level steps from a session on, by the number of the session in the instance: `{"5": -1}` plays session 5 and every later one one level lower
   * than the weekly climb has them, `{"9": 1}` one higher from session 9 on; steps add up, and a level is never below 0. Left out when there is none.
   */
  steps?: Readonly<Record<string, number>>;
  /**
   * Sessions the singer changed on their own, by the number of the session in the instance: its items (exercises, pauses and settings, as the
   * content's session has them), for that session only or, with `later`, for it and every later one until another edit from a session after it
   * takes over. Left out when there is none.
   */
  edits?: Readonly<Record<string, SessionEdit>>;
}

/** One session changed by the singer: the items it plays instead of the plan's, for it alone or, with `later`, from it on. */
export interface SessionEdit {
  items: ContentItem[];
  later?: true;
}

/** The most moved sessions an instance holds: more than the projection reaches (`HORIZON_DAYS`), so a singer who moves only what the calendar shows never meets it. */
export const MAX_MOVES = 100;
/** The most sessions an instance has level steps from, as many as it has moves. */
export const MAX_STEPS = 100;
/** The biggest sum of the steps from one session, up or down: far more than a plan has levels. */
export const MAX_STEP = 99;
/** The most sessions an instance has an edit of its own for, and the most bytes of JSON all of its edits take: with the largest content, moves and steps the record stays far under the API's 96 KiB for an item. */
export const MAX_EDITS = 30;
export const MAX_EDITS_BYTES = 20 * 1024;

/** What the level adds to an exercise: semitones on `end` and bpm on `tempo`, already times the level. */
export interface Offsets {
  end: number;
  tempo: number;
}

/** An item of the next session: the plan's item, with the offsets of the level for an exercise. */
export type ScheduledItem =
  | { kind: "exercise"; id: string; settings: Record<string, string>; offsets: Offsets; seconds: number }
  | { kind: "pause"; seconds: number };

export type WeekState = "done" | "current" | "to-come";

/** One week of the climb. `end` and `tempo` are the offsets of the first item that has a `progress` (0 when none has). */
export interface ClimbWeek extends Offsets {
  /** From 1. */
  week: number;
  level: number;
  state: WeekState;
}

export interface Schedule {
  /** Whether the start day has come. */
  started: boolean;
  /** Whether today is one of the practice days, on or after the start. */
  practiceDay: boolean;
  /** Whether a session was sung today (of any rating). */
  doneToday: boolean;
  /** Whether the next session is for today: started, not finished, none sung yet and the session on today's practice day or moved onto today, and not moved away from it. */
  due: boolean;
  /** The first day after today, on or after the start, with a session of the plan, as `YYYY-MM-DD`: a practice day, or the day a session is moved to; `null` with neither. */
  next: string | null;
  /** The week being sung, from 1; the last one when finished. */
  week: number;
  level: number;
  /** The weeks of the plan; absent for an ongoing one. */
  weeks?: number;
  /** The sessions that have counted in this week. */
  sessionsDone: number;
  sessionsPerWeek: number;
  finished: boolean;
  /** The next session, at the current level; empty when finished. Whether it is for today is `due`. */
  items: ScheduledItem[];
  /** One entry per week, up to the last week of the plan, or up to the current week of an ongoing one. */
  climb: ClimbWeek[];
}

/** What `played` is on the check-in of a session of planned instance `id`. */
export const planPlayed = (id: string): string => `plan/${id}`;

const pad = (value: number): string => String(value).padStart(2, "0");

/** The local date of `date` as `YYYY-MM-DD`. */
export const dayOf = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The local midnight of `YYYY-MM-DD`, or `undefined` when it is not a date. */
export function parseDay(text: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dayOf(date) === text ? date : undefined;
}

/** The day `count` days after `day`, counted in calendar days so that a change of clock is no part of it. */
export function addDays(day: string, count: number): string {
  const date = parseDay(day) as Date;
  return dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() + count));
}

const weekdayOf = (day: string): number => (parseDay(day) as Date).getDay();

/** The first day on or after `from` whose weekday is in `days`, or `null` when `days` is empty. */
function firstPracticeDay(days: ReadonlySet<number>, from: string): string | null {
  for (let count = 0; count < 7 && days.size > 0; count += 1) {
    const day = addDays(from, count);
    if (days.has(weekdayOf(day))) return day;
  }
  return null;
}

/** The day `planned` moves `session` to, or `undefined` when it does not. */
const moveOf = (planned: Pick<Planned, "moves">, session: number): string | undefined => {
  const day = planned.moves?.[String(session)];
  return day !== undefined && parseDay(day) !== undefined ? day : undefined;
};

/** Where `session` goes when it may be on `after` or later: the day it is moved to, when that is not before `after`, otherwise the first practice day on or after `after`; `null` with neither. */
const placeOf = (planned: Pick<Planned, "moves">, days: ReadonlySet<number>, session: number, after: string): string | null => {
  const move = moveOf(planned, session);
  return move !== undefined && move >= after ? move : firstPracticeDay(days, after);
};

/** The sessions that count toward the plan, oldest first: its check-ins from the start day on, the first of each local day. The Today page's week reads the days from it. */
export function sessionsOf(played: string, start: string, checkins: readonly CheckinRecord[]): { day: string; rating: Rating }[] {
  const first = new Map<string, Rating>();
  checkins
    .filter((record) => record.played === played)
    .map((record) => ({ time: Date.parse(record.at), rating: record.rating }))
    .filter(({ time }) => !Number.isNaN(time))
    .sort((a, b) => a.time - b.time)
    .forEach(({ time, rating }) => {
      const day = dayOf(new Date(time));
      if (day >= start && !first.has(day)) first.set(day, rating);
    });
  return [...first].map(([day, rating]) => ({ day, rating }));
}

/** Where the sessions that counted leave the plan: the level of each week so far, the week being sung, how many sessions have counted in it, whether it is still clean, whether the plan is over and which of the sessions began it. */
interface Replay {
  levels: number[];
  week: number;
  /** The index in `sessions` of the first session of the week being sung. */
  from: number;
  done: number;
  clean: boolean;
  finished: boolean;
}

function replay(plan: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules">, sessions: readonly { rating: Rating }[]): Replay {
  const { sessionsPerWeek, weeks } = plan;
  const levels = [0];
  let week = 1;
  let done = 0;
  let clean = true;
  let finished = false;
  let from = 0;
  for (const [index, { rating }] of sessions.entries()) {
    if (plan.rules.hold.includes(rating)) {
      clean = false;
      continue;
    }
    done += 1;
    if (!plan.rules.advance.includes(rating)) clean = false;
    if (done < sessionsPerWeek) continue;
    if (weeks !== undefined && week >= weeks) {
      finished = true;
      break;
    }
    levels.push((levels[week - 1] as number) + (clean ? 1 : 0));
    week += 1;
    done = 0;
    clean = true;
    from = index + 1;
  }
  return { levels, week, from, done, clean, finished };
}

/** What a level adds to an exercise: the `progress` of the first item that has one, which the chart and the weeks show. */
function progressOf(plan: Pick<SitePlan, "session">): { end?: number; tempo?: number } | undefined {
  const climbed = plan.session.find((item) => item.kind === "exercise" && item.progress !== undefined);
  return climbed?.kind === "exercise" ? climbed.progress : undefined;
}

/** The items of a session at `level`, each exercise with the offsets the level adds. */
const itemsAt = (plan: Pick<SitePlan, "session">, level: number): ScheduledItem[] =>
  plan.session.map((item) =>
    item.kind === "pause"
      ? { kind: "pause", seconds: item.seconds }
      : {
          kind: "exercise",
          id: item.id,
          settings: { ...item.settings },
          offsets: { end: (item.progress?.end ?? 0) * level, tempo: (item.progress?.tempo ?? 0) * level },
          seconds: item.seconds,
        },
  );

/**
 * The schedule of `plan` for `planned`, one instance of it, as of `now`. Throws a RangeError when `planned.start` is not a `YYYY-MM-DD` date: the
 * page takes it from a date input, so it is the caller's to get right.
 */
export function schedule(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date): Schedule {
  const start = parseDay(planned.start);
  if (start === undefined) throw new RangeError(`The start day is not a YYYY-MM-DD date: ${planned.start}`);
  const today = dayOf(now);
  const { sessionsPerWeek, weeks } = plan;
  const sessions = sessionsOf(planPlayed(planned.id), planned.start, checkins);

  const { levels, week, done, clean, finished } = replay(plan, sessions);
  const level = levels[week - 1] as number;

  const progress = progressOf(plan);
  const climb: ClimbWeek[] = [];
  for (let number = 1; number <= (weeks ?? week); number += 1) {
    const at = number <= levels.length ? (levels[number - 1] as number) : level + (number - week) - (clean ? 0 : 1);
    climb.push({
      week: number,
      level: at,
      state: finished || number < week ? "done" : number === week ? "current" : "to-come",
      end: (progress?.end ?? 0) * at,
      tempo: (progress?.tempo ?? 0) * at,
    });
  }

  const items = finished ? [] : itemsAt(plan, level);

  const days = new Set<number>(planned.days);
  const started = today >= planned.start;
  const practiceDay = started && days.has(weekdayOf(today));
  const doneToday = sessions.some(({ day }) => day === today);
  const tomorrow = addDays(today, 1) > planned.start ? addDays(today, 1) : planned.start;
  const upcoming = placeOf(planned, days, sessions.length + 1, doneToday ? tomorrow : today > planned.start ? today : planned.start);
  const due = !finished && upcoming === today;
  // The first day after today with a session of the plan: the next one, or the one after it when the next is today's.
  const next = placeOf(planned, days, sessions.length + (due ? 2 : 1), tomorrow);

  return {
    started,
    practiceDay,
    doneToday,
    due,
    next,
    week,
    level,
    ...(weeks === undefined ? {} : { weeks }),
    sessionsDone: finished ? sessionsPerWeek : done,
    sessionsPerWeek,
    finished,
    items,
    climb,
  };
}

/**
 * How far ahead `project` looks, in days from today (from the start day when that is later, so a plan that starts far away is still shown): twelve weeks, twice the longest library plan, so a plan with `weeks` is seen to
 * its end from the day it starts, and an ongoing one far enough to plan a month or two ahead, in few enough sessions (84 at most) to
 * draw. A plan with `weeks` stops at its last week if that comes first.
 */
export const HORIZON_DAYS = 84;

/** A session of the plan sung on `day`, as `sessionsOf` counts it. */
export interface PastSession {
  day: string;
  rating: Rating;
}

/** A session still to sing: where the projection puts it. */
export interface ComingSession {
  /** The number of the session in the instance, from 1: the sessions sung plus the place in the coming ones. What `Planned.moves` is keyed by. */
  session: number;
  day: string;
  /** The first day the session may be moved to: not before today, the start day or the day after the session before it. */
  earliest: string;
  /** Whether the session is on the day it was moved to, and not on its practice day. */
  moved: boolean;
  /** The first practice day after `day`, where a skip puts the session; `null` with no practice day. */
  skipTo: string | null;
  /** The plan week it is in, from 1. */
  week: number;
  /** Which session of that week it is, from 1. */
  n: number;
  level: number;
  /** What it asks for at `level`: the plan's items with the offsets the level adds. */
  items: ScheduledItem[];
}

/** A plan week, as far as the projection reaches, with the days of its sessions. */
export interface ComingWeek extends Offsets {
  week: number;
  level: number;
  /** The week being sung now, not one of the weeks after it. */
  current: boolean;
  /** The days of its sessions, in order: those already sung in the current week (held ones included, they fall in it) and then those to come. The first and the last bound the week. */
  days: string[];
}

export interface Projection {
  /** The sessions that counted, oldest first. */
  past: PastSession[];
  /** The sessions to come, in order, none when the plan is finished or has no practice day. */
  coming: ComingSession[];
  weeks: ComingWeek[];
  /** The last day the projection reaches, as `YYYY-MM-DD`. */
  horizon: string;
}

/**
 * The sessions of `planned`, an instance of `plan`, as of `now`: those sung, and those to come on the practice days up to the
 * horizon, the first being the one `schedule` calls next. Throws a RangeError for a start that is not a `YYYY-MM-DD` date.
 */
export function project(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date): Projection {
  const state = schedule(plan, planned, checkins, now);
  const today = dayOf(now);
  const horizon = addDays(today > planned.start ? today : planned.start, HORIZON_DAYS);
  const past = sessionsOf(planPlayed(planned.id), planned.start, checkins);
  const { clean, from } = replay(plan, past);
  const days = new Set<number>(planned.days);
  const progress = progressOf(plan);

  const coming: ComingSession[] = [];
  let session = past.length + 1;
  let earliest = state.doneToday ? addDays(today, 1) : today;
  if (earliest < planned.start) earliest = planned.start;
  let day = state.finished ? null : placeOf(planned, days, session, earliest);
  let week = state.week;
  let done = state.sessionsDone;
  while (day !== null && day <= horizon) {
    const level = week === state.week ? state.level : state.level + (week - state.week) - (clean ? 0 : 1);
    const move = moveOf(planned, session);
    coming.push({ session, day, earliest, moved: move === day && move >= earliest, skipTo: firstPracticeDay(days, addDays(day, 1)), week, n: done + 1, level, items: itemsAt(plan, level) });
    done += 1;
    if (done === plan.sessionsPerWeek) {
      if (plan.weeks !== undefined && week >= plan.weeks) break;
      week += 1;
      done = 0;
    }
    session += 1;
    earliest = addDays(day, 1);
    day = placeOf(planned, days, session, earliest);
  }

  const weeks: ComingWeek[] = [];
  const sung = state.finished ? [] : past.slice(from).map((one) => one.day);
  for (const session of coming) {
    const last = weeks[weeks.length - 1];
    if (last?.week === session.week) last.days.push(session.day);
    else weeks.push({ week: session.week, level: session.level, current: session.week === state.week, days: session.week === state.week ? [...sung, session.day] : [session.day], end: (progress?.end ?? 0) * session.level, tempo: (progress?.tempo ?? 0) * session.level });
  }
  return { past, coming, weeks, horizon };
}

/** `planned` with `moves`, or with none of the key when there are none: an instance never moved is the record it always was. */
function withMoves(planned: Planned, moves: Readonly<Record<string, string>>): Planned {
  const { moves: _before, ...rest } = planned;
  return Object.keys(moves).length === 0 ? rest : { ...rest, moves };
}

/** The moves of `planned` for the sessions not yet sung, `sung` being how many have been. */
const keptMoves = (planned: Planned, sung: number): Record<string, string> =>
  Object.fromEntries(Object.entries(planned.moves ?? {}).filter(([session]) => Number(session) > sung));

/**
 * `planned` without the moves of sessions already sung, which the scheduler ignores: for when the instance is saved, so the record does not grow.
 * Given the `plan` it follows, also without the moves of sessions it no longer has, when the singer made it shorter: the sessions sung plus those left in its weeks.
 */
export function pruneMoves(planned: Planned, checkins: readonly CheckinRecord[], plan?: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules">): Planned {
  if (planned.moves === undefined) return planned;
  const sessions = sessionsOf(planPlayed(planned.id), planned.start, checkins);
  let last = Number.POSITIVE_INFINITY;
  if (plan?.weeks !== undefined) {
    const { week, done, finished } = replay(plan, sessions);
    last = finished ? sessions.length : sessions.length + (plan.weeks - week + 1) * plan.sessionsPerWeek - done;
  }
  const kept = Object.fromEntries(Object.entries(keptMoves(planned, sessions.length)).filter(([session]) => Number(session) <= last));
  return Object.keys(kept).length === Object.keys(planned.moves).length ? planned : withMoves(planned, kept);
}

/**
 * `planned` with `session` (the number in the instance, as `ComingSession.session`) moved to `day`, the other moves kept and those of sessions
 * sung dropped; later sessions shift after it when the scheduler runs. A move to the practice day the session falls on without a move of its own
 * is no move: its entry is removed, if it has one. `undefined`, and nothing changed, when the session is not one to come
 * within the projection (it was sung already, or is past the horizon), when `day` is not a day, is before the session's `earliest` (the past,
 * or the day of the session before it) or is past the projection's horizon, or when the instance would hold more than MAX_MOVES.
 */
export function moveSession(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date, session: number, day: string): Planned | undefined {
  const projection = project(plan, planned, checkins, now);
  const coming = projection.coming.find((one) => one.session === session);
  if (coming === undefined || parseDay(day) === undefined || day < coming.earliest || day > projection.horizon) return undefined;
  const moves = keptMoves(planned, projection.past.length);
  // The day the session falls on with no move of its own is not a move: the entry goes, so the session follows the ones before it.
  if (day === firstPracticeDay(new Set<number>(planned.days), coming.earliest)) delete moves[String(session)];
  else moves[String(session)] = day;
  return Object.keys(moves).length > MAX_MOVES ? undefined : withMoves(planned, moves);
}

/** `planned` with `session` skipped: moved to the next practice day after the day it is on now, every later one after it. `undefined` as `moveSession` is, and with no practice day to skip to. */
export function skipSession(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date, session: number): Planned | undefined {
  const skipTo = project(plan, planned, checkins, now).coming.find((one) => one.session === session)?.skipTo;
  return skipTo === null || skipTo === undefined ? undefined : moveSession(plan, planned, checkins, now, session, skipTo);
}

/** `planned` with the move of `session`, or its skip, undone: the session is back on its practice day. */
export function unmoveSession(planned: Planned, session: number): Planned {
  return withMoves(planned, Object.fromEntries(Object.entries(planned.moves ?? {}).filter(([key]) => key !== String(session))));
}
