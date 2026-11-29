import { describe, expect, it } from "vitest";
import { fill, pageStrings, translator } from "../assets/js/i18n";
import { labelModeOf } from "../assets/js/labels";

describe("fill", () => {
  it("replaces each named placeholder and leaves an unknown one as written", () => {
    expect(fill("{n} of {total}", { n: 3, total: 20 })).toBe("3 of 20");
    expect(fill("{shown} of {total}", { shown: 2 })).toBe("2 of {total}");
    expect(fill("no placeholder")).toBe("no placeholder");
  });
});

describe("translator", () => {
  const t = translator({ play: "Avvia", position: "{n} di {total}" });

  it("returns the string of the key, filled in", () => {
    expect(t("play")).toBe("Avvia");
    expect(t("position", { n: 1, total: 8 })).toBe("1 di 8");
  });

  it("returns a missing key as itself, so the gap shows", () => {
    expect(t("stop")).toBe("stop");
    expect(t("toString")).toBe("toString");
  });
});

describe("pageStrings", () => {
  const doc = (text: string | undefined) => ({ getElementById: () => (text === undefined ? null : ({ textContent: text } as HTMLElement)) });

  it("reads the bundle the page carries", () => {
    expect(pageStrings(doc('{"play":"Avvia"}'))).toEqual({ play: "Avvia" });
  });

  it("is empty for a page without one", () => {
    expect(pageStrings(doc(undefined))).toEqual({});
  });
});

describe("labelModeOf", () => {
  it("takes the page's default note labels, and degrees for anything else", () => {
    expect(labelModeOf("solfege")).toBe("solfege");
    expect(labelModeOf("letters")).toBe("letters");
    expect(labelModeOf("degrees")).toBe("degrees");
    expect(labelModeOf("")).toBe("degrees");
  });
});
