import type { Event } from "@singing-practice/engine";
import { tickStates } from "./pattern";
import type { PlacedNote } from "./pattern";

/*
 * The elements of the pattern view, from the numbers of pattern.ts, for the player and the editor preview. The
 * element is the note's own box: a plain note is one block, a glide is a block at each end with a slope between
 * them, and the box carries `aria-current` while the note sounds, which main.css turns into the accent colour.
 */

const create = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, vars: Record<string, number> = {}) => {
  const created = document.createElement(tag);
  created.className = className;
  for (const [name, value] of Object.entries(vars)) created.style.setProperty(`--${name}`, String(value));
  return created;
};

const block = (className: string, label: string) => {
  const created = create("span", className);
  created.textContent = label;
  return created;
};

/**
 * Marks each note of the repetition as sung (`done`), sounding or still to come (`todo`), by its place among them.
 * Nothing is sung while `current` is not one of the notes, as during the cue.
 */
export function showProgress(items: ReadonlyMap<Event, HTMLElement>, current: Event | undefined): void {
  const states = tickStates(items.size, current ? [...items.keys()].indexOf(current) : -1);
  [...items.values()].forEach((item, index) => {
    item.dataset["state"] = states[index] as string;
  });
}

/**
 * The cue chord's box: it says "Starting chord" (`label`), and the chord's Roman numeral (`chord`, "I" or "V7") only on hover or
 * focus. The box takes the focus so a keyboard or touch user can ask for it, and it is named "Starting chord I" for a screen
 * reader, which has the numeral without the hover.
 */
export function makeCueBox(label: string, chord: string): HTMLElement {
  const box = create("div", "cue");
  box.tabIndex = 0;
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", `${label} ${chord}`);
  const name = create("span", "cue-name");
  name.textContent = label;
  const numeral = create("span", "cue-numeral");
  numeral.textContent = chord;
  box.append(name, numeral);
  return box;
}

/** A faint line across the view at fraction `y` of the pitch axis. */
export const guideLine = (y: number): HTMLElement => create("span", "guide", { y });

/**
 * The element of one placed note. `label` is what `eventLabel` says of it; a glide's two names, joined by an arrow,
 * go to its two blocks. With `glideName`, a glide is read as that one phrase ("Glide from C to G") and its blocks are hidden
 * from assistive technology.
 */
export function noteItem({ left, width, y, toY }: PlacedNote, label: string, glideName?: (from: string, to: string) => string): HTMLLIElement {
  const vars = { x: left, w: width, y: Math.min(y, toY ?? y), dy: Math.abs((toY ?? y) - y) };
  if (toY === undefined) {
    const item = create("li", "note", vars);
    item.append(block("block", label));
    return item;
  }
  const [from = "", to = ""] = label.split("→");
  const item = create("li", `note note-glide ${toY < y ? "note-up" : "note-down"}`, vars);
  item.append(block("block block-from", from), block("block block-to", to));
  if (glideName) {
    // The two blocks are a picture of one slide: a screen reader gets it as one phrase, not as two unrelated names.
    for (const part of item.children) part.setAttribute("aria-hidden", "true");
    const spoken = create("span", "visually-hidden");
    spoken.textContent = glideName(from, to);
    item.append(spoken);
  }
  return item;
}
