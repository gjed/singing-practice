import { defaultSettings, expand, parse, SCALES } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { degreeLabel, eventLabel, rootLabel, rootsOf, scaleOf } from "../assets/js/labels";

const exercise = (source: string) => {
  const result = parse(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
};

describe("rootLabel", () => {
  it("names a root with its octave, middle C being C4", () => {
    expect(rootLabel(60, "letters")).toBe("C4");
    expect(rootLabel(49, "letters")).toBe("C#3");
    expect(rootLabel(55, "solfege")).toBe("SOL3");
    expect(rootLabel(48, "degrees")).toBe("C3");
  });
});

describe("degreeLabel", () => {
  const major = SCALES["major"] as number[];
  const minor = SCALES["minor"] as number[];

  it("reads the scale degrees of the pattern", () => {
    expect([0, 4, 7, 12].map((o) => degreeLabel(o, major))).toEqual(["1", "3", "5", "8"]);
    expect([0, 3, 7].map((o) => degreeLabel(o, minor))).toEqual(["1", "3", "5"]);
  });

  it("writes off-scale pitches with a flat or sharp, and octaves below with commas", () => {
    expect([1, 3, 8].map((o) => degreeLabel(o, major))).toEqual(["b2", "b3", "b6"]);
    expect(degreeLabel(11, minor)).toBe("#7");
    expect(degreeLabel(-12, major)).toBe("1,");
    expect(degreeLabel(-5, major)).toBe("5,");
  });
});

describe("rootsOf", () => {
  it("gives the root of each repetition whatever the pattern starts on", () => {
    const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=C4 step=+2 count-in=off cue=off}\n3 5 | 1:2\n");
    const settings = defaultSettings(e);
    const events = expand(e, settings);
    expect(rootsOf(e, settings, events)).toEqual([48, 50, 52]);
  });

  it("follows the direction and the cue chord", () => {
    const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=A3 step=+2 direction=up-down}\n{cue: [I:2]}\n5, 1 3\n");
    const settings = defaultSettings(e);
    expect(rootsOf(e, settings, expand(e, settings))).toEqual([48, 50, 52, 50, 48]);
  });

  it("drops the roots that expand drops", () => {
    const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=C4 step=+1}\n1 8\n");
    const settings = defaultSettings(e);
    const events = expand(e, settings);
    expect(rootsOf(e, settings, events)).toEqual([48]);
  });

  it("is empty for a run with no sound", () => {
    const e = exercise("{title: T}\n{focus: range}\nr:4\n");
    const settings = defaultSettings(e);
    expect(rootsOf(e, settings, expand(e, settings))).toEqual([]);
  });
});

describe("eventLabel", () => {
  const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=A4 count-in=off cue=off}\n3 1~8:2\n");
  const settings = defaultSettings(e);
  const [note, glide] = expand(e, settings);
  const scale = scaleOf(settings);

  it("labels a note in each mode", () => {
    expect(eventLabel(note!, 48, scale, "degrees")).toBe("3");
    expect(eventLabel(note!, 48, scale, "solfege")).toBe("MI");
    expect(eventLabel(note!, 48, scale, "letters")).toBe("E");
  });

  it("labels a glide with both ends", () => {
    expect(eventLabel(glide!, 48, scale, "degrees")).toBe("1→8");
    expect(eventLabel(glide!, 48, scale, "solfege")).toBe("DO→DO");
  });
});
