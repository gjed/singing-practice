import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = fileURLToPath(new URL("../../site/static/samples/", import.meta.url));
const map = JSON.parse(readFileSync(`${dir}strudel.json`, "utf8")) as Record<string, Record<string, string>>;

const CHROMA: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** The note names of the map, as Strudel reads them: `c4` is MIDI 60, `d#2` is 39. */
const midiOf = (name: string): number => {
  const [, letter, sharp, octave] = name.match(/^([a-g])(#?)(\d)$/)!;
  return (Number(octave) + 1) * 12 + CHROMA[letter!]! + (sharp ? 1 : 0);
};

describe("the self-hosted piano samples", () => {
  const files = Object.entries(map["piano"]!);

  it("has every file the map points at", () => {
    for (const [, path] of files) expect(existsSync(`${dir}${path}`), path).toBe(true);
  });

  it("is sampled in minor thirds from A1 to C7, so every note is at most 1 semitone from a sample", () => {
    const midis = files.map(([name]) => midiOf(name)).sort((a, b) => a - b);
    expect(midis[0]).toBe(33);
    expect(midis.at(-1)).toBe(96);
    midis.slice(1).forEach((midi, i) => expect(midi - midis[i]!).toBe(3));
  });

  it("stays small", () => {
    const bytes = files.reduce((sum, [, path]) => sum + statSync(`${dir}${path}`).size, 0);
    expect(bytes).toBeLessThan(2 * 1024 * 1024);
  });

  it("carries its licence and credit beside the files", () => {
    const text = readFileSync(`${dir}piano/ATTRIBUTION.md`, "utf8");
    expect(text).toContain("CC BY 3.0");
    expect(text).toContain("Alexander Holm");
  });
});
