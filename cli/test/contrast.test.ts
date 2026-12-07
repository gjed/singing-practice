import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkContrast, contrastRatio } from "../contrast.js";
import { run } from "../vex.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");

type Tokens = Record<string, string>;

const NEUTRALS: Record<"light" | "dark", Tokens> = {
  light: { ground: "#f2f3f6", surface: "#ffffff", "surface-2": "#f6f7f9", ink: "#1e212a", ink2: "#595d68", line: "#dfe1e5", "line-strong": "#c9ccd3" },
  dark: { ground: "#101115", surface: "#1a1c20", "surface-2": "#25272b", ink: "#edeef2", ink2: "#abaeb6", line: "#313338", "line-strong": "#3d4046" },
};

const CATEGORIES: Record<string, Record<"light" | "dark", Tokens>> = {
  range: {
    light: { strip: "#83adea", tint: "#e8f3ff", stroke: "#3f69a7" },
    dark: { strip: "#81a6dd", tint: "#232e3f", stroke: "#9ac0f8" },
  },
  "warm-up": {
    light: { strip: "#d2a061", tint: "#fdf0e0", stroke: "#8f5d04" },
    dark: { strip: "#c89b64", tint: "#392b1a", stroke: "#e2b57c" },
  },
};

const ACCENTS: Record<string, Record<"light" | "dark", Tokens>> = {
  tangerine: {
    light: { accent: "#ec9d53", "accent-ink": "#1e212a", "accent-tint": "#ffecde", "accent-strong": "#995600" },
    dark: { accent: "#eea563", "accent-ink": "#1e212a", "accent-tint": "#3f2c1b", "accent-strong": "#f5b57c" },
  },
  rose: {
    light: { accent: "#ef91a7", "accent-ink": "#1e212a", "accent-tint": "#ffe9ed", "accent-strong": "#9e4960" },
    dark: { accent: "#f19aae", "accent-ink": "#1e212a", "accent-tint": "#42282e", "accent-strong": "#f8abbc" },
  },
};

interface Parts {
  neutrals?: Record<"light" | "dark", Tokens>;
  categories?: Record<string, Record<"light" | "dark", Tokens>>;
  accents?: Record<string, Record<"light" | "dark", Tokens>>;
}

const lines = (tokens: Tokens, indent: string) => Object.entries(tokens).map(([k, v]) => `${indent}${k}: "${v}"`);

function themesYaml({ neutrals = NEUTRALS, categories = CATEGORIES, accents = ACCENTS }: Parts = {}): string {
  const modes = (sets: Record<"light" | "dark", Tokens>, indent: string) =>
    (["light", "dark"] as const).flatMap((mode) => [`${indent}${mode}:`, ...lines(sets[mode], `${indent}  `)]);
  return [
    "default: tangerine",
    "neutrals:",
    ...modes(neutrals, "  "),
    "categories:",
    ...Object.entries(categories).flatMap(([id, sets]) => [`  ${id}:`, ...modes(sets, "    ")]),
    "palettes:",
    ...Object.entries(accents).flatMap(([id, sets]) => [`  - id: ${id}`, `    name: ${id}`, ...modes(sets, "    ")]),
    "",
  ].join("\n");
}

/** A scratch repository root with two category folders and the given themes.yaml. */
function scratch(name: string, themes: string, folders = Object.keys(CATEGORIES)): string {
  const root = path.join(here, ".tmp-scratch", name);
  rmSync(root, { recursive: true, force: true });
  for (const id of folders) {
    mkdirSync(path.join(root, "exercises", id), { recursive: true });
    writeFileSync(path.join(root, "exercises", id, "category.yaml"), `name: ${id}\n`);
  }
  mkdirSync(path.join(root, "site/data"), { recursive: true });
  writeFileSync(path.join(root, "site/data/themes.yaml"), themes);
  return root;
}

/** The 1-based line and column of the value `needle` appears as, the nth time (default the first). */
function at(text: string, needle: string, nth = 1): string {
  const found = text
    .split("\n")
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => l.includes(needle))[nth - 1];
  if (!found) throw new Error(`no ${needle}`);
  return `site/data/themes.yaml:${found.i + 1}:${found.l.indexOf(needle.slice(needle.indexOf('"'))) + 1}`;
}

function vex(root: string, argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, { root, cwd: root, stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, lines: stdout.split("\n").filter(Boolean), stderr };
}

