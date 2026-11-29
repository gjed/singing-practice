import { describe, expect, it } from "vitest";
import { cameFromSite, chooseLanguage, shouldRedirect } from "../assets/js/language";

const shipped = ["it", "en"];
const choose = (browser: string[], stored: string | null = null) => chooseLanguage(stored, browser, shipped, "it");

describe("chooseLanguage", () => {
  it("takes the first browser language that the site ships, in the visitor's order", () => {
    expect(choose(["de-DE", "en-US"])).toBe("en");
    expect(choose(["de-DE", "it-IT"])).toBe("it");
    expect(choose(["en-GB", "it"])).toBe("en");
    expect(choose(["it-IT", "en-US"])).toBe("it");
  });

  it("reads the primary subtag, in any case", () => {
    expect(choose(["EN"])).toBe("en");
    expect(choose(["en-AU"])).toBe("en");
    expect(choose(["it-CH"])).toBe("it");
  });

  it("falls back to the default language when none is shipped", () => {
    expect(choose(["de-DE"])).toBe("it");
    expect(choose(["fr", "de"])).toBe("it");
    expect(choose([])).toBe("it");
    expect(choose([""])).toBe("it");
  });

  it("does not mistake a longer code for a shipped one", () => {
    expect(choose(["eno"])).toBe("it");
  });

  it("prefers the stored language when the site ships it, and ignores one it does not", () => {
    expect(choose(["en-US"], "it")).toBe("it");
    expect(choose(["it-IT"], "en")).toBe("en");
    expect(choose(["en-US"], "de")).toBe("en");
    expect(choose(["de-DE"], "")).toBe("it");
  });
});

describe("cameFromSite", () => {
  it("is true for a page of the same origin", () => {
    expect(cameFromSite("https://gjed.github.io/singing-practice/en/", "https://gjed.github.io")).toBe(true);
  });

  it("is false without a referrer, from another origin or from a referrer that is not a URL", () => {
    expect(cameFromSite("", "https://gjed.github.io")).toBe(false);
    expect(cameFromSite("https://example.com/", "https://gjed.github.io")).toBe(false);
    expect(cameFromSite("not a url", "https://gjed.github.io")).toBe(false);
  });
});

describe("shouldRedirect", () => {
  const home = { language: "it", fallback: "it", home: true };

  it("sends the home page of the default language to another wanted language", () => {
    expect(shouldRedirect(home, "en", false)).toBe(true);
  });

  it("stays when the wanted language is the page's", () => {
    expect(shouldRedirect(home, "it", false)).toBe(false);
  });

  it("stays when the visitor followed a link inside the site, such as the switcher", () => {
    expect(shouldRedirect(home, "en", true)).toBe(false);
  });

  it("never redirects a deeper page, so a shared Italian link stays Italian", () => {
    expect(shouldRedirect({ ...home, home: false }, "en", false)).toBe(false);
  });

  it("never redirects a page of another language, so there is no loop", () => {
    expect(shouldRedirect({ language: "en", fallback: "it", home: true }, "it", false)).toBe(false);
    expect(shouldRedirect({ language: "en", fallback: "it", home: true }, "en", false)).toBe(false);
  });
});
