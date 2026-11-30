import { formatNote } from "@singing-practice/engine";

/*
 * The practice keyboard on the My range page: one button per semitone, so a singer can hear a note and find the
 * lowest and highest they sing comfortably. Playing is the page's business (`onPlay`); this file lays the keys
 * out and moves focus between them. Like a toolbar, the keys are one tab stop and the left and right arrows
 * move along them, so a keyboard user does not tab through four octaves.
 */

export interface Key {
  midi: number;
  /** `C4`, `A#2`: the name the key shows and a screen reader reads. */
  name: string;
  black: boolean;
  /** White keys to the left of this one, which is where it sits along the row. */
  whites: number;
}

const BLACK = new Set([1, 3, 6, 8, 10]);

/** The keys from `from` to `to`, both MIDI notes, lowest first. */
export function keyLayout(from: number, to: number): Key[] {
  const keys: Key[] = [];
  let whites = 0;
  for (let midi = from; midi <= to; midi++) {
    const black = BLACK.has(((midi % 12) + 12) % 12);
    keys.push({ midi, name: formatNote(midi), black, whites });
    if (!black) whites++;
  }
  return keys;
}

/** The key an arrow key or Home or End moves focus to from `index` among `count` keys, or `undefined` for any other key. */
export function neighbour(index: number, key: string, count: number): number | undefined {
  switch (key) {
    case "ArrowLeft":
      return Math.max(0, index - 1);
    case "ArrowRight":
      return Math.min(count - 1, index + 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

export interface KeyboardOptions {
  from: number;
  to: number;
  /** The key that is the tab stop to begin with, and the one the row is scrolled to. */
  home: number;
  onPlay(midi: number): void;
}

/** Fills `row` with the keys as buttons. Black keys are placed over the white ones by `--whites`, which the CSS reads. */
export function buildKeyboard(row: HTMLElement, options: KeyboardOptions): void {
  const keys = keyLayout(options.from, options.to);
  const buttons = keys.map((key) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = key.black ? "piano-key piano-black" : "piano-key piano-white";
    button.textContent = key.name;
    button.dataset["midi"] = String(key.midi);
    button.tabIndex = key.midi === options.home ? 0 : -1;
    button.style.setProperty("--whites", String(key.whites));
    return button;
  });
  row.style.setProperty("--white-keys", String(keys.filter((key) => !key.black).length));
  row.append(...buttons);

  let tabStop = buttons.find((button) => button.tabIndex === 0) ?? buttons[0];
  const focus = (index: number): void => {
    const next = buttons[index];
    if (!next) return;
    if (tabStop) tabStop.tabIndex = -1;
    next.tabIndex = 0;
    tabStop = next;
    next.focus();
  };

  row.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-midi]") : null;
    if (!button) return;
    if (tabStop && tabStop !== button) tabStop.tabIndex = -1;
    button.tabIndex = 0;
    tabStop = button;
    options.onPlay(Number(button.dataset["midi"]));
  });

  row.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = buttons.findIndex((button) => button === event.target);
    const next = index < 0 ? undefined : neighbour(index, event.key, buttons.length);
    if (next === undefined) return;
    event.preventDefault();
    focus(next);
  });

  const home = buttons.find((button) => button.dataset["midi"] === String(options.home));
  if (home) row.parentElement?.scrollTo({ left: Math.max(0, home.offsetLeft - 8) });
}
