import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contourV2, degreePosition, SCALES } from "../src/index.js";
import { discoverLibrary, isUpdateMode, runFixture } from "./golden.js";
import { exerciseOf } from "./parse-helpers.js";
import { parse } from "../src/index.js";

describe("degreePosition", () => {
  const major = SCALES["major"]!;

  it("counts scale steps from the root, below it too", () => {
    expect(degreePosition(0, major).step).toBe(0);
    expect(degreePosition(4, major).step).toBe(2);
    expect(degreePosition(12, major).step).toBe(7);
    expect(degreePosition(-12, major).step).toBe(-7);
  });

  it("puts an off-scale pitch on its degree with an accidental", () => {
    expect(degreePosition(3, major)).toMatchObject({ degree: 3, accidental: "b", step: 2 });
  });
});

const v2 = (pattern: string, header = "") => contourV2(exerciseOf(`{title: T}\n${header}${pattern}`));

describe("contourV2", () => {
  it("follows flip=on in {defaults}, so a flipped exercise is drawn from its top note down, with the same range", () => {
    const plain = v2("1 3 5");
    const flipped = v2("1 3 5", "{defaults: flip=on}\n");
    expect(flipped.notes.map((n) => n.s)).toEqual([7, 4, 0]);
    expect(plain.notes.map((n) => n.s)).toEqual([0, 4, 7]);
    expect([flipped.low, flipped.high, flipped.total]).toEqual([plain.low, plain.high, plain.total]);
  });

  it("lists the notes with their beat, written duration and semitones from the root", () => {
    expect(v2("1 3 5 8:2")).toEqual({
      total: 5,
      low: 0,
      high: 12,
      notes: [
        { t: 0, dur: 1, s: 0, staccato: false },
        { t: 1, dur: 1, s: 4, staccato: false },
        { t: 2, dur: 1, s: 7, staccato: false },
        { t: 3, dur: 2, s: 12, staccato: false },
      ],
      glides: [],
      legato: false,
    });
  });

  it("drops trailing rests from the total and keeps the rests inside as gaps", () => {
    expect(v2("1:2 r:2 5:2 r:4").total).toBe(6);
    expect(v2("1:2 r:2 5:2 r:4").notes.map((n) => n.t)).toEqual([0, 4]);
    expect(v2("1 3 5 3 | 1:2 r:2")).toEqual(v2("1 3 5 3 | 1:2"));
  });

  it("is empty, with a zero total, when no note is sung", () => {
    expect(v2("[I:2] r:2")).toEqual({ total: 0, low: 0, high: 0, notes: [], glides: [], legato: false });
  });

  it("leaves accompaniment chords and the cue out", () => {
    expect(v2("[I] 1 2", "{cue: [I:2]}\n")).toEqual(v2("1 2"));
    expect(v2("[I:2] 1 2 [V:2] 5 4").notes).toHaveLength(4);
  });

  it("takes the pitch range from notes and from both ends of a glide", () => {
    const c = v2("1,, 1~8:2 3 1~b3:2");
    expect(c.low).toBe(-24);
    expect(c.high).toBe(12);
    expect(contourV2(exerciseOf("{title: T}\n5 4 3")).low).toBe(4);
  });

  it("gives a glide as its own entry with its start and end pitch", () => {
    const c = v2("1 8~1:3 | r:4");
    expect(c.notes).toEqual([{ t: 0, dur: 1, s: 0, staccato: false }]);
    expect(c.glides).toEqual([{ t: 1, dur: 3, from: 12, to: 0 }]);
    expect(c.total).toBe(4);
  });

  it("measures in beats, with fractions, whatever the meter", () => {
    const c = v2("1:1/4 2:1/4 3:1/2 4:1", "{meter: 2}\n");
    expect(c.notes.map((n) => [n.t, n.dur])).toEqual([[0, 0.25], [0.25, 0.25], [0.5, 0.5], [1, 1]]);
    expect(c.total).toBe(2);
  });

  it("marks notes of half a beat or less as staccato in a staccato exercise, and no other note", () => {
    const c = v2("1:1/2 r:1/2 1:1/4 2:1 5:2", "{technique: staccato}\n");
    expect(c.notes.map((n) => n.staccato)).toEqual([true, true, false, false]);
    expect(c.notes.map((n) => n.dur)).toEqual([0.5, 0.25, 1, 2]);
  });

  it("follows the default articulation as well as the technique, and keeps the written duration", () => {
    const header = "{param: articulation = staccato | legato}\n";
    expect(v2("1:1/2 2:2", header).notes.map((n) => n.staccato)).toEqual([true, false]);
    expect(v2("1:1/2 2:2", `${header}{defaults: articulation=legato}\n`).notes.map((n) => n.staccato)).toEqual([false, false]);
    expect(v2("1:1/2 2:2", "{param: articulation = legato | staccato}\n").notes.map((n) => n.staccato)).toEqual([false, false]);
    expect(v2("1:1/2 2:2", `${header}{technique: legato}\n`).notes.map((n) => n.dur)).toEqual([0.5, 2]);
  });

  it("picks the branches of an {if} on the articulation from its real default", () => {
    const pattern = "{if articulation=staccato} 1:1/2 2:1/2 {else} 5:2 6:2 {end}";
    const header = "{param: articulation = staccato | legato}\n";
    const staccato = v2(pattern, header);
    expect(staccato.notes).toEqual([
      { t: 0, dur: 0.5, s: 0, staccato: true },
      { t: 0.5, dur: 0.5, s: 2, staccato: true },
    ]);
    expect(staccato.total).toBe(1);
    const legato = v2(pattern, `${header}{defaults: articulation=legato}\n`);
    expect(legato.notes.map((n) => [n.s, n.dur, n.staccato])).toEqual([[7, 2, false], [9, 2, false]]);
  });

  it("never marks a glide as staccato or shortens it", () => {
    const c = v2("1~5:1/2", "{technique: staccato}\n");
    expect(c.glides).toEqual([{ t: 0, dur: 0.5, from: 0, to: 7 }]);
  });

  it("is legato for the techniques legato, lip trill and siren, and for no other", () => {
    for (const technique of ["legato", "lip trill", "siren", "vowel shaping, legato"]) {
      expect(v2("1 2", `{technique: ${technique}}\n`).legato, technique).toBe(true);
    }
    for (const header of ["", "{technique: staccato}\n", "{technique: vowel shaping}\n"]) {
      expect(v2("1 2", header).legato, header).toBe(false);
    }
  });

  it("does not depend on the range, the cue or the count-in", () => {
    expect(v2("1 3 5", "{defaults: start=C3 end=G3 step=+1 count-in=2bar}\n{cue: [I:2]}\n")).toEqual(v2("1 3 5"));
  });
});

/** Golden fixtures: one library exercise of each kind, run through `contourV2`. */
const GOLDEN = [
  "agility/five-note-scale",
  "breath/staccato-pulse",
  "warm-up/siren",
  "range/octave-slide",
  "warm-up/lip-trill",
  "range/octave-jump",
];
const library = discoverLibrary(
  fileURLToPath(new URL("../../exercises", import.meta.url)),
  fileURLToPath(new URL("./contour-fixtures", import.meta.url)),
);
const update = isUpdateMode();

describe("contourV2 golden fixtures", () => {
  it("has an exercise for every expected .json", () => {
    expect(library.orphanJson).toEqual([]);
  });

  for (const name of GOLDEN) {
    const fixture = library.fixtures.find((f) => f.name === name);
    it(`library/${name}`, async () => {
      if (!fixture) expect.fail(`no library exercise ${name}`);
      const outcome = await runFixture(fixture, (source) => {
        const result = parse(source);
        if (!result.ok) throw new Error(`does not parse: ${JSON.stringify(result.errors)}`);
        return contourV2(result.exercise);
      }, update);
      if (outcome.status === "missing") expect.fail(outcome.message);
      if (outcome.status === "compared") expect(outcome.actual).toEqual(outcome.expected);
    });
  }
});
