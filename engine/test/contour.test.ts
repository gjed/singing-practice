import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contour, contourV2, degreePosition, SCALES } from "../src/index.js";
import { discoverLibrary, isUpdateMode, runFixture } from "./golden.js";
import { exerciseOf } from "./parse-helpers.js";
import { parse } from "../src/index.js";

const draw = (pattern: string, header = "") => contour(exerciseOf(`{title: T}\n${header}${pattern}`));

/** The points of a path as `x,y` pairs, and the number of strokes that start with a move. */
function points(path: string): { moves: number; at: [number, number][] } {
  const at = [...path.matchAll(/([ML])(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[2]), Number(m[3])] as [number, number]);
  return { moves: (path.match(/M/g) ?? []).length, at };
}

describe("contour", () => {
  it("draws a scale as level strokes that climb one step at a time", () => {
    const { lines, path } = draw("1 2 3 4 5");
    expect(lines).toEqual([41, 33, 25, 17, 9]);
    expect(path).toBe("M8 41L24.8 41L24.8 37L41.6 37L41.6 33L58.4 33L58.4 29L75.2 29L75.2 25L92 25");
  });

  it("puts every note of an arpeggio on a line of the staff", () => {
    const { lines, path } = draw("1 3 5 3 1:2");
    expect(path).toBe("M8 41L22 41L22 33L36 33L36 25L50 25L50 33L64 33L64 41L92 41");
    expect(new Set(points(path).at.map(([, y]) => y))).toEqual(new Set([lines[0], lines[1], lines[2]]));
  });

  it("slants a glide from its first pitch to its second and keeps the two glides of a siren joined", () => {
    const { lines, path } = draw("1~8:4 8~1:4");
    expect(path).toBe("M8 41L50 13L50 13L92 41");
    expect(lines).toEqual([41, 33, 25, 17, 9]);
  });

  it("leaves a gap for a rest", () => {
    const { path } = draw("1:2 r:2 5:2");
    expect(points(path).moves).toBe(2);
    expect(path).toBe("M8 41L36 41M64 25L92 25");
    expect(draw("1:2 5:2").path.match(/M/g)).toHaveLength(1);
  });

  it("does not draw a rest at the end", () => {
    expect(draw("1 3 5 3 | 1:2 r:2").path).toBe(draw("1 3 5 3 | 1:2").path);
  });

  it("draws one repetition, however narrow the default range is", () => {
    const wide = draw("1 3 5", "{defaults: start=C3 end=C6 step=+1}\n");
    const narrow = draw("1 3 5", "{defaults: start=C3 end=G3 step=+1}\n");
    expect(narrow).toEqual(wide);
  });

  it("ignores the cue and the count-in", () => {
    expect(draw("1 3 5", "{cue: [I:2]}\n{defaults: count-in=2bar}\n")).toEqual(draw("1 3 5"));
  });

  it("places a flat degree on the place of its degree", () => {
    expect(draw("1 b3").path).toBe(draw("1 3").path);
  });

  it("shrinks the staff to fit an exercise that reaches far above and below it", () => {
    const { height, lines, path } = draw("1,, 1 8 1''");
    const ys = points(path).at.map(([, y]) => y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(height);
    expect(lines).toHaveLength(5);
    expect(lines[0]! - lines[1]!).toBeLessThan(8);
    expect(Math.max(...ys)).toBeGreaterThan(lines[0]!);
  });

  it("follows the default scale parameter, which only moves accidentals and never the steps", () => {
    const header = "{param: scale = minor | major}\n";
    expect(draw("1 3 5", header).path).toBe(draw("1 3 5").path);
  });

  it("is empty without a sung note, with the staff still there", () => {
    const { lines, path } = draw("[I:2] r:2");
    expect(path).toBe("");
    expect(lines).toHaveLength(5);
  });

  it("is the same every time", () => {
    const exercise = exerciseOf("{title: T}\n1 2 3 5 3 2 1:2");
    expect(contour(exercise)).toEqual(contour(exercise));
  });
});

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
