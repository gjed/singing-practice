/*
 * The library's facet filters, with no DOM so they can be tested. A filter combines as OR inside a facet and AND
 * across facets: "range" + "agility" + "beginner" is (range or agility) and beginner. The text search and
 * "Fits my range" are further AND conditions. The state is written to the URL hash, `#focus=range,agility&level=beginner`.
 */

/** The chip groups, in the order of the filter bar. */
export const FACETS = ["focus", "level", "technique", "voice", "span", "length"] as const;
export type FacetId = (typeof FACETS)[number];

/** What the filters need to know about one exercise. A facet it has no value for is an empty list. */
export interface Item {
  facets: Record<FacetId, string[]>;
  /** Semitones from the lowest to the highest sung note of the pattern (computed by `vex build-data`). */
  semitones: number;
  /** Title and description, as shown. */
  text: string;
}

export interface Filters {
  facets: Partial<Record<FacetId, string[]>>;
  /** Only exercises whose span fits inside the saved range. */
  fits: boolean;
  query: string;
}

export const emptyFilters = (): Filters => ({ facets: {}, fits: false, query: "" });

export const isActive = (filters: Filters): boolean =>
  filters.fits || filters.query !== "" || FACETS.some((facet) => (filters.facets[facet]?.length ?? 0) > 0);

/** Lower case with the accents taken off, so "agilita" finds "Agilità". */
export const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * "Fits my range": the exercise can be sung inside the saved range. The span is the distance from the lowest
 * to the highest sung note, so the rule is that it is no wider than the range, `span <= high - low` in
 * semitones. The player then places the root so that the whole pattern lies inside the range.
 */
export const fitsRange = (item: Item, width: number): boolean => item.semitones <= width;

type Skip = FacetId | "fits" | undefined;

/**
 * Whether `item` passes `filters`. `width` is the saved range in semitones, or undefined without one, when
 * "Fits my range" has nothing to compare and is not applied. `skip` leaves one condition out, for counting.
 */
export function matches(item: Item, filters: Filters, width: number | undefined, skip?: Skip): boolean {
  for (const facet of FACETS) {
    if (facet === skip) continue;
    const wanted = filters.facets[facet];
    if (wanted && wanted.length > 0 && !wanted.some((value) => item.facets[facet].includes(value))) return false;
  }
  if (skip !== "fits" && filters.fits && width !== undefined && !fitsRange(item, width)) return false;
  return filters.query === "" || fold(item.text).includes(fold(filters.query));
}

/**
 * The number on a chip: how many exercises would show if the chip were pressed, given every other condition.
 * The chip's own facet is left out of the filters, so pressing another value of it adds to the result (OR).
 */
export function chipCount(items: readonly Item[], filters: Filters, width: number | undefined, facet: FacetId, value: string): number {
  return items.filter((item) => item.facets[facet].includes(value) && matches(item, filters, width, facet)).length;
}

/** The number on the "Fits my range" chip: the exercises that fit and pass every other condition. */
export function fitsCount(items: readonly Item[], filters: Filters, width: number): number {
  return items.filter((item) => fitsRange(item, width) && matches(item, filters, width, "fits")).length;
}

/** `focus=range,agility&level=beginner&fits=1&q=lip`, facets in bar order. Empty when nothing is active. */
export function formatHash(filters: Filters): string {
  const parts: string[] = [];
  for (const facet of FACETS) {
    const values = filters.facets[facet];
    if (values && values.length > 0) parts.push(`${facet}=${values.map(encodeURIComponent).join(",")}`);
  }
  if (filters.fits) parts.push("fits=1");
  if (filters.query !== "") parts.push(`q=${encodeURIComponent(filters.query)}`);
  return parts.join("&");
}

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The inverse of `formatHash`. Unknown keys and malformed pieces are ignored; a leading `#` is allowed. */
export function parseHash(hash: string): Filters {
  const filters = emptyFilters();
  for (const part of hash.replace(/^#/, "").split("&")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const key = part.slice(0, at);
    const value = part.slice(at + 1);
    if (key === "q") filters.query = decode(value);
    else if (key === "fits") filters.fits = value === "1";
    else if ((FACETS as readonly string[]).includes(key)) {
      const values = value.split(",").filter(Boolean).map(decode);
      if (values.length > 0) filters.facets[key as FacetId] = [...new Set(values)];
    }
  }
  return filters;
}

/** Drops values the library does not have, and "Fits my range" when there is no saved range. */
export function sanitize(filters: Filters, vocabulary: Record<FacetId, ReadonlySet<string>>, hasRange: boolean): Filters {
  const clean = emptyFilters();
  clean.query = filters.query;
  clean.fits = filters.fits && hasRange;
  for (const facet of FACETS) {
    const values = (filters.facets[facet] ?? []).filter((value) => vocabulary[facet].has(value));
    if (values.length > 0) clean.facets[facet] = values;
  }
  return clean;
}

/** A filter with the chip `facet`/`value` pressed or released. */
export function toggled(filters: Filters, facet: FacetId, value: string): Filters {
  const current = filters.facets[facet] ?? [];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  return { ...filters, facets: { ...filters.facets, [facet]: next } };
}
