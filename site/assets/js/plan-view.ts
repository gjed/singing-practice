import type { CheckinRecord, Rating } from "./checkin";
import type { Library } from "./plan-content";
import { resolvePlan, templateOf } from "./plan-resolve";
import type { Own } from "./plan-resolve";
import { isMyPlanId } from "./my-plans";
import { addDays, dayOf, parseDay, project, schedule } from "./schedule";
import type { ClimbWeek, ComingSession, Planned, Projection, Schedule, SitePlan, SitePlanItem, WeekState } from "./schedule";

/*
 * What the Plan page and the Today page show, decided with no DOM and with `now` passed in (plan-page.ts and today-page.ts draw
 * it). From the library's plans, the singer's planned instances and the check-ins it works out the instances to show, in the
 * order they were planned, and the templates the singer can plan another from, which are all of the library's plans, whether
 * or not one is planned already. An instance of a plan the library no longer has is left out. Each instance is `active`, one
 * run of the scheduler of its own, which never reads another instance's check-ins: the plan it follows (its own copy when the singer changed
 * the content, the template when not: plan-resolve.ts, which every reader of the plan goes through), the scheduler's answer for today,
 * and one `status`:
 *   - `not-started`: the start day has not come; nothing counts yet, so nothing is offered.
 *   - `due`: today is a practice day and no session was sung today. Start plays it.
 *   - `rest`: started, not finished, but today is not a practice day and no session was sung. A session sung today still counts
 *     (schedule.ts), so Start is offered, labelled as a session on a day off.
 *   - `done`: a session was sung today. A second one would not count, and the next one is not for today, so nothing is offered.
 *   - `finished`: the plan's last week is done.
 *   A plan whose sessions never get harder (no item has a `progress`) has no chart; one that does has a bar for every week, the
 *   first included, at level 0.
 *   The week's sessions are one row each, those that counted, the next one and those still to come; the climb is the chart.
 * With no instance the singer follows no plan, and the pages offer the templates.
 *
 * The calendar (`calendarOf`, #245) puts the sessions of every instance on the days: those sung, with their rating, from the
 * check-ins, and those to come from the projection (schedule.ts `project`), which assumes each is sung on its day and every week goes
 * up. Each instance gets a `marker`, its number in the order they were planned, so that two instances are told apart by more than
 * their colour, and `shared` says that its plan's title is also another instance's, so that the page names it by its start day too.
 * A coming session is keyed by its number in the instance, not by its day, so that one the singer moved stays the same entry, and open;
 * a session sung is keyed by its day. Both carry the session's number, which the singer's changes from it (steps, edits) belong to. Within a day the sessions with a time of day come first, by time, then those without, in the
 * order the instances were planned.
 * Only the instance's due session today is offered Start; the others, and the one of a day off, are not. A finished instance has
 * only the sessions it sang, an instance that has not started has only its coming ones, and one with no practice day has no coming
 * session. `weekDays` and `monthWeeks` lay days out, Monday first as the practice-day buttons are.
 */

export type PlanStatus = "not-started" | "due" | "rest" | "done" | "finished";

/** One session of the current week: sung, the next to sing, or still to come. */
export interface SessionRow {
  /** From 1. */
  n: number;
  state: "done" | "next" | "to-come";
}

/** One week of the chart: the climb of the scheduler and how tall to draw it, from 0 to 1. */
export interface ChartWeek extends ClimbWeek {
  height: number;
  state: WeekState;
}

export interface ActivePlan {
  kind: "active";
  /** The plan the instance follows: the singer's own copy of the content over the template's name when they changed it, the template when not. Every reader takes its weeks, sessions and rules from here. */
  plan: SitePlan;
  /** The plan the instance was made from, the library's or the singer's (for one whose plan was deleted, one made of the instance's own copy). */
  template: SitePlan;
  /** The singer changed the content, so the instance does not follow the template. */
  changed: boolean;
  /** The plan it was made from, one of the singer's, was deleted: the instance follows its own copy, which it cannot be put back from. */
  gone: boolean;
  /** The singer stepped the level of some sessions or edited some of them on their own (`Planned.steps`, `Planned.edits`). */
  adjusted: boolean;
  /** The exercises of the singer's copy that the library no longer has, which `plan` leaves out. */
  dropped: string[];
  planned: Planned;
  schedule: Schedule;
  status: PlanStatus;
  /** Whether Start is offered. */
  canStart: boolean;
  /** Today as `YYYY-MM-DD`, the singer's own day. */
  today: string;
  /** The singer has no practice day, so no session is ever due. */
  noDays: boolean;
  /** The sessions of the current week; none once the plan is finished. */
  week: SessionRow[];
  /** The weeks of the climb, or none for a plan whose sessions never get harder. */
  chart: ChartWeek[];
}