describe("colour maths", () => {
  it("matches the WCAG reference ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});

describe("checkContrast", () => {
  it("passes palettes that keep every pair, and reports the lowest ratios", () => {
    const { findings, minimums } = checkContrast(scratch("pass", themesYaml()));
    expect(findings).toEqual([]);
    expect(minimums.map((m) => `${m.theme} ${m.mode} ${m.kind}`)).toEqual([
      "neutrals light text",
      "neutrals dark text",
      "categories light chrome",
      "categories dark chrome",
      "tangerine light text",
      "tangerine dark text",
      "rose light text",
      "rose dark text",
    ]);
    expect(minimums.find((m) => m.theme === "tangerine" && m.mode === "light")?.pair).toBe("accent-strong on accent-tint");
  });

  it("flags ink2 under 4.5:1 once per pair, at the token's line and column", () => {
    const text = themesYaml({ neutrals: { ...NEUTRALS, light: { ...NEUTRALS.light, ink2: "#8a8d96" } } });
    const findings = checkContrast(scratch("ink2", text)).findings;
    expect(findings.map((f) => `${f.file}:${f.line}:${f.column}`)).toEqual(Array(6).fill(at(text, 'ink2: "#8a8d96"')));
    expect(findings.map((f) => f.message.slice(0, f.message.indexOf(" is ")))).toEqual([
      "neutrals light: ink2 #8a8d96 on ground #f2f3f6",
      "neutrals light: ink2 #8a8d96 on surface #ffffff",
      "neutrals light: ink2 #8a8d96 on surface-2 #f6f7f9",
      "neutrals light: ink2 #8a8d96 on line #dfe1e5",
      "tangerine light: ink2 #8a8d96 on accent-tint #ffecde",
      "rose light: ink2 #8a8d96 on accent-tint #ffe9ed",
    ]);
    expect(findings[0]?.message).toContain("is 2.99:1, text needs 4.5:1");
    expect(findings.every((f) => f.severity === "error")).toBe(true);
  });

  it("holds ink2 to 4.5:1 on the line, the track of a segmented control that the selected segment's border stands out on", () => {
    const text = themesYaml({ neutrals: { ...NEUTRALS, light: { ...NEUTRALS.light, line: "#9a9ea8" } } });
    const messages = checkContrast(scratch("line", text)).findings.map((f) => f.message);
    expect(messages).toEqual([expect.stringContaining("neutrals light: ink2 #595d68 on line #9a9ea8 is 2.")]);
    expect(messages[0]).toContain("(ink2 text and borders on the track of a segmented control)");
  });

  it("never allows white text on an accent fill", () => {
    const text = themesYaml({ accents: { tangerine: { ...ACCENTS.tangerine!, light: { ...ACCENTS.tangerine!.light, "accent-ink": "#ffffff" } } } });
    const findings = checkContrast(scratch("white", text)).findings;
    expect(findings.map((f) => f.message)).toEqual([
      "tangerine light: accent-ink #ffffff must be the dark ink #1e212a, text on an accent fill is never white",
      expect.stringContaining("tangerine light: accent-ink #ffffff on accent #ec9d53 is 2.21"),
    ]);
    expect(findings[1]?.message).toContain("text needs 4.5:1 (text on an accent fill)");
    for (const f of findings) expect(`${f.file}:${f.line}:${f.column}`).toBe(at(text, 'accent-ink: "#ffffff"'));
  });

  it("rejects white text on a dark accent fill, where it would pass the ratio", () => {
    const dark = { ...ACCENTS.tangerine!, dark: { ...ACCENTS.tangerine!.dark, accent: "#2f5fa8", "accent-ink": "#ffffff" } };
    const text = themesYaml({ accents: { tangerine: dark } });
    expect(contrastRatio("#ffffff", "#2f5fa8")).toBeGreaterThan(4.5);
    const findings = checkContrast(scratch("white-dark", text)).findings;
    expect(findings.map((f) => f.message)).toEqual([
      "tangerine dark: accent-ink #ffffff must be the dark ink #1e212a, text on an accent fill is never white",
    ]);
    expect(`${findings[0]?.file}:${findings[0]?.line}:${findings[0]?.column}`).toBe(at(text, 'accent-ink: "#ffffff"'));
  });

  it("holds accent-strong to 4.5:1 on the ground, the surfaces and the tint, in its own palette only", () => {
    const text = themesYaml({ accents: { ...ACCENTS, rose: { ...ACCENTS.rose!, light: { ...ACCENTS.rose!.light, "accent-strong": "#d27a92" } } } });
    const findings = checkContrast(scratch("strong", text)).findings;
    expect(findings.map((f) => f.message.slice(0, f.message.indexOf(" is ")))).toEqual([
      "rose light: accent-strong #d27a92 on ground #f2f3f6",
      "rose light: accent-strong #d27a92 on surface #ffffff",
      "rose light: accent-strong #d27a92 on surface-2 #f6f7f9",
      "rose light: accent-strong #d27a92 on accent-tint #ffe9ed",
    ]);
  });

  it("holds ink to 4.5:1 on the accent tint", () => {
    const text = themesYaml({ accents: { ...ACCENTS, tangerine: { ...ACCENTS.tangerine!, dark: { ...ACCENTS.tangerine!.dark, "accent-tint": "#c0c0c0" } } } });
    const messages = checkContrast(scratch("tint", text)).findings.map((f) => f.message);
    expect(messages.some((m) => m.startsWith("tangerine dark: ink #edeef2 on accent-tint #c0c0c0"))).toBe(true);
  });

  it("holds a category stroke to 3:1 on its tint, naming the category", () => {
    const text = themesYaml({ categories: { ...CATEGORIES, range: { ...CATEGORIES.range!, light: { ...CATEGORIES.range!.light, stroke: "#9cb8e0" } } } });
    const findings = checkContrast(scratch("stroke", text)).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("category range light: stroke #9cb8e0 on tint #e8f3ff is 1.8");
    expect(findings[0]?.message).toContain("UI boundaries need 3:1");
    expect(`${findings[0]?.file}:${findings[0]?.line}:${findings[0]?.column}`).toBe(at(text, 'stroke: "#9cb8e0"'));
  });

  it("flags a token that is not a #rrggbb colour", () => {
    const text = themesYaml({ neutrals: { ...NEUTRALS, dark: { ...NEUTRALS.dark, ink: "white" } } });
    const findings = checkContrast(scratch("hex", text)).findings;
    expect(findings.map((f) => f.message)).toContain("neutrals dark: token ink must be a #rrggbb colour");
    expect(`${findings[0]?.file}:${findings[0]?.line}:${findings[0]?.column}`).toBe(at(text, 'ink: "white"'));
  });

  it("flags a category folder with no colours and colours for a folder that does not exist", () => {
    const text = themesYaml();
    const missing = checkContrast(scratch("missing", text, ["range", "warm-up", "agility"])).findings;
    expect(missing.map((f) => f.message)).toEqual(["category agility has no colours under categories:"]);
    expect(missing[0]?.line).toBe(text.split("\n").findIndex((l) => l === "categories:") + 1);
    const extra = checkContrast(scratch("extra", text, ["range"])).findings;
    expect(extra.map((f) => f.message)).toEqual(["categories: warm-up is not a category folder under exercises/"]);
    expect(extra[0]?.line).toBe(text.split("\n").findIndex((l) => l === "  warm-up:") + 1);
  });

  it("asks for the three sections", () => {
    expect(checkContrast(scratch("empty", "default: tangerine\n")).findings.map((f) => f.message)).toEqual([
      "themes.yaml needs `neutrals:`, `categories:` and a `palettes:` list",
    ]);
  });
});

describe("vex contrast", () => {
  it("prints annotations with --format github and exits 1", () => {
    const root = scratch("cli", themesYaml({ neutrals: { ...NEUTRALS, light: { ...NEUTRALS.light, ink2: "#8a8d96" } } }));
    const result = vex(root, ["contrast", "--format", "github"]);
    expect(result.code).toBe(1);
    expect(result.lines[0]).toMatch(/^::error file=site\/data\/themes\.yaml,line=\d+,col=\d+::neutrals light: ink2 /);
    expect(result.stderr).toContain("6 contrast problems");
  });

  it("exits 0 on clean palettes and prints the lowest ratios", () => {
    const result = vex(scratch("clean", themesYaml()), ["contrast"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("tangerine light: lowest text");
    expect(result.stderr).toContain("categories dark: lowest chrome");
  });

  it("passes on the real palettes", () => {
    const result = vex(repo, ["contrast"]);
    expect(result.lines).toEqual([]);
    expect(result.code).toBe(0);
  });
});
