import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import type { Node, YAMLMap } from "yaml";
import { yamlPosition } from "./lint.js";
import type { Finding } from "./lint.js";

/** The text size WCAG 2.x asks 4.5:1 for, and the 3:1 it asks of UI boundaries and graphical objects. */
export const TEXT_MIN = 4.5;
export const CHROME_MIN = 3;

/** The text on an accent fill in every palette and mode. White passes the ratio on a dark fill, but is never allowed. */
export const ACCENT_INK = "#1e212a";

export type Kind = "text" | "chrome";

/**
 * Where a pair's two tokens come from. The neutrals and the category colours are the same in every palette, so
 * `neutrals` and `category` pairs are checked once per mode. A `palette` pair is checked in every palette, and may
 * name a neutral beside an accent token, such as accent-strong on surface.
 */
export type Scope = "neutrals" | "palette" | "category";

/** A foreground and a background token. */
export interface Pair {
  scope: Scope;
  fg: string;
  bg: string;
  kind: Kind;
  /** What the foreground is on the background in the redesign. */
  use: string;
}

export const NEUTRAL_TOKENS = ["ground", "surface", "surface-2", "ink", "ink2", "line", "line-strong"] as const;
export const ACCENT_TOKENS = ["accent", "accent-ink", "accent-tint", "accent-strong"] as const;
export const CATEGORY_TOKENS = ["strip", "tint", "stroke"] as const;

const SURFACES = ["ground", "surface", "surface-2"];

/**
 * THE pair list: every foreground and background combination the redesign draws, so adding a palette needs no
 * change here.
 *
 * - ink and ink2 are the text of the page, on the ground, a card (surface) and a panel inside a card (surface-2).
 * - Text on an accent fill is always accent-ink, the dark ink, never white: a button, an active tab, a chip. The
 *   ratio alone would let white through on a dark fill, so checkContrast also requires accent-ink to be ACCENT_INK.
 * - accent-strong draws rings, lines, outlines and links, and a link is text, so it reaches 4.5:1 on the ground,
 *   the surface, surface-2 and the accent-tint band it can sit on. ink is the text on that band.
 * - A category's stroke is the line drawn on its tint (a thumbnail), a graphical object that needs 3:1.
 * - `line` is the track of a segmented control (the tabs, the period switch), so ink and ink2 are text on it. The
 *   selected segment is told from the others by an ink2 border on that track, and a field, a chart bar and a day ring
 *   are found by an ink2 border on the ground, a card or a panel: the 4.5:1 of ink2 as text on those four covers the
 *   3:1 that WCAG 1.4.11 asks of a boundary.
 * - ink2 is also the secondary text on the accent-tint of a selected chip.
 *
 * Not checked: line and line-strong draw dividers and the border of an outlined button beside a label, which WCAG
 * does not hold to a ratio; the accent fill and the category strip, which are decoration beside text that says the
 * same thing (a button label, a segment's exercise name).
 */
export const PAIRS: Pair[] = [
  ...["ink", "ink2"].flatMap((fg) =>
    SURFACES.map((bg): Pair => ({ scope: "neutrals", fg, bg, kind: "text", use: `${fg} text on ${bg}` })),
  ),
  ...["ink", "ink2"].map((fg): Pair => ({ scope: "neutrals", fg, bg: "line", kind: "text", use: `${fg} text and borders on the track of a segmented control` })),
  { scope: "palette", fg: "accent-ink", bg: "accent", kind: "text", use: "text on an accent fill" },
  { scope: "palette", fg: "ink2", bg: "accent-tint", kind: "text", use: "secondary text on a selection" },
  ...[...SURFACES, "accent-tint"].map(
    (bg): Pair => ({ scope: "palette", fg: "accent-strong", bg, kind: "text", use: `links and outlines on ${bg}` }),
  ),
  { scope: "palette", fg: "ink", bg: "accent-tint", kind: "text", use: "text on a band or a selection" },
  { scope: "category", fg: "stroke", bg: "tint", kind: "chrome", use: "the line of a thumbnail" },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
const MODES = ["light", "dark"] as const;

type Rgb = [number, number, number];

const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** WCAG 2.x relative luminance. */
function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export interface Minimum {
  /** A palette id, `neutrals` or `categories`. */
  theme: string;
  mode: string;
  kind: Kind;
  ratio: number;
  pair: string;
}

export interface ContrastResult {
  findings: Finding[];
  /** The lowest ratio per palette (or neutrals, or categories), mode and kind. */
  minimums: Minimum[];
}

const FILE = "site/data/themes.yaml";

type Report = (node: Node | null | undefined, message: string) => void;
type Colour = { hex: string; node: Node | undefined };
type Tokens = Map<string, Colour>;

function categoryFolders(root: string): string[] {
  const dir = path.join(root, "exercises");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(path.join(dir, e.name, "category.yaml")))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));
}

/** Reads each named token of a mode's set as a #rrggbb colour, reporting the missing and the malformed ones. */
function readTokens(set: unknown, names: readonly string[], label: string, at: Node | null | undefined, report: Report): Tokens {
  const tokens: Tokens = new Map();
  if (!isMap(set)) {
    report(at, `${label} has no token set`);
    return tokens;
  }
  for (const name of names) {
    const node = set.get(name, true);
    const value = isScalar(node) ? node.value : undefined;
    if (typeof value === "string" && HEX.test(value)) tokens.set(name, { hex: value, node });
    else report(isScalar(node) ? node : set, `${label}: token ${name} must be a #rrggbb colour`);
  }
  return tokens;
}

