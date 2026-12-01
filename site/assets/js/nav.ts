import { SAVED_RANGE_KEY } from "./layers";
import { loadRange, RANGE_CHANGED } from "./range";

/*
 * Shows the saved range wherever a page has a `[data-saved-range]` element: the sidebar's range card and the
 * settings page. The element holds its text for "no range saved" from the build; a usable range replaces it with
 * `A2 – E4`. It follows a range saved or forgotten on this page (range.ts fires RANGE_CHANGED) and in another tab.
 */

function start(): void {
  const views = [...document.querySelectorAll<HTMLElement>("[data-saved-range]")];
  if (views.length === 0) return;
  const empty = views.map((view) => view.textContent ?? "");

  const show = (): void => {
    const range = loadRange();
    views.forEach((view, index) => {
      view.textContent = range ? `${range.start} – ${range.end}` : (empty[index] ?? "");
      view.toggleAttribute("data-has-range", range !== undefined);
    });
  };

  show();
  document.addEventListener(RANGE_CHANGED, show);
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === SAVED_RANGE_KEY) show();
  });
}

if (typeof document !== "undefined") start();
