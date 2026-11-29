import * as params from "@params";
import { STORAGE_KEY, cameFromSite, chooseLanguage, shouldRedirect } from "./language";

/*
 * Inline in the head of every page (layouts/_partials/language-init.html), so a redirect happens before first paint.
 * On the home page of the default language it sends the visitor to their language; everywhere it remembers the
 * language of a switcher link that is followed. See docs/languages.md for the rules.
 */

const { pages, page, fallback, home } = params;

let stored: string | null = null;
try {
  stored = localStorage.getItem(STORAGE_KEY);
} catch {
  // Storage is blocked: nothing is remembered, and the rules below still never loop.
}

const shipped = Object.keys(pages);
if (home && page === fallback) {
  const wanted = chooseLanguage(stored, navigator.languages?.length ? navigator.languages : [navigator.language], shipped, fallback);
  if (stored === null || !shipped.includes(stored)) {
    try {
      localStorage.setItem(STORAGE_KEY, wanted);
    } catch {
      // Not remembered; the next visit decides again from the browser language.
    }
  }
  if (shouldRedirect({ language: page, fallback, home }, wanted, cameFromSite(document.referrer, location.origin))) {
    location.replace((pages[wanted] as string) + location.search + location.hash);
  }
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
