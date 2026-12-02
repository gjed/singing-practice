import { loadFavourites, toggleFavourite } from "./favourites";

/*
 * The star buttons of a page: each `[data-star]` carries the id of its exercise in `data-id`, and shows whether the
 * exercise is starred with `aria-pressed`. The buttons are in the page hidden, since without this script they cannot do
 * anything. One listener on the document serves every star, including those the page adds later (the library's
 * Favourites tab copies tiles); `sync` makes the buttons agree with the stored list again after such a change.
 */

/** Shows each star as pressed or not, and reveals it. */
export function syncStars(ids: readonly string[] = loadFavourites(), root: ParentNode = document): void {
  for (const star of root.querySelectorAll<HTMLElement>("[data-star]")) {
    star.setAttribute("aria-pressed", String(ids.includes(star.dataset["id"] ?? "")));
    star.hidden = false;
  }
}

/** Makes the stars of the page work. `onChange` hears the list after each toggle that was stored. */
export function startStars(onChange?: (ids: string[]) => void): void {
  syncStars();
  document.addEventListener("click", (event) => {
    const star = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-star]") : null;
    if (!star) return;
    const result = toggleFavourite(star.dataset["id"] ?? "");
    if (!result.ok) return;
    syncStars(result.ids);
    onChange?.(result.ids);
  });
}
