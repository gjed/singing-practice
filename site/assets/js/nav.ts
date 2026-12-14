import { SAVED_RANGE_KEY } from "./layers";
import { loadRange, RANGE_CHANGED } from "./range";

/*
 * Shows the saved range wherever a page has a `[data-saved-range]` element: the sidebar's range card and the
 * settings page. The element holds "Not set" from the build; a usable range replaces it with `A2 – E4`. An element
 * marked `[data-range-unset]` (the sentence that says what happens with no range) is shown only while none is saved.
 * It follows a range saved or forgotten on this page (range.ts fires RANGE_CHANGED) and in another tab.
 */

function start(): void {
  const views = [...document.querySelectorAll<HTMLElement>("[data-saved-range]")];
  if (views.length === 0) return;
  const empty = views.map((view) => view.textContent ?? "");
  const unset = [...document.querySelectorAll<HTMLElement>("[data-range-unset]")];

  const show = (): void => {
    const range = loadRange();
    views.forEach((view, index) => {
      view.textContent = range ? `${range.start} – ${range.end}` : (empty[index] ?? "");
      view.toggleAttribute("data-has-range", range !== undefined);
    });
    for (const note of unset) note.hidden = range !== undefined;
  };

  show();
  document.addEventListener(RANGE_CHANGED, show);
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === SAVED_RANGE_KEY) show();
  });
}

/**
 * The skip link moves the focus to <main> without following its href: a link to `#main` would replace the URL's fragment,
 * which the library reads as its filters and the editor as a shared exercise. <main> is not focusable, so it takes a
 * tabindex for as long as it has the focus and gives it up on leaving, which a click inside the page would otherwise do
 * to every menu that closes when the focus goes elsewhere.
 */
function skip(): void {
  const link = document.querySelector<HTMLAnchorElement>("a.skip-link");
  const main = document.querySelector<HTMLElement>("main");
  if (!link || !main) return;
  link.addEventListener("click", (event) => {
    event.preventDefault();
    main.tabIndex = -1;
    main.addEventListener("blur", () => main.removeAttribute("tabindex"), { once: true });
    main.focus();
    main.scrollIntoView();
  });
}

if (typeof document !== "undefined") {
  start();
  skip();
}
