import { describe, expect, it } from "vitest";
import { activeCount, chipCount, emptyFilters, facetNarrows, fitsCount, fitsRange, formatHash, isActive, matches, parseHash, sanitize, toggled } from "../assets/js/filters";
import type { FacetId, Filters, Item } from "../assets/js/filters";

const item = (text: string, highest: number, facets: Partial<Record<FacetId, string[]>>, lowest = 0): Item => ({
  text,
  lowest,
  highest,
  facets: { focus: [], level: [], technique: [], voice: ["any"], span: [], length: [], ...facets },
});

const items = [
  item("Major arpeggio", 7, { focus: ["range"], level: ["beginner"], technique: ["legato"] }),
  item("Octave jump", 12, { focus: ["range"], level: ["intermediate"] }),
  item("Five-note scale", 7, { focus: ["agility"], level: ["beginner"], technique: ["legato"] }),
  item("Rossini run", 16, { focus: ["agility"], level: ["advanced"], technique: ["legato"] }),
  item("Agilità lenta", 2, { focus: ["agility", "range"], level: ["beginner"] }),
];

const filters = (facets: Filters["facets"], extra: Partial<Filters> = {}): Filters => ({ ...emptyFilters(), facets, ...extra });
const shown = (f: Filters, width?: number) => items.filter((i) => matches(i, f, width)).map((i) => i.text);

describe("matches", () => {
  it("shows everything with no filter", () => {
    expect(shown(emptyFilters())).toHaveLength(5);
  });

  it("ORs the values of one facet", () => {
    expect(shown(filters({ level: ["beginner", "advanced"] }))).toEqual(["Major arpeggio", "Five-note scale", "Rossini run", "Agilità lenta"]);
  });

  it("ANDs facets: (range or agility) and beginner", () => {
    expect(shown(filters({ focus: ["range", "agility"], level: ["beginner"] }))).toEqual(["Major arpeggio", "Five-note scale", "Agilità lenta"]);
  });

  it("matches an exercise with several focus values on any of them", () => {
    expect(shown(filters({ focus: ["agility"], level: ["beginner"] }))).toEqual(["Five-note scale", "Agilità lenta"]);
  });

  it("searches title and description without case or accents", () => {
    expect(shown(filters({}, { query: "AGILITA" }))).toEqual(["Agilità lenta"]);
    expect(shown(filters({ level: ["beginner"] }, { query: "scale" }))).toEqual(["Five-note scale"]);
  });

  it("keeps exercises whose span is within the range width, and ignores the filter without a range", () => {
    expect(shown(filters({}, { fits: true }), 7)).toEqual(["Major arpeggio", "Five-note scale", "Agilità lenta"]);
    expect(shown(filters({}, { fits: true }), 16)).toHaveLength(5);
    expect(shown(filters({}, { fits: true }), undefined)).toHaveLength(5);
  });
});

describe("fitsRange", () => {
  it("needs the highest note within the range width, since roots start at the saved low", () => {
    // 8 9 10 sits 12 to 16 semitones above its root: a span of 4, but no root fits a 4-semitone range
    expect(fitsRange(item("8 9 10", 16, {}, 12), 4)).toBe(false);
    expect(fitsRange(item("1 3 5", 7, {}), 7)).toBe(true);
    expect(fitsRange(item("1 3 5", 7, {}), 6)).toBe(false);
  });

  it("rejects a pattern that reaches below its root, which would leave the saved low", () => {
    expect(fitsRange(item("5, 1 3", 4, {}, -5), 12)).toBe(false);
  });
});

describe("voice", () => {
  const voices = [item("Any", 7, { voice: ["any"] }), item("Soprano only", 7, { voice: ["soprano"] }), item("Bass only", 7, { voice: ["bass"] })];

  it("lets an any-voice exercise through every voice chip", () => {
    const show = (value: string) => voices.filter((i) => matches(i, filters({ voice: [value] }), undefined)).map((i) => i.text);
    expect(show("soprano")).toEqual(["Any", "Soprano only"]);
    expect(show("bass")).toEqual(["Any", "Bass only"]);
    expect(show("any")).toEqual(["Any"]);
  });

  it("counts any-voice exercises on every voice chip", () => {
    expect(chipCount(voices, emptyFilters(), undefined, "voice", "soprano")).toBe(2);
    expect(chipCount(voices, emptyFilters(), undefined, "voice", "any")).toBe(1);
  });
});

