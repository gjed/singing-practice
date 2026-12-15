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
 * - A session may have its level stepped (`Planned.steps`, by session number): a step of -1 from session 5 plays session 5 and every later one one level
 *   lower than the weekly climb has them, a step of +1 one higher; steps from different sessions add up and the sum can go below the level the weeks
 *   reached, but a session is never played below level 0. The climb of clean weeks goes on as before underneath the steps. The level of a week of the
 *   chart is that of its first session still to sing, and a week that is done is drawn at the level its weeks reached, as it was sung (a step does not rewrite it,
 *   and saving the instance does not change it). What a level adds to a week is the first `progress` of the items the session it is drawn at plays.
 * - A session may have items of its own (`Planned.edits`, resolved into `SitePlan.edits` by plan-resolve.ts): they replace the plan's session for that one
 *   session or, when the edit says `later`, for it and every later session. Of several edits the one from the nearest session at or before a session
 *   wins: an edit for one session does not end an earlier "and later" edit for the sessions after it. The weeks, the sessions a week and the rules stay
 *   the plan's (the singer's own copy of the content, when they have one), and the level adds its offsets to the items of the edit as to any others.
 *   Both are keyed by session number, as the moves are, so they stay with their session when a missed day or a move shifts the rest; `pruneAdjust` drops
 *   what a saved instance can no longer use. An instance with none of them follows the rules above as they are.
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
 * The level (the week's level plus the steps, never below 0) adds `progress.end` semitones and `progress.tempo` bpm per level to an exercise: they are returned as offsets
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
  /**
   * The sessions the singer changed on their own, by session number, with their items as the scheduler plays them: what `Planned.edits` says once
   * plan-resolve.ts has worked out the `seconds` of each item. A library plan has none; the plan an instance follows has them when the singer made some.
   */
  edits?: Readonly<Record<string, EditedSession>>;
}

/** The items of a session the singer changed, ready to play, and whether they hold for the sessions after it as well. */
export interface EditedSession {
  items: SitePlanItem[];
  later: boolean;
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
  /** The index in `sessions` of the first session of each week so far, the one being sung last. */
  starts: number[];
}

function replay(plan: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules">, sessions: readonly { rating: Rating }[]): Replay {
  const { sessionsPerWeek, weeks } = plan;
  const levels = [0];
  const starts = [0];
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
    starts.push(from);
  }
  return { levels, week, from, done, clean, finished, starts };
}

/** The sum of the level steps of `planned` that apply to `session`: those from it and from the sessions before it. */
const stepsAt = (planned: Pick<Planned, "steps">, session: number): number =>
  Object.entries(planned.steps ?? {}).reduce((sum, [from, step]) => (Number(from) <= session ? sum + step : sum), 0);

/** The level `session` is played at: the level of its week with the steps, never below 0. */
const levelOf = (planned: Pick<Planned, "steps">, base: number, session: number): number => Math.max(0, base + stepsAt(planned, session));

/**
 * Where the sessions of an instance are in the plan: the week of the session numbered `session` (from 1; the sessions sung, then those to come in weeks of
 * `sessionsPerWeek`), or `undefined` when the plan has no such session, and the level of a week before any step, which is what the weekly climb says.
 */
function layoutOf(plan: Pick<SitePlan, "weeks" | "sessionsPerWeek">, sung: number, run: Replay): { weekOf(session: number): number | undefined; baseOf(week: number): number } {
  return {
    weekOf(session) {
      if (session < 1) return undefined;
      if (session <= sung) {
        let week = 1;
        while (week < run.starts.length && (run.starts[week] as number) < session) week += 1;
        return week;
      }
      if (run.finished) return undefined;
      const index = session - sung - 1;
      const left = plan.sessionsPerWeek - run.done;
      const week = index < left ? run.week : run.week + 1 + Math.floor((index - left) / plan.sessionsPerWeek);
      return plan.weeks !== undefined && week > plan.weeks ? undefined : week;
    },
    baseOf: (week) => (week <= run.levels.length ? (run.levels[week - 1] as number) : (run.levels[run.week - 1] as number) + (week - run.week) - (run.clean ? 0 : 1)),
  };
}

/** The number of the edit that `session` follows, or `undefined` when it follows the plan's own session: the nearest edit at or before it that is for it or for the ones after it too. */
function editFor(plan: Pick<SitePlan, "edits">, session: number): number | undefined {
  let found: number | undefined;
  for (const [key, edit] of Object.entries(plan.edits ?? {})) {
    const from = Number(key);
    if (from <= session && (from === session || edit.later) && (found === undefined || from > found)) found = from;
  }
  return found;
}

