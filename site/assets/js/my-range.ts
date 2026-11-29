import { clearRange, loadRange, saveRange } from "./range";

/*
 * The My range page. A form with the lowest and highest comfortable note, saved on this device under the key
 * the player reads (see range.ts), and a button that forgets it. Nothing here evaluates text.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`my range markup is missing ${selector}`);
  return element;
}

function start(page: HTMLElement): void {
  const text = (name: string) => page.dataset[name] ?? "";
  const form = must<HTMLFormElement>(page, "[data-range-form]");
  const low = must<HTMLInputElement>(page, "[data-range-start]");
  const high = must<HTMLInputElement>(page, "[data-range-end]");
  const clear = must<HTMLButtonElement>(page, "[data-range-clear]");
  const current = must<HTMLElement>(page, "[data-range-current]");
  const status = must<HTMLElement>(page, "[data-range-status]");

  const errors = {
    "invalid-start": text("textInvalidStart"),
    "invalid-end": text("textInvalidEnd"),
    "start-above-end": text("textStartAboveEnd"),
    storage: text("textStorage"),
  };

  const show = () => {
    const range = loadRange();
    current.textContent = range
      ? text("textCurrent").replace("{start}", range.start).replace("{end}", range.end)
      : text("textNone");
    clear.disabled = range === undefined;
    return range;
  };

  const saved = show();
  if (saved) {
    low.value = saved.start;
    high.value = saved.end;
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const result = saveRange(low.value, high.value);
    if (!result.ok) {
      status.textContent = errors[result.error];
      return;
    }
    low.value = result.range.start;
    high.value = result.range.end;
    status.textContent = text("textSaved");
    show();
  });

  clear.addEventListener("click", () => {
    if (!clearRange()) {
      status.textContent = errors.storage;
      return;
    }
    low.value = "";
    high.value = "";
    status.textContent = text("textCleared");
    show();
  });
}

const page = document.querySelector<HTMLElement>("[data-my-range]");
if (page) start(page);
