/*
 * Submit to the library. The editor opens a prefilled GitHub issue form (.github/ISSUE_TEMPLATE) for the exercise
 * on screen: the fix form when the editor was opened from a library exercise, the new-exercise form otherwise.
 * The link carries the form, a title and the `.vex` text, all as URL-encoded data. The text is only ever shown in
 * a form field for a maintainer to read; nothing here evaluates it.
 */

const NEW_ISSUE = "https://github.com/gjed/singing-practice/issues/new";

/**
 * The longest link, in characters, the button builds. A visitor who is not signed in is first redirected to
 * `/login?return_to=<the whole link, percent-encoded again>`, which grows the link by about two thirds and has to stay
 * under GitHub's request-line limit of about 8 KB, or the page is an error or loses the prefill. 4000 leaves room for that.
 */
export const MAX_URL = 4000;

/** What a library exercise id looks like: `<category>/<slug>`, both in kebab-case, as the file path says (AGENTS.md). */
export const LIBRARY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The library id the editor was opened from (`?from=range/major-arpeggio`), or `undefined` when there is none or it is not an id. */
export function libraryId(search: string): string | undefined {
  const from = new URLSearchParams(search).get("from");
  return from !== null && LIBRARY_ID.test(from) ? from : undefined;
}

/** The `.vex` source of every library exercise by id, as the editor page embeds it. */
export type Library = Record<string, string>;

/** The library exercise `?from=` names, with its source, or `undefined` when there is no `?from=`, it is not an id, or the library has no such exercise. */
export function libraryExercise(search: string, library: Library): { id: string; source: string } | undefined {
  const id = libraryId(search);
  if (id === undefined || !Object.hasOwn(library, id)) return undefined;
  const source = library[id];
  return typeof source === "string" ? { id, source } : undefined;
}

/** The text the editor opens with: a share link wins over the library exercise, and `undefined` leaves the starter exercise. */
export function openingText(shared: string | undefined, fromLibrary: { source: string } | undefined): string | undefined {
  return shared ?? fromLibrary?.source;
}

export type IssueLink = { ok: true; url: string } | { ok: false; length: number };

/** The link that opens the form for `text`. `ok: false` when the link would pass `MAX_URL`, with the length it would have. */
export function issueLink(text: string, from: string | undefined, title: string): IssueLink {
  const form = from === undefined ? "02-new-exercise.yml" : "01-exercise-fix.yml";
  const issueTitle = from === undefined ? `feat(exercises): add ${title.trim().toLowerCase()}`.trimEnd() : `fix(exercises): ${from}`;
  const fields: [string, string][] = [["template", form], ["title", issueTitle]];
  if (from !== undefined) fields.push(["exercise", from]);
  fields.push(["vex", text]);
  const url = `${NEW_ISSUE}?${fields.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")}`;
  return url.length > MAX_URL ? { ok: false, length: url.length } : { ok: true, url };
}
