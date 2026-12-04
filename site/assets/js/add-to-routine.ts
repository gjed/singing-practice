import type { SettingsLayer } from "@singing-practice/engine";
import { t } from "./i18n";
import { addItem, createRoutine, loadRoutines, newRoutineId, routineErrorText, routineQuery, updateRoutines } from "./routines";

/*
 * The Add to routine control of an exercise page: the one place a user routine is built from. It saves the exercise on the
 * page, with the settings the panel holds away from the exercise's own (queue.ts `settingsAway`), as the last item of a routine
 * the singer picks, or of a new one they name here. The routine page (my-routine.ts) is where they are then ordered and
 * edited. The page's polite live region says each add once, and the same text is shown beside the button with a link to the
 * routine; a refusal (a bound, a storage that will not save) is shown and nothing is stored.
 */

export interface AddToRoutine {
  /** The exercise on the page. */
  id: string;
  /** The settings to save with it, worked out from the panel when the singer presses the button. */
  settings(): SettingsLayer;
  /** The exercise's title, for the message. */
  title(): string;
  /** Says a text in the page's polite live region. */
  announce(text: string): void;
}

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`add-to-routine markup is missing ${selector}`);
  return element;
}

export function startAddToRoutine(root: HTMLElement, options: AddToRoutine): void {
  const target = must<HTMLSelectElement>(root, "[data-add-target]");
  const nameRow = must<HTMLElement>(root, "[data-add-new]");
  const nameField = must<HTMLInputElement>(root, "[data-add-name]");
  const button = must<HTMLButtonElement>(root, "[data-add-button]");
  const status = must<HTMLElement>(root, "[data-add-status]");
  const edit = must<HTMLAnchorElement>(root, "[data-add-edit]");

  /** The routines as the device holds them now, newest last; `chosen` is selected, else the newest, else "New routine". */
  function fill(chosen?: string): void {
    const routines = loadRoutines();
    target.replaceChildren(...routines.map((routine) => new Option(routine.title, routine.id)), new Option(t("addRoutineNew"), ""));
    target.value = routines.some((routine) => routine.id === chosen) ? (chosen as string) : (routines.at(-1)?.id ?? "");
    nameRow.hidden = target.value !== "";
  }

  target.addEventListener("change", () => {
    nameRow.hidden = target.value !== "";
    if (!nameRow.hidden) nameField.focus();
  });

  button.addEventListener("click", () => {
    const item = { kind: "exercise" as const, id: options.id, settings: { ...options.settings() } };
    const into = target.value;
    const result = updateRoutines((all) => {
      if (into !== "") return addItem(all, into, item);
      const made = createRoutine(all, nameField.value, newRoutineId());
      return made.ok && made.routine ? addItem(made.routines, made.routine.id, item) : made;
    });
    edit.hidden = true;
    if (!result.ok) {
      status.textContent = routineErrorText(result.error, t);
      options.announce(status.textContent);
      if (result.error === "title") nameField.focus();
      return;
    }
    const routine = result.routine;
    if (!routine) return;
    const text = t("routineAdded", { title: options.title(), routine: routine.title, n: routine.items.length });
    status.textContent = text;
    options.announce(text);
    edit.href = `${root.dataset["edit"] ?? ""}${routineQuery(routine.id)}`;
    edit.hidden = false;
    nameField.value = "";
    fill(routine.id);
  });

  // Coming back to the page from the routine page, with the page cached: the routines may have changed.
  addEventListener("pageshow", (event) => {
    if (event.persisted) fill(target.value);
  });

  fill();
  root.hidden = false;
}