/** The items `session` of the instance plays before its level is applied: its edit's, or the plan's own session. */
export function sessionItems(plan: Pick<SitePlan, "session" | "edits">, session: number): SitePlanItem[] {
  const from = editFor(plan, session);
  return from === undefined ? plan.session : ((plan.edits as Record<string, EditedSession>)[String(from)] as EditedSession).items;
}

/** What a level adds to an exercise: the `progress` of the first item that has one, which the chart and the weeks show. */
function progressOf(plan: Pick<SitePlan, "session">): { end?: number; tempo?: number } | undefined {
  const climbed = plan.session.find((item) => item.kind === "exercise" && item.progress !== undefined);
  return climbed?.kind === "exercise" ? climbed.progress : undefined;
}

/** The `items` of a session at `level`, each exercise with the offsets the level adds. */
const itemsAt = (items: readonly SitePlanItem[], level: number): ScheduledItem[] =>
  items.map((item) =>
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

  const run = replay(plan, sessions);
  const { week, done, finished } = run;
  const layout = layoutOf(plan, sessions.length, run);
  const nextSession = sessions.length + 1;
  const level = levelOf(planned, layout.baseOf(week), nextSession);

  const climb: ClimbWeek[] = [];
  for (let number = 1; number <= (weeks ?? week); number += 1) {
    // A week that is done is drawn at the level its weeks reached, as it was sung, and the others at that of their first session still to sing, which the steps move.
    const over = finished || number < week;
    const first = over ? (run.starts[number - 1] as number) + 1 : nextSession + (number === week ? 0 : sessionsPerWeek - done + (number - week - 1) * sessionsPerWeek);
    const at = over ? layout.baseOf(number) : levelOf(planned, layout.baseOf(number), first);
    // What a level adds is that of the session the week is drawn at: the first `progress` in the items that session plays, its edit's when it follows one.
    const progress = progressOf({ session: sessionItems(plan, first) });
    climb.push({
      week: number,
      level: at,
      state: over ? "done" : number === week ? "current" : "to-come",
      end: (progress?.end ?? 0) * at,
      tempo: (progress?.tempo ?? 0) * at,
    });
  }

  const items = finished ? [] : itemsAt(sessionItems(plan, nextSession), level);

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
  /** The level it is played at: the week's level with the steps, never below 0. */
  level: number;
  /** What it asks for at `level`: its items (the plan's, or those of the edit it follows) with the offsets the level adds. */
  items: ScheduledItem[];
  /** The edit it follows, when it follows one: the number of the session the edit is from, and whether it holds for the sessions after that one as well. Left out when it follows the plan's own session. */
  edit?: { from: number; later: boolean };
}

/** A plan week, as far as the projection reaches, with the days of its sessions. */
export interface ComingWeek extends Offsets {
  week: number;
  /** The level of the first session of the week still to sing. */
  level: number;
  /** The level of the last session of the week to come, when the steps make it another than `level`. Left out when they are the same. */
  levelTo?: number;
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
  const run = replay(plan, past);
  const { from } = run;
  const layout = layoutOf(plan, past.length, run);
  const days = new Set<number>(planned.days);

