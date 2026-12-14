import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(join(site, path), "utf8");
const LANGUAGES = ["en", "it"];

const strings = (lang: string): Record<string, string> =>
  Object.fromEntries([...read(`i18n/${lang}.toml`).matchAll(/^\[(\w+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, match[2] as string]));

/** The items of data/nav.yaml, read as the file is written: one `- id:` block with flat `key: value` lines. */
function items() {
  return read("data/nav.yaml")
    .split(/^- /m)
    .slice(1)
    .map((block) => {
      const field = (name: string) => block.match(new RegExp(`^\\s*${name}: (.*)$`, "m"))?.[1];
      return {
        id: field("id") as string,
        titleKey: field("titleKey") as string,
        labelKey: field("labelKey"),
        tabAs: field("tabAs"),
        in: (field("in") as string).replace(/[[\]\s]/g, "").split(","),
      };
    });
}

describe("the items of the navigation", () => {
  it("has five items in the tab bar of a phone: Today, Library, Plan, Progress and You, which is the Settings page", () => {
    const tabs = items().filter((item) => item.in.includes("tabbar"));
    expect(tabs.map((item) => item.id)).toEqual(["today", "library", "plan", "progress", "settings"]);
    expect(tabs.map((item) => item.titleKey)).toEqual(["today", "library", "plan", "progress", "navYou"]);
  });

  it("leaves the sidebar as it was: Today, Library, Plan, Progress and Studio", () => {
    expect(
      items()
        .filter((item) => item.in.includes("sidebar"))
        .map((item) => item.id),
    ).toEqual(["today", "library", "plan", "progress", "studio"]);
  });

  it("makes the pages of Studio mark Library in the tab bar, since Studio has no tab", () => {
    expect(items().find((item) => item.id === "studio")?.tabAs).toBe("library");
  });

  it.each(LANGUAGES)("has the label of every item in %s, and You written and not copied", (lang) => {
    const own = strings(lang);
    for (const item of items()) {
      expect(own[item.titleKey], `${lang} ${item.titleKey}`).toBeTruthy();
      if (item.labelKey) expect(own[item.labelKey], `${lang} ${item.labelKey}`).toContain(own[item.titleKey] as string);
    }
    expect(own["navYou"]).toBe(lang === "it" ? "Tu" : "You");
  });
});

describe("the tab bar's markup", () => {
  const nav = read("layouts/_partials/nav.html");
  const bar = nav.slice(nav.indexOf('<nav class="tabbar"'), nav.indexOf("</nav>", nav.indexOf('<nav class="tabbar"')));

  it("is made of the items that say they are in it, and has no Create or Settings item of its own", () => {
    expect(bar).toContain('in .in "tabbar"');
    expect(bar).not.toMatch(/editor\/|navCreate|settingsTitle/);
    expect(nav.slice(0, nav.indexOf('<nav class="tabbar"'))).toContain('in .in "sidebar"');
  });
});

describe("the sidebar's tools", () => {
  const nav = read("layouts/_partials/nav.html");
  const tools = nav.slice(nav.indexOf('<div class="nav-tools">'), nav.indexOf('{{ partial "made-by.html"'));

  it("write their words beside the icon: the language and the mode it switches to, and Settings", () => {
    expect(tools).toContain("<span>{{ .Language.Label }}</span>");
    expect(tools).toContain('<span class="label-moon">{{ i18n "modeLabelDark" }}</span>');
    expect(tools).toContain('<span class="label-sun">{{ i18n "modeLabelLight" }}</span>');
    expect(tools).toContain('<span>{{ i18n "settingsTitle" }}</span>');
  });

  it.each(LANGUAGES)("have the visible mode words inside the accessible names of the mode button in %s (WCAG 2.5.3)", (lang) => {
    const own = strings(lang);
    expect(own["modeToDark"]?.toLowerCase()).toContain((own["modeLabelDark"] as string).toLowerCase());
    expect(own["modeToLight"]?.toLowerCase()).toContain((own["modeLabelLight"] as string).toLowerCase());
  });
});

describe("Create and the Studio on a phone", () => {
  const library = read("layouts/library.html");
  const band = library.slice(library.indexOf('<section class="band">'), library.indexOf("</section>"));

  it("are two taps from any page: Library in the tab bar, then a button and a link in the Library's band", () => {
    expect(band).toMatch(/band-create" href="\{\{ "editor\/" \| relLangURL \}\}"[^]*navCreate/);
    expect(band).toMatch(/href="\{\{ "studio\/" \| relLangURL \}\}"/);
  });
});
