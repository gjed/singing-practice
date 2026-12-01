import { LABELS_KEY, savedLabelMode } from "./labels";

/*
 * The settings page's note names: a radio group of Letters, Solfège and Degrees, kept on this device under
 * LABELS_KEY. The player and the editor start from it; with nothing saved, the radio the build checked (the page
 * language's own way) stays. The language, the colour mode and the accent are in theme.ts, the range in nav.ts.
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

const group = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-note-labels]");
if (group) start(group);