describe("facetNarrows", () => {
  const anyVoice = [item("A", 7, {}), item("B", 7, {})];

  it("hides a group with a single non-zero value, such as voice when every exercise is any", () => {
    expect(facetNarrows(anyVoice, "voice")).toBe(false);
    expect(facetNarrows(items, "voice")).toBe(false);
  });

  it("hides a group with no value at all", () => {
    expect(facetNarrows(items, "span")).toBe(false);
  });

  it("shows the group again once an exercise declares a second voice", () => {
    expect(facetNarrows([...anyVoice, item("C", 7, { voice: ["tenor"] })], "voice")).toBe(true);
  });

  it("shows a group with two values", () => {
    expect(facetNarrows(items, "level")).toBe(true);
    expect(facetNarrows(items, "focus")).toBe(true);
  });
});

describe("chipCount", () => {
  it("counts a chip's exercises under the other facets, leaving its own facet out", () => {
    const f = filters({ focus: ["range"], level: ["beginner"] });
    // level counts ignore the level filter: range exercises per level
    expect(chipCount(items, f, undefined, "level", "intermediate")).toBe(1);
    expect(chipCount(items, f, undefined, "level", "beginner")).toBe(2);
    // focus counts ignore the focus filter: beginner exercises per focus
    expect(chipCount(items, f, undefined, "focus", "agility")).toBe(2);
    expect(chipCount(items, f, undefined, "focus", "range")).toBe(2);
  });

  it("equals the visible tiles when a facet has one pressed chip and no other filter", () => {
    const f = filters({ technique: ["legato"] });
    expect(chipCount(items, f, undefined, "technique", "legato")).toBe(shown(f).length);
  });

  it("applies the search and the range to every count", () => {
    expect(chipCount(items, filters({}, { query: "run" }), undefined, "level", "advanced")).toBe(1);
    expect(chipCount(items, filters({}, { fits: true }), 7, "focus", "agility")).toBe(2);
    expect(fitsCount(items, filters({ level: ["beginner"] }), 7)).toBe(3);
  });
});

describe("hash", () => {
  it("round-trips facets, fits and the search", () => {
    const f = filters({ focus: ["range", "agility"], technique: ["lip trill"] }, { fits: true, query: "a b&c" });
    const hash = formatHash(f);
    expect(hash).toBe("focus=range,agility&technique=lip%20trill&fits=1&q=a%20b%26c");
    expect(parseHash(`#${hash}`)).toEqual(f);
  });

  it("writes the plan's example and nothing for no filter", () => {
    expect(formatHash(filters({ focus: ["range"], level: ["beginner"] }))).toBe("focus=range&level=beginner");
    expect(formatHash(emptyFilters())).toBe("");
    expect(formatHash(toggled(filters({ focus: ["range"] }), "focus", "range"))).toBe("");
  });

  it("ignores unknown keys, empty values and bad escapes", () => {
    expect(parseHash("#range&nope=1&focus=&level=%E0%A4%A")).toEqual(filters({ level: ["%E0%A4%A"] }));
  });
});

describe("sanitize", () => {
  const vocabulary = { focus: new Set(["range"]), level: new Set<string>(), technique: new Set<string>(), voice: new Set<string>(), span: new Set<string>(), length: new Set<string>() };

  it("drops unknown values, and fits without a saved range", () => {
    const f = filters({ focus: ["range", "nope"], level: ["beginner"] }, { fits: true, query: "x" });
    expect(sanitize(f, vocabulary, false)).toEqual(filters({ focus: ["range"] }, { query: "x" }));
    expect(sanitize(f, vocabulary, true).fits).toBe(true);
  });
});

describe("isActive", () => {
  it("is false for released chips", () => {
    expect(isActive(toggled(toggled(emptyFilters(), "focus", "range"), "focus", "range"))).toBe(false);
    expect(isActive(filters({}, { query: "a" }))).toBe(true);
  });
});

describe("activeCount", () => {
  it("is zero with nothing pressed", () => {
    expect(activeCount(emptyFilters())).toBe(0);
  });

  it("counts every pressed chip across facets, and Fits my range", () => {
    expect(activeCount(filters({ focus: ["range", "agility"], level: ["beginner"] }))).toBe(3);
    expect(activeCount(filters({ focus: ["range"] }, { fits: true }))).toBe(2);
  });

  it("does not count the search text, whose box is always on screen", () => {
    expect(activeCount(filters({}, { query: "lip" }))).toBe(0);
  });

  it("ignores a facet whose last chip was released", () => {
    expect(activeCount(toggled(toggled(emptyFilters(), "focus", "range"), "focus", "range"))).toBe(0);
  });
});
