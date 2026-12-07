import { readCheckins } from "./checkin";
import type { CheckinRecord } from "./checkin";
import { t } from "./i18n";
import { WEEK, choose, loadChoice, saveChoice, withDay, withStart } from "./plan-choice";
import { newRunStart, sessionMinutes, viewOf } from "./plan-view";
import type { ActivePlan, ChartWeek, PlanView, SessionRow } from "./plan-view";
import { parseDay } from "./schedule";
import type { Choice, SitePlan, Weekday } from "./schedule";
import { KEYS } from "./store-keys";

/*
 * The Plan page (plan/): the library plan the singer follows and where they are in it. The choice (plan, start day, practice
 * days) is read from localStorage (plan-choice.ts) and the check-ins from IndexedDB when the page opens, and plan-view.ts decides
 * what to show; this file draws it. The weekly climb is a list with one item a week, each with a text of its own for assistive
 * technology, the bars being only for the eyes; the current week is marked by an outline, weight and `aria-current`, as well as
 * by colour. Start is a link to the player's page for the session (routines/plan/), which reads the choice itself. The practice
 * days are toggle buttons that save at once; the start day is a date field in "Change schedule". Switching to another plan asks
 * first and starts the new one today, or tomorrow when that plan was already sung today, because the check-ins of a plan count from
 * its start day on and the run that just ended must not become the first session of the new one. A browser that cannot read
 * the check-ins gets a message and nothing else. Nothing here evaluates text.
 */

interface PlanData {
  plans: SitePlan[];
  /** Exercise id to its title in the page language. */
  exercises: Record<string, string>;
}

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`plan page markup is missing ${selector}`);
  return element;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

const hasIndexedDB = (): boolean => {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
};

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