/** Checks the pairs of one scope against one token set, recording findings and the lowest ratio per kind. */
function checkPairs(
  scope: Scope,
  tokens: Tokens,
  label: string,
  where: { theme: string; mode: string },
  report: Report,
  minimums: Minimum[],
): void {
  const worst: Partial<Record<Kind, Minimum>> = {};
  for (const pair of PAIRS.filter((p) => p.scope === scope)) {
    const fg = tokens.get(pair.fg);
    const bg = tokens.get(pair.bg);
    if (fg === undefined || bg === undefined) continue;
    const ratio = contrastRatio(fg.hex, bg.hex);
    const current = worst[pair.kind];
    if (current === undefined || ratio < current.ratio) {
      worst[pair.kind] = { ...where, kind: pair.kind, ratio, pair: `${scope === "category" ? `${label}: ` : ""}${pair.fg} on ${pair.bg}` };
    }
    const required = pair.kind === "text" ? TEXT_MIN : CHROME_MIN;
    if (ratio >= required) continue;
    report(
      fg.node,
      `${label}: ${pair.fg} ${fg.hex} on ${pair.bg} ${bg.hex} is ${ratio.toFixed(2)}:1, ${pair.kind === "text" ? "text needs" : "UI boundaries need"} ${required}:1 (${pair.use})`,
    );
  }
  for (const kind of ["text", "chrome"] as const) {
    const minimum = worst[kind];
    if (minimum !== undefined) minimums.push(minimum);
  }
}

/** Checks the neutrals, the category colours and every palette in site/data/themes.yaml, in both modes, against the PAIRS table. */
export function checkContrast(root: string): ContrastResult {
  const findings: Finding[] = [];
  const minimums: Minimum[] = [];
  const text = existsSync(path.join(root, FILE)) ? readFileSync(path.join(root, FILE), "utf8") : undefined;
  if (text === undefined) {
    return { findings: [{ file: FILE, line: 1, column: 1, severity: "error", message: "missing themes.yaml" }], minimums };
  }
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  const report: Report = (node, message) => {
    const { line, column } = yamlPosition(lc, node);
    findings.push({ file: FILE, line, column, severity: "error", message });
  };
  for (const error of doc.errors) {
    const { line, col } = lc.linePos(error.pos[0]);
    findings.push({ file: FILE, line, column: col, severity: "error", message: error.message.split("\n")[0] ?? "invalid YAML" });
  }
  const top = isMap(doc.contents) ? doc.contents : undefined;
  const neutrals = top?.get("neutrals", true);
  const categories = top?.get("categories", true);
  const palettes = top?.get("palettes", true);
  if (top === undefined || !isMap(neutrals) || !isMap(categories) || !isSeq(palettes)) {
    if (doc.errors.length === 0) report(doc.contents as Node | null, "themes.yaml needs `neutrals:`, `categories:` and a `palettes:` list");
    return { findings, minimums };
  }

  const folders = categoryFolders(root);
  if (existsSync(path.join(root, "exercises"))) {
    for (const id of folders) {
      if (!categories.has(id)) report(top.items.find((p) => isScalar(p.key) && p.key.value === "categories")?.key as Node, `category ${id} has no colours under categories:`);
    }
    for (const pair of categories.items) {
      const id = isScalar(pair.key) ? String(pair.key.value) : "";
      if (!folders.includes(id)) report(pair.key as Node, `categories: ${id} is not a category folder under exercises/`);
    }
  }

  const modeKey = (map: YAMLMap, mode: string): Node =>
    (map.items.find((p) => isScalar(p.key) && p.key.value === mode)?.key ?? map) as Node;

  for (const mode of MODES) {
    const set = readTokens(neutrals.get(mode, true), NEUTRAL_TOKENS, `neutrals ${mode}`, modeKey(neutrals, mode), report);
    checkPairs("neutrals", set, `neutrals ${mode}`, { theme: "neutrals", mode }, report, minimums);
  }
  for (const mode of MODES) {
    const worst: Minimum[] = [];
    for (const pair of categories.items) {
      const id = isScalar(pair.key) ? String(pair.key.value) : "?";
      if (!isMap(pair.value)) {
        report(pair.key as Node, `category ${id} needs a light and a dark token set`);
        continue;
      }
      const set = readTokens(pair.value.get(mode, true), CATEGORY_TOKENS, `category ${id} ${mode}`, modeKey(pair.value, mode), report);
      checkPairs("category", set, `category ${id} ${mode}`, { theme: "categories", mode }, report, worst);
    }
    for (const kind of ["text", "chrome"] as const) {
      const lowest = worst.filter((m) => m.kind === kind).sort((a, b) => a.ratio - b.ratio)[0];
      if (lowest !== undefined) minimums.push(lowest);
    }
  }
  for (const paletteNode of palettes.items) {
    if (!isMap(paletteNode)) continue;
    const id = String(paletteNode.get("id") ?? "?");
    for (const mode of MODES) {
      const label = `${id} ${mode}`;
      const accents = readTokens(paletteNode.get(mode, true), ACCENT_TOKENS, label, modeKey(paletteNode, mode), report);
      const base = readTokens(neutrals.get(mode, true), NEUTRAL_TOKENS, `neutrals ${mode}`, modeKey(neutrals, mode), () => {});
      const ink = accents.get("accent-ink");
      if (ink !== undefined && ink.hex.toLowerCase() !== ACCENT_INK) {
        report(ink.node, `${label}: accent-ink ${ink.hex} must be the dark ink ${ACCENT_INK}, text on an accent fill is never white`);
      }
      checkPairs("palette", new Map([...base, ...accents]), label, { theme: id, mode }, report, minimums);
    }
  }
  return { findings, minimums };
}
