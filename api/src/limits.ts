/*
 * Every limit of the API in one place. docs/api.md lists them for the callers; change both together.
 */

/** The most `.vex` text the site stores or opens as one exercise: MAX_TEXT in site/assets/js/my-exercises.ts. */
export const MAX_TEXT = 64 * 1024;

/**
 * The most `.vex` text of a published exercise. A library exercise is a few hundred bytes, and a page of the public
 * list carries the text of every entry, so this bounds what one anonymous request reads from the table.
 */
export const MAX_GALLERY_TEXT = 16 * 1024;

/** The most one synced item's value takes, as JSON text. Room for a `myExercises` item: 64 KiB of text and its fields. */
export const MAX_VALUE_BYTES = 96 * 1024;

/** The most a request body takes. Bounds a batch: 25 items would otherwise be up to 2.4 MB. */
export const MAX_BODY_BYTES = 512 * 1024;

/** The most items one batch put takes. One DynamoDB transaction writes them all, and each costs two write units a KB. */
export const MAX_BATCH_ITEMS = 25;

/** The most items (tombstones included) one user keeps. Bounds the storage a signed-up address can use. */
export const MAX_ITEMS_PER_USER = 5000;

/** The most exercises one user keeps published. */
export const MAX_PUBLISHED_PER_USER = 50;

/**
 * The reports from distinct accounts that hide a gallery entry. One account cannot hide an entry, nor can two, so a hide
 * takes three sign-ups (each needs a verified email address) and a mistake or a grudge of one or two accounts does
 * not remove anyone's work; and three people agreeing is a real signal in a small gallery, where waiting for more would
 * leave an offensive entry up. An admin restores a wrong hide (`vex admin restore`).
 */
export const REPORTS_TO_HIDE = 3;

/** Why an entry is reported. A fixed list, so that the table never holds text from a reporter. */
export const REPORT_REASONS: readonly string[] = ["offensive", "spam", "broken", "other"];

/**
 * What one account may do in a window, over what the gateway's throttle (a route as a whole) can stop. Publishing: 20 an
 * hour. A person fills the 50 an account keeps in three hours, and a script that publishes and unpublishes in a loop,
 * each time as a new entry that costs three index writes, is held to 480 a day. Reporting: 10 a day. A person reports a
 * few entries; an account that reports more is hunting, and a hide takes three accounts, so three accounts hide at most
 * 10 entries a day between them.
 */
export const RATE_LIMITS = {
  publish: { count: 20, windowMs: 60 * 60 * 1000 },
  report: { count: 10, windowMs: 24 * 60 * 60 * 1000 },
} as const;

export const DEFAULT_CHANGES_PAGE = 50;
export const MAX_CHANGES_PAGE = 100;
export const DEFAULT_GALLERY_PAGE = 20;
export const MAX_GALLERY_PAGE = 50;

/** A client clock this far ahead of the server is refused: its `updatedAt` would win every later conflict. */
export const FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;

/** The most `.vex` errors a response lists. */
export const MAX_REPORTED_ERRORS = 20;

/** How many times a write re-reads and retries when another write of the same user got in first. */
export const MAX_WRITE_ATTEMPTS = 5;

/** How long the user pool's access token is valid: `access_token_validity` in infra/cognito.tf, 1 hour. */
export const ACCESS_TOKEN_MS = 60 * 60 * 1000;

/**
 * How long the deleted-account marker (account.ts) lives after each `DELETE /me`: the token's lifetime plus 15 minutes. The
 * token of another device that is still signed in works until it expires, and one issued just before the user pool call
 * that ends the deletion lasts a full hour from then; the marker is written (and refreshed) before that call, which can
 * come minutes after, through the site's retries. The margin also covers the clock of API Gateway and the Lambda
 * differing a little. Past it the user pool refuses every token of the deleted user.
 */
export const DELETED_MARKER_MS = ACCESS_TOKEN_MS + 15 * 60 * 1000;

/** The most rows one `DELETE /me` call removes. A call that stops here answers `done: false` and is called again. */
export const MAX_DELETE_PER_CALL = 200;

export const DISPLAY_NAME_MIN = 2;
export const DISPLAY_NAME_MAX = 32;