export interface PlanView {
  /** The planned instances that have a plan to follow, the library's, the singer's or a copy of their own, in the order they were planned. */
  instances: ActivePlan[];
  /** The library's plans: every one can be planned, again as well. */
  templates: SitePlan[];
}

/** The shortest a bar is drawn, as a part of the tallest, so that level 0 still has one. */
const FLOOR = 0.2;

/** How the week's sessions stand. */
export function weekRows(next: Schedule): SessionRow[] {
  if (next.finished) return [];
  return Array.from({ length: next.sessionsPerWeek }, (_, index) => {
    const n = index + 1;
    return { n, state: n <= next.sessionsDone ? "done" : n === next.sessionsDone + 1 ? "next" : "to-come" };
  });
}

/** The climb to draw: every week with how tall its bar is, or nothing when no week differs from the plan as written. */
export function chartOf(next: Schedule, plan: Pick<SitePlan, "session" | "edits">): ChartWeek[] {
  const climbs = (items: readonly SitePlanItem[]): boolean => items.some((item) => item.kind === "exercise" && item.progress !== undefined);
  if (!climbs(plan.session) && !Object.values(plan.edits ?? {}).some((edit) => climbs(edit.items))) return [];
  const top = Math.max(1, ...next.climb.map((week) => week.level));
  return next.climb.map((week) => ({ ...week, height: FLOOR + (1 - FLOOR) * (week.level / top) }));
}

function statusOf(next: Schedule): PlanStatus {
  if (next.finished) return "finished";
  if (!next.started) return "not-started";
  if (next.doneToday) return "done";
  return next.due ? "due" : "rest";
}

/** The view of one planned instance, which follows `plan`, as of `now`. `template` is the library's plan it was made from (`plan` itself when not given), and `dropped` the exercises of its own copy that the library no longer has. */
export function activeOf(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date, template: SitePlan = plan, dropped: string[] = [], gone = false): ActivePlan {
  const next = schedule(plan, planned, checkins, now);
  const status = statusOf(next);
  return {
    kind: "active",
    plan,
    template,
    changed: planned.content !== undefined,
    gone,
    adjusted: planned.steps !== undefined || planned.edits !== undefined,
    dropped,
    planned,
    schedule: next,
    status,
    canStart: status === "due" || status === "rest",
    today: dayOf(now),
    noDays: planned.days.length === 0,
    week: weekRows(next),
    chart: chartOf(next, plan),
  };
}

/**
 * The instances to show for `planned` as of `now`, and the templates to plan from. An instance of a plan neither the library nor `own` has is not shown (`lostOf` says which of them the
 * Plan page lists). `library` is the library's exercises, to drop from an instance's own copy the ones that are gone and to work out the length of the others (plan-resolve.ts).
 */
export function viewOf(plans: readonly SitePlan[], planned: readonly Planned[], checkins: readonly CheckinRecord[], now: Date, library?: Library, own?: Own): PlanView {
  const instances: ActivePlan[] = [];
  for (const one of planned) {
    const resolved = resolvePlan(plans, one, library, own);
    if (resolved === undefined) continue;
    instances.push(activeOf(resolved.plan, one, checkins, now, templateOf(plans, one, library, own), resolved.dropped, resolved.gone === true));
  }
  return { instances, templates: [...plans] };
}

/**
 * The instances of a plan of the singer's that is deleted and that kept no copy of it, which can happen when the plan is deleted on one device while the instance was
 * changed on another: they cannot be played, and the Plan page lists them so that they can be stopped. An instance of a library plan the library no longer has is not one.
 */
export const lostOf = (plans: readonly SitePlan[], planned: readonly Planned[], own?: Own): Planned[] =>
  planned.filter((one) => isMyPlanId(one.plan) && resolvePlan(plans, one, undefined, own) === undefined);

