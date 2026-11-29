import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkContrast, contrastRatio, oklabDistance } from "../contrast.js";
import { run } from "../vex.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");

const LIGHT: Record<string, string> = {
  desk: "#e9e2d3",
  paper: "#faf6ee",
  card: "#ffffff",
  ink: "#2a1f1a",
  ink2: "#6b5d52",
  rule: "#ddd3c2",
  site: "#8c2f39",
  "site-ink": "#faf6ee",
  band: "#2b2320",
  "band-ink": "#f3ece2",
  "band-ink2": "#d4c8b8",
  "band-accent": "#f0a3a8",
};

const DARK: Record<string, string> = {
  desk: "#1a1512",
  paper: "#241d19",
  card: "#2e2520",
  ink: "#f1e9de",
  ink2: "#b9ab9c",
  rule: "#3c322b",
  site: "#f0a3a8",
  "site-ink": "#241d19",
  band: "#120e0c",
  "band-ink": "#f3ece2",
  "band-ink2": "#d4c8b8",
  "band-accent": "#f0a3a8",
};

const ACCENTS: Record<string, string> = { range: "#2f5fa8", "warm-up": "#a14a0c" };
const DARK_ACCENTS: Record<string, string> = { range: "#5d90dd", "warm-up": "#d27742" };

function themeYaml(light: Record<string, string>, dark: Record<string, string>, darkAccents = DARK_ACCENTS): string {
  const set = (tokens: Record<string, string>, accents?: Record<string, string>) =>
    [
      ...Object.entries(tokens).map(([k, v]) => `      ${k}: "${v}"`),
      ...(accents ? ["      accents:", ...Object.entries(accents).map(([k, v]) => `        ${k}: "${v}"`)] : []),
    ].join("\n");
  return `default: sample\nthemes:\n  - id: sample\n    name: Sample\n    light:\n${set(light)}\n    dark:\n${set(dark, darkAccents)}\n`;
}

/** A scratch repository root with two categories and the given themes.yaml. */
function scratch(name: string, themes: string): string {
  const root = path.join(here, ".tmp-scratch", name);
  rmSync(root, { recursive: true, force: true });
  for (const [id, accent] of Object.entries(ACCENTS)) {
    mkdirSync(path.join(root, "exercises", id), { recursive: true });
    writeFileSync(path.join(root, "exercises", id, "category.yaml"), `name: ${id}\naccent: "${accent}"\n`);
  }
  mkdirSync(path.join(root, "site/data"), { recursive: true });
  writeFileSync(path.join(root, "site/data/themes.yaml"), themes);
  return root;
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

  it("measures OKLab distance times 100", () => {
    expect(oklabDistance("#336699", "#336699")).toBe(0);
    expect(oklabDistance("#000000", "#ffffff")).toBeCloseTo(100, 0);
  });
});

describe("checkContrast", () => {
  it("passes a palette that keeps every pair", () => {
    const root = scratch("pass", themeYaml(LIGHT, DARK));
    const { findings, minimums } = checkContrast(root);
    expect(findings).toEqual([]);
    expect(minimums.map((m) => `${m.theme} ${m.mode} ${m.kind}`)).toEqual([
      "sample light text",
      "sample light chrome",
      "sample dark text",
      "sample dark chrome",
    ]);
  });

  it("flags a text pair under 4.5:1 at the token's line and column", () => {
    const text = themeYaml({ ...LIGHT, ink2: "#857a6f" }, DARK);
    const findings = checkContrast(scratch("text", text)).findings;
    const line = text.split("\n").findIndex((l) => l.includes('ink2: "#857a6f"')) + 1;
    expect(findings.map((f) => `${f.file}:${f.line}:${f.column}`)).toEqual(Array(3).fill(`site/data/themes.yaml:${line}:13`));
    expect(findings.map((f) => f.message)).toEqual([
      expect.stringContaining("sample light: ink2 #857a6f on desk #e9e2d3 is 3.25:1, text needs 4.5:1"),
      expect.stringContaining("on paper"),
      expect.stringContaining("on card"),
    ]);
    expect(findings.every((f) => f.severity === "error")).toBe(true);
  });

  it("flags a chrome pair under 3:1: the focus ring on the sheet, not on the desk", () => {
    const text = themeYaml({ ...LIGHT, site: "#c9a3a8" }, DARK);
    const findings = checkContrast(scratch("chrome", text)).findings;
    const chrome = findings.filter((f) => f.message.includes("UI boundaries"));
    expect(chrome.map((f) => f.message)).toEqual([
      expect.stringContaining("sample light: site #c9a3a8 on paper #faf6ee is 2.10:1, UI boundaries need 3:1 (focus ring on the sheet)"),
      expect.stringContaining("sample light: site #c9a3a8 on card #ffffff is 2.26:1, UI boundaries need 3:1 (focus ring around a box)"),
    ]);
    expect(findings.some((f) => f.message.includes("on desk"))).toBe(false);
  });

  it("holds the progress ticks to come to 3:1 as an ink2 outline on the paper", () => {
    const text = themeYaml({ ...LIGHT, ink2: "#a39a90" }, DARK);
    const chrome = checkContrast(scratch("ticks", text)).findings.filter((f) => f.message.includes("UI boundaries"));
    expect(chrome.map((f) => f.message)).toEqual([expect.stringContaining("ink2 #a39a90 on paper #faf6ee is 2.57:1")]);
  });

  it("flags an accent too close to the site colour, at the override when there is one", () => {
    const text = themeYaml(LIGHT, DARK, { ...DARK_ACCENTS, range: "#f0a8ad" });
    const findings = checkContrast(scratch("close", text)).findings;
    const near = findings.filter((f) => f.message.includes("too close"));
    expect(near).toHaveLength(1);
    expect(near[0]?.message).toContain("sample dark: accent range #f0a8ad is too close to site #f0a3a8");
    expect(near[0]?.line).toBe(text.split("\n").findIndex((l) => l.includes('range: "#f0a8ad"')) + 1);
  });

  it("checks a category with no override from its category.yaml, pointing at the mode", () => {
    const text = themeYaml({ ...LIGHT, site: "#2f60a8" }, DARK);
    const near = checkContrast(scratch("base", text)).findings.filter((f) => f.message.includes("too close"));
    expect(near.map((f) => f.message)).toEqual([expect.stringContaining("sample light: accent range #2f5fa8")]);
    expect(near[0]?.line).toBe(text.split("\n").findIndex((l) => l.includes("light:")) + 1);
  });
});

describe("vex contrast", () => {
  it("prints annotations with --format github and exits 1", () => {
    const root = scratch("cli", themeYaml({ ...LIGHT, ink2: "#857a6f" }, DARK));
    const result = vex(root, ["contrast", "--format", "github"]);
    expect(result.code).toBe(1);
    expect(result.lines[0]).toMatch(/^::error file=site\/data\/themes\.yaml,line=\d+,col=\d+::sample light: ink2 /);
    expect(result.stderr).toContain("3 contrast problems");
  });

  it("exits 0 on a clean palette and prints the lowest ratios", () => {
    const result = vex(scratch("clean", themeYaml(LIGHT, DARK)), ["contrast"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toContain("sample light: lowest text");
  });

  it("passes on the real themes", () => {
    const result = vex(repo, ["contrast"]);
    expect(result.lines).toEqual([]);
    expect(result.code).toBe(0);
  });
});
