import { t } from "./i18n";
import { plannedQuery } from "./plan-choice";
import { ICS_FILE, icsOf } from "./plan-ics";
import { planWords, rangeOf } from "./plan-text";
import { itemsMinutes, monthWeeks, shiftMonth, weekDays } from "./plan-view";
import type { Calendar, CalendarEntry, CalendarInstance } from "./plan-view";
import { HORIZON_DAYS, addDays, dayOf, parseDay } from "./schedule";

/*
 * The calendar of the Plan page (#245), drawn from `calendarOf` (plan-view.ts): the sessions of every planned instance, by week or
 * by month, like appointments. A session that was sung says so and how it was rated; one to come is where the projection puts it
 * (schedule.ts `project`), and opens to the exercises it asks for and their settings at its level, with Start only when it is the
 * instance's session for today, and to the controls that move it to another day, skip it to the next practice day or, when it was moved,
 * put it back (the page does it, plan-page.ts; the calendar only asks). Every session, one sung (while the instance has one to come) as well as one to come, also opens to the changes
 * from it on: easier, harder, and editing it (for this session only, or for it and the ones after, which the page's form asks), and, when it follows an
 * edit, removing that edit. A session with a time of day says it, and one that was moved or edited says so, in its entry and in its accessible name. The week is the first view, on a phone as well: a week has room for each session's name, which a
 * month at 390 px has not (it shows a marker for each session of a day, and the day opens to the same entries below the grid).
 *
 * Instances are told apart by their name and a marker, their number in the order they were planned, whose shape and the style of
 * the entry's edge change with it, never by colour alone. Everything that is read out is complete in itself: each session's name
 * is its date, its plan and where it is in it. The calendar is redrawn from scratch on every `update`, so the entries the singer
 * opened stay opened (kept by key) and the focus returns to the control it was on. Dates are formatted by `Intl` in the page language.
 *
 * Below the calendar one Export button downloads the sessions to come of every instance as an .ics file (plan-ics.ts), made on the device when
 * it is pressed, with a sentence next to it that the file is a copy. It is shown only when some instance has a session to come.
 */

export interface CalendarPage {
  update(calendar: Calendar, now: Date): void;
  /** Shows the week or month of `day`, with that day selected, and puts the focus on the entry `key` when it is there. */
  show(day: string, key: string): void;
}

/** What the page does when the singer moves, skips or puts back a coming session, or changes a session from it on: each asks the page to change the instance. */
export interface CalendarActions {
  playHref: string;
  /** The absolute address of `playHref`, which the events of the exported file link to. */
  playUrl: string;
  titleOf: (id: string) => string;
  onMove: (entry: CalendarEntry, day: string) => void;
  onSkip: (entry: CalendarEntry) => void;
  onUndo: (entry: CalendarEntry) => void;
  /** The singer made this session and every later one one level easier (`-1`) or harder (`1`). */
  onStep: (entry: CalendarEntry, by: 1 | -1) => void;
  /** The singer wants to edit this session: the page opens its form. */
  onEdit: (entry: CalendarEntry) => void;
  /** The singer removes the edit this session follows. */
  onUnsetEdit: (entry: CalendarEntry) => void;
  /** The file was handed to the browser: say so. */
  onExported: (file: string) => void;
}

type Mode = "week" | "month";

const SHAPES = 4;

const must = <T extends Element>(parent: ParentNode, selector: string): T => {
  const found = parent.querySelector<T>(selector);
  if (!found) throw new Error(`plan page markup is missing ${selector}`);
  return found;
};

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

const ratingKeys: Readonly<Record<string, string>> = { easy: "checkinEasy", comfortable: "checkinComfortable", "a-bit-hard": "checkinABitHard", "too-hard": "checkinTooHard" };