  const coming: ComingSession[] = [];
  let session = past.length + 1;
  let earliest = state.doneToday ? addDays(today, 1) : today;
  if (earliest < planned.start) earliest = planned.start;
  let day = state.finished ? null : placeOf(planned, days, session, earliest);
  let week = state.week;
  let done = state.sessionsDone;
  while (day !== null && day <= horizon) {
    const level = levelOf(planned, layout.baseOf(week), session);
    const move = moveOf(planned, session);
    const editFrom = editFor(plan, session);
    coming.push({
      session,
      day,
      earliest,
      moved: move === day && move >= earliest,
      skipTo: firstPracticeDay(days, addDays(day, 1)),
      week,
      n: done + 1,
      level,
      items: itemsAt(sessionItems(plan, session), level),
      ...(editFrom === undefined ? {} : { edit: { from: editFrom, later: (plan.edits as Record<string, EditedSession>)[String(editFrom)]?.later === true } }),
    });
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
    if (last?.week === session.week) {
      last.days.push(session.day);
      if (session.level !== last.level) last.levelTo = session.level;
      else delete last.levelTo;
    } else {
      const progress = progressOf({ session: sessionItems(plan, session.session) });
      weeks.push({ week: session.week, level: session.level, current: session.week === state.week, days: session.week === state.week ? [...sung, session.day] : [session.day], end: (progress?.end ?? 0) * session.level, tempo: (progress?.tempo ?? 0) * session.level });
    }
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

/** The number of the last session a plan with `weeks` has, the sessions sung plus those left in its weeks, or no limit for an ongoing plan or none given. */
function lastSession(sessions: readonly { rating: Rating }[], plan?: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules">): number {
  if (plan?.weeks === undefined) return Number.POSITIVE_INFINITY;
  const { week, done, finished } = replay(plan, sessions);
  return finished ? sessions.length : sessions.length + (plan.weeks - week + 1) * plan.sessionsPerWeek - done;
}

/**
 * `planned` without the moves of sessions already sung, which the scheduler ignores: for when the instance is saved, so the record does not grow.
 * Given the `plan` it follows, also without the moves of sessions it no longer has, when the singer made it shorter: the sessions sung plus those left in its weeks.
 */
export function pruneMoves(planned: Planned, checkins: readonly CheckinRecord[], plan?: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules">): Planned {
  if (planned.moves === undefined) return planned;
  const sessions = sessionsOf(planPlayed(planned.id), planned.start, checkins);
  const last = lastSession(sessions, plan);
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

/** `planned` with `steps`, or with none of the key when no step is left: an instance never stepped is the record it always was. */
function withSteps(planned: Planned, steps: Readonly<Record<string, number>>): Planned {
  const { steps: _before, ...rest } = planned;
  const kept = Object.fromEntries(Object.entries(steps).filter(([, step]) => step !== 0));
  return Object.keys(kept).length === 0 ? rest : { ...rest, steps: kept };
}

/** `planned` with `edits`, or with none of the key when there are none. */
function withEdits(planned: Planned, edits: Readonly<Record<string, SessionEdit>>): Planned {
  const { edits: _before, ...rest } = planned;
  return Object.keys(edits).length === 0 ? rest : { ...rest, edits };
}

/**
 * `planned` without the steps and the edits that its sessions already sung made useless, for when the instance is saved, so that the record does not
 * grow and a session's number never has a change that cannot play. A step from a session already sung still moves the sessions after it, so it becomes a
 * step from the next session (the steps from sessions sung add up there), and the sum 0 is no step. An edit for one session already sung is dropped; of the
 * "and later" edits from sessions already sung only the nearest, which the sessions to come follow, is kept, as the others are over-ridden by it. Given the `plan`
 * it follows, also without those for sessions it no longer has, when the singer made it shorter. Returns `planned` itself when there is nothing to drop.
 */
export function pruneAdjust(planned: Planned, checkins: readonly CheckinRecord[], plan?: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules">): Planned {
  if (planned.steps === undefined && planned.edits === undefined) return planned;
  const sessions = sessionsOf(planPlayed(planned.id), planned.start, checkins);
  const sung = sessions.length;
  const last = lastSession(sessions, plan);
  let next = planned;
  if (planned.steps !== undefined) {
    const folded: Record<string, number> = {};
    for (const [key, step] of Object.entries(planned.steps)) {
      const session = String(Number(key) <= sung ? sung + 1 : Number(key));
      folded[session] = (folded[session] ?? 0) + step;
    }
    const kept = Object.fromEntries(Object.entries(folded).filter(([key, step]) => step !== 0 && Number(key) <= last));
    if (JSON.stringify(kept) !== JSON.stringify(planned.steps)) next = withSteps(next, kept);
  }
  if (planned.edits !== undefined) {
    const carried = sung >= last ? 0 : Math.max(0, ...Object.entries(planned.edits).filter(([key, edit]) => Number(key) <= sung && edit.later === true).map(([key]) => Number(key)));
    const kept = Object.fromEntries(Object.entries(planned.edits).filter(([key]) => (Number(key) > sung ? Number(key) <= last : Number(key) === carried)));
    if (Object.keys(kept).length !== Object.keys(planned.edits).length) next = withEdits(next, kept);
  }
  return next;
}

/**
 * `planned` with the level of `session` (the number in the instance, sung or to come) and of every later one moved one level down (`by` -1) or up (+1): a step
 * from that session on, added to those already there. The level of a session never goes below 0, so the step is the first that changes the level of some session from
 * that one on (the ones to come, within the projection): `undefined`, and nothing changed, when there is none (every session from it on is at level 0 already and `by`
 * is -1; there is none to come; the plan has no such session), or when the instance would hold more than MAX_STEPS steps or one of more than MAX_STEP.
 */
export function stepSession(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date, session: number, by: 1 | -1): Planned | undefined {
  const base = pruneAdjust(planned, checkins, plan);
  const projection = project(plan, base, checkins, now);
  const sung = projection.past.length;
  const last = sung + projection.coming.length;
  const layout = layoutOf(plan, sung, replay(plan, projection.past));
  const first = Math.max(session, sung + 1);
  if (!Number.isInteger(session) || layout.weekOf(session) === undefined || first > last) return undefined;
  const levels = (steps: Readonly<Record<string, number>> | undefined): number[] =>
    Array.from({ length: last - first + 1 }, (_, at) => levelOf({ steps }, layout.baseOf(layout.weekOf(first + at) as number), first + at));
  const before = levels(base.steps).join();
  const current = base.steps?.[String(session)] ?? 0;
  for (let step = current + by; Math.abs(step) <= MAX_STEP; step += by) {
    const steps = { ...base.steps, [String(session)]: step };
    if (levels(steps).join() === before) continue;
    const next = withSteps(base, steps);
    return Object.keys(next.steps ?? {}).length > MAX_STEPS ? undefined : next;
  }
  return undefined;
}

/** Whether the items an edit holds say what the plan's items say, as the singer would see them: the same exercises, settings, progress and pauses in the same order. */
function sameItems(edit: readonly ContentItem[], items: readonly SitePlanItem[]): boolean {
  return (
    edit.length === items.length &&
    edit.every((one, at) => {
      const other = items[at] as SitePlanItem;
      if (one.kind === "pause" || other.kind === "pause") return one.kind === "pause" && other.kind === "pause" && one.seconds === other.seconds;
      const [mine, theirs] = [one.settings ?? {}, other.settings ?? {}];
      return (
        one.id === other.id &&
        Object.keys(mine).length === Object.keys(theirs).length &&
        Object.entries(mine).every(([key, value]) => theirs[key] === value) &&
        one.progress?.end === other.progress?.end &&
        one.progress?.tempo === other.progress?.tempo
      );
    })
  );
}

/**
 * `planned` with `items` as the items of `session` (the number in the instance): for that session alone (`only`) or for it and every later one (`later`), until
 * an edit from a session after it takes over. An edit of the same session before is replaced. Items that say what the session would play without an edit
 * of its own are no edit: the entry is removed, if there is one. `items` are checked by the caller (plan-content.ts `sessionProblemsOf`, with the library). `undefined`,
 * and nothing changed, for an edit of one session already sung (`only`), for a session the plan has not (past the horizon of the projection included), for no items,
 * or when the instance would hold more than MAX_EDITS edits or more than MAX_EDITS_BYTES of them.
 */
export function editSession(
  plan: SitePlan,
  planned: Planned,
  checkins: readonly CheckinRecord[],
  now: Date,
  session: number,
  items: readonly ContentItem[],
  scope: "only" | "later",
): Planned | undefined {
  const base = pruneAdjust(planned, checkins, plan);
  const projection = project(plan, base, checkins, now);
  const sung = projection.past.length;
  const reachable = session <= sung ? scope === "later" && session >= 1 && projection.coming.length > 0 : projection.coming.some((one) => one.session === session);
  if (!reachable || items.length === 0) return undefined;
  const key = String(session);
  const edits: Record<string, SessionEdit> = { ...base.edits };
  delete edits[key];
  const { [key]: _own, ...others } = plan.edits ?? {};
  if (!sameItems(items, sessionItems({ session: plan.session, edits: others }, session))) edits[key] = { items: [...items], ...(scope === "later" ? { later: true as const } : {}) };
  if (Object.keys(edits).length > MAX_EDITS || new TextEncoder().encode(JSON.stringify(edits)).length > MAX_EDITS_BYTES) return undefined;
  return withEdits(base, edits);
}

/** `planned` without the edit keyed by `session`: the sessions that followed it follow the plan's own session again, or an earlier "and later" edit when there is one. */
export function unsetEdit(planned: Planned, session: number): Planned {
  return withEdits(planned, Object.fromEntries(Object.entries(planned.edits ?? {}).filter(([key]) => key !== String(session))));
}

/** `planned` back to the plan as it was: without the steps and the edits the singer made to its sessions. */
export function withoutAdjust(planned: Planned): Planned {
  const { steps: _steps, edits: _edits, ...rest } = planned;
  return rest;
}
