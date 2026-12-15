import { formatNote } from "@singing-practice/engine";
import { readCheckins } from "./checkin";
import type { CheckinRecord } from "./checkin";
import { loadFavourites } from "./favourites";
import { t } from "./i18n";
import { loadPlanned, plannedQuery } from "./plan-choice";
import { libraryOf } from "./plan-content";
import { planWords } from "./plan-text";
import { ownOf } from "./plan-resolve";
import { itemsMinutes, viewOf } from "./plan-view";
import type { ActivePlan } from "./plan-view";
import { offsetOf } from "./progress";
import { RANGE_CHANGED, loadRange } from "./range";
import { bindPresets } from "./range-presets";
import { loadRoutines, routineQuery } from "./routines";
import { parseDay, project } from "./schedule";
import { KEYS } from "./store-keys";
import { listTakes } from "./take";
import type { TakeInfo } from "./take";
import { listTracks, trackLabel } from "./track";
import type { TrackInfo } from "./track";
import { DAILY_WARM_UP, greetingOf, itemDetail, latestTake, quickRoutines, rangeCard, routineMinutes, stripLabel, stripOf, takeDay, weekOf } from "./today";
import type { ExerciseInfo, LibraryRoutine, RangeCard } from "./today";
import type { Planned, SitePlan } from "./schedule";

