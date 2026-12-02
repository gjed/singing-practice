import { describe, expect, it } from "vitest";
import { formatHash, parseHash } from "../assets/js/filters";
import { TABS, searchWithTab, tabAfter, tabOf } from "../assets/js/tabs";

describe("tabOf", () => {
  it("is the Exercises tab for an address with no tab, so every link written before the tabs opens as it did", () => {
    expect(tabOf("")).toBe("exercises");
    expect(tabOf("?")).toBe("exercises");
    expect(tabOf("?from=range/major-arpeggio")).toBe("exercises");
  });

  it("reads the tab from the query", () => {
    expect(tabOf("?tab=routines")).toBe("routines");
    expect(tabOf("?tab=favourites")).toBe("favourites");
    expect(tabOf("?tab=mine")).toBe("mine");
    expect(tabOf("?tab=exercises")).toBe("exercises");
    expect(tabOf("?x=1&tab=mine")).toBe("mine");
  });

  it("falls back to Exercises for a tab there is not", () => {
    expect(tabOf("?tab=collections")).toBe("exercises");
    expect(tabOf("?tab=")).toBe("exercises");
    expect(tabOf("?tab=Mine")).toBe("exercises");
  });
});

describe("searchWithTab", () => {
  it("writes the tab, and leaves none for Exercises", () => {
    expect(searchWithTab("", "routines")).toBe("?tab=routines");
    expect(searchWithTab("?tab=routines", "exercises")).toBe("");
    expect(searchWithTab("", "favourites")).toBe("?tab=favourites");
    expect(searchWithTab("?tab=favourites", "mine")).toBe("?tab=mine");
    expect(searchWithTab("?tab=mine", "exercises")).toBe("");
    expect(searchWithTab("", "exercises")).toBe("");
  });

  it("keeps the other parameters", () => {
    expect(searchWithTab("?lang=it", "mine")).toBe("?lang=it&tab=mine");
    expect(searchWithTab("?tab=mine&lang=it", "exercises")).toBe("?lang=it");
  });

  it("round-trips through tabOf", () => {
    for (const tab of TABS) expect(tabOf(searchWithTab("?a=b", tab))).toBe(tab);
  });
});

describe("the tab and the filters", () => {
  it("are in different parts of the address, so a filter link of any age keeps working", () => {
    const hash = "#focus=range,agility&level=beginner&fits=1&q=lip";
    expect(formatHash(parseHash(hash))).toBe(hash.slice(1));
    expect(parseHash(`${hash}&tab=mine`)).toEqual(parseHash(hash));
    expect(tabOf("")).toBe("exercises");
  });
});

describe("tabAfter", () => {
  it("moves along the tabs with the arrows and wraps round", () => {
    expect(tabAfter("exercises", "ArrowRight")).toBe("routines");
    expect(tabAfter("routines", "ArrowRight")).toBe("favourites");
    expect(tabAfter("favourites", "ArrowRight")).toBe("mine");
    expect(tabAfter("mine", "ArrowRight")).toBe("exercises");
    expect(tabAfter("exercises", "ArrowLeft")).toBe("mine");
    expect(tabAfter("mine", "ArrowLeft")).toBe("favourites");
    expect(tabAfter("favourites", "ArrowLeft")).toBe("routines");
  });

  it("goes to the first and the last with Home and End, and ignores every other key", () => {
    expect(tabAfter("favourites", "Home")).toBe("exercises");
    expect(tabAfter("favourites", "End")).toBe("mine");
    for (const key of ["ArrowDown", "ArrowUp", "Enter", " ", "a", "Tab"]) expect(tabAfter("favourites", key)).toBeUndefined();
  });
});
