import type { Exercise } from "@singing-practice/engine";
import { RATINGS } from "./checkin";
import type { Rating } from "./checkin";
import { canonical, contentOf, problemsOf } from "./plan-content";
import type { Library } from "./plan-content";
import { candidateOf, formOf, problemText, settingHint, settingsOf } from "./plan-edit";
import type { RawForm, RawItem, Role } from "./plan-edit";
import type { Translate } from "./plan-text";
import type { ContentItem, PlanContent, SitePlan, SitePlanItem } from "./schedule";

/*
 * The form that changes the content of a planned plan, on the Plan page (plan-page.ts), drawn into the markup of layouts/plan.html: the length (weeks or
 * ongoing, sessions a week), the session (each exercise with its settings and what a level adds to it, each pause, in the order sung, with buttons to
 * move, remove and add), and what each rating does. The words and the rules for what the fields hold are plan-edit.ts's, the validator is
 * plan-content.ts's (`problemsOf`, the one the store and the sync use, here with the library, so that an exercise or a setting the library does not
 * have is refused too). Nothing is saved until Save: what is wrong is listed, with the item it is about, and nothing changes. The form keeps what was
 * typed as text (`RawForm`); a button that changes the list of items draws the list again and puts the focus back on the button, or on the one that
 * took its place.
 *
 * The same form edits one session of an instance, which the calendar asks for (`fillSession`): the length and the rules are left out, the items are those of the
 * session, and the singer says whether the change is for this session only or for it and the ones after (a session already sung can only have the second, as nothing
 * of it is left to change). Saving hands the items and that choice to the page, which keeps them in the instance's record (schedule.ts `editSession`).
 */

export interface PickerEntry {
  id: string;
  title: string;
  /** The category of the exercise in the page language: the group of the exercise in the list. */
  category: string;
}

export interface EditorEnv {
  t: Translate;
  library: Library;
  picker: readonly PickerEntry[];
  /** The title of an exercise in the page language. */
  titleOf(id: string): string;
  /** A rating as the check-in says it, in the page language. */
  ratingText(rating: string): string;
}

export interface EditorHandlers {
  /**
   * The singer saved valid content. It may answer with what is wrong with what the form does not hold (the name of a plan of the singer's, how big it is): the form lists it and
   * saves nothing, and the focus goes to the list as for any other mistake.
   */
  save(content: PlanContent, moveDays: boolean): readonly string[] | void;
  /**
   * Whether saving with `sessionsPerWeek` sessions a week would move the practice days of the plans followed from the plan being edited: the form of a plan of the singer's then offers `moveDays`, on to begin with.
   * Asked whenever the number is a whole number from 1 to 7, as the form is filled and as it is typed.
   */
  offerDays?(sessionsPerWeek: number): boolean;
  /** What is wrong with fields the form does not hold (the title of a plan of the singer's), listed with what is wrong with the content, before anything is saved. */
  check?(): readonly string[];
  /** The singer put the plan back to the library's. */
  reset(): void;
  /** The singer saved valid items for the session the form was filled with (`fillSession`), for it only or for it and the ones after. */
  saveSession(items: ContentItem[], scope: "only" | "later"): void;
  /** The singer removed the edit that the session the form was filled with follows. */
  resetSession(): void;
  close(): void;
}

/** What the form shows when it edits one session. */
export interface SessionForm {
  /** The plan the instance follows: the form keeps its length and rules as they are and checks the items with them. */
  plan: SitePlan;
  /** The items the session plays now: its edit's, or the plan's own session. */
  items: readonly SitePlanItem[];
  /** The session was sung already: the change is for the ones after it. */
  sung: boolean;
  /** The session follows an edit, which the form offers to remove. */
  edited: boolean;
  /** The edit the session follows is for it and the ones after, which the form proposes again. */
  later: boolean;
}