/*
 * The Today page (the home page): what to sing now and where the singer stands. The planned instances, the saved range, the singer's
 * routines and favourites are read from localStorage, and the check-ins, takes and tracks from IndexedDB, when the page opens and
 * again when another tab changes them or the browser brings the page back from its back/forward cache, so a session just sung is
 * counted. What each plan asks today is the Plan page's (plan-view.ts and the words of plan-text.ts), one session for each planned
 * instance, those that can be sung first, the top notes are the
 * Progress page's bands (progress.ts), and today.ts holds what only this page needs; this file draws it. The strip and the week's
 * dots are for the eyes: the strip is one image with a text alternative that names each item, and each day is named in text.
 * Start is a link to the player's page for the session of that instance (routines/plan/?planned=<id>), which reads the instance
 * itself. With no instance the page offers the Plan page and the daily warm-up. Nothing here evaluates text.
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
  const offer = must<HTMLElement>(page, "[data-offer]");
  const sessionList = must<HTMLElement>(page, "[data-session-list]");
  const sessionTemplate = must<HTMLTemplateElement>(page, "[data-session-template]");
  const warmUp = must<HTMLAnchorElement>(page, "[data-warm-up]");
  const rangeTitle = must<HTMLElement>(page, "#today-range-title");
  const rangeView = must<HTMLElement>(page, "[data-range-view]");
  const rangeSetup = must<HTMLElement>(page, "[data-range-setup]");
  const rangeLink = must<HTMLAnchorElement>(page, "[data-range-link]");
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
  const weekCards = must<HTMLElement>(page, "[data-week-cards]");
  const weekTemplate = must<HTMLTemplateElement>(page, "[data-week-template]");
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
  const library = libraryOf(Object.fromEntries(Object.entries(data.exercises).flatMap(([id, info]) => (info.source === undefined ? [] : [[id, info.source]]))));

  let planned: Planned[] = loadPlanned();
  let checkins: CheckinRecord[] = [];
  let readable = true;
  let takes: TakeInfo[] = [];
  let tracks: TrackInfo[] = [];

  // ---- the header ----
  function planLinkOf(views: readonly ActivePlan[]): string {
    const [only] = views;
    if (only === undefined || views.length > 1) return t("todayPlanLinkMany", { n: views.length });
    const plan = only.plan.title;
    if (only.status === "finished") return t("todayPlanLinkFinished", { plan });
    if (only.status === "not-started") return t("todayPlanLinkNotStarted", { plan, date: words.dayText(only.planned.start) });
    const { week, weeks } = only.schedule;
    return weeks === undefined ? t("todayPlanLinkOngoing", { plan, week }) : t("todayPlanLink", { plan, week, weeks });
  }

  function drawHead(now: Date, views: readonly ActivePlan[]): void {
    date.textContent = dateFormat.format(now);
    const greetingKey = { morning: "todayGreetingMorning", afternoon: "todayGreetingAfternoon", evening: "todayGreetingEvening" }[greetingOf(now.getHours())];
    greeting.textContent = t(greetingKey);
    planLink.hidden = views.length === 0;
    if (views.length > 0) planLinkText.textContent = planLinkOf(views);
  }

  // ---- today's sessions: one for each planned instance ----
  /** The order of the sessions: what can be sung today first, then a day off, a session already sung, a plan not started and one finished. */
  const RANK: Readonly<Record<ActivePlan["status"], number>> = { due: 0, rest: 1, done: 2, "not-started": 3, finished: 4 };

  function drawSession(view: ActivePlan, many: boolean): HTMLElement {
    const root = (sessionTemplate.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    const eyebrow = must<HTMLElement>(root, "[data-eyebrow]");
    const sessionTitle = must<HTMLElement>(root, "[data-session-title]");
    const summary = must<HTMLElement>(root, "[data-summary]");
    const status = must<HTMLElement>(root, "[data-status]");
    const strip = must<HTMLElement>(root, "[data-strip]");
    const items = must<HTMLElement>(root, "[data-items]");
    const startLink = must<HTMLAnchorElement>(root, "[data-start]");
    const openPlan = must<HTMLAnchorElement>(root, "[data-open-plan]");
    const canStart = view.canStart;
    const finished = view.status === "finished";
    eyebrow.hidden = finished;
    eyebrow.textContent = t(canStart ? "planSession" : "todayNextSession");
    sessionTitle.textContent = view.plan.title;

    const exercises = view.schedule.items.filter((item) => item.kind === "exercise").length;
    summary.hidden = finished;
    summary.textContent = t("todaySummary", { exercises: exercisesText(exercises), minutes: t("planMinutes", { n: itemsMinutes(view.schedule.items) }) });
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

    startLink.hidden = !canStart;
    startLink.href = `${playHref}${plannedQuery(view.planned.id)}`;
    startLink.textContent = view.status === "due" ? t("todayStart") : t("planStartAnyway");
    // Two sessions each have a Start: the name of the plan tells them apart for assistive technology.
    if (many) startLink.setAttribute("aria-label", `${startLink.textContent}: ${view.plan.title}`);
    openPlan.hidden = canStart;
    if (many) openPlan.setAttribute("aria-label", `${openPlan.textContent ?? ""}: ${view.plan.title}`);
    return root;
  }

  /** With no plan planned: Plan a plan, and the daily warm-up, which the player plays. */
  function drawOffer(): void {
    offer.hidden = false;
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

  // ---- the week: a card for each instance that is still running ----
  function drawWeek(view: ActivePlan, now: Date, many: boolean): HTMLElement {
    const root = (weekTemplate.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    const heading = must<HTMLElement>(root, "[data-week-title]");
    const days = must<HTMLElement>(root, "[data-days]");
    const weekText = must<HTMLElement>(root, "[data-week-text]");
    heading.textContent = many ? t("todayWeekOf", { plan: view.plan.title }) : t("todayWeek");
    const week = weekOf(view.planned, checkins, now, project(view.plan, view.planned, checkins, now).coming.map((session) => session.day));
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
    return root;
  }

  // ---- the last recording ----
  function drawTake(now: Date): void {
    const take = latestTake(takes);
    takeCard.hidden = take === undefined;
    if (take === undefined) return;
    const track = tracks.find((candidate) => candidate.id === take.track);
    takeName.textContent = track === undefined ? take.name : trackLabel(track);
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
    const view = viewOf(data.plans, planned, checkins, now, library, ownOf(t("planGoneTitle")));
    // Plans whose progress cannot be read are not drawn: the page would offer sessions it cannot place.
    const running = readable ? [...view.instances].sort((a, b) => RANK[a.status] - RANK[b.status]) : [];
    unsupported.hidden = readable;
    drawHead(now, running);

    const many = running.length > 1;
    sessionList.replaceChildren(...running.map((one) => drawSession(one, many)));
    offer.hidden = true;
    if (view.instances.length === 0) drawOffer();

    const range = loadRange();
    rangeView.hidden = range === undefined;
    rangeSetup.hidden = range !== undefined;
    rangeLink.textContent = t(range ? "todayRangeChange" : "todayRangeFine");
    if (range) drawRange(rangeCard(range, checkins, now));

    // A finished plan asks for no session, so there is no week to count.
    const weeks = running.filter((one) => one.status !== "finished");
    weekCards.replaceChildren(...weeks.map((one) => drawWeek(one, now, weeks.length > 1)));
    drawTake(now);
    // The daily warm-up is left out of the quick routines only when the session card offers it, which is when nothing is planned.
    drawQuick(view.instances.length > 0);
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

  // ---- the range of a singer with none saved: a tap on a voice saves it ----
  const setupErrors = { "invalid-start": t("rangeInvalidStart"), "invalid-end": t("rangeInvalidEnd"), "start-above-end": t("rangeStartAboveEnd"), storage: t("rangeStorage") };
  bindPresets(rangeSetup, (result) => {
    if (!result.ok) {
      setupError.textContent = setupErrors[result.error];
      return;
    }
    // Saving announced the change, so the card is the band already and the nav's range card has followed; the buttons are gone, so the focus moves to the card.
    setupError.textContent = "";
    rangeStatus.textContent = t("todayRangeSaved", { low: result.range.start, high: result.range.end });
    rangeTitle.focus();
  });

  void load().then(render);

  // Another tab changed what the page reads, or the range was saved or forgotten here.
  const watched: readonly string[] = [KEYS.planned, KEYS.myPlans, KEYS.plan, KEYS.range, KEYS.routines, KEYS.favourites];
  window.addEventListener("storage", (event) => {
    if (event.key !== null && !watched.includes(event.key)) return;
    planned = loadPlanned();
    render();
  });
  document.addEventListener(RANGE_CHANGED, render);
  // Coming back from the player to a page the browser kept in its back/forward cache reads everything again, so the session just sung is counted.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    planned = loadPlanned();
    void load().then(render);
  });
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-today]");
if (page) start(page);
