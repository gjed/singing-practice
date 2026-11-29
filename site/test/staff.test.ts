import { defaultSettings, expand, parse } from "@singing-practice/engine";
import type { Event } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { degreePosition, scaleOf } from "../assets/js/labels";
import { ledgerSteps, placeRepetition, positionText, staffGeometry, tickStates } from "../assets/js/staff";
import type { Sung } from "../assets/js/staff";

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

describe("staffGeometry and placeRepetition", () => {
  it("places the accidentals of the minor triad on the degrees they lower", () => {
    const { sung, scale } = sungEvents(MINOR_TRIAD);
    const geometry = staffGeometry(sung, scale);
    const notes = placeRepetition(sung, 0, geometry, scale);
    expect(notes.map((n) => n.step)).toEqual([0, 2, 4, 2, 0]);
    expect(geometry).toMatchObject({ low: 0, high: 8 });
  });

  it("spreads a repetition's notes along its beats, from the first note to the end of the last", () => {
    const { sung, scale } = sungEvents(MINOR_TRIAD);
    const geometry = staffGeometry(sung, scale);
    expect(geometry.span).toBe(6);
    const notes = placeRepetition(sung, 0, geometry, scale);
    expect(notes.map((n) => Math.round(n.left))).toEqual([0, 17, 33, 50, 67]);
    expect(notes.map((n) => Math.round(n.width))).toEqual([17, 17, 17, 17, 33]);
    const later = placeRepetition(sung, 3, geometry, scale);
    expect(later[0]?.left).toBe(0);
    expect(later.map((n) => n.step)).toEqual([0, 2, 4, 2, 0]);
  });

  it("puts the ninth of the nine-note scale on the top line", () => {
    const { sung, scale } = sungEvents(NINE_NOTE);
    const geometry = staffGeometry(sung, scale);
    const first = placeRepetition(sung, 0, geometry, scale);
    expect(first.map((n) => n.step)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    expect(geometry).toMatchObject({ low: 0, high: 8 });
  });

  it("grows past the lines for a note above the ninth or below the root", () => {
    const { sung, scale } = sungEvents("{title: T}\n{defaults: start=C3 end=C6}\n1, 1 10\n");
    const geometry = staffGeometry(sung, scale);
    expect(geometry).toMatchObject({ low: -7, high: 9 });
    const steps = placeRepetition(sung, 0, geometry, scale).map((n) => n.step);
    expect(steps).toEqual([-7, 0, 9]);
  });
});

describe("ledgerSteps", () => {
  it("is empty inside the staff and for the space next to it", () => {
    for (const step of [0, 3, 8, -1, 9]) expect(ledgerSteps(step)).toEqual([]);
  });

  it("lists every even step between the staff and the note, the note's own included", () => {
    expect(ledgerSteps(-2)).toEqual([-2]);
    expect(ledgerSteps(-3)).toEqual([-2]);
    expect(ledgerSteps(-7)).toEqual([-2, -4, -6]);
    expect(ledgerSteps(10)).toEqual([10]);
    expect(ledgerSteps(11)).toEqual([10]);
    expect(ledgerSteps(12)).toEqual([10, 12]);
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
