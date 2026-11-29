/*
 * The strings of the page language. The build writes them into every page as a JSON bundle (layouts/_partials/strings.html),
 * made from the same site/i18n/<lang>.toml file the page's own text comes from, so the scripts hold no user-facing text.
 * A `{name}` in a string is a placeholder that `t` fills in.
 */

export type Strings = Readonly<Record<string, string>>;

/** `fill("{n} of {total}", { n: 3, total: 20 })` is `3 of 20`. A placeholder with no value stays as written. */
export const fill = (template: string, values: Readonly<Record<string, string | number>> = {}): string =>
  template.replace(/\{(\w+)\}/g, (placeholder, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : placeholder));

/** A translator over `strings`. A key that is missing comes back as itself, so a gap shows on the page rather than blanking it. */
export const translator =
  (strings: Strings) =>
  (key: string, values?: Readonly<Record<string, string | number>>): string =>
    fill(Object.hasOwn(strings, key) ? (strings[key] as string) : key, values);

/** The bundle the page carries, empty when the page has none. */
export function pageStrings(doc: Pick<Document, "getElementById"> = document): Strings {
  const text = doc.getElementById("strings")?.textContent;
  return text ? (JSON.parse(text) as Strings) : {};
}

let cached: ReturnType<typeof translator> | undefined;

/** The string for `key` in the page language, read from the page's bundle on first use. */
export const t = (key: string, values?: Readonly<Record<string, string | number>>): string => (cached ??= translator(pageStrings()))(key, values);
