import * as params from "@params";
import { STORAGE_KEY, cameFromSite, chooseLanguage, shouldRedirect } from "./language";
import { homeDestination } from "./old-link";

/*
 * Inline in the head of every page (layouts/_partials/language-init.html), so a redirect happens before first paint.
 * On the home page of the default language it sends the visitor to their language; on any home page it sends an old link to the
 * library (a `?tab=` or a filter in the hash, from when the library was the home page) on to `library/`; everywhere it
 * remembers the language of a switcher link that is followed. See docs/languages.md for the rules.
 */

const { pages, libraries, page, fallback, home } = params;

let stored: string | null = null;
try {
  stored = localStorage.getItem(STORAGE_KEY);
} catch {
  // Storage is blocked: nothing is remembered, and the rules below still never loop.
}

if (home) {
  let language: string = page;
  if (page === fallback) {
    const shipped = Object.keys(pages);
    const wanted = chooseLanguage(stored, navigator.languages?.length ? navigator.languages : [navigator.language], shipped, fallback);
    if (stored === null || !shipped.includes(stored)) {
      try {
        localStorage.setItem(STORAGE_KEY, wanted);
      } catch {
        // Not remembered; the next visit decides again from the browser language.
      }
    }
    if (shouldRedirect({ language: page, fallback, home }, wanted, cameFromSite(document.referrer, location.origin))) language = wanted;
  }
  const destination = homeDestination(page, language, pages, libraries, location.search, location.hash);
  if (destination !== undefined) location.replace(destination);
}

const remember = (event: Event) => {
  const link = event.target instanceof Element ? event.target.closest("[data-language]") : null;
  const language = link?.getAttribute("data-language");
  if (!language) return;
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Not remembered.
  }
};
document.addEventListener("click", remember);
document.addEventListener("auxclick", remember);