/** About how long `items` last, in whole minutes and at least one. */
export const itemsMinutes = (items: readonly { seconds: number }[]): number => Math.max(1, Math.round(items.reduce((total, item) => total + item.seconds, 0) / 60));

/** About how long a session of the plan lasts, in whole minutes and at least one, from the plan's items as written: one the singer edited has its own (`itemsMinutes` of its items). */
export const sessionMinutes = (plan: Pick<SitePlan, "session">): number => itemsMinutes(plan.session);

/** One planned instance on the calendar. */
export interface CalendarInstance {
  id: string;
  /** From 1, in the order the instances were planned: shown next to its name, so that colour is never the only sign. */
  marker: number;
  plan: SitePlan;
  planned: Planned;
  status: PlanStatus;
  /** Another instance has a plan with the same title, so the title alone does not name this one. */
  shared: boolean;
  projection: Projection;
}

/** A session on a day: one that was sung, or one that is to come. */
export interface CalendarEntry {
  /** Stable from one draw to the next, for keeping an entry open and its focus: the session's number for a coming one, so a move does not change it. */
  key: string;
  instance: CalendarInstance;
  day: string;
  /** The number of the session in the instance, from 1, which `Planned.moves`, `steps` and `edits` are keyed by: a session sung and one to come alike. */
  session: number;
  kind: "sung" | "coming";
  /** The rating of a session that was sung. */
  rating?: Rating;
  /** The projected session, when it is to come. */
  coming?: ComingSession;
  /** Whether this is the instance's session for today, which Start plays: the first coming one, today, with the instance due. */
  due: boolean;
}

export interface Calendar {
  instances: CalendarInstance[];
  /** Every session of every instance, by day and, within a day, in the order the instances were planned. */
  entries: CalendarEntry[];
}

/** Of two sessions of one day, the earlier time first, and one with no time (or a sung one, which has none on the calendar) after one with a time. */
function byTime(a: CalendarEntry, b: CalendarEntry): number {
  const [x, y] = [a, b].map((entry) => (entry.kind === "coming" ? entry.instance.planned.time : undefined));
  if (x === y) return 0;
  return x === undefined ? 1 : y === undefined ? -1 : x < y ? -1 : 1;
}

/** The calendar of `instances` as of `now`. */
export function calendarOf(instances: readonly ActivePlan[], checkins: readonly CheckinRecord[], now: Date): Calendar {
  const made: CalendarInstance[] = [];
  const entries: CalendarEntry[] = [];
  instances.forEach((one, index) => {
    const projection = project(one.plan, one.planned, checkins, now);
    const instance: CalendarInstance = {
      id: one.planned.id,
      marker: index + 1,
      plan: one.plan,
      planned: one.planned,
      status: one.status,
      shared: instances.some((other) => other !== one && other.plan.title === one.plan.title),
      projection,
    };
    made.push(instance);
    projection.past.forEach((past, at) => entries.push({ key: `${instance.id}/${past.day}`, instance, day: past.day, session: at + 1, kind: "sung", rating: past.rating, due: false }));
    projection.coming.forEach((coming, at) => {
      entries.push({ key: `${instance.id}/s${coming.session}`, instance, day: coming.day, session: coming.session, kind: "coming", coming, due: at === 0 && one.status === "due" });
    });
  });
  entries.sort((a, b) => (a.day === b.day ? byTime(a, b) || a.instance.marker - b.instance.marker : a.day < b.day ? -1 : 1));
  return { instances: made, entries };
}

/** The seven days of the week that has `day`, Monday first. */
export function weekDays(day: string): string[] {
  const weekday = (parseDay(day) as Date).getDay();
  const monday = addDays(day, -((weekday + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

/** The weeks that cover the month of `day`, Monday first, each of seven days; the first and the last may hold days of the months around it. */
export function monthWeeks(day: string): string[][] {
  const month = day.slice(0, 7);
  const weeks: string[][] = [];
  let from = `${month}-01`;
  do {
    const week = weekDays(from);
    weeks.push(week);
    from = addDays(week[6] as string, 1);
  } while (from.slice(0, 7) === month);
  return weeks;
}

/** The first day of the month `count` months from the one of `day`. */
export function shiftMonth(day: string, count: number): string {
  const date = parseDay(day) as Date;
  return dayOf(new Date(date.getFullYear(), date.getMonth() + count, 1));
}
