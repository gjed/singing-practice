import { BUILT_IN_SETTINGS, formatNote } from "@singing-practice/engine";
import { t } from "./i18n";
import { initNotePickers, showNote } from "./note-picker";
import { clearRange, loadRange, saveRange } from "./range";

/*
 * The My range page. A form with the lowest and highest comfortable note (two note pickers), saved on this
 * device under the key the player reads (see range.ts), and a button that forgets it. Nothing here evaluates text.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`my range markup is missing ${selector}`);
  return element;
}

function start(page: HTMLElement): void {
  const form = must<HTMLFormElement>(page, "[data-range-form]");
  const low = must<HTMLInputElement>(page, "[data-range-start]");
  const high = must<HTMLInputElement>(page, "[data-range-end]");
  const clear = must<HTMLButtonElement>(page, "[data-range-clear]");
  const current = must<HTMLElement>(page, "[data-range-current]");
  const status = must<HTMLElement>(page, "[data-range-status]");

  initNotePickers(page);
  const showRange = (start: string, end: string) => {
    showNote(low, start);
    showNote(high, end);
  };
  const defaults = () => showRange(formatNote(BUILT_IN_SETTINGS.start), formatNote(BUILT_IN_SETTINGS.end));

  const errors = {
    "invalid-start": t("rangeInvalidStart"),
    "invalid-end": t("rangeInvalidEnd"),
    "start-above-end": t("rangeStartAboveEnd"),
    storage: t("rangeStorage"),
  };

  const show = () => {
    const range = loadRange();
    current.textContent = range
      ? t("rangeCurrent", { start: range.start, end: range.end })
      : t("rangeNone");
    clear.disabled = range === undefined;
    return range;
  };

  const saved = show();
  if (saved) showRange(saved.start, saved.end);
  else defaults();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = saveRange(low.value, high.value);
    if (!result.ok) {
      status.textContent = errors[result.error];
      return;
    }
    showRange(result.range.start, result.range.end);
    status.textContent = t("rangeSaved");
    show();
  });

  clear.addEventListener("click", () => {
    if (!clearRange()) {
      status.textContent = errors.storage;
      return;
    }
    defaults();
    status.textContent = t("rangeCleared");
    show();
  });
}

const page = document.querySelector<HTMLElement>("[data-my-range]");
if (page) start(page);
