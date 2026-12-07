import { LABELS_KEY, savedLabelMode } from "./labels";
import { loadCheckWanted, saveCheckWanted } from "./pitch-setting";
import { KEYS } from "./store-keys";

/*
 * The settings page's note names: a radio group of Letters, Solfège and Degrees, kept on this device under
 * LABELS_KEY. The player and the editor start from it; with nothing saved, the radio the build checked (the page
 * language's own way) stays. The language, the colour mode and the accent are in theme.ts, the range in nav.ts.
 *
 * The pitch check's checkbox says whether the singer wants the player to check their pitch by microphone (pitch-setting.ts). It
 * only keeps the wish: the browser is asked for the microphone in the player, when they press Start the microphone.
 */

function start(group: HTMLElement): void {
  const radios = [...group.querySelectorAll<HTMLInputElement>("input[name=noteLabels]")];
  const fallback = radios.find((radio) => radio.checked)?.value;

  const show = (): void => {
    const wanted = savedLabelMode() ?? fallback;
    for (const radio of radios) radio.checked = radio.value === wanted;
  };

  show();
  for (const radio of radios) {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      try {
        localStorage.setItem(LABELS_KEY, radio.value);
      } catch {
        // Not kept: the choice lasts until this page is left.
      }
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === LABELS_KEY) show();
  });
}

function startPitchSetting(box: HTMLInputElement): void {
  const show = (): void => void (box.checked = loadCheckWanted());
  show();
  box.addEventListener("change", () => void saveCheckWanted(box.checked));
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === KEYS.pitchCheck) show();
  });
}

const group = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-note-labels]");
if (group) start(group);

const pitchBox = typeof document === "undefined" ? null : document.querySelector<HTMLInputElement>("[data-pitch-check]");
if (pitchBox) startPitchSetting(pitchBox);