export interface Editor {
  /** Fills the form with the content of the plan the instance follows, and shows `changed` (whether it has a copy of its own, or changes to sessions that Put back removes too) as the Put back button. */
  fill(plan: SitePlan, changed: boolean): void;
  /** Fills the form with the items of one session, to be saved for that session only or for it and the ones after. */
  fillSession(form: SessionForm): void;
  /** Fills the form with `content`, to be saved as a whole: the one that writes a plan of the singer's, which has nothing to be put back to. */
  fillContent(content: PlanContent): void;
  /** Asks `offerDays` again, for when what the answer depends on changed while the form is open. */
  refreshOffer(): void;
  /** Puts the focus on the first field. */
  focus(): void;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

const ROLES: readonly Role[] = ["advance", "hold", "neither"];
const ROLE_KEYS: Readonly<Record<Role, string>> = { advance: "planEditRuleAdvance", hold: "planEditRuleHold", neither: "planEditRuleNeither" };
const RATING_KEYS: Readonly<Record<Rating, string>> = { easy: "checkinEasy", comfortable: "checkinComfortable", "a-bit-hard": "checkinABitHard", "too-hard": "checkinTooHard" };
const SETTING_KEYS: Readonly<Record<string, string>> = {
  tempo: "settingTempo",
  step: "settingStepShort",
  direction: "settingDirection",
  flip: "settingFlipShort",
  cue: "settingCue",
  "count-in": "settingCountIn",
  accompaniment: "settingAccompaniment",
};

/** Builds the form in `root`, the `<section data-content>` of an instance, and wires it. `uid` makes its ids different from every other instance's. */
export function createEditor(root: HTMLElement, uid: string, env: EditorEnv, handlers: EditorHandlers): Editor {
  const { t, library } = env;
  const must = <T extends Element>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (found === null) throw new Error(`plan editor markup is missing ${selector}`);
    return found;
  };
  const form = must<HTMLFormElement>("[data-edit-form]");
  const weeksInput = must<HTMLInputElement>("[data-weeks]");
  const weeksLabel = must<HTMLLabelElement>("[data-weeks-label]");
  const ongoingInput = must<HTMLInputElement>("[data-ongoing]");
  const perWeekInput = must<HTMLInputElement>("[data-per-week]");
  const perWeekLabel = must<HTMLLabelElement>("[data-per-week-label]");
  const itemsList = must<HTMLElement>("[data-edit-items]");
  const addSelect = must<HTMLSelectElement>("[data-add-select]");
  const addLabel = must<HTMLLabelElement>("[data-add-label]");
  const addExercise = must<HTMLButtonElement>("[data-add-exercise]");
  const addPause = must<HTMLButtonElement>("[data-add-pause]");
  const rulesView = must<HTMLElement>("[data-edit-rules]");
  const errors = must<HTMLElement>("[data-edit-errors]");
  const resetButton = must<HTMLButtonElement>("[data-edit-reset]");
  const wholeOnly = [...root.querySelectorAll<HTMLElement>("[data-whole]")];
  const scope = must<HTMLElement>("[data-scope]");
  const scopeOnly = must<HTMLInputElement>("[data-scope-only]");
  const scopeOnlyLabel = must<HTMLLabelElement>("[data-scope-only-label]");
  const scopeLater = must<HTMLInputElement>("[data-scope-later]");
  const scopeHint = must<HTMLElement>("[data-scope-hint]");
  const closeButton = must<HTMLButtonElement>("[data-edit-close]");
  // Only the form of a plan of the singer's has the option that moves the practice days of the plans followed from it.
  const daysOffer = root.querySelector<HTMLElement>("[data-move-days]");
  const daysMove = root.querySelector<HTMLInputElement>("[data-move-days-input]");
  const daysHint = root.querySelector<HTMLElement>("[data-move-days-hint]");

  weeksInput.id = `${uid}-weeks`;
  weeksLabel.htmlFor = weeksInput.id;
  perWeekInput.id = `${uid}-per-week`;
  perWeekLabel.htmlFor = perWeekInput.id;
  addSelect.id = `${uid}-add`;
  addLabel.htmlFor = addSelect.id;
  const ongoingId = `${uid}-ongoing`;
  ongoingInput.id = ongoingId;
  must<HTMLLabelElement>("[data-ongoing-label]").htmlFor = ongoingId;

  scopeOnly.name = scopeLater.name = `${uid}-scope`;
  if (daysHint !== null && daysMove !== null) {
    daysHint.id = `${uid}-days-hint`;
    daysMove.setAttribute("aria-describedby", daysHint.id);
  }
  scopeHint.id = `${uid}-scope-hint`;
  scope.setAttribute("aria-describedby", scopeHint.id);
  let mode: "plan" | "session" = "plan";

