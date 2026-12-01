import { KEYS } from "./store-keys";

/*
 * Which language a visitor's first page is in. language-init.ts runs these in the page head, before first paint; they
 * are plain functions of their arguments so the rules can be tested.
 */

/** The localStorage key of the language the visitor chose or was given on a first visit. */
export const STORAGE_KEY = KEYS.language;

/**
 * The language to show: the stored one when the site ships it, else the first of the browser's languages, in the order
 * the visitor ranks them, whose primary subtag (`en` of `en-US`) the site ships, else `fallback`.
 */
export function chooseLanguage(
  stored: string | null,
  browser: readonly string[],
  shipped: readonly string[],
  fallback: string,
): string {
  if (stored !== null && shipped.includes(stored)) return stored;
  for (const tag of browser) {
    const primary = tag.toLowerCase().split("-")[0] ?? "";
    if (shipped.includes(primary)) return primary;
  }
  return fallback;
}

/** Whether `referrer` is a page of the site at `origin`: the visitor followed a link inside it. */
export function cameFromSite(referrer: string, origin: string): boolean {
  try {
    return referrer !== "" && new URL(referrer).origin === origin;
  } catch {
    return false;
  }
}

/**
 * Whether the page redirects to the language `wanted`. Only the home page of the default language can: it is the
 * address a visitor reaches without choosing a language. A deeper page names its language in the link that was shared
 * or bookmarked, and a visit that follows a link inside the site (the brand, the language switcher) is a choice.
 */
export function shouldRedirect(page: { language: string; fallback: string; home: boolean }, wanted: string, fromSite: boolean): boolean {
  return page.home && page.language === page.fallback && wanted !== page.language && !fromSite;
}
