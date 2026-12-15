import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { makeCueBox } from "../assets/js/pattern-view";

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

describe("the player's way out", () => {
  it.each([
    ["en", "Back to library"],
    ["it", "Torna alla libreria"],
  ])("is %s %j for a single exercise, and End session for a routine and a session of a plan", (lang, text) => {
    expect(string(lang, "backToLibrary")).toBe(text);
    const page = read("layouts/page.html");
    expect(page).toMatch(/\{\{ if \$exercise \}\}[^{]*<svg[^>]*><path d="M19 12H5M11 6l-6 6 6 6"\/><\/svg>\s*\{\{ i18n "backToLibrary" \}\}\s*\{\{ else \}\}[^{]*<svg[^>]*><path d="M6 6l12 12M18 6L6 18"\/><\/svg>\s*\{\{ i18n "endSession" \}\}\s*\{\{ end \}\}/);
  });
});

describe("the player's labels", () => {
  it.each([
    ["en", "Next", "Starting chord"],
    ["it", "Prossima", "Accordo iniziale"],
  ])("name the upcoming starting notes and the cue in %s: %j and %j", (lang, next, cue) => {
    expect(string(lang, "ladderNext")).toBe(next);
    expect(string(lang, "cue")).toBe(cue);
  });

  it("is one cue box, made the same way in the player and in the editor's preview, without the numeral in its text", () => {
    for (const file of ["assets/js/player.ts", "assets/js/editor-preview.ts"]) {
      const script = read(file);
      expect(script).toContain('makeCueBox(t("cue"),');
      expect(script).not.toMatch(/\[\$\{[^}]*numeral\}/);
    }
    expect(read("assets/js/player.ts")).toContain('t("ladderNext")');
  });

  it("shows the numeral on hover and focus only, and keeps it in the box for a screen reader", () => {
    const css = read("assets/css/main.css");
    expect(css).toMatch(/\.cue-numeral \{ position: absolute; width: 1px; height: 1px;/);
    expect(css).toContain(".cue:hover .cue-numeral, .cue:focus .cue-numeral {");
  });
});

describe("makeCueBox", () => {
  it("is a focusable box named Starting chord and its numeral, with the numeral as its own element", () => {
    const made = (tag: string) => {
      const attributes: Record<string, string> = {};
      const node = {
        tag,
        className: "",
        textContent: "",
        tabIndex: -1,
        style: { setProperty: () => undefined },
        children: [] as unknown[],
        setAttribute: (name: string, value: string) => void (attributes[name] = value),
        append(...nodes: unknown[]) {
          node.children.push(...nodes);
        },
        attributes,
      };
      return node;
    };
    vi.stubGlobal("document", { createElement: made });
    try {
      const box = makeCueBox("Starting chord", "V7") as unknown as ReturnType<typeof made>;
      expect(box.className).toBe("cue");
      expect(box.tabIndex).toBe(0);
      expect(box.attributes["aria-label"]).toBe("Starting chord V7");
      expect(box.children.map((child) => [(child as ReturnType<typeof made>).className, (child as ReturnType<typeof made>).textContent])).toEqual([
        ["cue-name", "Starting chord"],
        ["cue-numeral", "V7"],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("the player's Use my range and Advanced", () => {
  it.each([
    ["en", "Set your range first", "Advanced", "Strudel code"],
    ["it", "Imposta prima la tua estensione", "Avanzate", "Codice Strudel"],
  ])("say %s: %j, %j, %j", (lang, hint, advanced, strudel) => {
    expect(string(lang, "useRangeHint")).toBe(hint);
    expect(string(lang, "advanced")).toBe(advanced);
    expect(string(lang, "strudelCode")).toBe(strudel);
    expect(string(lang, "noSavedRange")).toBeUndefined();
    expect(string(lang, "showStrudelCode")).toBeUndefined();
  });

  it("turns the button off and shows the hint, a link to My range, while no range is saved", () => {
    const page = read("layouts/page.html");
    expect(page).toContain('data-use-range aria-describedby="use-range-hint"');
    expect(page).toMatch(/id="use-range-hint" data-use-range-hint hidden><a href="[^\n]*my-range\/[^\n]*i18n "useRangeHint"/);
    const script = read("assets/js/player.ts");
    expect(script).toContain("useRangeButton.disabled = !saved;");
    expect(script).toContain("useRangeHint.hidden = saved;");
    expect(script).toContain('if (saved) useRangeButton.removeAttribute("aria-describedby");');
    expect(script).toContain('else useRangeButton.setAttribute("aria-describedby", useRangeHint.id);');
    expect(script).toContain("event.key === SAVED_RANGE_KEY");
  });

  it("puts the Strudel code in the last fold, named Advanced", () => {
    const page = read("layouts/page.html");
    expect(page).toMatch(/<details class="fold" data-advanced>\s*<summary>\{\{ i18n "advanced" \}\}<\/summary>[\s\S]*data-code[\s\S]*<\/details>\s*\{\{ with \$exercise \}\}/);
  });
});

describe("the Exercise editor's rows", () => {
  it.each([
    ["en", "{name}, degree {degree}, beat {beat}"],
    ["it", "{name}, grado {degree}, battito {beat}"],
  ])("are named in %s as the Note names setting says, with the degree kept: %j", (lang, text) => {
    expect(string(lang, "gridCellNamed")).toBe(text);
  });

  it("follows the setting the preview follows, from the preview's own start note, and draws the rows again when that changes", () => {
    const editor = read("assets/js/editor.ts");
    expect(editor).toContain('const mode = startLabelMode(t("defaultNoteLabels"));');
    expect(editor).toContain('if (mode !== "degrees") redraw();');
    expect(editor).toContain("stepName(step, tonic.root, tonic.scale, mode)");
    expect(editor).toMatch(/label\.append\(el\("b", "ed-row-name", name\), el\("span", "ed-row-degree", rowLabel\(step\)\)\)/);
    expect(editor).toContain('t("gridCellNamed", { name,');
    const preview = read("assets/js/editor-preview.ts");
    expect(preview).toContain("export function createPreview(page: HTMLElement, onTonic?: () => void): Preview");
    expect(preview.match(/tonicChanged\(\);/g)).toHaveLength(3);
  });
});

describe("the Studio", () => {
  const page = read("layouts/studio.html");
  const script = read("assets/js/studio-page.ts");

  it("has the one Upload button in the empty Tracks card, moved to the top of the page once there is a track", () => {
    expect(page).toMatch(/<p class="controls" data-upload-slot>\s*<button type="button" data-upload>/);
    expect(page).toMatch(/data-empty" "key" "studioEmpty"[^\n]*\n\s*<p class="controls" data-upload-empty hidden><\/p>\s*<\/section>/);
    expect(page.match(/<button[^>]*data-upload>/g)).toHaveLength(1);
    expect(script).toContain("const home = none ? uploadEmpty : uploadSlot;");
    expect(script).toContain("if (focused) upload.focus();");
    expect(script).toMatch(/function drawList\(\): void \{\s*empty\.hidden = tracks\.length > 0;\s*placeUpload\(\);/);
  });

  it("hides the Storage card until there is a track, or a take kept after its track", () => {
    expect(page).toMatch(/<section class="studio-card" aria-labelledby="studio-storage-title" data-storage hidden>/);
    expect(script).toContain("storage.hidden = tracks.length === 0 && takes.length === 0;");
  });
});

describe("the Plan page's card button", () => {
  it.each([
    ["en", "Start this plan", "Start this plan: {plan}"],
    ["it", "Inizia questo allenamento", "Inizia questo allenamento: {plan}"],
  ])("says %s: %j, and its accessible name starts with the visible text", (lang, text, label) => {
    expect(string(lang, "planChoose")).toBe(text);
    expect(string(lang, "planChooseLabel")).toBe(label);
    expect(label.startsWith(text)).toBe(true);
  });
});

describe("the gallery's error state", () => {
  it("hides the list heading when the first page cannot be loaded, and shows it again with the list", () => {
    const script = read("assets/js/gallery.ts");
    expect(script).toMatch(/retry\.hidden = !first \|\| result\.kind === "off";\s*\/\/[^\n]*\n\s*heading\.hidden = first;\s*return;\s*\}\s*heading\.hidden = false;\s*if \(document\.activeElement === retry\) heading\.focus\(\);/);
    expect(read("layouts/gallery.html")).toMatch(/<h2 id="gallery-newest" tabindex="-1" data-gallery-heading>/);
  });
});

describe("the Library's intro", () => {
  const page = read("layouts/library.html");

  it("has no eyebrow over its title, and no string left for it", () => {
    expect(page).not.toContain("kicker");
    for (const lang of ["en", "it"]) expect(string(lang, "heroKicker")).toBeUndefined();
  });

  it("has one main button, My range, among its links", () => {
    expect(page.match(/band-link-main/g)).toHaveLength(1);
    expect(page).toMatch(/class="band-link band-link-main" href="[^\n]*my-range\/[^\n]*i18n "myRange"/);
    expect(read("assets/css/main.css")).toMatch(/\.band-link-main \{ border-color: transparent; background: var\(--accent\); color: var\(--accent-ink\);/);
  });
});

describe("the Settings page's made-by mark", () => {
  it("is shown only where the sidebar, which has the same mark, is not: below 900px", () => {
    expect(read("layouts/settings.html")).toContain('<div class="pref-credit pref-credit-narrow">{{ partial "made-by.html" . }}</div>');
    expect(read("assets/css/main.css")).toContain("@media (min-width: 900px) { .pref-credit-narrow { display: none; } }");
    expect(read("layouts/_partials/nav.html")).toContain('{{ partial "made-by.html" . }}');
  });
});
