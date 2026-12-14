import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(join(site, path), "utf8");

/** The text of a `[key]` entry of a language file. */
const string = (lang: string, key: string): string | undefined => read(`i18n/${lang}.toml`).match(new RegExp(`^\\[${key}\\]\\nother = "(.*)"$`, "m"))?.[1];

describe("Today", () => {
  it("keeps the play icon for the session's Start and gives Pick a plan, a link to another page, none", () => {
    const home = read("layouts/home.html");
    expect(home).toMatch(/<a class="today-start today-start-link" [^\n]*>\{\{ i18n "planPick" \}\}</);
    expect(home).toMatch(/<a class="today-start" [^\n]*data-start/);
    const css = read("assets/css/main.css");
    expect(css).toContain('.today-start::before { content: "▸" / ""; }');
    expect(css).toContain(".today-start-link::before { content: none; }");
  });
});

describe("Navigation", () => {
  it("marks the current item with the highlight and aria-current, not a dot", () => {
    expect(read("assets/css/main.css")).not.toMatch(/\.nav-items a\[aria-current\]::after/);
    expect(read("layouts/_partials/nav.html")).toContain("aria-current");
  });
});

