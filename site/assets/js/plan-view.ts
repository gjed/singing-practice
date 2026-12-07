import type { CheckinRecord } from "./checkin";
import { addDays, dayOf, planPlayed, schedule } from "./schedule";
import type { ClimbWeek, Choice, Schedule, SitePlan, WeekState } from "./schedule";

/*
 * What the Plan page shows, decided with no DOM and with `now` passed in (plan-page.ts draws it). From the library's plans,
 * the singer's choice and the check-ins it works out one of two things:
 *
 * - `none`: no plan to follow, because none was chosen, or the one chosen is no longer in the library. The page offers the
 *   library's plans.
 * - `active`: the plan, the scheduler's answer for today, and one `status`:
 *   - `not-started`: the start day has not come; nothing counts yet, so nothing is offered.
 *   - `due`: today is a practice day and no session was sung today. Start plays it.
 *   - `rest`: started, not finished, but today is not a practice day and no session was sung. A session sung today still counts
 *     (schedule.ts), so Start is offered, labelled as a session on a day off.
 *   - `done`: a session was sung today. A second one would not count, and the next one is not for today, so nothing is offered.
 *   - `finished`: the plan's last week is done.
 *   A plan whose sessions never get harder (no item has a `progress`) has no chart; one that does has a bar for every week, the
 *   first included, at level 0.
 *   The week's sessions are one row each, those that counted, the next one and those still to come; the climb is the chart.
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
  plan: SitePlan;
  choice: Choice;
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
  /** The plans the singer can switch to: the others, and the same one again once it is finished. */
  others: SitePlan[];
}

export interface NoPlan {
  kind: "none";
  plans: SitePlan[];
}

export type PlanView = NoPlan | ActivePlan;

/**
 * The first day of a new run of plan `id` begun on `now`: today, or tomorrow when a session of that plan was already sung today.
 * The scheduler counts every check-in of a plan from the start day on (schedule.ts), so a run begun today would take the session
 * just sung, of the run that ended or of an earlier choice of the same plan, as its first.
 */
export function newRunStart(id: string, checkins: readonly CheckinRecord[], now: Date): string {
  const today = dayOf(now);
  const sungToday = checkins.some((record) => record.played === planPlayed(id) && dayOf(new Date(record.at)) === today);
  return sungToday ? addDays(today, 1) : today;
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

/** The plan to follow for `choice` as of `now`, or the plans to pick from. A choice of a plan the library does not have is no choice. */
export function viewOf(plans: readonly SitePlan[], choice: Choice | undefined, checkins: readonly CheckinRecord[], now: Date): PlanView {
  const plan = choice === undefined ? undefined : plans.find((candidate) => candidate.id === choice.plan);
  if (choice === undefined || plan === undefined) return { kind: "none", plans: [...plans] };
  const next = schedule(plan, choice, checkins, now);
  const status = statusOf(next);
  return {
    kind: "active",
    plan,
    choice,
    schedule: next,
    status,
    canStart: status === "due" || status === "rest",
    today: dayOf(now),
    noDays: choice.days.length === 0,
    week: weekRows(next),
    chart: chartOf(next, plan),
    others: plans.filter((candidate) => candidate.id !== plan.id || next.finished),
  };
}

/** About how long a session lasts, in whole minutes and at least one, from the plan's items as written. */
export const sessionMinutes = (plan: Pick<SitePlan, "session">): number => Math.max(1, Math.round(plan.session.reduce((total, item) => total + item.seconds, 0) / 60));
