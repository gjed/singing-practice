import { defaultSettings, expand, parse } from "@singing-practice/engine";
import type { Event } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { degreePosition, scaleOf } from "../assets/js/labels";
import { guideHeights, patternGeometry, placeRepetition, positionText, tickStates } from "../assets/js/pattern";
import type { Sung } from "../assets/js/pattern";

const sungEvents = (source: string) => {
  const result = parse(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const settings = defaultSettings(result.exercise);
  const events: Event[] = expand(result.exercise, settings);
  const sung = events.filter((e): e is Sung => e.kind === "note" || e.kind === "glide");
  return { sung, scale: scaleOf(settings) };
};

const MINOR_TRIAD = "{title: T}\n{focus: intervals}\n{defaults: start=C3 end=C4}\n{cue: [i:2]}\n[i] 1 b3 5 b3 | 1:2 r:2\n";
const NINE_NOTE = "{title: T}\n{focus: agility}\n{defaults: start=C3 end=C5}\n1 2 3 4 | 5 6 7 8 | 9 8 7 6 | 5 4 3 2 | 1:2\n";

describe("degreePosition", () => {
  const major = [0, 2, 4, 5, 7, 9, 11];
  const minor = [0, 2, 3, 5, 7, 8, 10];

  it("counts scale steps above the root, an octave being seven", () => {
    expect([0, 4, 7, 12, 14].map((o) => degreePosition(o, major).step)).toEqual([0, 2, 4, 7, 8]);
    expect([-12, -5].map((o) => degreePosition(o, major).step)).toEqual([-7, -3]);
  });

  it("puts a flat degree on the place of its degree", () => {
    expect(degreePosition(3, major)).toMatchObject({ step: 2, accidental: "b" });
    expect(degreePosition(3, minor)).toMatchObject({ step: 2, accidental: "" });
    expect(degreePosition(11, minor)).toMatchObject({ step: 6, accidental: "#" });
  });
});

describe("patternGeometry and placeRepetition", () => {
  it("places the notes by their semitones above the root, a flat degree where its pitch is", () => {
    const { sung } = sungEvents(MINOR_TRIAD);
    const geometry = patternGeometry(sung);
    const notes = placeRepetition(sung, 0, geometry);
    expect(notes.map((n) => n.pitch)).toEqual([0, 3, 7, 3, 0]);
    expect(geometry).toMatchObject({ low: 0, high: 12 });
  });

  it("gives the same pitches to every repetition, whatever its key", () => {
    const { sung } = sungEvents(MINOR_TRIAD);
    const geometry = patternGeometry(sung);
    const later = placeRepetition(sung, 3, geometry);
    expect(later.map((n) => n.pitch)).toEqual([0, 3, 7, 3, 0]);
    expect(later.map((n) => n.y)).toEqual(placeRepetition(sung, 0, geometry).map((n) => n.y));
  });

  it("measures the height from the top of the axis: the highest pitch is 0, the lowest 1", () => {
    const { sung } = sungEvents(NINE_NOTE);
    const geometry = patternGeometry(sung);
    expect(geometry).toMatchObject({ low: 0, high: 14 });
    const notes = placeRepetition(sung, 0, geometry);
    expect(Math.max(...notes.map((n) => n.y))).toBe(1);
    expect(Math.min(...notes.map((n) => n.y))).toBe(0);
    expect(notes.map((n) => n.pitch)).toEqual([0, 2, 4, 5, 7, 9, 11, 12, 14, 12, 11, 9, 7, 5, 4, 2, 0]);
  });

  it("spreads a repetition's notes along its beats, from the first note to the end of the last", () => {
    const { sung } = sungEvents(MINOR_TRIAD);
    const geometry = patternGeometry(sung);
    expect(geometry.span).toBe(6);
    const notes = placeRepetition(sung, 0, geometry);
    expect(notes.map((n) => Math.round(n.left))).toEqual([0, 17, 33, 50, 67]);
    expect(notes.map((n) => Math.round(n.width))).toEqual([17, 17, 17, 17, 33]);
    expect(placeRepetition(sung, 3, geometry)[0]?.left).toBe(0);
  });

  it("covers the root and its octave at least, and grows for a note below the root or above the octave", () => {
    expect(patternGeometry(sungEvents("{title: T}\n{defaults: start=C3 end=C4}\n1 3 5\n").sung)).toMatchObject({ low: 0, high: 12 });
    const { sung } = sungEvents("{title: T}\n{defaults: start=C3 end=C6}\n1, 1 10\n");
    const geometry = patternGeometry(sung);
    expect(geometry).toMatchObject({ low: -12, high: 16 });
    expect(placeRepetition(sung, 0, geometry).map((n) => n.pitch)).toEqual([-12, 0, 16]);
  });

  it("draws a glide from its first pitch to its last", () => {
    const { sung } = sungEvents("{title: T}\n{defaults: start=C3 end=C4}\n1~8:4\n");
    const geometry = patternGeometry(sung);
    const [glide] = placeRepetition(sung, 0, geometry);
    expect(glide).toMatchObject({ pitch: 0, toPitch: 12, y: 1, toY: 0, left: 0, width: 100 });
  });

  it("puts a guide line on the root and on every octave of it the axis reaches", () => {
    expect(guideHeights({ low: 0, high: 12, span: 1, starts: [] })).toEqual([1, 0]);
    expect(guideHeights({ low: -12, high: 24, span: 1, starts: [] })).toEqual([1, 2 / 3, 1 / 3, 0]);
    expect(guideHeights({ low: 3, high: 11, span: 1, starts: [] })).toEqual([]);
  });
});

describe("run progress", () => {
  it("marks one tick per repetition: done, the current one, to come", () => {
    expect(tickStates(4, 2)).toEqual(["done", "done", "current", "todo"]);
    expect(tickStates(3, 0)).toEqual(["current", "todo", "todo"]);
    expect(tickStates(0, 0)).toEqual([]);
  });

  it("writes the position as one-based", () => {
    expect(positionText(0, 20)).toBe("1 / 20");
    expect(positionText(2, 20)).toBe("3 / 20");
  });
});
