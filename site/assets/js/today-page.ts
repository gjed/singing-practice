import { BUILT_IN_SETTINGS, formatNote } from "@singing-practice/engine";
import { readCheckins } from "./checkin";
import type { CheckinRecord } from "./checkin";
import { loadFavourites } from "./favourites";
import { t } from "./i18n";
import { loadChoice } from "./plan-choice";
import { planWords } from "./plan-text";
import { sessionMinutes, viewOf } from "./plan-view";
import type { ActivePlan } from "./plan-view";
import { initNotePickers, showNote } from "./note-picker";
import { offsetOf } from "./progress";
import { RANGE_CHANGED, loadRange, saveRange } from "./range";
import { loadRoutines, routineQuery } from "./routines";
import { parseDay } from "./schedule";
import { KEYS } from "./store-keys";
import { listTakes } from "./take";
import type { TakeInfo } from "./take";
import { listTracks } from "./track";
import type { TrackInfo } from "./track";
import { DAILY_WARM_UP, greetingOf, itemDetail, latestTake, quickRoutines, rangeCard, routineMinutes, stripLabel, stripOf, takeDay, weekOf } from "./today";
import type { ExerciseInfo, LibraryRoutine, RangeCard } from "./today";
import type { SitePlan } from "./schedule";

/*
 * The Today page (the home page): what to sing now and where the singer stands. The plan choice, the saved range, the singer's
 * routines and favourites are read from localStorage, and the check-ins, takes and tracks from IndexedDB, when the page opens and
 * again when another tab changes them or the browser brings the page back from its back/forward cache, so a session just sung is
 * counted. What the plan asks today is the Plan page's (plan-view.ts and the words of plan-text.ts), the top notes are the
 * Progress page's bands (progress.ts), and today.ts holds what only this page needs; this file draws it. The strip and the week's
 * dots are for the eyes: the strip is one image with a text alternative that names each item, and each day is named in text.
 * Start is a link to the player's page for the session (routines/plan/), which reads the choice itself. Nothing here evaluates text.
 */

interface TodayData {
  plans: SitePlan[];
  /** Exercise id to its title in the page language and its category. */
  exercises: Record<string, ExerciseInfo>;
  routines: LibraryRoutine[];
}

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`today page markup is missing ${selector}`);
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

const exercisesText = (n: number): string => t(n === 1 ? "routineExercise" : "routineExercises", { n });

