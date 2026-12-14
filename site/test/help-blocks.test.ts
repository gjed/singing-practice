import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(site, path), "utf8");
const LANGUAGES = ["en", "it"];
const strings = (lang: string): Record<string, string> =>
  Object.fromEntries([...read(`i18n/${lang}.toml`).matchAll(/^\[([\w-]+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, match[2] as string]));
const sentences = (text: string): number => text.match(/[.!?](\s|$)/g)?.length ?? 0;

/** The pages whose help blocks are one sentence with the rest behind a toggle. */
const PAGES = ["layouts/settings.html", "layouts/page.html", "layouts/editor.html", "layouts/_partials/editor-settings.html", "layouts/my-range.html", "layouts/home.html"];

/** Every `help.html` call in a layout: the string of the sentence and of the rest. */
function calls(html: string): { key: string; more: string }[] {
  return [...html.matchAll(/partial "help\.html" \(dict [^)]*"key" "(\w+)"[^)]*"more" "(\w+)"[^)]*\)/g)].map((match) => ({ key: match[1] as string, more: match[2] as string }));
}

describe("the help partial", () => {
  const partial = read("layouts/_partials/help.html");

  it("is one sentence, then a native details whose summary says how it works and is described by the sentence", () => {
    expect(partial).toContain("<details");
    expect(partial).toMatch(/<summary\{\{ with \.id \}\} aria-describedby="\{\{ \. \}\}"\{\{ end \}\}>\{\{ i18n "howItWorks" \}\}<\/summary>/);
    expect(partial).toContain('id="{{ . }}-more"');
  });

  it.each(LANGUAGES)("has its summary in %s", (lang) => {
    expect(strings(lang)["howItWorks"]).toMatch(/.+/);
  });
});

describe.each(PAGES)("the help blocks of %s", (page) => {
  const found = calls(read(page));

  it("has some, each with a sentence of one and a rest in both languages", () => {
    expect(found.length).toBeGreaterThan(0);
    for (const lang of LANGUAGES) {
      for (const { key, more } of found) {
        expect(sentences(strings(lang)[key] ?? ""), `${lang} ${key}`).toBe(1);
        expect(strings(lang)[more], `${lang} ${more}`).toMatch(/.+/);
      }
    }
  });
});
