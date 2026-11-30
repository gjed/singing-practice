import { describe, expect, it } from "vitest";
import { contour, degreePosition, SCALES } from "../src/index.js";
import { exerciseOf } from "./parse-helpers.js";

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
