import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isMap, isScalar, isSeq, LineCounter, parseDocument } from "yaml";
import type { Node, YAMLMap } from "yaml";
import { yamlPosition } from "./lint.js";
import type { Finding } from "./lint.js";

/** The text size WCAG 2.x asks 4.5:1 for, and the 3:1 it asks of UI boundaries and focus indicators. */
export const TEXT_MIN = 4.5;
export const CHROME_MIN = 3;

/**
 * How far a category accent must sit from the theme's site colour, as the Euclidean distance in OKLab times 100.
 * OKLab is perceptually uniform: about 2 is the smallest difference a person notices side by side, and two colours
 * under about 8 still read as one hue family at small sizes. A tile whose accent is nearer than this to the link and
 * focus colour no longer tells the category from the theme.
 */
export const ACCENT_MIN_DISTANCE = 8;

export type Kind = "text" | "chrome";

/** A foreground and a background token. `accent` stands for each category accent in turn. */
export interface Pair {
  fg: string;
  bg: string;
  kind: Kind;
  /** Where main.css puts the foreground on the background. */
  use: string;
}

const TEXT_PAIRS = ["ink", "ink2"].flatMap((fg) =>
  ["desk", "paper", "card"].map((bg): Pair => ({ fg, bg, kind: "text", use: `${fg} text and borders on ${bg}` })),
);

/**
 * THE pair list: every foreground and background combination main.css draws, so adding a theme needs no change here.
 * Derived from the token rules in site/assets/css/main.css:
 *
 * - `body`: ink on desk; the sheet (paper) and the boxes on it (card) carry ink and ink2 text and the 1.5px ink and
 *   ink2 borders, so the ink pairs in the table cover text (4.5:1, which also covers the 3:1 a border needs).
 * - `a`, `.search > span`, `.link-button`: site as text on paper and card.
 * - `:where(a, button, ...):focus-visible`, `.mode input:focus-visible + span`, `.tile:has(...)`, `.search:has(...)`:
 *   a 2px site outline. The controls sit inside `.sheet` (masthead, main and footer), so the ring is drawn on paper
 *   or card, never on the desk; those pairs are in the table at 3:1 and the text rows above them already hold
 *   them to 4.5:1. `.band a:focus-visible` is a band-accent ring on band.
 * - `.tick`: sung ticks are ink fills, ticks to come are an ink2 outline (not `rule`), both on paper.
 * - `::selection`, `.chip[aria-pressed]`, `.facet-chip[aria-pressed]`: site-ink on a site fill. `.chip` (the tile
 *   label), `.controls button` and `.note[aria-current]`: site-ink on an `--accent` fill. `--accent` is also text
 *   and a 2px border on paper and card (`.player-head .label`, `.position`, `[data-status]`).
 * - `.mode input:checked + span`, `.filter-clear:hover`: paper on an ink fill.
 * - `.band`, `.band .kicker`, `.band .lede`, `.band-link`: band-ink, band-accent and band-ink2 on band; the stamp
 *   border and the focus ring are band-accent on band and already need the text ratio.
 *
 * `rule` is not checked: it draws only hairlines and dividers (the staff lines, the settings separators) and the
 * border of a disabled control (WCAG exempts it). Anything that carries meaning, such as a tick still to come or a
 * chip with no matches, is drawn in ink or ink2 at full strength, never faded with `opacity`.
 */
