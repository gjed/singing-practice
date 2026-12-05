import { pageStrings, t } from "./i18n";
import { paramLabel, valueLabel } from "./panel";
import { MAX_PAUSE, addPause, deleteRoutine, loadRoutines, moveItem, removeItem, renameRoutine, routineErrorText, routineOf, routineQuery, updateRoutines } from "./routines";
import type { Change, RoutineItem, UserRoutine } from "./routines";

/*
 * The page of one user routine (`my-routine/?mine=<id>`): the routine's name, its items in order, and what can be done to
 * them: rename the routine, move an item up or down, remove it, add a pause, play the routine or delete it. Every change goes
 * through routines.ts and is stored at once; a refused one says why and changes nothing. Reordering is two buttons, not a
 * drag, so it works from the keyboard and with a screen reader; each change is said in a polite live region, and the focus
 * stays on the control that was used, or on the next one when that one is gone. The routine is read from the device when the
 * page opens, and the exercises are named from the titles the page carries. An exercise the library no longer has is shown as
 * its id, marked, and can be removed; the routine keeps it until then. Nothing here evaluates text.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`routine page markup is missing ${selector}`);
  return element;
}

const DIRECTIONS: Readonly<Record<string, string>> = { up: "directionUp", down: "directionDown", "up-down": "directionUpDown", "down-up": "directionDownUp" };

function start(page: HTMLElement): void {
  const titles = JSON.parse(must<HTMLElement>(page, "[data-titles]").textContent ?? "{}") as Record<string, string>;
  const strings = pageStrings();
  const heading = must<HTMLElement>(page, "[data-routine-title]");
  const summary = must<HTMLElement>(page, "[data-routine-summary]");
  const missing = must<HTMLElement>(page, "[data-routine-missing]");
  const body = must<HTMLElement>(page, "[data-routine-body]");
  const playLink = must<HTMLAnchorElement>(page, "[data-routine-play]");
  const deleteButton = must<HTMLButtonElement>(page, "[data-routine-delete]");
  const renameForm = must<HTMLFormElement>(page, "[data-rename-form]");
  const renameField = must<HTMLInputElement>(page, "[data-rename-field]");
  const itemsTitle = must<HTMLElement>(page, "[data-items-title]");
  const list = must<HTMLOListElement>(page, "[data-items]");
  const emptyItems = must<HTMLElement>(page, "[data-items-empty]");
  const pauseForm = must<HTMLFormElement>(page, "[data-pause-form]");
  const pauseField = must<HTMLInputElement>(page, "[data-pause-field]");
  const status = must<HTMLElement>(page, "[data-routine-status]");

  const found = routineOf(location.search, loadRoutines());
  if (!found) {
    heading.textContent = t("myRoutine");
    missing.hidden = false;
    return;
  }
  let routine: UserRoutine = found;
  const id = found.id;

  /** A line for the settings an item was saved with: `90 bpm · From A2 · Direction down · Step +3 · Scale: minor`. */
  function settingsLine(settings: Readonly<Record<string, string>> | undefined): string {
    const parts = Object.entries(settings ?? {}).map(([key, value]) => {
      if (key === "tempo") return t("bpm", { n: value });
      if (key === "start") return `${t("settingFrom")} ${value}`;
      if (key === "end") return `${t("settingTo")} ${value}`;
      if (key === "direction") return t(DIRECTIONS[value] ?? "settingDirection");
      if (key === "step") return `${t("settingStepShort")} ${value}`;
      if (key === "flip") return `${t("settingFlipShort")}: ${t(value === "on" ? "flipOn" : "flipOff")}`;
      return `${paramLabel(strings, key)}: ${valueLabel(strings, key, value)}`;
    });
    return parts.length === 0 ? t("routineDefaultSettings") : parts.join(" · ");
  }

  /** What an item is called to a screen reader and in the messages. */
  const nameOf = (item: RoutineItem): string => (item.kind === "pause" ? t("routinePauseItem", { seconds: item.seconds }) : (titles[item.id] ?? item.id));

  function iconButton(glyph: string, label: string, action: string, disabled: boolean): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "item-button";
    button.dataset["action"] = action;
    button.setAttribute("aria-label", label);
    button.disabled = disabled;
    const mark = document.createElement("span");
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = glyph;
    button.append(mark);
    return button;
  }

  function itemView(item: RoutineItem, at: number): HTMLLIElement {
    const name = nameOf(item);
    const view = document.createElement("li");
    view.className = "routine-item";
    view.dataset["at"] = String(at);
    const text = document.createElement("span");
    text.className = "item-text";
    const title = document.createElement("span");
    title.className = "item-title";
    title.textContent = name;
    const detail = document.createElement("span");
    detail.className = "item-detail";
    detail.textContent = item.kind === "pause" ? t("rest") : titles[item.id] === undefined ? t("routineGone") : settingsLine(item.settings);
    text.append(title, detail);
    const actions = document.createElement("span");
    actions.className = "item-actions";
    actions.append(
      iconButton("↑", t("routineMoveUp", { title: name }), "up", at === 0),
      iconButton("↓", t("routineMoveDown", { title: name }), "down", at === routine.items.length - 1),
      iconButton("×", t("routineRemove", { title: name }), "remove", false),
    );
    view.append(text, actions);
    return view;
  }

  function render(): void {
    heading.textContent = routine.title;
    document.title = `${routine.title} · ${document.title.split(" · ").pop() ?? ""}`;
    if (renameField !== document.activeElement) renameField.value = routine.title;
    const exercises = routine.items.filter((item) => item.kind === "exercise").length;
    summary.textContent = exercises === 1 ? t("routineExercise") : t("routineExercises", { n: exercises });
    playLink.href = `${page.dataset["play"] ?? ""}${routineQuery(id)}`;
    list.replaceChildren(...routine.items.map(itemView));
    emptyItems.hidden = routine.items.length > 0;
    body.hidden = false;
  }

  /** Puts the focus back on the control of item `at` that was used, or on its neighbour when that one cannot be used any more. */
  function focusItem(at: number, action: string): void {
    const view = list.children[Math.min(at, list.children.length - 1)];
    const buttons = view ? [...view.querySelectorAll<HTMLButtonElement>("button")] : [];
    const wanted = buttons.find((button) => button.dataset["action"] === action && !button.disabled);
    (wanted ?? buttons.find((button) => !button.disabled) ?? itemsTitle).focus();
  }

  /** Stores a change and shows its result; says `message` for it, or why it was refused. Returns whether it was stored. */
  function change(run: (routines: UserRoutine[]) => Change, message: () => string): boolean {
    const result = updateRoutines(run);
    if (!result.ok) {
      // Another tab changed the routine since this page drew it: show what is stored now, so no later press acts on another item.
      if (result.error === "stale") {
        routine = routineOf(location.search, loadRoutines()) ?? routine;
        render();
      }
      status.textContent = routineErrorText(result.error, t);
      return false;
    }
    if (result.routine) routine = result.routine;
    render();
    status.textContent = message();
    return true;
  }

  list.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-action]") : null;
    const view = button?.closest<HTMLElement>("[data-at]");
    if (!button || !view) return;
    const at = Number(view.dataset["at"]);
    const item = routine.items[at];
    if (!item) return;
    const action = button.dataset["action"] ?? "";
    const name = nameOf(item);
    if (action === "remove") {
      if (change((all) => removeItem(all, id, at, item), () => t("routineRemoved", { title: name }))) focusItem(at, "remove");
      return;
    }
    const by = action === "up" ? -1 : 1;
    if (change((all) => moveItem(all, id, at, by, item), () => t("routineMoved", { title: name, n: at + by + 1, total: routine.items.length }))) focusItem(at + by, action);
  });

  renameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = renameField.value;
    if (change((all) => renameRoutine(all, id, title), () => t("routineRenamed", { title: routine.title }))) renameField.value = routine.title;
    else renameField.focus();
  });

  pauseForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = pauseField.value.trim();
    const seconds = /^[0-9]{1,4}$/.test(text) ? Number(text) : 0;
    if (seconds < 1 || seconds > MAX_PAUSE) {
      status.textContent = t("routinePauseInvalid", { max: MAX_PAUSE });
      pauseField.focus();
      return;
    }
    change((all) => addPause(all, id, seconds), () => t("routinePauseAdded", { seconds, n: routine.items.length }));
  });

  deleteButton.addEventListener("click", () => {
    if (!window.confirm(t("routineDeleteConfirm", { title: routine.title }))) return;
    const result = updateRoutines((all) => deleteRoutine(all, id));
    if (!result.ok) {
      status.textContent = routineErrorText(result.error, t);
      return;
    }
    location.assign(page.dataset["library"] ?? "");
  });

  render();
}

const page = document.querySelector<HTMLElement>("[data-my-routine]");
if (page) start(page);
