import { PUBLISH_LIMIT, PUBLISH_MAX_BYTES } from "./gallery-client";
import type { Detail, Failure, Published, Removed, Reported } from "./gallery-client";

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

/** How many of the parser's errors are written out; the rest are counted. */
export const DETAILS_SHOWN = 3;

/** The errors of a text that could not be published, in the editor's wording: "Line 4, column 5: unexpected "@"", the first few and a count of the rest. */
export function detailsText(details: readonly Detail[], t: Translate): string {
  const shown = details.slice(0, DETAILS_SHOWN).map((detail) => `${t("errorPlace", { line: detail.line, column: detail.column })} ${detail.message}`);
  const rest = details.length - shown.length;
  return [...shown, ...(rest > 0 ? [t("galleryMoreErrors", { n: rest })] : [])].join(" ");
}

/** What to tell the visitor of the answer to a publish. The display-name step is the page's, so `profile_required` has no words here. */
export function publishText(result: Published | Failure, t: Translate): string {
  switch (result.kind) {
    case "published":
      return t("galleryPublishedDone");
    case "already":
      return t("galleryAlready");
    case "invalid_vex":
      return `${t("galleryInvalid")} ${detailsText(result.details, t)}`.trim();
    case "limit_reached":
      return t("galleryLimit", { n: PUBLISH_LIMIT });
    case "too_large":
      return t("galleryTooLarge", { kb: PUBLISH_MAX_BYTES / 1024 });
    case "rate_limited":
      return t("galleryRateLimitedPublish", { wait: waitText(result.retryAfter, t) });
    case "profile_required":
      return t("galleryNameTitle");
    default:
      return failureText(result, t);
  }
}

/** What to tell the owner of the answer to an unpublish. A hidden entry stays: the API answers `204` and keeps it, and the owner is told so, without a cause. */
export function unpublishText(result: Removed | Failure, hidden: boolean, t: Translate): string {
  if (result.kind === "removed") return hidden ? t("galleryHiddenKept") : t("galleryUnpublished");
  if (result.kind === "gone") return t("galleryUnpublishGone");
  return failureText(result, t);
}

/** What to tell the visitor of the answer to a report. It never says whether the report hid the entry: the API does not say, and nothing here guesses. */
export function reportText(result: Reported | Failure, t: Translate): string {
  switch (result.kind) {
    case "reported":
      return t("galleryReportThanks");
    case "gone":
      return t("galleryReportGone");
    case "rate_limited":
      return t("galleryReportLimited", { wait: waitText(result.retryAfter, t) });
    case "signedOut":
      return t("galleryReportSignIn");
    default:
      return failureText(result, t);
  }
}
