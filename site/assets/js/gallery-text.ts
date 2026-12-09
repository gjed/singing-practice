import type { Failure } from "./gallery-client";

/*
 * The words of the gallery page for an answer of the API, with no DOM and no engine, so the Library page can say what a publish came to
 * without loading the parser that gallery-view.ts needs to know whether an entry can be opened. The page's language is the translator's:
 * nothing here holds a string.
 */

export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** How long to wait, in words that do not claim to be exact: a window of the API ends in a number of seconds. */
export function waitText(seconds: number | undefined, t: Translate): string {
  if (seconds === undefined || seconds < 60) return t("galleryWaitSoon");
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes === 1 ? t("galleryWaitMinute") : t("galleryWaitMinutes", { n: minutes });
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? t("galleryWaitHour") : t("galleryWaitHours", { n: hours });
}

/** What to tell the visitor of a call that got no answer, in the page's language. A `rate_limited` has words of its own for each thing that is limited, and falls back to "busy" here. */
export function failureText(failure: Failure, t: Translate): string {
  switch (failure.kind) {
    case "off":
      return t("galleryUnavailableBuild");
    case "signedOut":
      return t("gallerySignedOutNow");
    case "offline":
      return t("galleryOffline");
    case "unavailable":
      return t("galleryUnavailableNow");
    case "failed":
      return t("galleryFailed", { code: failure.code });
    default:
      return t("galleryBusy");
  }
}
