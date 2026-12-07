import { isActive, parseHash } from "./filters";

/*
 * Links to the library from before it had a page of its own. The library was the home page, so a bookmark or a shared link to the
 * root carries its tab in the query (`/?tab=routines`) or its filters in the hash (`/#focus=warm-up`). The root is Today now, and
 * there is no server to redirect, so the page head (language-init.ts) sends such a visit on to `library/` with the same query and
 * hash, before first paint. A bare root, or one with a hash that is no filter, stays on Today.
 */

/** Whether a visit to the root with this query and hash is a link to the library: it names a tab, or it holds a filter the library would apply. */
export function forwardsToLibrary(search: string, hash: string): boolean {
  return new URLSearchParams(search).has("tab") || isActive(parseHash(hash));
}

/**
 * Where the home page of `page` sends the visit, or `undefined` to stay: to the home page of the language the visitor `wanted`
 * when that is not the page's own (the language redirect), and to the library of that language, with the query and hash kept,
 * when the link is an old one. `pages` and `libraries` are the home pages and the library pages by language.
 */
export function homeDestination(
  page: string,
  wanted: string,
  pages: Readonly<Record<string, string>>,
  libraries: Readonly<Record<string, string>>,
  search: string,
  hash: string,
): string | undefined {
  const old = forwardsToLibrary(search, hash);
  const target = (old ? libraries : pages)[wanted];
  if (target === undefined || (wanted === page && !old)) return undefined;
  return `${target}${search}${hash}`;
}
