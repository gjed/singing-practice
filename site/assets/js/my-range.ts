import { BUILT_IN_SETTINGS, createPlayer } from "@singing-practice/engine";
import type { Player, Settings } from "@singing-practice/engine";
import { t } from "./i18n";
import { buildKeyboard } from "./note-keyboard";
import { initNotePickers, showNote } from "./note-picker";
import { clearRange, loadRange, saveRange } from "./range";
import { bindPresets } from "./range-presets";

/*
 * The My range page. A form with the lowest and highest comfortable note (two note pickers), saved on this
 * device under the key the player reads (see range.ts), and a button that forgets it. Above it a keyboard
 * plays each note through the same audio path as the player (runtime.ts, loaded on the first key), so the
 * singer can find their limits by ear. Nothing here evaluates text.
 */

/** A note on the keyboard: one second at 60 bpm, the way the player's notes sound. */
const KEY_SETTINGS: Settings = { ...BUILT_IN_SETTINGS, tempo: 60, params: {} };
const KEYS_FROM = 36;
const KEYS_TO = 84;
const KEYS_HOME = 48;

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
  const row = must<HTMLElement>(page, "[data-piano]");
  const pianoStatus = must<HTMLElement>(page, "[data-piano-status]");

  initNotePickers(page);
  const showRange = (start: string, end: string) => {
    showNote(low, start);
    showNote(high, end);
  };
  // With no range saved the fields are empty: the player's own start and end are not the singer's range.
  const empty = () => showRange("", "");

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
      : t("rangeNotSet");
    clear.disabled = range === undefined;
    return range;
  };

  const saved = show();
  if (saved) showRange(saved.start, saved.end);
  else empty();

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

  bindPresets(page, (result) => {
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
    empty();
    status.textContent = t("rangeCleared");
    show();
    // The Clear button turns off with nothing left to clear, so the focus it had goes to the first field.
    low.focus();
  });

  let player: Promise<Player> | undefined;
  const ensurePlayer = (): Promise<Player> =>
    (player ??= (async () => {
      const { loadStrudelRuntime } = (await import(page.dataset["runtime"] ?? "")) as typeof import("./runtime");
      return createPlayer(await loadStrudelRuntime({ samples: page.dataset["samples"] ?? "" }));
    })().catch((error: unknown) => {
      player = undefined;
      throw error;
    }));

  async function sound(midi: number): Promise<void> {
    pianoStatus.textContent = player ? "" : t("loading");
    try {
      const ready = await ensurePlayer();
      await ready.play([{ kind: "note", time: 0, duration: 1, midi, repetition: 0, root: midi }], KEY_SETTINGS);
      pianoStatus.textContent = "";
    } catch (error) {
      console.error(error);
      pianoStatus.textContent = t("failed");
    }
  }

  buildKeyboard(row, { from: KEYS_FROM, to: KEYS_TO, home: KEYS_HOME, onPlay: (midi) => void sound(midi) });
}

const page = document.querySelector<HTMLElement>("[data-my-range]");
if (page) start(page);