function start(page: HTMLElement): void {
  const data = JSON.parse(must<HTMLElement>(page, "[data-today-data]").textContent ?? "{}") as TodayData;
  const date = must<HTMLElement>(page, "[data-date]");
  const greeting = must<HTMLElement>(page, "[data-greeting]");
  const planLink = must<HTMLAnchorElement>(page, "[data-plan-link]");
  const planLinkText = must<HTMLElement>(page, "[data-plan-link-text]");
  const unsupported = must<HTMLElement>(page, "[data-unsupported]");
  const hero = must<HTMLElement>(page, "[data-hero]");
  const session = must<HTMLElement>(page, "[data-session]");
  const eyebrow = must<HTMLElement>(page, "[data-eyebrow]");
  const sessionTitle = must<HTMLElement>(page, "[data-session-title]");
  const summary = must<HTMLElement>(page, "[data-summary]");
  const status = must<HTMLElement>(page, "[data-status]");
  const strip = must<HTMLElement>(page, "[data-strip]");
  const items = must<HTMLElement>(page, "[data-items]");
  const startLink = must<HTMLAnchorElement>(page, "[data-start]");
  const openPlan = must<HTMLElement>(page, "[data-open-plan]");
  const pick = must<HTMLElement>(page, "[data-pick]");
  const warmUp = must<HTMLAnchorElement>(page, "[data-warm-up]");
  const rangeTitle = must<HTMLElement>(page, "#today-range-title");
  const rangeView = must<HTMLElement>(page, "[data-range-view]");
  const rangeSetup = must<HTMLFormElement>(page, "[data-range-setup]");
  const setupStart = must<HTMLInputElement>(rangeSetup, "[data-setup-start]");
  const setupEnd = must<HTMLInputElement>(rangeSetup, "[data-setup-end]");
  const setupError = must<HTMLElement>(rangeSetup, "[data-setup-error]");
  const rangeStatus = must<HTMLElement>(page, "[data-range-status]");
  const rangeChart = must<HTMLElement>(page, "[data-range-chart]");
  const rangeAxis = must<HTMLElement>(page, "[data-range-axis]");
  const rangeBand = must<HTMLElement>(page, "[data-range-band]");
  const rangeHigh = must<HTMLElement>(page, "[data-range-high]");
  const rangeLow = must<HTMLElement>(page, "[data-range-low]");
  const rangeText = must<HTMLElement>(page, "[data-range-text]");
  const markWeek = must<HTMLElement>(page, '[data-mark="week"]');
  const markLast = must<HTMLElement>(page, '[data-mark="last"]');
  const weekCard = must<HTMLElement>(page, "[data-week-card]");
  const days = must<HTMLElement>(page, "[data-days]");
  const weekText = must<HTMLElement>(page, "[data-week-text]");
  const takeCard = must<HTMLElement>(page, "[data-take-card]");
  const takeName = must<HTMLElement>(page, "[data-take-name]");
  const takeMeta = must<HTMLElement>(page, "[data-take-meta]");
  const quickCard = must<HTMLElement>(page, "[data-quick-card]");
  const quickTitle = must<HTMLElement>(quickCard, ".today-card-title");
  const quickBody = must<HTMLElement>(quickCard, ".today-card-text");
  const routinesList = must<HTMLElement>(page, "[data-routines-list]");
  const playHref = page.dataset["play"] ?? "";
  const routinesBase = page.dataset["routines"] ?? "";

  const lang = document.documentElement.lang || undefined;
  const words = planWords(t, lang);
  const dateFormat = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long" });
  const dayNarrow = new Intl.DateTimeFormat(lang, { weekday: "narrow" });
  const dayLong = new Intl.DateTimeFormat(lang, { weekday: "long" });
  const known = new Set(Object.keys(data.exercises));

  let choice = loadChoice();
  let checkins: CheckinRecord[] = [];
  let readable = true;
  let takes: TakeInfo[] = [];
  let tracks: TrackInfo[] = [];

  // ---- the header ----
  function planLinkOf(view: ActivePlan): string {
    const plan = view.plan.title;
    if (view.status === "finished") return t("todayPlanLinkFinished", { plan });
    if (view.status === "not-started") return t("todayPlanLinkNotStarted", { plan, date: words.dayText(view.choice.start) });
    const { week, weeks } = view.schedule;
    return weeks === undefined ? t("todayPlanLinkOngoing", { plan, week }) : t("todayPlanLink", { plan, week, weeks });
  }

  function drawHead(now: Date, view: ReturnType<typeof viewOf> | undefined): void {
    date.textContent = dateFormat.format(now);
    const greetingKey = { morning: "todayGreetingMorning", afternoon: "todayGreetingAfternoon", evening: "todayGreetingEvening" }[greetingOf(now.getHours())];
    greeting.textContent = t(greetingKey);
    planLink.hidden = view?.kind !== "active";
    if (view?.kind === "active") planLinkText.textContent = planLinkOf(view);
  }

  // ---- today's session ----
  function drawSession(view: ActivePlan): void {
    const canStart = view.canStart;
    const finished = view.status === "finished";
    eyebrow.hidden = finished;
    eyebrow.textContent = t(canStart ? "planSession" : "todayNextSession");
    sessionTitle.textContent = view.plan.title;

    const exercises = view.plan.session.filter((item) => item.kind === "exercise").length;
    summary.hidden = finished;
    summary.textContent = t("todaySummary", { exercises: exercisesText(exercises), minutes: t("planMinutes", { n: sessionMinutes(view.plan) }) });
    status.textContent = view.noDays ? `${words.statusText(view)} ${t("planNoDays")}` : words.statusText(view);

    const segments = stripOf(view.schedule.items, data.exercises);
    strip.hidden = items.hidden = segments.length === 0;
    strip.setAttribute("aria-label", t("todayStripLabel", { items: stripLabel(segments, t) }));
    strip.replaceChildren(
      ...segments.map((segment) => {
        const part = element("span", segment.kind === "pause" ? "today-segment today-segment-rest" : "today-segment");
        part.style.setProperty("--flex", String(Math.max(1, segment.seconds)));
        if (segment.kind === "exercise" && segment.category !== undefined) part.style.setProperty("--segment", `var(--strip-${segment.category})`);
        return part;
      }),
    );
    items.replaceChildren(
      ...view.schedule.items.map((item, index) => {
        const row = element("li", item.kind === "pause" ? "today-item today-item-rest" : "today-item");
        const segment = segments[index];
        const dot = element("span", "today-dot");
        dot.setAttribute("aria-hidden", "true");
        if (segment?.kind === "exercise" && segment.category !== undefined) dot.style.setProperty("--segment", `var(--strip-${segment.category})`);
        const label = element("span", "today-item-text");
        if (item.kind === "pause") {
          label.append(t("planRest", { n: item.seconds }));
          row.append(dot, label);
        } else {
          label.append(element("b", "today-item-title", segment?.kind === "exercise" ? segment.title : item.id));
          const detail = itemDetail(item, t, words.climbText);
          if (detail !== "") label.append(" ", element("span", "today-item-detail", detail));
          row.append(dot, label, element("span", "today-item-time", t("routineMinutes", { n: Math.max(1, Math.round(item.seconds / 60)) })));
        }
        return row;
      }),
    );

    status.hidden = false;
    pick.hidden = warmUp.hidden = true;
    startLink.hidden = !canStart;
    startLink.href = playHref;
    startLink.textContent = view.status === "due" ? t("todayStart") : t("planStartAnyway");
    openPlan.hidden = canStart;
  }

  /** With no plan chosen: Pick a plan, and the daily warm-up, which the player plays. */
  function drawOffer(): void {
    eyebrow.hidden = summary.hidden = false;
    eyebrow.textContent = t("planSession");
    sessionTitle.textContent = t("todayNoPlanTitle");
    summary.textContent = t("todayNoPlanBody");
    status.hidden = strip.hidden = items.hidden = startLink.hidden = openPlan.hidden = true;
    pick.hidden = false;
    const routine = data.routines.find((candidate) => candidate.id === DAILY_WARM_UP);
    warmUp.hidden = routine === undefined;
    if (routine) {
      warmUp.href = `${routinesBase}${routine.id}/`;
      warmUp.textContent = t("todayWarmUp", { title: routine.title, minutes: t("routineMinutes", { n: routineMinutes(routine.seconds) }) });
    }
  }

  // ---- the range ----
  const noteSentence = (card: RangeCard): string => {
    const { thisWeek, lastWeek } = card;
    if (thisWeek !== undefined && lastWeek !== undefined) {
      const key = thisWeek > lastWeek ? "todayRangeUp" : thisWeek < lastWeek ? "todayRangeDown" : "todayRangeSame";
      return t(key, { note: formatNote(thisWeek), last: formatNote(lastWeek) });
    }
    if (thisWeek !== undefined) return t("todayRangeNow", { note: formatNote(thisWeek) });
    if (lastWeek !== undefined) return t("todayRangeLast", { note: formatNote(lastWeek) });
    return t("todayRangeNone");
  };

  function drawMark(mark: HTMLElement, midi: number | undefined, card: RangeCard, key: string, side: "above" | "below"): void {
    mark.hidden = midi === undefined;
    if (midi === undefined) return;
    mark.style.top = `${offsetOf(card.axis, midi)}%`;
    mark.dataset["side"] = side;
    must<HTMLElement>(mark, "[data-mark-label]").textContent = t(key, { note: formatNote(midi) });
  }

  function drawRange(card: RangeCard): void {
    const { axis } = card;
    rangeAxis.replaceChildren(
      ...axis.ticks.map((tick) => {
        const label = element("span", "progress-tick", formatNote(tick));
        label.style.top = `${offsetOf(axis, tick)}%`;
        return label;
      }),
    );
    rangeBand.style.top = `${offsetOf(axis, card.high)}%`;
    rangeBand.style.bottom = `${100 - offsetOf(axis, card.low)}%`;
    rangeHigh.textContent = formatNote(card.high);
    rangeLow.textContent = formatNote(card.low);
    // The two lines sit on opposite sides of themselves, the higher one above, so their names never run into each other.
    const weekBelow = card.thisWeek !== undefined && card.lastWeek !== undefined && card.thisWeek < card.lastWeek;
    drawMark(markWeek, card.thisWeek, card, "todayRangeThisWeek", weekBelow ? "below" : "above");
    drawMark(markLast, card.lastWeek, card, "todayRangeLastWeek", weekBelow ? "above" : "below");
    const text = noteSentence(card);
    rangeText.textContent = text;
    rangeChart.setAttribute("aria-label", t("todayRangeLabel", { low: formatNote(card.low), high: formatNote(card.high), text }));
  }

  // ---- the week ----
  function drawWeek(view: ActivePlan, now: Date): void {
    const week = weekOf(view.plan, view.choice, checkins, now);
    days.replaceChildren(
      ...week.days.map((day) => {
        const date = parseDay(day.day) as Date;
        const item = element("li", "today-day");
        if (day.today) item.dataset["today"] = "";
        const dot = element("span", "today-day-dot");
        dot.dataset["state"] = day.state;
        dot.setAttribute("aria-hidden", "true");
        const letter = element("span", undefined, dayNarrow.format(date));
        letter.setAttribute("aria-hidden", "true");
        const state = t({ done: "todayStateDone", todo: "todayStateTodo", missed: "todayStateMissed", off: "todayStateOff" }[day.state]);
        item.append(letter, dot, element("span", "visually-hidden", t(day.today ? "todayDayToday" : "todayDay", { day: dayLong.format(date), state })));
        return item;
      }),
    );
    const base = week.total === 0 ? t("todayWeekNone") : t("todayWeekDone", { done: week.done, total: week.total });
    weekText.textContent = week.completesToday ? `${base} ${t("todayWeekCompletes")}` : base;
  }

  // ---- the last recording ----
  function drawTake(now: Date): void {
    const take = latestTake(takes);
    takeCard.hidden = take === undefined;
    if (take === undefined) return;
    const track = tracks.find((candidate) => candidate.id === take.track);
    takeName.textContent = track?.title ?? take.name;
    takeMeta.textContent = ["", ...(track === undefined ? [] : [take.name]), takeDay(take.recordedAt, now, lang)].join(" · ");
  }

  // ---- quick routines ----
  function drawQuick(withPlan: boolean): void {
    // With no plan the daily warm-up is offered in the session card already.
    const quick = quickRoutines(data.routines, loadRoutines(), loadFavourites(), known, withPlan ? undefined : DAILY_WARM_UP);
    quickCard.hidden = false;
    quickTitle.textContent = t(withPlan ? "todayQuickTitle" : "todayQuickTitleNone");
    quickBody.textContent = t(withPlan ? "todayQuickBody" : "todayQuickBodyNone");
    routinesList.replaceChildren(
      ...quick.map((routine) => {
        const item = element("li");
        const link = element("a", "today-routine");
        const name = routine.kind === "favourites" ? t("tab-favourites") : routine.title;
        link.href = routine.kind === "library" ? `${routinesBase}${routine.id}/` : routine.kind === "mine" ? `${routinesBase}mine/${routineQuery(routine.id)}` : `${routinesBase}favourites/`;
        link.append(element("span", "today-routine-title", name), element("span", "today-routine-time", routine.kind === "library" ? t("routineMinutes", { n: routine.minutes }) : exercisesText(routine.exercises)));
        item.append(link);
        return item;
      }),
    );
  }

  function render(): void {
    const now = new Date();
    hero.hidden = false;
    const view = viewOf(data.plans, choice, checkins, now);
    // A plan whose progress cannot be read is not drawn: the page would offer a session it cannot place.
    const active = readable && view.kind === "active" ? view : undefined;
    unsupported.hidden = readable;
    drawHead(now, active);

    session.hidden = view.kind === "active" && !readable;
    if (active) drawSession(active);
    else if (view.kind === "none") drawOffer();

    const range = loadRange();
    rangeView.hidden = range === undefined;
    rangeSetup.hidden = range !== undefined;
    if (range) drawRange(rangeCard(range, checkins, now));

    // A finished plan asks for no session, so there is no week to count.
    weekCard.hidden = active === undefined || active.status === "finished";
    if (active) drawWeek(active, now);
    drawTake(now);
    // The daily warm-up is left out of the quick routines only when the session card offers it, which is when no plan is chosen.
    drawQuick(view.kind !== "none");
  }

  // The check-ins and the takes are in IndexedDB: read them before drawing the parts that need them.
  async function load(): Promise<void> {
    if (!hasIndexedDB()) {
      readable = false;
      return;
    }
    try {
      checkins = await readCheckins();
      readable = true;
    } catch {
      checkins = [];
      readable = false;
    }
    try {
      [takes, tracks] = await Promise.all([listTakes(), listTracks()]);
    } catch {
      takes = [];
      tracks = [];
    }
  }

  // ---- the range setup of a singer with no range saved: the pickers start at the player's own defaults, as My range's do ----
  initNotePickers(rangeSetup);
  showNote(setupStart, formatNote(BUILT_IN_SETTINGS.start));
  showNote(setupEnd, formatNote(BUILT_IN_SETTINGS.end));
  const setupErrors = { "invalid-start": t("rangeInvalidStart"), "invalid-end": t("rangeInvalidEnd"), "start-above-end": t("rangeStartAboveEnd"), storage: t("rangeStorage") };
  rangeSetup.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = saveRange(setupStart.value, setupEnd.value);
    if (!result.ok) {
      setupError.textContent = setupErrors[result.error];
      return;
    }
    // Saving announced the change, so the card is the band already and the nav's range card has followed; the form is gone, so the focus moves to the card.
    setupError.textContent = "";
    rangeStatus.textContent = t("todayRangeSaved", { low: result.range.start, high: result.range.end });
    rangeTitle.focus();
  });

  void load().then(render);

  // Another tab changed what the page reads, or the range was saved or forgotten here.
  const watched: readonly string[] = [KEYS.plan, KEYS.range, KEYS.routines, KEYS.favourites];
  window.addEventListener("storage", (event) => {
    if (event.key !== null && !watched.includes(event.key)) return;
    choice = loadChoice();
    render();
  });
  document.addEventListener(RANGE_CHANGED, render);
  // Coming back from the player to a page the browser kept in its back/forward cache reads everything again, so the session just sung is counted.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    choice = loadChoice();
    void load().then(render);
  });
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-today]");
if (page) start(page);