function start(page: HTMLElement): void {
  const data = JSON.parse(must<HTMLElement>(page, "[data-plan-data]").textContent ?? "{}") as PlanData;
  const eyebrow = must<HTMLElement>(page, "[data-eyebrow]");
  const title = must<HTMLElement>(page, "[data-title]");
  const facts = must<HTMLElement>(page, "[data-facts]");
  const headControls = must<HTMLElement>(page, "[data-head-controls]");
  const changeButton = must<HTMLButtonElement>(page, "[data-change]");
  const notice = must<HTMLElement>(page, "[data-notice]");
  const unsupported = must<HTMLElement>(page, "[data-unsupported]");
  const schedulePanel = must<HTMLElement>(page, "[data-schedule]");
  const startInput = must<HTMLInputElement>(page, "[data-start]");
  const empty = must<HTMLElement>(page, "[data-empty]");
  const pickList = must<HTMLElement>(page, "[data-pick-list]");
  const noPlans = must<HTMLElement>(page, "[data-no-plans]");
  const body = must<HTMLElement>(page, "[data-body]");
  const status = must<HTMLElement>(page, "[data-plan-status]");
  const climb = must<HTMLElement>(page, "[data-climb]");
  const climbHint = must<HTMLElement>(page, "[data-climb-hint]");
  const chart = must<HTMLElement>(page, "[data-chart]");
  const rules = must<HTMLElement>(page, "[data-rules]");
  const flat = must<HTMLElement>(page, "[data-flat]");
  const weekSection = must<HTMLElement>(page, "[data-week-section]");
  const weekTitle = must<HTMLElement>(page, "[data-week-title]");
  const sessions = must<HTMLElement>(page, "[data-sessions]");
  const daysView = must<HTMLElement>(page, "[data-days]");
  const noDays = must<HTMLElement>(page, "[data-no-days]");
  const others = must<HTMLElement>(page, "[data-others]");
  const othersSection = must<HTMLElement>(page, "[data-others-section]");
  const playHref = page.dataset["play"] ?? "";

  const lang = document.documentElement.lang || undefined;
  const dayShort = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" });
  const dayWithYear = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" });
  const dayLong = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long" });
  const list = new Intl.ListFormat(lang, { style: "long", type: "disjunction" });

  /** A day as the singer reads it: `16 November`, with the year when it is not this year's. */
  const dayText = (day: string, format = dayShort): string => {
    const date = parseDay(day);
    if (date === undefined) return day;
    return format === dayShort && date.getFullYear() !== new Date().getFullYear() ? dayWithYear.format(date) : format.format(date);
  };
  const titleOf = (id: string): string => data.exercises[id] ?? id;

  const ratingKeys: Readonly<Record<string, string>> = { easy: "checkinEasy", comfortable: "checkinComfortable", "a-bit-hard": "checkinABitHard", "too-hard": "checkinTooHard" };
  const ratingText = (ratings: readonly string[]): string => list.format(ratings.map((rating) => t(ratingKeys[rating] ?? rating).toLowerCase()));

  const weeksText = (plan: SitePlan): string => (plan.weeks === undefined ? t("planOngoing") : t(plan.weeks === 1 ? "planWeeksOne" : "planWeeksMany", { n: plan.weeks }));
  const sessionsText = (n: number): string => t(n === 1 ? "planSessionsOne" : "planSessionsMany", { n });
  const factsText = (plan: SitePlan): string => t("planFacts", { length: weeksText(plan), sessions: sessionsText(plan.sessionsPerWeek) });

  /** What a week adds to the main exercise: `+2 semitones, +8 bpm`, or nothing for a week that is the plan as written. */
  function climbText(week: Pick<ChartWeek, "end" | "tempo">): string {
    const parts: string[] = [];
    if (week.end !== 0) parts.push(t(Math.abs(week.end) === 1 ? "planSemitoneOne" : "planSemitoneMany", { n: signed(week.end) }));
    if (week.tempo !== 0) parts.push(t("planBpm", { n: signed(week.tempo) }));
    return parts.join(", ");
  }

  const notify = (text: string): void => void (notice.textContent = text);

  let choice: Choice | undefined = loadChoice();
  let checkins: CheckinRecord[] = [];

  // ---- the practice days: seven toggles, built once so that the focus stays on the one pressed ----
  const dayButtons = new Map<Weekday, HTMLButtonElement>();
  const monday = new Date(2026, 11, 7);
  const narrow = new Intl.DateTimeFormat(lang, { weekday: "narrow" });
  const long = new Intl.DateTimeFormat(lang, { weekday: "long" });
  WEEK.forEach((weekday, index) => {
    const date = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index);
    const button = element("button", "plan-day", narrow.format(date));
    button.type = "button";
    button.setAttribute("aria-label", long.format(date));
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      if (choice === undefined) return;
      const on = button.getAttribute("aria-pressed") !== "true";
      apply(withDay(choice, weekday, on), () => {
        const names = WEEK.filter((day) => dayButtons.get(day)?.getAttribute("aria-pressed") === "true").map((day) => dayButtons.get(day)?.getAttribute("aria-label") ?? "");
        notify(names.length === 0 ? t("planDaysNone") : t("planDaysSaved", { days: new Intl.ListFormat(lang, { style: "long", type: "conjunction" }).format(names) }));
      });
    });
    dayButtons.set(weekday, button);
    daysView.append(button);
  });

  /** Stores `next` and draws it; a browser that will not store it leaves the page as it was and says so. */
  function apply(next: Choice, after?: () => void): void {
    if (!saveChoice(next)) {
      notify(t("planSaveFailed"));
      render();
      return;
    }
    choice = next;
    render();
    after?.();
  }

  /** A plan picked from the list: asks first when it would replace one the singer is following. */
  function pick(plan: SitePlan, replaces?: SitePlan): void {
    if (replaces !== undefined && !window.confirm(t("planSwitchConfirm", { plan: plan.title, current: replaces.title }))) return;
    apply(choose(plan, newRunStart(plan.id, checkins, new Date()), choice), () => {
      title.focus();
      notify(t("planSwitched", { plan: plan.title }));
    });
  }

  function planCard(plan: SitePlan, label: string, name: string, onPick: () => void, kind: "card" | "row"): HTMLElement {
    const item = element("li", kind === "card" ? "plan-pick" : "plan-other");
    const text = element("div", "plan-pick-text");
    text.append(element("b", "plan-pick-title", plan.title), element("span", "plan-pick-facts", factsText(plan)));
    if (kind === "card" && plan.description) text.append(element("span", "plan-pick-description", plan.description));
    const button = element("button", kind === "card" ? "band-link" : "plan-switch", label);
    button.type = "button";
    button.setAttribute("aria-label", name);
    button.addEventListener("click", onPick);
    item.append(text, button);
    return item;
  }

  // ---- the draw ----
  function drawChart(view: ActivePlan): void {
    const showEnd = view.chart.some((week) => week.end !== 0);
    climb.hidden = view.chart.length === 0;
    flat.hidden = view.chart.length > 0;
    climbHint.textContent = showEnd ? t("planClimbHintEnd") : t("planClimbHintTempo");
    chart.style.setProperty("--weeks", String(view.chart.length));
    chart.replaceChildren(
      ...view.chart.map((week) => {
        const item = element("li", "plan-week-bar");
        item.dataset["state"] = week.state;
        if (week.state === "current") item.setAttribute("aria-current", "step");
        const primary = showEnd ? signed(week.end) : signed(week.tempo);
        const secondary = showEnd && week.tempo !== 0 ? t("planBpm", { n: signed(week.tempo) }) : "";
        const bar = element("span", "plan-bar");
        bar.style.height = `${Math.round(week.height * 100)}%`;
        const track = element("span", "plan-bar-track");
        track.append(bar);
        const label = element("span", "plan-bar-label");
        const weekLabel = element("b", "plan-bar-week");
        weekLabel.append(element("span", "plan-week-word", `${t("planWeekWord")} `), String(week.week));
        label.append(weekLabel, element("span", "plan-bar-sub", secondary));
        for (const visible of [label, track]) visible.setAttribute("aria-hidden", "true");
        const top = element("span", "plan-bar-top", primary);
        top.setAttribute("aria-hidden", "true");
        const spoken = element(
          "span",
          "visually-hidden",
          `${t("planWeekN", { n: week.week })}: ${climbText(week) || t("planAsWritten")}${week.state === "current" ? ` (${t("planCurrentWeek")})` : week.state === "done" ? ` (${t("planWeekDone")})` : ""}`,
        );
        item.append(top, track, label, spoken);
        return item;
      }),
    );
    const { advance, hold } = view.plan.rules;
    const parts = [t("planRulesAdvance", { ratings: ratingText(advance) })];
    if (hold.length > 0) parts.push(t("planRulesHold", { ratings: ratingText(hold) }));
    rules.textContent = parts.join(" ");
  }

  /** When the next session is, for the row that stands for it. */
  function whenText(view: ActivePlan): string {
    if (view.status === "due") return t("planToday");
    return view.schedule.next === null ? "" : dayText(view.schedule.next, dayLong);
  }

  function sessionRow(view: ActivePlan, row: SessionRow): HTMLElement {
    const item = element("li", "plan-session");
    item.dataset["state"] = row.state;
    const head = element("div", "plan-session-head");
    head.append(element("b", "plan-session-n", t("planSessionN", { n: row.n })));
    const middle = element("div", "plan-session-body");
    const side = element("div", "plan-session-side");
    if (row.state === "done") {
      const done = element("span", "plan-session-done");
      const mark = element("span", "plan-check", "✓");
      mark.setAttribute("aria-hidden", "true");
      done.append(mark, t("planSessionDone"));
      side.append(done);
    } else if (row.state === "next") {
      const when = whenText(view);
      if (when) head.append(element("span", "plan-session-when", when));
      const items = element("ul", "plan-items");
      for (const scheduled of view.schedule.items) {
        items.append(element("li", scheduled.kind === "pause" ? "plan-item plan-item-rest" : "plan-item", scheduled.kind === "pause" ? t("planRest", { n: scheduled.seconds }) : titleOf(scheduled.id)));
      }
      middle.append(items);
      const current = view.schedule.climb.find((week) => week.state === "current");
      const level = current === undefined ? "" : climbText(current);
      middle.append(element("span", "plan-session-meta", [t("planMinutes", { n: sessionMinutes(view.plan) }), level].filter(Boolean).join(" · ")));
      if (view.canStart) {
        const link = element("a", "plan-start", view.status === "due" ? t("planStart") : t("planStartAnyway"));
        link.href = playHref;
        side.append(link);
      }
    } else {
      middle.append(element("span", "plan-session-meta", t("planToCome")));
    }
    item.append(head, middle, side);
    return item;
  }

  function statusText(view: ActivePlan): string {
    switch (view.status) {
      case "finished":
        return t("planStatusFinished", { plan: view.plan.title });
      case "not-started":
        return t("planStatusNotStarted", { date: dayText(view.choice.start) });
      case "due":
        return t("planStatusDue");
      case "rest":
        return t("planStatusRest");
      default:
        return view.schedule.next === null ? t("planStatusDoneNoNext") : t("planStatusDone", { day: dayText(view.schedule.next, dayLong) });
    }
  }

  function drawActive(view: ActivePlan): void {
    eyebrow.textContent = t("planYourPlan");
    title.textContent = view.plan.title;
    const started = t(view.status === "not-started" ? "planStarts" : "planStarted", { facts: factsText(view.plan), date: dayText(view.choice.start) });
    facts.textContent = started;
    status.textContent = statusText(view);
    startInput.value = view.choice.start;
    for (const [weekday, button] of dayButtons) button.setAttribute("aria-pressed", String(view.choice.days.includes(weekday)));
    noDays.hidden = !view.noDays;

    drawChart(view);

    weekSection.hidden = view.status === "finished";
    const { schedule } = view;
    weekTitle.textContent = schedule.weeks === undefined ? t("planWeekOngoing", { week: schedule.week }) : t("planWeekOf", { week: schedule.week, weeks: schedule.weeks });
    sessions.replaceChildren(...view.week.map((row) => sessionRow(view, row)));

    const finished = view.schedule.finished;
    const again = (plan: SitePlan): boolean => finished && plan.id === view.plan.id;
    othersSection.hidden = view.others.length === 0;
    others.replaceChildren(
      ...view.others.map((plan) =>
        planCard(plan, t(again(plan) ? "planAgain" : "planSwitch"), t(again(plan) ? "planAgainLabel" : "planSwitchLabel", { plan: plan.title }), () => pick(plan, finished ? undefined : view.plan), "row"),
      ),
    );
  }

  function drawNone(plans: SitePlan[]): void {
    title.textContent = t("plan");
    facts.textContent = "";
    noPlans.hidden = plans.length > 0;
    pickList.replaceChildren(...plans.map((plan) => planCard(plan, t("planChoose"), t("planChooseLabel", { plan: plan.title }), () => pick(plan), "card")));
  }

  function render(): void {
    const view: PlanView = viewOf(data.plans, choice, checkins, new Date());
    const active = view.kind === "active";
    empty.hidden = active;
    body.hidden = !active;
    headControls.hidden = !active;
    if (!active) schedulePanel.hidden = true;
    eyebrow.hidden = !active;
    changeButton.setAttribute("aria-expanded", String(!schedulePanel.hidden));
    if (view.kind === "active") drawActive(view);
    else drawNone(view.plans);
  }

  changeButton.addEventListener("click", () => {
    schedulePanel.hidden = !schedulePanel.hidden;
    changeButton.setAttribute("aria-expanded", String(!schedulePanel.hidden));
    if (!schedulePanel.hidden) startInput.focus();
  });

  startInput.addEventListener("change", () => {
    if (choice === undefined) return;
    if (parseDay(startInput.value) === undefined) {
      startInput.value = choice.start;
      return;
    }
    apply(withStart(choice, startInput.value), () => notify(t("planStartSaved", { date: dayText(startInput.value) })));
  });

  // Another tab changed the choice.
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== KEYS.plan) return;
    choice = loadChoice();
    render();
  });

  // The check-ins are in IndexedDB: read them before drawing. Coming back from the player to a page the browser kept in its
  // back/forward cache reads them again, so the session just sung is counted.
  const load = async (): Promise<boolean> => {
    if (!hasIndexedDB()) return false;
    try {
      checkins = await readCheckins();
      return true;
    } catch {
      return false;
    }
  };
  void load().then((ok) => {
    if (!ok) {
      unsupported.hidden = false;
      headControls.hidden = true;
      return;
    }
    render();
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    choice = loadChoice();
    void load().then((ok) => ok && render());
  });
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-plan-page]");
if (page) start(page);
