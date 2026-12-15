import { readCheckins } from "./checkin";
import type { CheckinRecord } from "./checkin";
import { t } from "./i18n";
import { startCalendar } from "./plan-calendar";
import { MAX_DESCRIPTION, MAX_MY_PLANS, MAX_MY_PLAN_BYTES, MAX_TITLE, loadMyPlans, newMyPlanId, nameProblems, problemsOfMyPlan, saveMyPlans } from "./my-plans";
import type { MyPlan, MyPlanProblem } from "./my-plans";
import { contentOf, libraryOf } from "./plan-content";
import { createEditor } from "./plan-editor";
import type { PickerEntry } from "./plan-editor";
import { keepContent, resolvePlan, withContent, withoutContent } from "./plan-resolve";
import type { Own } from "./plan-resolve";
import { MAX_PLANNED, WEEK, afterPlanEdit, daysWouldFollow, followDays, loadPlanned, newPlannedId, planFrom, plannedQuery, savePlanned, withDay, withStart, withTime } from "./plan-choice";
import { signed, planWords } from "./plan-text";
import { calendarOf, itemsMinutes, lostOf, viewOf } from "./plan-view";
import type { ActivePlan, CalendarEntry, CalendarInstance, SessionRow } from "./plan-view";
import { dayOf, editSession as withSessionEdit, moveSession, parseDay, project, pruneAdjust, pruneMoves, sessionItems, skipSession, stepSession, unmoveSession, unsetEdit, withoutAdjust } from "./schedule";
import type { ContentItem, PlanContent, Planned, Projection, SitePlan, Weekday } from "./schedule";
import { KEYS } from "./store-keys";

/*
 * The Plan page (plan/): the plans the singer follows and where they are in each. A library plan is a template and the singer
 * plans it as an instance: several at once, from different plans or from the same one, each with its own start day, practice
 * days, sessions and level. The planned instances are read from localStorage (plan-choice.ts) and the check-ins from IndexedDB when
 * the page opens, and plan-view.ts decides what to show for each; this file draws it. Below the instances are the library's plans,
 * the templates, each with a button that plans it as one more instance starting today.
 *
 * An instance is a card the page keeps from one draw to the next, so that the focus stays on the practice day that was pressed.
 * Its weekly climb is a list with one item a week, each with a text of its own for assistive technology, the bars being only for
 * the eyes; the current week is marked by an outline, weight and `aria-current`, as well as by colour. Start is a link to the
 * player's page for the session (routines/plan/?planned=<instance id>), which reads the instance itself. The practice days are toggle
 * buttons that save at once; the start day and the time of day are fields in "Change schedule" (the time is optional and never changes
 * which session is due, only what the calendar and Today say about it). Stopping an instance asks first and leaves its
 * check-ins in the history. A browser that cannot read the check-ins gets a message and nothing else. Nothing here evaluates text.
 *
 * A session to come is moved, skipped or put back from its entry on the calendar, which only asks (plan-calendar.ts): the page makes the
 * change with the scheduler's `moveSession`, `skipSession` and `unmoveSession` (schedule.ts), saves it with the instance (sync carries it) and
 * shows the week the session is in now. A change the scheduler refuses, a day in the past or past what the calendar shows, says so and
 * changes nothing. The moves of sessions already sung are dropped whenever an instance is saved.
 *
 * A session on the calendar, sung or to come, is also made easier or harder from it on, and edited, with the scheduler's `stepSession`, `editSession` and `unsetEdit`
 * (schedule.ts), which keep the change in the instance's record by the session's number, so it stays with its session when a missed day or a move shifts the rest. Edit
 * opens the same form as Change the plan, with the items of that session, and asks whether the change is for that session only or for it and the ones after it. What
 * a session sung makes useless is dropped whenever the instance is saved (`pruneAdjust`). Changing the whole plan leaves these as they are, and Put back removes them too.
 *
 * Change the plan opens the form of plan-editor.ts, which edits the content of the instance (plan-content.ts): the page saves what it makes with `withContent`
 * (plan-resolve.ts), so an instance the singer changed keeps its own copy of the plan and one put back follows the library's plan again, and `viewOf` hands every
 * reader of the page the plan the instance follows. The practice days follow a new number of sessions a week while they are still the suggested ones, and the
 * moves of sessions a shorter plan no longer has are dropped with the others when the instance is saved.
 *
 * Each instance also lists the weeks still to come, with their dates, level and what they add (from the projection, schedule.ts `project`), next to the climb chart and not instead of it: the chart
 * shows the whole climb at a glance, bars and past weeks included, and the list adds the dates.
 *
 * The plans the singer wrote (my-plans.ts) are listed next to the library's, in a section of their own: New plan, and for each plan Start (it is planned exactly as a library plan is,
 * `planFrom`), Edit, Copy and Delete. The form is plan-editor.ts's, the one that changes a planned instance's content, with a title and a description; what is typed is checked with
 * `problemsOf` (with the library) and the rules of the title and the size (my-plans.ts), and what is wrong is listed before anything is saved. A library plan and a planned instance
 * have a Copy that opens the same form with their content: the plan the instance follows now (its own copy, or the library's plan), not its steps and edits of single sessions, which
 * belong to the sessions the singer has sung in that instance. Delete asks first, leaves every instance of the plan and its check-ins as they are, and gives each the content the
 * plan has as its own copy (`keepContent`), so it goes on under the title "A plan you deleted" and cannot be put back to a plan that is gone; one that kept no copy (its plan was deleted
 * on another device first) is listed apart, to be stopped (`lostOf`). Saving an edit that changes a plan's sessions a week offers, in the form, to move the practice days of the instances that follow it too
 * (`afterPlanEdit`, plan-choice.ts: only those with no copy of their own and still the suggested days); either way the moves and level steps of sessions the plan no longer has go from those instances, and the
 * plan and the instances are stored together or not at all.
 *
 * Above the instances is the calendar of their sessions (plan-calendar.ts), redrawn with everything else: when the page opens, after
 * any change to what is planned, and when the page is shown again from the back/forward cache after a session was sung.
 */

