import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(join(site, path), "utf8");

/** The text of a `[key]` entry of a language file. */
const string = (lang: string, key: string): string | undefined => read(`i18n/${lang}.toml`).match(new RegExp(`^\\[${key}\\]\\nother = "(.*)"$`, "m"))?.[1];

describe("a range that is not saved", () => {
  it.each(["en", "it"])("is Not set in %s: one string, written and not copied", (lang) => {
    const text = string(lang, "rangeNotSet");
    expect(text).toBe(lang === "it" ? "Non impostata" : "Not set");
    expect(string(lang, "rangeInvite")).toBeUndefined();
  });

  it("is what the sidebar's range card and the Settings page hold until a range is read", () => {
    expect(read("layouts/_partials/nav.html")).toMatch(/data-saved-range>\{\{ i18n "rangeNotSet" \}\}</);
    expect(read("layouts/settings.html")).toMatch(/data-saved-range>\{\{ i18n "rangeNotSet" \}\}</);
  });

  it("is what Today's card and My range say, and the sentence about each exercise's own start and end shows only then", () => {
    expect(read("layouts/home.html")).toContain('i18n "rangeNotSet"');
    expect(read("assets/js/my-range.ts")).toMatch(/: t\("rangeNotSet"\)/);
    expect(read("layouts/my-range.html")).toMatch(/data-range-unset>\{\{ i18n "rangeNone" \}\}</);
    expect(read("layouts/settings.html")).toMatch(/data-range-unset>\{\{ i18n "rangeNone" \}\}</);
    expect(read("assets/js/nav.ts")).toContain("note.hidden = range !== undefined");
  });

  it("leaves the note pickers of My range empty, not filled with the player's own start and end", () => {
    const script = read("assets/js/my-range.ts");
    expect(script).toContain('showRange("", "")');
    expect(script).not.toContain("BUILT_IN_SETTINGS.start");
    expect(script).not.toContain("BUILT_IN_SETTINGS.end");
  });

  it("offers the presets on My range as well as on Today", () => {
    expect(read("layouts/my-range.html")).toContain('partial "range-presets.html"');
    expect(read("assets/js/my-range.ts")).toContain("bindPresets(page,");
  });
});
