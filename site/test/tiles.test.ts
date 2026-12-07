import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The tile pictures are drawn by `layouts/_partials/tile-art.html`, so the only way to test their geometry is to
 * build the page, without minifying so the paths stay as written, and read the SVG back. This needs Hugo: without it the suite is skipped, except when
 * `REQUIRE_HUGO` is set, which the site-build job of CI does so that a missing Hugo fails there.
 */
const root = fileURLToPath(new URL("../..", import.meta.url));
const output = path.join(root, "site/test/.tmp-scratch/public");
const hasHugo = spawnSync("hugo", ["version"]).status === 0;
if (!hasHugo && process.env["REQUIRE_HUGO"]) throw new Error("REQUIRE_HUGO is set but hugo is not installed");

/** The HTML of the tile of `id`, from its `<li` to its title link. (`<line` also starts with `<li`, hence the whitespace.) */
function tileOf(html: string, id: string): string {
  const title = html.indexOf(`/${id}/"`);
  return html.slice(Math.max(html.lastIndexOf("<li ", title), html.lastIndexOf("<li\n", title)), title);
}

/** The `class`, `stroke-width` and `d` of every mark of the tile of `id`, in the order the page draws them. */
function marks(html: string, id: string): [string, string, string][] {
  return [...tileOf(html, id).matchAll(/<path class="(art-[a-z]+)" stroke-width="([\d.]+)" d="([^"]*)"/g)].map((m) => [m[1]!, m[2]!, m[3]!]);
}

/** The accessible name of the picture of the tile of `id`. */
function label(html: string, id: string): string | undefined {
  return tileOf(html, id).match(/role="img" aria-label="([^"]*)"/)?.[1];
}

describe.skipIf(!hasHugo)("library tile pictures", () => {
  let html = "";

  beforeAll(() => {
    const data = spawnSync(path.join(root, "node_modules/.bin/tsx"), ["cli/vex.ts", "build-data"], { cwd: root, encoding: "utf8" });
    expect(data.status, data.stderr).toBe(0);
    mkdirSync(output, { recursive: true });
    const built = spawnSync("hugo", ["--source", "site", "--destination", output], { cwd: root, encoding: "utf8" });
    expect(built.status, built.stderr).toBe(0);
    html = readFileSync(path.join(output, "en/library/index.html"), "utf8");
  }, 120_000);

  afterAll(() => rmSync(path.join(root, "site/test/.tmp-scratch"), { recursive: true, force: true }));

  it("draws a plain scale as separate bars, one step of the scale apart, with no ties", () => {
    expect(marks(html, "agility/five-note-scale")).toEqual([
      [
        "art-bar",
        "7.0",
        "M17.2 57.5H24.4M34.9 47.5H42.0M52.5 37.5H59.6M70.1 32.5H77.2M87.7 22.5H94.8M105.2 32.5H112.4M122.9 37.5H130.0M140.5 47.5H147.6M158.1 57.5H182.8",
      ],
    ]);
  });

  it("draws the staccato pulse as dots, which are bars of no length, and holds the last note as a bar", () => {
    expect(marks(html, "breath/staccato-pulse")).toEqual([
      ["art-bar", "7.0", "M15.5 57.5H15.5M44.8 57.5H44.8M74.2 57.5H74.2M103.5 57.5H103.5M134.6 22.5H182.8"],
    ]);
  });

  it("draws a siren as two slopes that span the octave, joined by a tie, with no bars", () => {
    expect(marks(html, "warm-up/siren")).toEqual([
      ["art-tie", "2", "M96.5 10.0L103.5 10.0"],
      ["art-slope", "7.0", "M15.5 70.0L96.5 10.0M103.5 10.0L184.5 70.0"],
    ]);
  });

  it("names the glide in the label of a tile that has one, and says only glide for a siren", () => {
    expect(label(html, "range/octave-slide")).toBe("Legato with a glide, rising then falling");
    expect(label(html, "warm-up/siren")).toBe("Glide, rising then falling");
    expect(label(html, "range/major-arpeggio")).toBe("Legato, rising then falling");
  });

  it("draws the octave slide as a bar, a tie, and one slope, and fits the octave in 60 units", () => {
    expect(marks(html, "range/octave-slide")).toEqual([
      ["art-tie", "2", "M50.8 70.0L59.5 10.0"],
      ["art-slope", "7.0", "M59.5 10.0L184.5 70.0"],
      ["art-bar", "7.0", "M17.2 70.0H50.8"],
    ]);
  });
});
