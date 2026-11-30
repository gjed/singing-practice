import { formatNote } from "@singing-practice/engine";
import { NOTE_MAX, NOTE_MIN, parseNoteText } from "./range";

/*
 * The note picker: one component for Start, End and My range. In the markup (layouts/_partials/note-picker.html)
 * it is a text input with `role="spinbutton"` between two step buttons. A note name is not a number, so the
 * input stays text and the spinbutton role carries what a number input would: `aria-valuenow` is the MIDI
 * note and `aria-valuetext` the name a screen reader says. The singer can type a name, press the arrow keys
 * (a semitone) or Page Up and Page Down (an octave), or press the step buttons, which need no on-screen
 * keyboard on a phone. The buttons stay out of the tab order, as the ARIA spinbutton pattern has it: the
 * input is the one tab stop.
 *
 * Every committed value fires a bubbling `change` event on the input, so a panel or a form listens the way
 * it does for a plain field. No DOM at import time: the helpers below are plain functions.
 */

/** Where a step starts from when the field holds no note: middle C. */
const FALLBACK = 60;

/** The semitones an arrow key or Page key moves the note, or `undefined` for any other key. */
export function stepOf(key: string): number | undefined {
  switch (key) {
    case "ArrowUp":
      return 1;
    case "ArrowDown":
      return -1;
    case "PageUp":
      return 12;
    case "PageDown":
      return -12;
    default:
      return undefined;
  }
}

/** A MIDI note held inside the bounds `parseNote` accepts. */
export const clampNote = (midi: number): number => Math.min(NOTE_MAX, Math.max(NOTE_MIN, midi));

/** The note `delta` semitones from the typed `text`, held inside the bounds. Text that is no note steps from middle C. */
export function stepNote(text: string, delta: number): number {
  return clampNote((parseNoteText(text) ?? FALLBACK) + delta);
}

/** What the field holds, as the spinbutton states it: the note and its name, nothing for an empty field, `invalid` for other text. */
export type NoteState = { empty: true } | { empty: false; invalid: true; text: string } | { empty: false; invalid: false; midi: number; name: string };

export function noteState(text: string): NoteState {
  const trimmed = text.trim();
  if (trimmed === "") return { empty: true };
  const midi = parseNoteText(trimmed);
  return midi === undefined ? { empty: false, invalid: true, text: trimmed } : { empty: false, invalid: false, midi, name: formatNote(midi) };
}

/** Writes a note into a picker's input: the text, and the spinbutton value a screen reader reads. */
export function showNote(input: HTMLInputElement, text: string): void {
  input.value = text;
  syncNote(input);
}

/** Sets the spinbutton attributes from the input's text, and writes a valid note back in its stored form (`bb2` becomes `A#2`). */
export function syncNote(input: HTMLInputElement): void {
  const state = noteState(input.value);
  input.setAttribute("aria-valuemin", String(NOTE_MIN));
  input.setAttribute("aria-valuemax", String(NOTE_MAX));
  if (state.empty || state.invalid) {
    input.removeAttribute("aria-valuenow");
    if (state.empty) {
      input.removeAttribute("aria-valuetext");
      input.removeAttribute("aria-invalid");
    } else {
      input.setAttribute("aria-valuetext", state.text);
      input.setAttribute("aria-invalid", "true");
    }
    return;
  }
  if (input.value !== state.name) input.value = state.name;
  input.setAttribute("aria-valuenow", String(state.midi));
  input.setAttribute("aria-valuetext", state.name);
  input.removeAttribute("aria-invalid");
}

/** Moves a picker's note by `delta` semitones and tells the page, as if the singer had typed the new name. */
function step(input: HTMLInputElement, delta: number): void {
  showNote(input, formatNote(stepNote(input.value, delta)));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

const pickerInput = (target: EventTarget | null): HTMLInputElement | undefined => {
  const element = target instanceof Element ? target : null;
  const input = element?.closest("[data-note-picker]")?.querySelector<HTMLInputElement>('input[role="spinbutton"]');
  return input ?? undefined;
};

/** Wires every picker under `root`, including the ones added later. Safe to call once per page. */
export function initNotePickers(root: ParentNode & EventTarget): void {
  for (const input of root.querySelectorAll<HTMLInputElement>('[data-note-picker] input[role="spinbutton"]')) syncNote(input);

  root.addEventListener("keydown", (event) => {
    const { target, key, altKey, ctrlKey, metaKey } = event as KeyboardEvent;
    if (altKey || ctrlKey || metaKey) return;
    const delta = stepOf(key);
    if (delta === undefined || !(target instanceof HTMLInputElement) || target.getAttribute("role") !== "spinbutton") return;
    event.preventDefault();
    step(target, delta);
  });

  root.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-step]") : null;
    const input = pickerInput(button);
    if (button && input) step(input, Number(button.dataset["step"]));
  });

  // A typed name is committed here, after any listener of the page's own has read it as typed.
  root.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.getAttribute("role") === "spinbutton") syncNote(event.target);
  });
}
