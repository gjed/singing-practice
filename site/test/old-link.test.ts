import { describe, expect, it } from "vitest";
import { forwardsToLibrary, homeDestination } from "../assets/js/old-link";

describe("forwardsToLibrary", () => {
  it("is false for the bare root", () => {
    expect(forwardsToLibrary("", "")).toBe(false);
  });

  it("is true for a link that names a tab", () => {
    expect(forwardsToLibrary("?tab=routines", "")).toBe(true);
    expect(forwardsToLibrary("?tab=mine", "#focus=range")).toBe(true);
  });

  it("is true for a link that holds a filter", () => {
    expect(forwardsToLibrary("", "#focus=warm-up")).toBe(true);
    expect(forwardsToLibrary("", "#focus=range,agility&level=beginner")).toBe(true);
    expect(forwardsToLibrary("", "#fits=1")).toBe(true);
    expect(forwardsToLibrary("", "#q=lip")).toBe(true);
  });

  it("is false for a query or a hash that is no library link", () => {
    expect(forwardsToLibrary("?utm_source=mail", "")).toBe(false);
    expect(forwardsToLibrary("", "#main")).toBe(false);
    expect(forwardsToLibrary("", "#")).toBe(false);
    expect(forwardsToLibrary("", "#span=wide")).toBe(false);
    expect(forwardsToLibrary("", "#q=")).toBe(false);
  });
});

describe("homeDestination", () => {
  const pages = { it: "/singing-practice/", en: "/singing-practice/en/" };
  const libraries = { it: "/singing-practice/library/", en: "/singing-practice/en/library/" };
  const go = (page: string, wanted: string, search = "", hash = ""): string | undefined => homeDestination(page, wanted, pages, libraries, search, hash);

  it("stays on a bare home page in its own language", () => {
    expect(go("it", "it")).toBeUndefined();
    expect(go("en", "en")).toBeUndefined();
  });

  it("goes to the other language's home page, keeping what the link carries", () => {
    expect(go("it", "en")).toBe("/singing-practice/en/");
    expect(go("it", "en", "?utm_source=mail", "#main")).toBe("/singing-practice/en/?utm_source=mail#main");
  });

  it("sends an old link to the library of its own language with the same query and hash", () => {
    expect(go("it", "it", "?tab=routines")).toBe("/singing-practice/library/?tab=routines");
    expect(go("en", "en", "", "#focus=warm-up")).toBe("/singing-practice/en/library/#focus=warm-up");
    expect(go("en", "en", "?tab=favourites", "#focus=range&level=beginner")).toBe("/singing-practice/en/library/?tab=favourites#focus=range&level=beginner");
  });

  it("sends an old link straight to the library of the language the visitor wanted, with one move", () => {
    expect(go("it", "en", "?tab=routines")).toBe("/singing-practice/en/library/?tab=routines");
  });

  it("stays when the library of the language is not known", () => {
    expect(homeDestination("it", "it", pages, {}, "?tab=routines", "")).toBeUndefined();
  });
});
