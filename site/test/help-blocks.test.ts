import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(site, path), "utf8");
const LANGUAGES = ["en", "it"];
const strings = (lang: string): Record<string, string> =>
  Object.fromEntries([...read(`i18n/${lang}.toml`).matchAll(/^\[([\w-]+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, match[2] as string]));
const sentences = (text: string): number => text.match(/[.!?](\s|$)/g)?.length ?? 0;

const layouts = (dir = "layouts"): string[] =>
  readdirSync(join(site, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? layouts(`${dir}/${entry.name}`) : entry.name.endsWith(".html") ? [`${dir}/${entry.name}`] : []));

/** Every `help.html` call in a layout: the string of the sentence, when the page writes it, and of the rest. */
function calls(html: string): { key?: string; more: string }[] {
  return [...html.matchAll(/partial "help\.html" \(dict ([^)]*)\)/g)].map((match) => ({ key: (match[1] as string).match(/"key" "(\w+)"/)?.[1], more: (match[1] as string).match(/"more" "(\w+)"/)?.[1] as string }));
}

/** The strings a page writes in a help paragraph on its own: a hint that is not a status line, written in the template. */
function plainHints(html: string): string[] {
  return html
    .split("\n")
    .filter((line) => /class="[^"]*\b(hint|today-card-text)\b[^"]*"/.test(line) && !/role="(status|alert)"/.test(line) && !/data-[\w-]+>\s*<\/(p|span)>/.test(line))
    .flatMap((line) => [...line.matchAll(/i18n "(\w+)"/g)].map((match) => match[1] as string));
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

describe.each(layouts())("the help of %s", (page) => {
  const html = read(page);

  it.each(LANGUAGES)("is one sentence in every help paragraph, and the rest of a block is in %s", (lang) => {
    const own = strings(lang);
    for (const key of [...plainHints(html), ...calls(html).flatMap((call) => (call.key ? [call.key] : []))]) {
      expect(sentences(own[key] ?? ""), `${page} ${key}`).toBeLessThanOrEqual(1);
    }
    for (const { more } of calls(html)) expect(own[more], `${page} ${more}`).toMatch(/.+/);
  });

  it("keeps the note-input keyboard instructions out of the page body", () => {
    if (page !== "layouts/_partials/note-picker.html") expect(html).not.toContain("noteHint");
  });
});

describe("the hints a script writes in a help block", () => {
  it.each(LANGUAGES)("are one sentence in %s, and the sentence of the calendar and the latency line leaves the rest to the toggle", (lang) => {
    const own = strings(lang);
    for (const key of ["planCalAssume", "studioLatency", "studioLatencyNone", "planMoveHint", "studioPersistYes", "studioPersistNo", "studioPersistDenied", "studioPersistUnavailable", "pitchPrivacy"]) {
      expect(sentences(own[key] ?? ""), `${lang} ${key}`).toBe(1);
    }
  });
});