  let state: RawForm = formOf({ sessionsPerWeek: 1, session: [], rules: { advance: [], hold: [] } });
  let counter = 0;
  const fresh = (prefix: string): string => `${uid}-${prefix}${(counter += 1)}`;

  // The exercises the singer may add or swap to: every exercise of the library, by category, and an exercise the item already has even if the library has none such.
  const optionsOf = (select: HTMLSelectElement, current?: string): void => {
    const groups = new Map<string, HTMLOptGroupElement>();
    for (const entry of env.picker) {
      let group = groups.get(entry.category);
      if (group === undefined) {
        group = document.createElement("optgroup");
        group.label = entry.category;
        groups.set(entry.category, group);
        select.append(group);
      }
      const option = element("option", undefined, entry.title);
      option.value = entry.id;
      group.append(option);
    }
    if (current !== undefined && !env.picker.some((entry) => entry.id === current)) {
      const option = element("option", undefined, current);
      option.value = current;
      select.prepend(option);
    }
    if (current !== undefined) select.value = current;
  };
  optionsOf(addSelect);
  addExercise.addEventListener("click", () => {
    if (addSelect.value === "") return;
    state.items.push({ kind: "exercise", id: addSelect.value, settings: [], end: "", tempo: "" });
    draw(`item-${state.items.length - 1}`);
  });
  addPause.addEventListener("click", () => {
    state.items.push({ kind: "pause", seconds: "20" });
    draw(`item-${state.items.length - 1}`);
  });

  const nameOf = (item: RawItem, index: number): string => `${index + 1}. ${item.kind === "pause" ? t("planEditPauseName") : env.titleOf(item.id)}`;
  const exerciseOf = (item: RawItem): Exercise | undefined => (item.kind === "exercise" ? library.exercise(item.id) : undefined);

  function field(labelText: string, control: HTMLElement, hint?: string): HTMLElement {
    const wrap = element("div", "plan-field");
    const label = element("label", undefined, labelText);
    control.id = fresh("f");
    label.htmlFor = control.id;
    wrap.append(label, control);
    if (hint !== undefined && hint !== "") {
      const note = element("span", "hint", hint);
      note.id = `${control.id}-hint`;
      control.setAttribute("aria-describedby", note.id);
      wrap.append(note);
    }
    return wrap;
  }

  const numberInput = (value: string, min: number, max: number, on: (text: string) => void): HTMLInputElement => {
    const input = element("input");
    input.type = "number";
    input.inputMode = "numeric";
    input.step = "1";
    input.min = String(min);
    input.max = String(max);
    input.value = value;
    input.addEventListener("input", () => on(input.value));
    return input;
  };

  const button = (key: string, label: string, focus: string, on: () => void, disabled = false): HTMLButtonElement => {
    const made = element("button", undefined, t(key));
    made.type = "button";
    made.setAttribute("aria-label", label);
    made.dataset["focus"] = focus;
    made.disabled = disabled;
    made.addEventListener("click", on);
    return made;
  };