export const PAIRS: Pair[] = [
  ...TEXT_PAIRS,
  { fg: "site", bg: "paper", kind: "text", use: "links on the sheet" },
  { fg: "site", bg: "card", kind: "text", use: "links and the search icon on a box" },
  { fg: "site-ink", bg: "site", kind: "text", use: "pressed chips and ::selection" },
  { fg: "paper", bg: "ink", kind: "text", use: "text on an ink fill (checked mode, hovered clear button)" },
  { fg: "band-ink", bg: "band", kind: "text", use: "masthead text" },
  { fg: "band-ink2", bg: "band", kind: "text", use: "masthead lede" },
  { fg: "band-accent", bg: "band", kind: "text", use: "masthead kicker and stamp" },
  { fg: "accent", bg: "paper", kind: "text", use: "category label and status on the sheet" },
  { fg: "accent", bg: "card", kind: "text", use: "category label on a tile" },
  { fg: "site-ink", bg: "accent", kind: "text", use: "text on a category-accent fill" },
  { fg: "site", bg: "paper", kind: "chrome", use: "focus ring on the sheet" },
  { fg: "site", bg: "card", kind: "chrome", use: "focus ring around a box" },
  { fg: "band-accent", bg: "band", kind: "chrome", use: "focus ring on the masthead band" },
  { fg: "ink2", bg: "paper", kind: "chrome", use: "progress ticks still to come" },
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

function oklab(hex: string): Rgb {
  const [r, g, b] = toRgb(hex).map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The distance between two colours in OKLab, times 100. */
export function oklabDistance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)] as [Rgb, Rgb];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

export interface Minimum {
  theme: string;
  mode: string;
  kind: Kind;
  ratio: number;
  pair: string;
}

export interface ContrastResult {
  findings: Finding[];
  /** The lowest ratio per theme, mode and kind. */
  minimums: Minimum[];
}

const FILE = "site/data/themes.yaml";

function categoryAccents(root: string): Map<string, string> {
  const dir = path.join(root, "exercises");
  const accents = new Map<string, string>();
  if (!existsSync(dir)) return accents;
  for (const entry of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const file = path.join(dir, entry.name, "category.yaml");
    if (!existsSync(file)) continue;
    const accent = parseDocument(readFileSync(file, "utf8")).get("accent");
    if (typeof accent === "string" && HEX.test(accent)) accents.set(entry.name, accent);
  }
  return new Map([...accents].sort(([a], [b]) => a.localeCompare(b)));
}

/** Checks every theme in site/data/themes.yaml, in both modes, against the PAIRS table. */
export function checkContrast(root: string): ContrastResult {
  const findings: Finding[] = [];
  const minimums: Minimum[] = [];
  const text = existsSync(path.join(root, FILE)) ? readFileSync(path.join(root, FILE), "utf8") : undefined;
  if (text === undefined) {
    return { findings: [{ file: FILE, line: 1, column: 1, severity: "error", message: "missing themes.yaml" }], minimums };
  }
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc, prettyErrors: false });
  const report = (node: Node | null | undefined, message: string) => {
    const { line, column } = yamlPosition(lc, node);
    findings.push({ file: FILE, line, column, severity: "error", message });
  };
  for (const error of doc.errors) {
    const { line, col } = lc.linePos(error.pos[0]);
    findings.push({ file: FILE, line, column: col, severity: "error", message: error.message.split("\n")[0] ?? "invalid YAML" });
  }
  const themes = isMap(doc.contents) ? doc.contents.get("themes", true) : undefined;
  if (!isSeq(themes)) {
    if (doc.errors.length === 0) report(doc.contents as Node | null, "themes.yaml needs a `themes:` list");
    return { findings, minimums };
  }

  const categories = categoryAccents(root);
  for (const themeNode of themes.items) {
    if (!isMap(themeNode)) continue;
    const id = String(themeNode.get("id") ?? "?");
    for (const mode of MODES) {
      const setNode = themeNode.get(mode, true);
      if (!isMap(setNode)) {
        report(themeNode, `theme ${id} has no ${mode} token set`);
        continue;
      }
      const modeKey = themeNode.items.find((p) => isScalar(p.key) && p.key.value === mode)?.key as Node;
      checkMode(`${id} ${mode}`, id, mode, setNode, modeKey, categories, report, minimums);
    }
  }
  return { findings, minimums };
}