export function startCalendar(section: HTMLElement, options: CalendarActions): CalendarPage {
  const lang = document.documentElement.lang || undefined;
  const { dayText, timeText, climbText, settingsText } = planWords(t, lang);
  const list = new Intl.ListFormat(lang, { style: "long", type: "conjunction" });
  const fullDate = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const shortDay = new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric" });
  const weekdayShort = new Intl.DateTimeFormat(lang, { weekday: "short" });
  const rangeFormat = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" });
  const monthFormat = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" });
  const dateOf = (day: string): Date => parseDay(day) as Date;
  const longText = (day: string): string => fullDate.format(dateOf(day));

  const assume = must<HTMLElement>(section, "[data-cal-assume]");
  const legend = must<HTMLElement>(section, "[data-cal-legend]");
  const modeButtons = [...section.querySelectorAll<HTMLButtonElement>("[data-cal-mode]")];
  const previous = must<HTMLButtonElement>(section, "[data-cal-prev]");
  const next = must<HTMLButtonElement>(section, "[data-cal-next]");
  const todayButton = must<HTMLButtonElement>(section, "[data-cal-today]");
  const period = must<HTMLElement>(section, "[data-cal-period]");
  const body = must<HTMLElement>(section, "[data-cal-body]");
  const exportRow = must<HTMLElement>(section, "[data-cal-export]");
  const exportButton = must<HTMLButtonElement>(section, "[data-cal-export-button]");

  let model: Calendar = { instances: [], entries: [] };
  let today = dayOf(new Date());
  let mode: Mode = "week";
  /** A day of the period shown; today when the singer has not moved. */
  let anchor: string | undefined;
  /** The day of the month grid whose sessions are listed below it. */
  let selected: string | undefined;
  const opened = new Set<string>();
  let made = 0;

  const nameOf = (instance: CalendarInstance): string => (instance.shared ? t("planCalNamed", { plan: instance.plan.title, date: dayText(instance.planned.start) }) : instance.plan.title);

  const marker = (instance: CalendarInstance, sung = false): HTMLElement => {
    const badge = element("span", "plan-cal-marker", String(instance.marker));
    badge.dataset["shape"] = String((instance.marker - 1) % SHAPES);
    if (sung) badge.append(element("span", "plan-cal-tick", "✓"));
    badge.setAttribute("aria-hidden", "true");
    return badge;
  };

  const ratingText = (rating: string | undefined): string => t(ratingKeys[rating ?? ""] ?? "checkinComfortable");

  /** What is read out for a session: its date, its plan and where it is in it. */
  function spokenOf(entry: CalendarEntry): string {
    const date = longText(entry.day);
    const plan = nameOf(entry.instance);
    if (entry.kind === "sung") return t("planCalAriaSung", { date, plan, rating: ratingText(entry.rating).toLowerCase() });
    const at = entry.coming as NonNullable<CalendarEntry["coming"]>;
    return t("planCalAriaCome", { date, plan, week: at.week, n: at.n, state: stateOf(entry).join(", ") });
  }

  /** What is read out of a session to come besides its place in the plan: that it is due, its time of day and that it was moved. */
  function stateOf(entry: CalendarEntry): string[] {
    const time = entry.instance.planned.time;
    return [
      t(entry.due ? "planCalStateDue" : "planCalStateComing"),
      ...(time === undefined ? [] : [t("planCalAt", { time: timeText(time) })]),
      ...(entry.coming?.moved === true ? [t("planCalMovedSpoken")] : []),
      ...(entry.coming?.edit === undefined ? [] : [t("planCalEditedSpoken")]),
    ];
  }

  /** Move, skip and put back: the controls of a session to come, in a group of their own, each named for its session. */
  function controlsOf(entry: CalendarEntry, id: string): HTMLElement {
    const at = entry.coming as NonNullable<CalendarEntry["coming"]>;
    const { horizon } = entry.instance.projection;
    const plan = nameOf(entry.instance);
    const group = element("div", "plan-cal-move");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `${t("planMoveGroup")}: ${plan}, ${t("planWeekN", { n: at.week }).toLowerCase()}, ${t("planSessionN", { n: at.n }).toLowerCase()}`);

    const field = element("div", "plan-field");
    const label = element("label", undefined, t("planMoveLabel"));
    const input = element("input");
    input.type = "date";
    input.id = `${id}-day`;
    input.min = at.earliest;
    input.max = horizon;
    input.value = at.day;
    label.htmlFor = input.id;
    const hint = element("span", "hint", t("planMoveHint", { from: dayText(at.earliest), to: dayText(horizon) }));
    hint.id = `${id}-hint`;
    input.setAttribute("aria-describedby", hint.id);
    field.append(label, input, hint);

    const buttons = element("div", "plan-cal-move-buttons");
    const move = element("button", "band-link", t("planMoveButton"));
    move.type = "button";
    move.setAttribute("aria-label", t("planMoveButtonLabel", { plan, week: at.week, n: at.n }));
    move.addEventListener("click", () => options.onMove(entry, input.value));
    buttons.append(move);
    if (at.skipTo !== null && at.skipTo <= horizon) {
      const skip = element("button", "band-link", t("planSkip"));
      skip.type = "button";
      skip.setAttribute("aria-label", t("planSkipLabel", { plan, week: at.week, n: at.n, day: dayText(at.skipTo, true) }));
      skip.addEventListener("click", () => options.onSkip(entry));
      buttons.append(skip);
    }
    if (at.moved) {
      const undo = element("button", "band-link", t("planMoveUndo"));
      undo.type = "button";
      undo.setAttribute("aria-label", t("planMoveUndoLabel", { plan, week: at.week, n: at.n }));
      undo.addEventListener("click", () => options.onUndo(entry));
      buttons.append(undo);
    }
    group.append(field, buttons);
    return group;
  }

  /** Easier, harder and edit from this session on, and the edit it follows when it follows one: the changes of a session, sung or to come, in a group of their own. */
  function adjustOf(entry: CalendarEntry, id: string): HTMLElement {
    const plan = nameOf(entry.instance);
    const date = dayText(entry.day, true);
    const group = element("div", "plan-cal-adjust");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", `${t("planAdjustGroup")}: ${plan}, ${date}`);
    const hint = element("p", "hint", t("planAdjustHint"));
    hint.id = `${id}-adjust-hint`;
    group.setAttribute("aria-describedby", hint.id);

    const buttons = element("div", "plan-cal-move-buttons");
    const button = (key: string, label: string, on: () => void): HTMLButtonElement => {
      const made = element("button", "band-link", t(key));
      made.type = "button";
      made.setAttribute("aria-label", t(label, { plan, date }));
      made.addEventListener("click", on);
      return made;
    };
    buttons.append(
      button("planEasier", "planEasierLabel", () => options.onStep(entry, -1)),
      button("planHarder", "planHarderLabel", () => options.onStep(entry, 1)),
      button("planEditThisSession", "planEditThisSessionLabel", () => options.onEdit(entry)),
    );
    group.append(hint, buttons);

    const edit = entry.coming?.edit;
    if (edit !== undefined) {
      const own = edit.from === entry.session;
      const note = element("p", "plan-cal-meta", t(!own ? "planEditedEarlier" : edit.later ? "planEditedLater" : "planEditedOnly"));
      const unset = button("planEditUnset", "planEditUnsetLabel", () => options.onUnsetEdit(entry));
      group.append(note, unset);
    }
    return group;
  }

  /** What a session that was sung opens to (when the instance has a session to come): the changes from it on, which reach the sessions still to come. */
  function sungDetailOf(entry: CalendarEntry, id: string): HTMLElement {
    const panel = element("div", "plan-cal-detail");
    panel.id = id;
    panel.hidden = !opened.has(entry.key);
    panel.append(adjustOf(entry, id));
    return panel;
  }

  function detailOf(entry: CalendarEntry, id: string): HTMLElement {
    const at = entry.coming as NonNullable<CalendarEntry["coming"]>;
    const panel = element("div", "plan-cal-detail");
    panel.id = id;
    panel.hidden = !opened.has(entry.key);
    panel.append(element("p", "plan-cal-meta", [t("planWeekN", { n: at.week }), t("planCalLevel", { n: at.level }), t("planMinutes", { n: itemsMinutes(at.items) })].join(" · ")));
    const items = element("ul", "plan-cal-items");
    for (const item of at.items) {
      const row = element("li", item.kind === "pause" ? "plan-cal-item plan-cal-item-rest" : "plan-cal-item");
      if (item.kind === "pause") row.textContent = t("planRest", { n: item.seconds });
      else {
        row.append(element("b", undefined, options.titleOf(item.id)));
        const settings = settingsText(item);
        if (settings.length > 0) row.append(element("span", "plan-cal-settings", settings.join(" · ")));
      }
      items.append(row);
    }
    panel.append(items);
    const climb = at.items.find((item) => item.kind === "exercise" && (item.offsets.end !== 0 || item.offsets.tempo !== 0));
    if (climb?.kind === "exercise") panel.append(element("p", "plan-cal-meta", `${t("planCalAdds")} ${climbText(climb.offsets)}`));
    if (entry.due) {
      const start = element("a", "plan-start", t("planStart"));
      start.href = `${options.playHref}${plannedQuery(entry.instance.id)}`;
      start.setAttribute("aria-label", `${t("planStart")}: ${nameOf(entry.instance)}`);
      panel.append(start);
    }
    panel.append(controlsOf(entry, id), adjustOf(entry, id));
    return panel;
  }

  function entryItem(entry: CalendarEntry): HTMLElement {
    const item = element("li", "plan-cal-entry");
    item.dataset["kind"] = entry.kind;
    item.dataset["shape"] = String((entry.instance.marker - 1) % SHAPES);
    const name = element("b", "plan-cal-name", nameOf(entry.instance));
    // A session sung of an instance with no session left to come has nothing to change from it on: it stays a plain row.
    if (entry.kind === "sung" && entry.instance.projection.coming.length === 0) {
      const row = element("div", "plan-cal-row");
      const visible = element("span", "plan-cal-visible");
      visible.setAttribute("aria-hidden", "true");
      visible.append(marker(entry.instance), name, element("span", "plan-cal-meta", `${t("planCalSung")} · ${ratingText(entry.rating)}`));
      row.append(visible, element("span", "visually-hidden", spokenOf(entry)));
      item.append(row);
      return item;
    }
    made += 1;
    const id = `plan-cal-detail${made}`;
    const toggle = element("button", "plan-cal-toggle");
    toggle.type = "button";
    toggle.dataset["focus"] = `e:${entry.key}`;
    toggle.setAttribute("aria-expanded", String(opened.has(entry.key)));
    toggle.setAttribute("aria-controls", id);
    toggle.setAttribute("aria-label", spokenOf(entry));
    let detail: HTMLElement;
    if (entry.kind === "sung") {
      toggle.append(marker(entry.instance), name, element("span", "plan-cal-meta", `${t("planCalSung")} · ${ratingText(entry.rating)}`));
      detail = sungDetailOf(entry, id);
    } else {
      const at = entry.coming as NonNullable<CalendarEntry["coming"]>;
      const meta = [t("planSessionN", { n: at.n }), t("planWeekN", { n: at.week })];
      const time = entry.instance.planned.time;
      if (time !== undefined) meta.unshift(timeText(time));
      if (entry.due) meta.unshift(t("planToday"));
      if (at.moved) meta.push(t("planCalMoved"));
      if (at.edit !== undefined) meta.push(t("planCalEdited"));
      toggle.append(marker(entry.instance), name, element("span", "plan-cal-meta", meta.join(" · ")));
      detail = detailOf(entry, id);
    }
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      detail.hidden = !open;
      if (open) opened.add(entry.key);
      else opened.delete(entry.key);
    });
    item.append(toggle, detail);
    return item;
  }

  const entriesOn = (day: string): CalendarEntry[] => model.entries.filter((entry) => entry.day === day);

  function entryList(entries: readonly CalendarEntry[]): HTMLElement {
    const entriesList = element("ul", "plan-cal-entries");
    entriesList.append(...entries.map(entryItem));
    return entriesList;
  }

  function weekView(): HTMLElement {
    const days = element("ol", "plan-cal-week");
    for (const day of weekDays(anchor ?? today)) {
      const cell = element("li", "plan-cal-day");
      if (day === today) cell.dataset["today"] = "";
      const head = element("h4", "plan-cal-day-head");
      const time = element("time");
      time.dateTime = day;
      if (day === today) time.setAttribute("aria-current", "date");
      const visible = element("span", undefined, shortDay.format(dateOf(day)));
      visible.setAttribute("aria-hidden", "true");
      time.append(visible, element("span", "visually-hidden", longText(day)));
      head.append(time);
      const entries = entriesOn(day);
      cell.append(head);
      if (entries.length === 0) cell.append(element("p", "plan-cal-free", t("planCalFree")));
      else cell.append(entryList(entries));
      days.append(cell);
    }
    return days;
  }

  function monthView(): HTMLElement {
    const shown = (anchor ?? today).slice(0, 7);
    const weeks = monthWeeks(anchor ?? today);
    const cells = weeks.flat();
    const hasEntries = (day: string): boolean => model.entries.some((entry) => entry.day === day);
    const chosen = selected !== undefined && cells.includes(selected) && hasEntries(selected) ? selected : today.slice(0, 7) === shown && hasEntries(today) ? today : cells.find((day) => day.slice(0, 7) === shown && hasEntries(day));

    const wrap = element("div", "plan-cal-month-wrap");
    const names = element("ol", "plan-cal-weekdays");
    names.setAttribute("aria-hidden", "true");
    names.append(...weekDays(cells[0] as string).map((day) => element("li", undefined, weekdayShort.format(dateOf(day)))));
    const grid = element("ol", "plan-cal-month");
    const panel = element("section", "plan-cal-panel");
    panel.setAttribute("aria-live", "polite");
    made += 1;
    panel.id = `plan-cal-panel${made}`;
    const buttons = new Map<string, HTMLButtonElement>();

    function fill(day: string | undefined): void {
      const entries = day === undefined ? [] : entriesOn(day);
      if (day === undefined || entries.length === 0) {
        panel.replaceChildren(element("p", "plan-cal-free", t("planCalNothingMonth")));
        return;
      }
      const head = element("h4", "plan-cal-panel-head", longText(day));
      panel.replaceChildren(head, entryList(entries));
    }

    for (const day of cells) {
      const cell = element("li", "plan-cal-cell");
      if (day.slice(0, 7) !== shown) cell.dataset["other"] = "";
      if (day === today) cell.dataset["today"] = "";
      const entries = entriesOn(day);
      const number = element("span", "plan-cal-number", String(dateOf(day).getDate()));
      if (entries.length === 0) {
        cell.setAttribute("aria-hidden", "true");
        cell.append(number);
      } else {
        const button = element("button", "plan-cal-cell-button");
        button.type = "button";
        button.dataset["focus"] = `d:${day}`;
        button.setAttribute("aria-pressed", String(day === chosen));
        button.setAttribute("aria-controls", panel.id);
        if (day === today) button.setAttribute("aria-current", "date");
        const sessions = entries.map((entry) =>
          entry.kind === "sung" ? t("planCalDaySung", { plan: nameOf(entry.instance) }) : [t("planCalDayComing", { plan: nameOf(entry.instance) }), ...stateOf(entry).slice(1)].join(", "),
        );
        button.setAttribute("aria-label", t("planCalDayAria", { date: longText(day), sessions: list.format(sessions) }));
        const marks = element("span", "plan-cal-marks");
        marks.append(...entries.map((entry) => marker(entry.instance, entry.kind === "sung")));
        number.setAttribute("aria-hidden", "true");
        button.append(number, marks);
        button.addEventListener("click", () => {
          selected = day;
          for (const [other, one] of buttons) one.setAttribute("aria-pressed", String(other === day));
          fill(day);
        });
        buttons.set(day, button);
        cell.append(button);
      }
      grid.append(cell);
    }
    fill(chosen);
    wrap.append(names, grid, panel);
    return wrap;
  }

  function periodText(): string {
    if (mode === "month") return monthFormat.format(dateOf(`${(anchor ?? today).slice(0, 7)}-01`));
    const days = weekDays(anchor ?? today);
    return rangeOf(rangeFormat, dateOf(days[0] as string), dateOf(days[6] as string));
  }

  function legendItem(instance: CalendarInstance): HTMLElement {
    const item = element("li", "plan-cal-legend-item");
    const notes = { "not-started": t("planCalStarts", { date: dayText(instance.planned.start) }), finished: t("planCalFinished") } as Partial<Record<string, string>>;
    const note = instance.planned.days.length === 0 ? t("planCalNoDays") : notes[instance.status];
    const named = element("span", "plan-cal-legend-name");
    named.append(marker(instance), element("b", undefined, nameOf(instance)));
    item.append(named);
    if (note !== undefined) item.append(element("span", "plan-cal-meta", note));
    return item;
  }

  /** Downloads the sessions to come as a file made now. */
  function exportCalendar(): void {
    const text = icsOf(model, {
      now: new Date(),
      playUrl: options.playUrl,
      nameOf,
      titleOf: options.titleOf,
      placeOf: (instance, session) => [t("planWeekN", { n: session.week }), t("planSessionN", { n: session.n }), t("planCalLevel", { n: session.level }), t("planMinutes", { n: itemsMinutes(session.items) })].join(" · "),
    });
    if (text === undefined) return;
    const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
    const link = element("a");
    link.href = url;
    link.download = ICS_FILE;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    options.onExported(ICS_FILE);
  }
  exportButton.addEventListener("click", exportCalendar);

  function draw(): void {
    const focused = document.activeElement instanceof HTMLElement && section.contains(document.activeElement) ? document.activeElement.dataset["focus"] : undefined;
    section.hidden = model.instances.length === 0;
    exportRow.hidden = !model.instances.some((instance) => instance.projection.coming.length > 0);
    assume.textContent = t("planCalAssume", { n: HORIZON_DAYS / 7 });
    legend.replaceChildren(...model.instances.map(legendItem));
    for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset["calMode"] === mode));
    previous.setAttribute("aria-label", t(mode === "week" ? "planCalPrevWeek" : "planCalPrevMonth"));
    next.setAttribute("aria-label", t(mode === "week" ? "planCalNextWeek" : "planCalNextMonth"));
    const text = periodText();
    if (period.textContent !== text) period.textContent = text;
    made = 0;
    body.replaceChildren(mode === "week" ? weekView() : monthView());
    if (focused !== undefined) body.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focused)}"]`)?.focus();
  }

  const move = (count: number): void => {
    anchor = mode === "week" ? addDays(anchor ?? today, 7 * count) : shiftMonth(anchor ?? today, count);
    selected = undefined;
    draw();
  };
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  todayButton.addEventListener("click", () => {
    anchor = undefined;
    selected = undefined;
    draw();
  });
  for (const button of modeButtons) {
    button.addEventListener("click", () => {
      mode = button.dataset["calMode"] === "month" ? "month" : "week";
      selected = undefined;
      draw();
    });
  }

  return {
    update(calendar, now) {
      model = calendar;
      today = dayOf(now);
      draw();
    },
    show(day, key) {
      anchor = day;
      selected = day;
      draw();
      body.querySelector<HTMLElement>(`[data-focus="${CSS.escape(`e:${key}`)}"]`)?.focus();
    },
  };
}