  function drawItem(item: RawItem, index: number): HTMLElement {
    const entry = element("li", "plan-edit-item");
    const name = nameOf(item, index);
    const head = element("div", "plan-edit-item-head");
    const title = element("b", "plan-edit-item-name", name);
    title.tabIndex = -1;
    title.dataset["focus"] = `item-${index}`;
    const buttons = element("div", "plan-edit-buttons");
    const last = state.items.length - 1;
    buttons.append(
      button("planEditMoveUp", t("planEditMoveUpLabel", { item: name }), `up-${index}`, () => move(index, -1), index === 0),
      button("planEditMoveDown", t("planEditMoveDownLabel", { item: name }), `down-${index}`, () => move(index, 1), index === last),
      button("planEditRemove", t("planEditRemoveLabel", { item: name }), `remove-${index}`, () => {
        state.items.splice(index, 1);
        draw(state.items.length === 0 ? "add" : `item-${Math.min(index, state.items.length - 1)}`);
      }),
    );
    head.append(title, buttons);
    entry.append(head);

    if (item.kind === "pause") {
      entry.append(field(t("planEditPauseSeconds"), numberInput(item.seconds, 1, 3600, (text) => void (item.seconds = text))));
      return entry;
    }

    const select = element("select");
    optionsOf(select, item.id);
    select.addEventListener("change", () => {
      item.id = select.value;
      draw(`swap-${index}`);
    });
    select.dataset["focus"] = `swap-${index}`;
    entry.append(field(t("planEditExercise"), select));

    const exercise = exerciseOf(item);
    const settings = element("fieldset", "plan-edit-settings");
    settings.append(element("legend", undefined, t("planEditSettings")));
    item.settings.forEach((setting, at) => {
      const row = element("div", "plan-edit-setting plan-edit-buttons");
      const input = element("input");
      input.type = "text";
      input.value = setting.value;
      input.dataset["focus"] = `value-${index}-${at}`;
      input.addEventListener("input", () => void (setting.value = input.value));
      const label = SETTING_KEYS[setting.key] === undefined ? setting.key : t(SETTING_KEYS[setting.key] as string);
      const made = field(label, input, settingHint(exercise, setting.key, t));
      const remove = button("planEditRemove", t("planEditRemoveSettingLabel", { setting: label, item: name }), `unset-${index}-${at}`, () => {
        item.settings.splice(at, 1);
        draw(`item-${index}`);
      });
      row.append(made, remove);
      settings.append(row);
    });
    const free = settingsOf(exercise).filter((key) => !item.settings.some((setting) => setting.key === key));
    if (free.length > 0) {
      const adding = element("select");
      for (const key of free) {
        const option = element("option", undefined, SETTING_KEYS[key] === undefined ? key : t(SETTING_KEYS[key] as string));
        option.value = key;
        adding.append(option);
      }
      const row = element("div", "plan-edit-setting plan-edit-add-setting plan-edit-buttons");
      const add = button("planEditAddSettingButton", t("planEditAddSettingLabel", { item: name }), `set-${index}`, () => {
        item.settings.push({ key: adding.value, value: "" });
        draw(`value-${index}-${item.settings.length - 1}`);
      });
      row.append(field(t("planEditAddSetting"), adding), add);
      settings.append(row);
    }
    entry.append(settings);

    const climb = element("fieldset", "plan-edit-settings");
    climb.append(element("legend", undefined, t("planEditProgress")));
    const both = element("div", "plan-edit-row");
    both.append(
      field(t("planEditProgressEnd"), numberInput(item.end, -24, 24, (text) => void (item.end = text))),
      field(t("planEditProgressTempo"), numberInput(item.tempo, -60, 60, (text) => void (item.tempo = text))),
    );
    climb.append(both, element("p", "hint", t("planEditProgressHint")));
    entry.append(climb);
    return entry;
  }

  function move(index: number, by: -1 | 1): void {
    const at = index + by;
    const [taken] = state.items.splice(index, 1);
    if (taken === undefined) return;
    state.items.splice(at, 0, taken);
    // The focus follows the button pressed, unless it is now disabled at an end.
    const target = by < 0 ? (at === 0 ? `down-${at}` : `up-${at}`) : at === state.items.length - 1 ? `up-${at}` : `down-${at}`;
    draw(target);
  }

  function drawRules(): void {
    rulesView.replaceChildren(
      ...RATINGS.map((rating) => {
        const select = element("select");
        for (const role of ROLES) {
          const option = element("option", undefined, t(ROLE_KEYS[role]));
          option.value = role;
          select.append(option);
        }
        select.value = state.rules[rating];
        select.addEventListener("change", () => void (state.rules[rating] = select.value as Role));
        return field(t(RATING_KEYS[rating]), select);
      }),
    );
  }

  /** Draws the items again; `focus` names the control that gets the focus afterwards. */
  function draw(focus?: string): void {
    itemsList.replaceChildren(...state.items.map(drawItem));
    if (focus === undefined) return;
    if (focus === "add") addSelect.focus();
    else root.querySelector<HTMLElement>(`[data-focus="${focus}"]`)?.focus();
  }

  const syncWeeks = (): void => {
    weeksInput.disabled = ongoingInput.checked;
    weeksInput.value = ongoingInput.checked ? "" : state.weeks;
  };
  weeksInput.addEventListener("input", () => void (state.weeks = weeksInput.value));
  /** Shows the option that moves the practice days when the number of sessions a week typed would move some. */
  function offerDays(): void {
    if (daysOffer === null) return;
    const perWeek = Number(state.sessionsPerWeek);
    daysOffer.hidden = !(mode === "plan" && Number.isInteger(perWeek) && perWeek >= 1 && perWeek <= 7 && handlers.offerDays?.(perWeek) === true);
  }
  perWeekInput.addEventListener("input", () => {
    state.sessionsPerWeek = perWeekInput.value;
    offerDays();
  });
  ongoingInput.addEventListener("change", () => {
    state.ongoing = ongoingInput.checked;
    if (!state.ongoing && state.weeks === "") state.weeks = "6";
    syncWeeks();
  });

