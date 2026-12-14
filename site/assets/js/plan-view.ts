import type { CheckinRecord } from "./checkin";
import { dayOf, schedule } from "./schedule";
import type { ClimbWeek, Planned, Schedule, SitePlan, WeekState } from "./schedule";

/*
 * What the Plan page and the Today page show, decided with no DOM and with `now` passed in (plan-page.ts and today-page.ts draw
 * it). From the library's plans, the singer's planned instances and the check-ins it works out the instances to show, in the
 * order they were planned, and the templates the singer can plan another from, which are all of the library's plans, whether
 * or not one is planned already. An instance of a plan the library no longer has is left out. Each instance is `active`, one
 * run of the scheduler of its own, which never reads another instance's check-ins: the plan, the scheduler's answer for today,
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
  /** The template. */
  plan: SitePlan;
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
  /** The planned instances the library still has a template for, in the order they were planned. */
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
export function chartOf(next: Schedule, plan: Pick<SitePlan, "session">): ChartWeek[] {
  if (!plan.session.some((item) => item.kind === "exercise" && item.progress !== undefined)) return [];
  const top = Math.max(1, ...next.climb.map((week) => week.level));
  return next.climb.map((week) => ({ ...week, height: FLOOR + (1 - FLOOR) * (week.level / top) }));
}

function statusOf(next: Schedule): PlanStatus {
  if (next.finished) return "finished";
  if (!next.started) return "not-started";
  if (next.doneToday) return "done";
  return next.due ? "due" : "rest";
}

/** The view of one planned instance of `plan` as of `now`. */
export function activeOf(plan: SitePlan, planned: Planned, checkins: readonly CheckinRecord[], now: Date): ActivePlan {
  const next = schedule(plan, planned, checkins, now);
  const status = statusOf(next);
  return {
    kind: "active",
    plan,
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

/** The instances to show for `planned` as of `now`, and the templates to plan from. An instance of a plan the library does not have is not shown. */
export function viewOf(plans: readonly SitePlan[], planned: readonly Planned[], checkins: readonly CheckinRecord[], now: Date): PlanView {
  const instances: ActivePlan[] = [];
  for (const one of planned) {
    const plan = plans.find((candidate) => candidate.id === one.plan);
    if (plan !== undefined) instances.push(activeOf(plan, one, checkins, now));
  }
  return { instances, templates: [...plans] };
}

/** About how long a session lasts, in whole minutes and at least one, from the plan's items as written. */
export const sessionMinutes = (plan: Pick<SitePlan, "session">): number => Math.max(1, Math.round(plan.session.reduce((total, item) => total + item.seconds, 0) / 60));