function checkMode(
  label: string,
  theme: string,
  mode: string,
  set: YAMLMap,
  modeKey: Node,
  categories: Map<string, string>,
  report: (node: Node | null | undefined, message: string) => void,
  minimums: Minimum[],
): void {
  const tokens = new Map<string, { hex: string; node: Node | undefined } | undefined>();
  const token = (name: string): { hex: string; node: Node | undefined } | undefined => {
    if (tokens.has(name)) return tokens.get(name);
    const node = set.get(name, true);
    const value = isScalar(node) ? node.value : undefined;
    const colour = typeof value === "string" && HEX.test(value) ? { hex: value, node } : undefined;
    if (colour === undefined) report(isScalar(node) ? node : set, `${label}: token ${name} must be a #rrggbb colour`);
    tokens.set(name, colour);
    return colour;
  };

  const accentsNode = set.get("accents", true);
  const accents = new Map<string, { hex: string; node: Node | undefined }>();
  for (const [category, hex] of categories) accents.set(category, { hex, node: modeKey });
  if (isMap(accentsNode)) {
    for (const pair of accentsNode.items) {
      const key = isScalar(pair.key) ? String(pair.key.value) : "";
      const value = isScalar(pair.value) ? pair.value.value : undefined;
      if (!categories.has(key)) report(pair.key as Node, `${label}: accents override for unknown category ${key}`);
      else if (typeof value === "string" && HEX.test(value)) accents.set(key, { hex: value, node: pair.value as Node });
      else report(pair.value as Node, `${label}: accent override for ${key} must be a #rrggbb colour`);
    }
  }

  const worst: Partial<Record<Kind, Minimum>> = {};
  const note = (kind: Kind, ratio: number, pair: string) => {
    const current = worst[kind];
    if (current === undefined || ratio < current.ratio) worst[kind] = { theme, mode, kind, ratio, pair };
  };
  const required = (kind: Kind) => (kind === "text" ? TEXT_MIN : CHROME_MIN);

  for (const pair of PAIRS) {
    const fgs = pair.fg === "accent" ? [...accents] : [[pair.fg, token(pair.fg)] as const];
    const bgs = pair.bg === "accent" ? [...accents] : [[pair.bg, token(pair.bg)] as const];
    for (const [fgName, fg] of fgs) {
      for (const [bgName, bg] of bgs) {
        if (fg === undefined || bg === undefined) continue;
        const fgLabel = pair.fg === "accent" ? `accent ${fgName}` : pair.fg;
        const bgLabel = pair.bg === "accent" ? `accent ${bgName}` : pair.bg;
        const ratio = contrastRatio(fg.hex, bg.hex);
        note(pair.kind, ratio, `${fgLabel} on ${bgLabel}`);
        if (ratio >= required(pair.kind)) continue;
        const fix = pair.fg === "accent" || pair.bg === "accent" ? ", override it under accents:" : "";
        const at = pair.bg === "accent" ? bg.node : fg.node;
        report(
          at,
          `${label}: ${fgLabel} ${fg.hex} on ${bgLabel} ${bg.hex} is ${ratio.toFixed(2)}:1, ${pair.kind === "text" ? "text needs" : "UI boundaries need"} ${required(pair.kind)}:1 (${pair.use})${fix}`,
        );
      }
    }
  }

  const site = token("site");
  if (site !== undefined) {
    for (const [category, accent] of accents) {
      const distance = oklabDistance(accent.hex, site.hex);
      if (distance < ACCENT_MIN_DISTANCE) {
        report(
          accent.node,
          `${label}: accent ${category} ${accent.hex} is too close to site ${site.hex} (OKLab distance ${distance.toFixed(1)}, needs ${ACCENT_MIN_DISTANCE}), override it under accents:`,
        );
      }
    }
  }
  for (const kind of ["text", "chrome"] as const) {
    const minimum = worst[kind];
    if (minimum !== undefined) minimums.push(minimum);
  }
}