  const showErrors = (messages: readonly string[]): void => {
    errors.replaceChildren(...messages.map((message) => element("li", undefined, message)));
    errors.hidden = messages.length === 0;
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // The settings the chosen exercise does not take are left out here, not when it is chosen: arrowing through the list passes exercises on the way and loses nothing.
    const candidate = candidateOf({
      ...state,
      items: state.items.map((item) => {
        if (item.kind === "pause") return item;
        const takes = settingsOf(library.exercise(item.id));
        return { ...item, settings: item.settings.filter((setting) => takes.includes(setting.key)) };
      }),
    });
    const problems = problemsOf(candidate, library);
    const own = handlers.check?.() ?? [];
    if (problems.length > 0 || own.length > 0) {
      const subject = (item: number): string => {
        const one = state.items[item - 1];
        return one === undefined ? String(item) : `${item} (${one.kind === "pause" ? t("planEditPauseName") : env.titleOf(one.id)})`;
      };
      const hint = (item: number, key: string): string => {
        const one = state.items[item - 1];
        return one === undefined ? "" : settingHint(exerciseOf(one), key, t);
      };
      showErrors([...own, ...problems.map((problem) => problemText(t, problem, subject, hint, (name) => t(RATING_KEYS[name as Rating] ?? name).toLowerCase()))]);
      errors.focus();
      return;
    }
    showErrors([]);
    if (mode === "session") return void handlers.saveSession(canonical(candidate as PlanContent).session, scopeLater.checked ? "later" : "only");
    const refused = handlers.save(canonical(candidate as PlanContent), daysOffer !== null && !daysOffer.hidden && daysMove?.checked === true);
    if (refused !== undefined && refused.length > 0) {
      showErrors(refused);
      errors.focus();
    }
  });
  resetButton.addEventListener("click", () => (mode === "session" ? handlers.resetSession() : handlers.reset()));
  closeButton.addEventListener("click", () => handlers.close());

  /** Fills the form with `content` as a whole plan; `changed` shows the button that puts a planned instance back to the library's plan. */
  function fillWhole(content: PlanContent, changed: boolean): void {
    mode = "plan";
    for (const part of wholeOnly) part.hidden = false;
    scope.hidden = true;
    resetButton.textContent = t("planEditReset");
    state = formOf(content);
    ongoingInput.checked = state.ongoing;
    perWeekInput.value = state.sessionsPerWeek;
    syncWeeks();
    drawRules();
    draw();
    showErrors([]);
    resetButton.hidden = !changed;
    if (daysMove !== null) daysMove.checked = true;
    offerDays();
  }

  return {
    fill(plan, changed) {
      fillWhole(contentOf(plan), changed);
    },
    fillContent(content) {
      fillWhole(content, false);
    },
    fillSession(form) {
      mode = "session";
      if (daysOffer !== null) daysOffer.hidden = true;
      for (const part of wholeOnly) part.hidden = true;
      scope.hidden = false;
      scopeOnlyLabel.hidden = form.sung;
      scopeOnly.checked = !form.sung && !form.later;
      scopeLater.checked = !scopeOnly.checked;
      scopeHint.textContent = t(form.sung ? "planScopeSung" : "planScopeHint");
      resetButton.textContent = t("planEditUnset");
      state = formOf(contentOf({ ...form.plan, session: [...form.items] }));
      ongoingInput.checked = state.ongoing;
      perWeekInput.value = state.sessionsPerWeek;
      syncWeeks();
      drawRules();
      draw();
      showErrors([]);
      resetButton.hidden = !form.edited;
    },
    refreshOffer: offerDays,
    focus() {
      if (mode === "session") (scopeOnly.checked ? scopeOnly : scopeLater).focus();
      else (ongoingInput.checked ? perWeekInput : weeksInput).focus();
    },
  };
}