interface PlanData {
  plans: SitePlan[];
  /** Exercise id to its title in the page language. */
  exercises: Record<string, string>;
  /** Exercise id to its `.vex` text: the library, for the length of an exercise in a plan the singer changed and for what its settings take. */
  sources: Record<string, string>;
  /** The exercises the singer may put in a plan, with the category each is listed under, in the page language. */
  picker: PickerEntry[];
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

/** One planned instance as the page draws it: the markup of the template, kept from one draw to the next. */
interface Card {
  root: HTMLElement;
  title: HTMLElement;
  update(view: ActivePlan, projection: Projection): void;
  /** Opens the form for the items of a session of the calendar. */
  editSession(entry: CalendarEntry): void;
}

function start(page: HTMLElement): void {
  const data = JSON.parse(must<HTMLElement>(page, "[data-plan-data]").textContent ?? "{}") as PlanData;
  const title = must<HTMLElement>(page, "[data-title]");
  const summary = must<HTMLElement>(page, "[data-facts]");
  const notice = must<HTMLElement>(page, "[data-notice]");
  const unsupported = must<HTMLElement>(page, "[data-unsupported]");
  const instances = must<HTMLElement>(page, "[data-instances]");
  const templatesSection = must<HTMLElement>(page, "[data-templates-section]");
  const templatesTitle = must<HTMLElement>(page, "[data-templates-title]");
  const templatesBody = must<HTMLElement>(page, "[data-templates-body]");
  const templates = must<HTMLElement>(page, "[data-templates]");
  const noPlans = must<HTMLElement>(page, "[data-no-plans]");
  const template = must<HTMLTemplateElement>(page, "[data-instance-template]");
  const playHref = page.dataset["play"] ?? "";
  const calendar = startCalendar(must<HTMLElement>(page, "[data-calendar]"), {
    playHref,
    playUrl: page.dataset["playUrl"] ?? "",
    titleOf: (id) => data.exercises[id] ?? id,
    onMove: (entry, day) => editSession(entry, (now, session) => moveSession(entry.instance.plan, entry.instance.planned, checkins, now, session, day), "planMoved", day),
    onSkip: (entry) => editSession(entry, (now, session) => skipSession(entry.instance.plan, entry.instance.planned, checkins, now, session), "planMoved"),
    onUndo: (entry) => editSession(entry, (_now, session) => unmoveSession(entry.instance.planned, session), "planMoveUndone"),
    onStep: (entry, by) => stepFrom(entry, by),
    onEdit: (entry) => cards.get(entry.instance.id)?.editSession(entry),
    onUnsetEdit: (entry) => removeEdit(entry, entry.instance.planned),
    onExported: (file) => notify(t("planExported", { file })),
  });

  const lang = document.documentElement.lang || undefined;
  const list = new Intl.ListFormat(lang, { style: "long", type: "disjunction" });
  const { dayText, timeText, rangeText, factsText, climbText, whenText, statusText } = planWords(t, lang);
  const titleOf = (id: string): string => data.exercises[id] ?? id;
  const library = libraryOf(data.sources);

  const ratingKeys: Readonly<Record<string, string>> = { easy: "checkinEasy", comfortable: "checkinComfortable", "a-bit-hard": "checkinABitHard", "too-hard": "checkinTooHard" };
  const ratingText = (ratings: readonly string[]): string => list.format(ratings.map((rating) => t(ratingKeys[rating] ?? rating).toLowerCase()));

  const notify = (text: string): void => void (notice.textContent = text);

  /** Practice days as a sentence, "Monday, Wednesday and Friday". */
  const dayNames = (days: readonly Weekday[]): string =>
    new Intl.ListFormat(lang, { style: "long", type: "conjunction" }).format(days.map((day) => new Intl.DateTimeFormat(lang, { weekday: "long" }).format(new Date(2026, 11, 6 + day))));

  /** The singer's plans, which an instance may follow, and what an instance of one that was deleted is called. */
  const own = (): Own => ({ plans: mine, gone: t("planGoneTitle") });

  let planned: Planned[] = loadPlanned();
  let mine: MyPlan[] = loadMyPlans();
  let checkins: CheckinRecord[] = [];
  const cards = new Map<string, Card>();
  let made = 0;

  /** Stores `next` and draws it; a browser that will not store it leaves the page as it was and says so. */
  function apply(next: Planned[], after?: () => void): void {
    if (!savePlanned(next)) {
      notify(t("planSaveFailed"));
      render();
      return;
    }
    planned = next;
    render();
    after?.();
  }

  const change = (next: Planned, after?: () => void): void =>
    apply(
      planned.map((one) => {
        if (one.id !== next.id) return one;
        const followed = resolvePlan(data.plans, next, library, own())?.plan;
        return pruneAdjust(pruneMoves(next, checkins, followed), checkins, followed);
      }),
      after,
    );

  /**
   * Moves, skips or puts back a coming session of an instance: `make` gives the instance as it is then, or nothing when the scheduler
   * refuses. The calendar then shows the session where it is now, and `notice` says so. `asked` is the day the singer chose, to tell
   * a day that is not possible from a limit on how many sessions can be moved.
   */
  function editSession(entry: CalendarEntry, make: (now: Date, session: number) => Planned | undefined, notice: "planMoved" | "planMoveUndone", asked?: string): void {
    const at = entry.coming;
    if (at === undefined) return;
    const now = new Date();
    const next = make(now, at.session);
    const { plan, projection } = entry.instance;
    if (next === undefined) {
      const possible = asked === undefined || (parseDay(asked) !== undefined && asked >= at.earliest && asked <= projection.horizon);
      notify(possible ? t("planMoveTooMany") : t("planMoveRefused", { from: dayText(at.earliest), to: dayText(projection.horizon) }));
      return;
    }
    const day = project(plan, next, checkins, now).coming.find((one) => one.session === at.session)?.day ?? at.day;
    change(next, () => {
      notify(t(notice, { plan: plan.title, week: at.week, n: at.n, day: dayText(day, true) }));
      calendar.show(day, entry.key);
    });
  }

  /** Makes a session of the calendar, sung or to come, and every later one, one level easier or harder. The scheduler refuses a step that changes no session. */
  function stepFrom(entry: CalendarEntry, by: 1 | -1): void {
    const { plan, planned: instance } = entry.instance;
    const now = new Date();
    const next = stepSession(plan, instance, checkins, now, entry.session, by);
    if (next === undefined) {
      notify(t(project(plan, instance, checkins, now).coming.length === 0 ? "planAdjustNothing" : by < 0 ? "planStepNoLower" : "planStepNoHigher"));
      return;
    }
    change(next, () => {
      notify(t(by < 0 ? "planStepEasier" : "planStepHarder", { plan: plan.title, date: dayText(entry.day) }));
      calendar.show(entry.day, entry.key);
    });
  }

  /** Where a session of an instance is now: the day the calendar shows it on, which a change of its items or its level does not move. */
  const dayOfSession = (view: ActivePlan, entry: CalendarEntry): string => project(view.plan, view.planned, checkins, new Date()).coming.find((one) => one.session === entry.session)?.day ?? entry.day;

  /** Saves `items` as the items of a session of the calendar, for it only or for it and the ones after, and calls `after` once the page shows it. */
  function saveSessionEdit(view: ActivePlan, entry: CalendarEntry, items: ContentItem[], scope: "only" | "later", after: () => void): void {
    const now = new Date();
    const next = withSessionEdit(view.plan, view.planned, checkins, now, entry.session, items, scope);
    if (next === undefined) {
      // Not the limits: nothing is left to change when no session is to come, or this one was sung meanwhile and the change was for it only.
      const { past, coming } = project(view.plan, view.planned, checkins, now);
      notify(t(coming.length === 0 || (scope === "only" && entry.session <= past.length) ? "planAdjustNothing" : "planSessionEditRefused"));
      return;
    }
    const day = dayOfSession(view, entry);
    const same = JSON.stringify(next) === JSON.stringify(view.planned);
    change(next, () => {
      notify(same ? t("planSessionEditSame") : t(scope === "later" ? "planSessionSavedLater" : "planSessionSavedOnly", { plan: view.plan.title, date: dayText(day) }));
      after();
      calendar.show(day, entry.key);
    });
  }

  /** Removes the edit a session follows, from `instance`, which the page then shows. */
  function removeEdit(entry: CalendarEntry, instance: Planned, after?: () => void): void {
    const from = entry.coming?.edit?.from;
    if (from === undefined) return;
    change(unsetEdit(instance, from), () => {
      notify(t("planSessionUnset", { plan: entry.instance.plan.title, date: dayText(entry.day) }));
      after?.();
      calendar.show(entry.day, entry.key);
    });
  }

  /**
   * Saves the content the form made for an instance: its own copy of the plan, or no copy when it says what the library's plan says. The practice days follow a new number of
   * sessions a week when they were still the suggested ones. `after` runs once the page shows it.
   */
  function saveContent(view: ActivePlan, content: PlanContent, after: () => void): void {
    // An instance of a plan that is gone always keeps its copy: there is no plan for it to say what it says.
    const next = followDays(view.gone ? keepContent(view.planned, content) : withContent(view.planned, content, view.template), view.plan.sessionsPerWeek, content.sessionsPerWeek);
    const named = { plan: view.plan.title };
    const matched = next.days.join() !== view.planned.days.join();
    change(next, () => {
      notify([t(next.content === undefined ? "planEditSavedSame" : "planEditSaved", named), matched ? t("planEditDaysMatched", { days: dayNames(next.days) }) : ""].filter(Boolean).join(" "));
      after();
    });
  }

  /** Puts an instance back to the library's plan, after asking: its own copy is thrown away. */
  function resetContent(view: ActivePlan, after: () => void): void {
    const named = { plan: view.plan.title };
    if (!window.confirm(t("planEditResetConfirm", named))) return;
    change(withoutAdjust(withoutContent(view.planned)), () => {
      notify(t("planEditResetDone", named));
      after();
    });
  }

  /** A template, the library's or the singer's, planned as one more instance, starting today. */
  function planTemplate(source: Pick<SitePlan, "id" | "title" | "sessionsPerWeek">): void {
    if (planned.length >= MAX_PLANNED) {
      notify(t("planTooMany", { n: MAX_PLANNED }));
      return;
    }
    const id = newPlannedId([...planned.map((one) => one.id), ...data.plans.map((one) => one.id), ...mine.map((one) => one.id)]);
    apply([...planned, planFrom(source, dayOf(new Date()), id)], () => {
      cards.get(id)?.title.focus();
      notify(t("planPlanned", { plan: source.title }));
    });
  }

  function stopInstance(instance: Planned, plan: string): void {
    const named = { plan, date: dayText(instance.start) };
    if (!window.confirm(t("planStopConfirm", named))) return;
    apply(
      planned.filter((one) => one.id !== instance.id),
      () => {
        title.focus();
        notify(t("planStopped", named));
      },
    );
  }

  const stop = (view: ActivePlan): void => stopInstance(view.planned, view.plan.title);

  function planCard(source: SitePlan): HTMLElement {
    const item = element("li", "plan-pick");
    const text = element("div", "plan-pick-text");
    text.append(element("b", "plan-pick-title", source.title), element("span", "plan-pick-facts", factsText(source)));
    if (source.description) text.append(element("span", "plan-pick-description", source.description));
    const actions = element("p", "plan-pick-actions");
    const button = element("button", "band-link", t("planChoose"));
    button.type = "button";
    button.setAttribute("aria-label", t("planChooseLabel", { plan: source.title }));
    button.addEventListener("click", () => planTemplate(source));
    const copy = element("button", "band-link", t("planCopyToMine"));
    copy.type = "button";
    copy.setAttribute("aria-label", t("planCopyLabel", { plan: source.title }));
    copy.addEventListener("click", () => openMine(undefined, { title: copyTitle(source.title), description: source.description, content: contentOf(source) }, copy));
    actions.append(button, copy);
    item.append(text, actions);
    return item;
  }

  // ---- the plans of my own ----
  const mineSection = must<HTMLElement>(page, "[data-mine-section]");
  const mineHeading = must<HTMLElement>(mineSection, "[data-mine-heading]");
  const mineNew = must<HTMLButtonElement>(mineSection, "[data-mine-new]");
  const mineList = must<HTMLElement>(mineSection, "[data-mine-list]");
  const mineNone = must<HTMLElement>(mineSection, "[data-mine-none]");
  const mineForm = must<HTMLElement>(mineSection, "[data-content]");
  const mineFormTitle = must<HTMLElement>(mineForm, "[data-content-title]");
  const nameInput = must<HTMLInputElement>(mineForm, "[data-mine-title-input]");
  const descriptionInput = must<HTMLInputElement>(mineForm, "[data-mine-description-input]");
  const lostSection = must<HTMLElement>(page, "[data-lost-section]");
  const lostList = must<HTMLElement>(page, "[data-lost]");
  must<HTMLLabelElement>(mineForm, "[data-mine-title-label]").htmlFor = nameInput.id = "plan-mine-title-input";
  must<HTMLLabelElement>(mineForm, "[data-mine-description-label]").htmlFor = descriptionInput.id = "plan-mine-description-input";
  mineForm.setAttribute("aria-labelledby", (mineFormTitle.id = "plan-mine-form-title"));
  must<HTMLButtonElement>(mineForm, "[data-edit-form] button[type=submit]").textContent = t("planMineSave");
  mineNew.setAttribute("aria-controls", mineForm.id);

  /** The plan the form is open for: its id when it is an edit, none when it is a new plan; and what to give the focus back to when it closes. */
  let editing: { id: string | undefined; opener: HTMLElement } | undefined;

  const copyTitle = (name: string): string => t("planMineCopyTitle", { title: name }).slice(0, MAX_TITLE);

  const PROBLEMS: Readonly<Record<MyPlanProblem, string>> = {
    "title-empty": "planMineProblemTitleEmpty",
    "title-long": "planMineProblemTitleLong",
    "title-chars": "planMineProblemTitleChars",
    "description-empty": "planMineProblemDescriptionEmpty",
    "description-long": "planMineProblemDescriptionLong",
    "description-chars": "planMineProblemDescriptionChars",
    "too-large": "planMineProblemTooLarge",
  };
  const problemWords = (problems: readonly MyPlanProblem[]): string[] => problems.map((problem) => t(PROBLEMS[problem], { maxTitle: MAX_TITLE, maxDescription: MAX_DESCRIPTION, kb: MAX_MY_PLAN_BYTES / 1024 }));
  const typedName = (): { title: string; description: string | undefined } => ({ title: nameInput.value.trim(), description: descriptionInput.value.trim() === "" ? undefined : descriptionInput.value.trim() });

  const closeMine = (focus: boolean): void => {
    mineForm.hidden = true;
    mineNew.setAttribute("aria-expanded", "false");
    const opener = editing?.opener;
    editing = undefined;
    if (focus) (opener?.isConnected === true ? opener : mineNew).focus();
  };

  const mineEditor = createEditor(
    mineForm,
    "plan-mine",
    { t, library, picker: data.picker, titleOf, ratingText: (rating) => t(ratingKeys[rating] ?? rating) },
    {
      check: () => {
        const { title: name, description } = typedName();
        return problemWords(nameProblems(name, description));
      },
      save: (content, moveDays) => saveMine(content, moveDays),
      offerDays: (perWeek) => {
        const before = mine.find((one) => one.id === editing?.id)?.content.sessionsPerWeek;
        return editing?.id !== undefined && before !== undefined && daysWouldFollow(planned, editing.id, before, perWeek);
      },
      reset: () => undefined,
      saveSession: () => undefined,
      resetSession: () => undefined,
      close: () => closeMine(true),
    },
  );
  mineForm.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || mineForm.hidden) return;
    event.preventDefault();
    closeMine(true);
  });

  /** Opens the form for a new plan (`id` undefined) or for the plan `id`, filled with `fill`; `opener` gets the focus back when it closes. */
  function openMine(id: string | undefined, fill: { title: string; description?: string | undefined; content: PlanContent }, opener: HTMLElement): void {
    if (id === undefined && mine.length >= MAX_MY_PLANS) {
      notify(t("planMineTooMany", { n: MAX_MY_PLANS }));
      return;
    }
    editing = { id, opener };
    mineFormTitle.textContent = id === undefined ? t("planMineNew") : t("planMineEdit", { plan: fill.title });
    nameInput.value = fill.title;
    descriptionInput.value = fill.description ?? "";
    mineEditor.fillContent(fill.content);
    mineForm.hidden = false;
    mineNew.setAttribute("aria-expanded", "true");
    mineForm.scrollIntoView({ block: "nearest" });
    nameInput.focus();
  }

  /** A plan with nothing in its session yet: three sessions a week for six weeks, the plan moves on when a session is easy or comfortable and holds when it is too hard. */
  const BLANK: PlanContent = { weeks: 6, sessionsPerWeek: 3, session: [], rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] } };

  mineNew.addEventListener("click", () => {
    if (!mineForm.hidden && editing?.id === undefined) return closeMine(true);
    openMine(undefined, { title: "", content: BLANK }, mineNew);
  });

  /** Saves what the form holds as a plan of the singer's: refused, with what is wrong, when the record would be too big or the browser would not keep it. */
  function saveMine(content: PlanContent, moveDays: boolean): readonly string[] | void {
    if (editing === undefined) return;
    const { title: name, description } = typedName();
    // The plan was deleted meanwhile (another tab, or a sync from another device): the form turns into a new plan, which the next Save keeps, so nothing is reported as saved that is kept nowhere.
    if (editing.id !== undefined && !mine.some((one) => one.id === editing?.id)) {
      editing = { id: undefined, opener: editing.opener };
      mineFormTitle.textContent = t("planMineNew");
      return [t("planMineGone")];
    }
    if (editing.id === undefined && mine.length >= MAX_MY_PLANS) return [t("planMineTooMany", { n: MAX_MY_PLANS })];
    const id = editing.id ?? newMyPlanId(mine.map((one) => one.id));
    const plan: MyPlan = { id, title: name, ...(description === undefined ? {} : { description }), content };
    const problems = problemsOfMyPlan(plan);
    if (problems.length > 0) return problemWords(problems);
    const next = editing.id === undefined ? [...mine, plan] : mine.map((one) => (one.id === id ? plan : one));
    // The plans that follow this one: their days follow its sessions a week when the singer said so, and the moves and level steps of sessions it no longer has go either way.
    const before = mine.find((one) => one.id === id)?.content.sessionsPerWeek;
    const following = before === undefined ? planned : afterPlanEdit(planned, plan, before, moveDays, checkins);
    const moved = following.filter((one, at) => one.days.join() !== planned[at]?.days.join());
    if (!saveMyPlans(next)) return [t("planSaveFailed")];
    // The plan and the plans that follow it are kept together or not at all: if the instances will not be stored, the plan is put back as it was.
    if (following.some((one, at) => one !== planned[at]) && !savePlanned(following)) {
      saveMyPlans(mine);
      return [t("planSaveFailed")];
    }
    const created = editing.id === undefined;
    mine = next;
    planned = following;
    closeMine(false);
    render();
    mineList.querySelector<HTMLElement>(`[data-plan="${id}"] .plan-pick-title`)?.focus();
    const days = moved[0] === undefined ? "" : t(moved.length === 1 ? "planMineDaysMovedOne" : "planMineDaysMovedMany", { n: moved.length, days: dayNames(moved[0].days) });
    notify([t(created ? "planMineCreated" : "planMineSaved", { plan: name }), days].filter(Boolean).join(" "));
  }

  /** Deletes a plan of the singer's after asking. Its instances stay, with their check-ins, each keeping the content the plan has now as its own copy. */
  function deleteMine(plan: MyPlan): void {
    const users = planned.filter((one) => one.plan === plan.id);
    const key = users.length === 0 ? "planMineDeleteConfirm" : users.length === 1 ? "planMineDeleteConfirmOne" : "planMineDeleteConfirmMany";
    if (!window.confirm(t(key, { plan: plan.title, n: users.length }))) return;
    const kept = planned.map((one) => (one.plan === plan.id && one.content === undefined ? keepContent(one, plan.content) : one));
    if (users.length > 0 && !savePlanned(kept)) {
      notify(t("planSaveFailed"));
      return;
    }
    const next = mine.filter((one) => one.id !== plan.id);
    if (!saveMyPlans(next)) {
      notify(t("planSaveFailed"));
      return;
    }
    planned = kept;
    mine = next;
    if (editing?.id === plan.id) closeMine(false);
    render();
    mineHeading.focus();
    notify(t("planMineDeleted", { plan: plan.title }));
  }

  function mineCard(plan: MyPlan): HTMLElement {
    const item = element("li", "plan-pick");
    item.dataset["plan"] = plan.id;
    const text = element("div", "plan-pick-text");
    const name = element("b", "plan-pick-title", plan.title);
    name.tabIndex = -1;
    text.append(name, element("span", "plan-pick-facts", factsText(plan.content)));
    if (plan.description !== undefined) text.append(element("span", "plan-pick-description", plan.description));
    const actions = element("p", "plan-pick-actions");
    const make = (label: string, aria: string, on: (button: HTMLButtonElement) => void): HTMLButtonElement => {
      const button = element("button", "band-link", label);
      button.type = "button";
      button.setAttribute("aria-label", aria);
      button.addEventListener("click", () => on(button));
      return button;
    };
    actions.append(
      make(t("planChoose"), t("planChooseLabel", { plan: plan.title }), () => planTemplate({ id: plan.id, title: plan.title, sessionsPerWeek: plan.content.sessionsPerWeek })),
      make(t("planMineEditButton"), t("planMineEditLabel", { plan: plan.title }), (button) => openMine(plan.id, plan, button)),
      make(t("planCopyToMine"), t("planCopyLabel", { plan: plan.title }), (button) => openMine(undefined, { title: copyTitle(plan.title), description: plan.description, content: plan.content }, button)),
      make(t("planMineDelete"), t("planMineDeleteLabel", { plan: plan.title }), () => deleteMine(plan)),
    );
    item.append(text, actions);
    return item;
  }

  /** The instances of a plan of the singer's that was deleted before they kept a copy of it: no sessions, and a way to stop them. */
  function lostRow(instance: Planned): HTMLElement {
    const item = element("li", "plan-lost-item");
    item.append(element("span", undefined, t("planLostText", { plan: t("planGoneTitle"), date: dayText(instance.start) })));
    const button = element("button", "band-link", t("planStop"));
    button.type = "button";
    button.setAttribute("aria-label", t("planStopLabel", { plan: t("planGoneTitle"), date: dayText(instance.start) }));
    button.addEventListener("click", () => stopInstance(instance, t("planGoneTitle")));
    item.append(button);
    return item;
  }

  /** Whether there is a plan or changes to put the instance back from: not for one whose plan is gone, which has only its own copy. */
  const canReset = (view: ActivePlan): boolean => !view.gone && (view.changed || view.adjusted);

  // ---- one instance ----
  function createCard(): Card {
    made += 1;
    const uid = `plan-i${made}`;
    const root = (template.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    const instanceTitle = must<HTMLElement>(root, "[data-instance-title]");
    const facts = must<HTMLElement>(root, "[data-instance-facts]");
    const changeButton = must<HTMLButtonElement>(root, "[data-change]");
    const stopButton = must<HTMLButtonElement>(root, "[data-stop]");
    const changePlanButton = must<HTMLButtonElement>(root, "[data-change-plan]");
    const copyButton = must<HTMLButtonElement>(root, "[data-copy]");
    const contentPanel = must<HTMLElement>(root, "[data-content]");
    const contentTitle = must<HTMLElement>(root, "[data-content-title]");
    const changedNote = must<HTMLElement>(root, "[data-changed]");
    const droppedNote = must<HTMLElement>(root, "[data-dropped]");
    const schedulePanel = must<HTMLElement>(root, "[data-schedule]");
    const scheduleTitle = must<HTMLElement>(root, "[data-schedule-title]");
    const startLabel = must<HTMLLabelElement>(root, "[data-start-label]");
    const startInput = must<HTMLInputElement>(root, "[data-start]");
    const startHint = must<HTMLElement>(root, "[data-start-hint]");
    const timeLabel = must<HTMLLabelElement>(root, "[data-time-label]");
    const timeInput = must<HTMLInputElement>(root, "[data-time]");
    const timeHint = must<HTMLElement>(root, "[data-time-hint]");
    const timeClear = must<HTMLButtonElement>(root, "[data-time-clear]");
    const status = must<HTMLElement>(root, "[data-plan-status]");
    const climbSection = must<HTMLElement>(root, "[data-climb]");
    const climbTitle = must<HTMLElement>(root, "[data-climb-title]");
    const climbHint = must<HTMLElement>(root, "[data-climb-hint]");
    const chart = must<HTMLElement>(root, "[data-chart]");
    const rules = must<HTMLElement>(root, "[data-rules]");
    const coming = must<HTMLElement>(root, "[data-coming]");
    const comingTitle = must<HTMLElement>(root, "[data-coming-title]");
    const comingWeeks = must<HTMLElement>(root, "[data-coming-weeks]");
    const comingNone = must<HTMLElement>(root, "[data-coming-none]");
    const flat = must<HTMLElement>(root, "[data-flat]");
    const weekSection = must<HTMLElement>(root, "[data-week-section]");
    const weekTitle = must<HTMLElement>(root, "[data-week-title]");
    const sessions = must<HTMLElement>(root, "[data-sessions]");
    const daysTitle = must<HTMLElement>(root, "[data-days-title]");
    const daysView = must<HTMLElement>(root, "[data-days]");
    const noDays = must<HTMLElement>(root, "[data-no-days]");
    let view: ActivePlan | undefined;

    // The ids that tie a label to its control are made here, one set for each instance.
    instanceTitle.id = `${uid}-title`;
    schedulePanel.id = `${uid}-schedule`;
    scheduleTitle.id = `${uid}-schedule-title`;
    schedulePanel.setAttribute("aria-labelledby", scheduleTitle.id);
    contentPanel.id = `${uid}-content`;
    contentTitle.id = `${uid}-content-title`;
    contentPanel.setAttribute("aria-labelledby", contentTitle.id);
    changePlanButton.setAttribute("aria-controls", contentPanel.id);
    changeButton.setAttribute("aria-controls", schedulePanel.id);
    startInput.id = `${uid}-start`;
    startLabel.htmlFor = startInput.id;
    startHint.id = `${uid}-start-hint`;
    startInput.setAttribute("aria-describedby", startHint.id);
    timeInput.id = `${uid}-time`;
    timeLabel.htmlFor = timeInput.id;
    timeHint.id = `${uid}-time-hint`;
    timeInput.setAttribute("aria-describedby", timeHint.id);
    climbTitle.id = `${uid}-climb-title`;
    climbSection.setAttribute("aria-labelledby", climbTitle.id);
    weekTitle.id = `${uid}-week-title`;
    weekSection.setAttribute("aria-labelledby", weekTitle.id);
    daysTitle.id = `${uid}-days-title`;
    daysView.setAttribute("aria-labelledby", daysTitle.id);
    comingTitle.id = `${uid}-coming-title`;
    coming.setAttribute("aria-labelledby", comingTitle.id);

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
        if (view === undefined) return;
        const on = button.getAttribute("aria-pressed") !== "true";
        change(withDay(view.planned, weekday, on), () => {
          const names = WEEK.filter((day) => dayButtons.get(day)?.getAttribute("aria-pressed") === "true").map((day) => dayButtons.get(day)?.getAttribute("aria-label") ?? "");
          notify(names.length === 0 ? t("planDaysNone") : t("planDaysSaved", { days: new Intl.ListFormat(lang, { style: "long", type: "conjunction" }).format(names) }));
        });
      });
      dayButtons.set(weekday, button);
      daysView.append(button);
    });

    /** The session of the calendar the form is open for, when it is open for one and not for the whole plan. */
    let sessionEntry: CalendarEntry | undefined;

    const closeContent = (focus: boolean): void => {
      contentPanel.hidden = true;
      changePlanButton.setAttribute("aria-expanded", "false");
      if (focus) changePlanButton.focus();
    };
    const editor = createEditor(
      contentPanel,
      uid,
      { t, library, picker: data.picker, titleOf, ratingText: (rating) => t(ratingKeys[rating] ?? rating) },
      {
        save: (content) => void (view !== undefined && saveContent(view, content, () => view !== undefined && editor.fill(view.plan, canReset(view)))),
        reset: () => view !== undefined && resetContent(view, () => view !== undefined && editor.fill(view.plan, canReset(view))),
        saveSession: (items, scope) => view !== undefined && sessionEntry !== undefined && saveSessionEdit(view, sessionEntry, items, scope, () => closeContent(false)),
        resetSession: () => view !== undefined && sessionEntry !== undefined && removeEdit(sessionEntry, view.planned, () => closeContent(false)),
        close: () => closeContent(true),
      },
    );
    changePlanButton.addEventListener("click", () => {
      if (view === undefined) return;
      if (!contentPanel.hidden) return closeContent(true);
      sessionEntry = undefined;
      contentTitle.textContent = t("planEditButton");
      editor.fill(view.plan, canReset(view));
      contentPanel.hidden = false;
      changePlanButton.setAttribute("aria-expanded", "true");
      editor.focus();
    });
    contentPanel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || contentPanel.hidden) return;
      event.preventDefault();
      closeContent(true);
    });

    /** Opens the form with the items of a session of the calendar, to be saved for it only or for it and the ones after. */
    function editSessionOf(entry: CalendarEntry): void {
      if (view === undefined) return;
      sessionEntry = entry;
      const edit = entry.coming?.edit;
      contentTitle.textContent = t("planSessionEditTitle", { date: dayText(entry.day, true) });
      editor.fillSession({ plan: view.plan, items: sessionItems(view.plan, entry.session), sung: entry.kind === "sung", edited: edit !== undefined, later: edit?.later === true });
      contentPanel.hidden = false;
      changePlanButton.setAttribute("aria-expanded", "true");
      contentPanel.scrollIntoView({ block: "nearest" });
      editor.focus();
    }

    changeButton.addEventListener("click", () => {
      schedulePanel.hidden = !schedulePanel.hidden;
      changeButton.setAttribute("aria-expanded", String(!schedulePanel.hidden));
      if (!schedulePanel.hidden) startInput.focus();
    });
    stopButton.addEventListener("click", () => view !== undefined && stop(view));
    // Copy: the plan the instance follows now, as a plan of the singer's to be named and saved; its steps and edits of single sessions are not part of it.
    copyButton.addEventListener("click", () => {
      if (view === undefined) return;
      openMine(undefined, { title: view.gone ? "" : copyTitle(view.plan.title), description: view.plan.description, content: contentOf(view.plan) }, copyButton);
    });

    // Escape closes the schedule and gives the focus back to the button that opened it.
    schedulePanel.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || schedulePanel.hidden) return;
      event.preventDefault();
      schedulePanel.hidden = true;
      changeButton.setAttribute("aria-expanded", "false");
      changeButton.focus();
    });

    startInput.addEventListener("change", () => {
      if (view === undefined) return;
      if (parseDay(startInput.value) === undefined) {
        startInput.value = view.planned.start;
        return;
      }
      change(withStart(view.planned, startInput.value), () => notify(t("planStartSaved", { plan: view?.plan.title ?? "", date: dayText(startInput.value) })));
    });

    /** Saves the time of day, `HH:MM`, or none for `""`: a field that is half typed has no value, which is no time. */
    function saveTime(value: string): void {
      if (view === undefined || value === (view.planned.time ?? "")) return;
      const plan = view.plan.title;
      change(withTime(view.planned, value === "" ? undefined : value), () => notify(value === "" ? t("planTimeCleared", { plan }) : t("planTimeSaved", { plan, time: timeText(value) })));
    }
    timeInput.addEventListener("change", () => saveTime(timeInput.value));
    timeClear.addEventListener("click", () => saveTime(""));

    function drawChart(now: ActivePlan): void {
      const showEnd = now.chart.some((week) => week.end !== 0);
      climbSection.hidden = now.chart.length === 0;
      flat.hidden = now.chart.length > 0;
      climbHint.textContent = showEnd ? t("planClimbHintEnd") : t("planClimbHintTempo");
      chart.style.setProperty("--weeks", String(now.chart.length));
      chart.replaceChildren(
        ...now.chart.map((week) => {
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
      const { advance, hold } = now.plan.rules;
      const parts = [t("planRulesAdvance", { ratings: ratingText(advance) })];
      if (hold.length > 0) parts.push(t("planRulesHold", { ratings: ratingText(hold) }));
      rules.textContent = parts.join(" ");
    }

    function drawComing(projection: Projection): void {
      comingNone.hidden = projection.weeks.length > 0;
      comingWeeks.replaceChildren(
        ...projection.weeks.map((week) => {
          const item = element("li", "plan-coming-week");
          if (week.current) item.setAttribute("aria-current", "step");
          // A week whose sessions are not all at one level (a step begins inside it) says its levels, and not what a level adds.
          const level = week.levelTo === undefined ? [t("planCalLevel", { n: week.level }), climbText(week) || t("planAsWritten")] : [t("planCalLevels", { from: week.level, to: week.levelTo })];
          const when = [rangeText(week.days[0] as string, week.days[week.days.length - 1] as string), ...level];
          item.append(element("b", "plan-coming-n", t("planWeekN", { n: week.week })), element("span", "plan-coming-text", when.join(" · ")));
          if (week.current) item.append(element("span", "plan-coming-now", t("planCurrentWeek")));
          return item;
        }),
      );
    }

    function sessionRow(now: ActivePlan, row: SessionRow): HTMLElement {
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
        const when = whenText(now);
        if (when) head.append(element("span", "plan-session-when", when));
        const items = element("ul", "plan-items");
        for (const scheduled of now.schedule.items) {
          items.append(element("li", scheduled.kind === "pause" ? "plan-item plan-item-rest" : "plan-item", scheduled.kind === "pause" ? t("planRest", { n: scheduled.seconds }) : titleOf(scheduled.id)));
        }
        middle.append(items);
        const current = now.schedule.climb.find((week) => week.state === "current");
        const level = current === undefined ? "" : climbText(current);
        middle.append(element("span", "plan-session-meta", [t("planMinutes", { n: itemsMinutes(now.schedule.items) }), level].filter(Boolean).join(" · ")));
        if (now.canStart) {
          const link = element("a", "plan-start", now.status === "due" ? t("planStart") : t("planStartAnyway"));
          link.href = `${playHref}${plannedQuery(now.planned.id)}`;
          link.setAttribute("aria-label", `${link.textContent ?? ""}: ${now.plan.title}`);
          side.append(link);
        }
      } else {
        middle.append(element("span", "plan-session-meta", t("planToCome")));
      }
      item.append(head, middle, side);
      return item;
    }

    function update(now: ActivePlan, projection: Projection): void {
      view = now;
      const started = t(now.status === "not-started" ? "planStarts" : "planStarted", { facts: factsText(now.plan), date: dayText(now.planned.start) });
      instanceTitle.textContent = now.plan.title;
      facts.textContent = started;
      stopButton.setAttribute("aria-label", t("planStopLabel", { plan: now.plan.title, date: dayText(now.planned.start) }));
      changeButton.setAttribute("aria-label", t("planChangeScheduleLabel", { plan: now.plan.title, date: dayText(now.planned.start) }));
      changePlanButton.setAttribute("aria-label", t("planEditButtonLabel", { plan: now.plan.title, date: dayText(now.planned.start) }));
      changedNote.hidden = !now.changed;
      changedNote.textContent = now.gone ? t("planGoneNote") : now.changed ? t("planEditChanged", { plan: now.template.title }) : "";
      copyButton.setAttribute("aria-label", t("planCopyInstanceLabel", { plan: now.plan.title, date: dayText(now.planned.start) }));
      droppedNote.hidden = now.dropped.length === 0;
      droppedNote.textContent = now.dropped.length === 0 ? "" : t("planEditDropped", { exercises: list.format(now.dropped.map(titleOf)) });
      status.textContent = statusText(now);
      startInput.value = now.planned.start;
      if (timeInput.value !== (now.planned.time ?? "")) timeInput.value = now.planned.time ?? "";
      timeClear.setAttribute("aria-label", t("planTimeClearLabel", { plan: now.plan.title }));
      timeClear.hidden = now.planned.time === undefined;
      for (const [weekday, button] of dayButtons) button.setAttribute("aria-pressed", String(now.planned.days.includes(weekday)));
      noDays.hidden = !now.noDays;

      drawChart(now);
      drawComing(projection);

      weekSection.hidden = now.status === "finished";
      const { schedule } = now;
      weekTitle.textContent = schedule.weeks === undefined ? t("planWeekOngoing", { week: schedule.week }) : t("planWeekOf", { week: schedule.week, weeks: schedule.weeks });
      sessions.replaceChildren(...now.week.map((row) => sessionRow(now, row)));
    }

    return { root, title: instanceTitle, update, editSession: editSessionOf };
  }

  // ---- the draw ----
  function render(): void {
    const now = new Date();
    const view = viewOf(data.plans, planned, checkins, now, library, own());
    const calendarModel = calendarOf(view.instances, checkins, now);
    const shown = new Set(view.instances.map((one) => one.planned.id));
    for (const [id, card] of cards) {
      if (shown.has(id)) continue;
      card.root.remove();
      cards.delete(id);
    }
    const ordered: HTMLElement[] = [];
    view.instances.forEach((one, index) => {
      let card = cards.get(one.planned.id);
      if (card === undefined) {
        card = createCard();
        cards.set(one.planned.id, card);
      }
      card.update(one, (calendarModel.instances[index] as CalendarInstance).projection);
      ordered.push(card.root);
    });
    // Only a change of order moves the cards: moving one that holds the focus would take the focus away.
    if (ordered.some((root, index) => instances.children[index] !== root) || instances.children.length !== ordered.length) instances.replaceChildren(...ordered);
    instances.hidden = ordered.length === 0;

    calendar.update(calendarModel, now);

    const count = view.instances.length;
    summary.textContent = count === 0 ? "" : t(count === 1 ? "planSummaryOne" : "planSummaryMany", { n: count });
    templatesSection.hidden = false;
    templatesTitle.textContent = t(count === 0 ? "planPick" : "planPlanAnother");
    templatesBody.textContent = t(count === 0 ? "planPickBody" : "planPlanAnotherBody");
    noPlans.hidden = view.templates.length > 0;
    templates.replaceChildren(...view.templates.map(planCard));

    const lost = lostOf(data.plans, planned, own());
    lostSection.hidden = lost.length === 0;
    lostList.replaceChildren(...lost.map(lostRow));
    mineSection.hidden = false;
    mineNone.hidden = mine.length > 0;
    mineList.replaceChildren(...mine.map(mineCard));
    // What was planned may have changed under the open form (Start on its own card, another tab): the option that moves the days is decided again.
    if (!mineForm.hidden) mineEditor.refreshOffer();
  }

  // Another tab changed what was planned, or an old version of the site wrote the single plan it kept.
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== KEYS.planned && event.key !== KEYS.myPlans && event.key !== KEYS.plan) return;
    planned = loadPlanned();
    mine = loadMyPlans();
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
      return;
    }
    render();
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    planned = loadPlanned();
    mine = loadMyPlans();
    void load().then((ok) => ok && render());
  });
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-plan-page]");
if (page) start(page);
