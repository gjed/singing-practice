import { parse } from "@singing-practice/engine/parse";
import { HttpError, badRequest, isRecord, tooLarge } from "./http.js";
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, MAX_REPORTED_ERRORS, MAX_TEXT, MAX_VALUE_BYTES } from "./limits.js";

/**
 * The kinds of item the site keeps: the stores of site/assets/js/storage.ts (STORES) and the check-ins of its
 * IndexedDB. A kind is added here when the site gets a store that syncs: `planned` is the planned instances, one item each, `myPlans` the plans the
 * singer wrote, one item each, and `plan` the single choice of plan of the versions before the planned instances, which a device still on one of those syncs. Only `myExercises` is checked beyond size
 * and being JSON: the other validators live in the site, and a value this API cannot judge is not made up here.
 */
export const KINDS: ReadonlySet<string> = new Set([
  "language",
  "mode",
  "palette",
  "noteLabels",
  "range",
  "myExercises",
  "favourites",
  "routines",
  "plan",
  "planned",
  "myPlans",
  "pitchCheck",
  "checkins",
]);

/** The ids of saved exercises in the site (MY_ID in my-exercises.ts), and of every other item. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function kindOf(raw: unknown): string {
  if (typeof raw !== "string" || !KINDS.has(raw)) throw badRequest(`kind must be one of: ${[...KINDS].join(", ")}`);
  return raw;
}

export function idOf(raw: unknown): string {
  if (typeof raw !== "string" || !ID.test(raw)) throw badRequest("id must be 1 to 64 letters, numbers, hyphens or underscores");
  return raw;
}

/** A change time: milliseconds since the epoch, as `Date.now()` gives them. */
export function updatedAtOf(raw: unknown, now: number, skew: number): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) throw badRequest("updatedAt must be a whole number of milliseconds since the epoch");
  if (raw > now + skew) throw badRequest("updatedAt is in the future: check the clock of the device");
  return raw;
}

/**
 * Checks `.vex` text for a place that stores or shows it, and returns its title. Over `maxChars` is `too_large`; text with
 * parse errors is `invalid_vex`, with the parser's line and column for each error.
 */
export function vexTitle(text: unknown, maxChars: number = MAX_TEXT): string {
  if (typeof text !== "string") throw badRequest("text must be a string of .vex");
  if (text.length > maxChars) throw tooLarge(`the .vex text is at most ${maxChars / 1024} KiB`);
  const result = parse(text);
  if (!result.ok) {
    if (result.errors.some((error) => error.code === "file-too-large")) throw tooLarge("the .vex text is too large");
    throw new HttpError(
      422,
      "invalid_vex",
      "the .vex text has errors",
      result.errors.slice(0, MAX_REPORTED_ERRORS).map(({ code, line, column, message }) => ({ code, line, column, message })),
    );
  }
  return result.exercise.title;
}

/** The JSON text to store for an item's value, once it is checked for its kind. */
export function valueText(kind: string, value: unknown): string {
  if (value === undefined || value === null) throw badRequest("value must be present and not null");
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_VALUE_BYTES) throw tooLarge(`value is at most ${MAX_VALUE_BYTES / 1024} KiB as JSON`);
  if (kind === "myExercises") {
    if (!isRecord(value)) throw badRequest("a myExercises value must be an object with the .vex in its text");
    vexTitle(value.text);
  }
  return text;
}

// A letter or number first, then letters, marks and numbers, with a single space, dot, underscore, apostrophe or hyphen between
// words. No @, so an email address is never a name.
const DISPLAY_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ ._'-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/u;

/** The display name to store: normalised, trimmed, 2 to 32 characters. */
export function displayNameOf(raw: unknown): string {
  if (typeof raw !== "string") throw badRequest("displayName must be a string");
  const name = raw.normalize("NFC").trim();
  const length = [...name].length;
  if (length < DISPLAY_NAME_MIN || length > DISPLAY_NAME_MAX)
    throw badRequest(`displayName must be ${DISPLAY_NAME_MIN} to ${DISPLAY_NAME_MAX} characters`);
  if (!DISPLAY_NAME.test(name))
    throw badRequest("displayName may hold letters, numbers and single spaces, dots, underscores, apostrophes or hyphens between words");
  return name;
}
