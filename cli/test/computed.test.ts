import { parse } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { computeFacets, lengthFacet, spanFacet } from "../computed.js";

function facets(source: string) {
  const result = parse(`{title: T}\n${source}\n`);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return computeFacets(result.exercise);
}

describe("spanFacet", () => {
  it("buckets semitones at a major third, a fifth and an octave", () => {
    expect([0, 4, 5, 7, 8, 12, 13, 24].map(spanFacet)).toEqual(["third", "third", "fifth", "fifth", "octave", "octave", "beyond", "beyond"]);
  });
});

describe("lengthFacet", () => {
  it("buckets seconds at two and five minutes", () => {
    expect([0, 119.9, 120, 300, 300.1].map(lengthFacet)).toEqual(["short", "short", "medium", "medium", "long"]);
  });
});

describe("computeFacets span", () => {
  it("measures from the lowest to the highest sung degree", () => {
    expect(facets("[I] 1 3 5 3 1").semitones).toBe(7);
    expect(facets("[I] 1 3 5 3 1").span).toBe("fifth");
  });

  it("counts pitches below the root and the end of a glide", () => {
    expect(facets("[I] 1, 1 3").semitones).toBe(16);
    expect(facets("[I] 1~8").semitones).toBe(12);
    expect(facets("[I] 1~8").span).toBe("octave");
    expect(facets("[I] 1 1, 8").span).toBe("beyond");
  });

  it("follows the default value of a parameter", () => {
    const source = "{param: scale = major | minor}\n[I] 1 3";
    expect(facets(source).semitones).toBe(4);
    expect(facets(`${source}\n{defaults: scale=minor}`).semitones).toBe(3);
  });

  it("reports the lowest and highest sung note from the root, below it as negative", () => {
    expect(facets("[I] 1 3 5")).toMatchObject({ lowest: 0, highest: 7 });
    expect(facets("[I] 8 9 10")).toMatchObject({ lowest: 12, highest: 16, semitones: 4 });
    expect(facets("[I] 5, 1 3")).toMatchObject({ lowest: -5, highest: 4, semitones: 9 });
    expect(facets("[I] 1~8")).toMatchObject({ lowest: 0, highest: 12 });
    expect(facets("{cue: [I]}\n[V7] 3").highest).toBe(4);
  });

  it("ignores chords and the cue, and is 0 for one pitch", () => {
    expect(facets("{cue: [I]}\n[I] 3").semitones).toBe(0);
    expect(facets("[I] 1 3\n[V] 1").semitones).toBe(4);
  });
});

describe("computeFacets length", () => {
  it("is the run at default settings, count-in included, at the default tempo", () => {
    // 25 roots (C3 up to C4 and back, the top root once), a 4-beat repetition each, a 4-beat count-in, 120 bpm: 104 beats, 52 seconds
    const run = facets("{defaults: tempo=120}\n[I] 1:4");
    expect(run.seconds).toBe(52);
    expect(run.length).toBe("short");
  });

  it("is medium between two and five minutes and long above", () => {
    // at 20 bpm a beat is 3 seconds
    expect(facets("{defaults: tempo=20}\n[I] 1:2")).toMatchObject({ seconds: 162, length: "medium" });
    expect(facets("{defaults: tempo=20}\n[I] 1:4")).toMatchObject({ seconds: 312, length: "long" });
  });
});
