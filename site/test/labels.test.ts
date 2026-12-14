import { defaultSettings, expand, parse, SCALES } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import type { NoteEvent } from "@singing-practice/engine";
import { degreeLabel, eventLabel, LABELS_KEY, rootLabel, rootsOf, savedLabelMode, scaleOf, startLabelMode, stepName } from "../assets/js/labels";

const exercise = (source: string) => {
  const result = parse(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
};

describe("rootLabel", () => {
  it("names a root with its octave, middle C being C4", () => {
    expect(rootLabel(60, "letters")).toBe("C4");
    expect(rootLabel(49, "letters")).toBe("Db3");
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
  it("reads the root of each repetition from its events", () => {
    const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=C4 step=+2 direction=up count-in=off cue=off}\n3 5 | 1:2\n");
    const settings = defaultSettings(e);
    const events = expand(e, settings);
    expect(rootsOf(events)).toEqual([48, 50, 52]);
  });

  it("follows the direction and the cue chord", () => {
    const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=A3 step=+2 direction=up-down}\n{cue: [I:2]}\n5, 1 3\n");
    const settings = defaultSettings(e);
    expect(rootsOf(expand(e, settings))).toEqual([48, 50, 52, 50, 48]);
  });

  it("drops the roots that expand drops", () => {
    const e = exercise("{title: T}\n{focus: range}\n{defaults: start=C3 end=C4 step=+1}\n1 8\n");
    const settings = defaultSettings(e);
    const events = expand(e, settings);
    expect(rootsOf(events)).toEqual([48]);
  });

  it("is empty for a run with no sound", () => {
    const e = exercise("{title: T}\n{focus: range}\nr:4\n");
    const settings = defaultSettings(e);
    expect(rootsOf(expand(e, settings))).toEqual([]);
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

describe("spelling follows the degree", () => {
  const major = SCALES["major"] as number[];
  const minor = SCALES["minor"] as number[];
  const at = (root: number, offsets: number[], scale: number[], mode: "letters" | "solfege") =>
    offsets.map((offset) => {
      const event: NoteEvent = { kind: "note", time: 0, duration: 1, midi: root + offset, repetition: 0, root };
      return eventLabel(event, root, scale, mode);
    });

  it("names the minor triad at C with a flat third", () => {
    expect(at(48, [0, 3, 7, 3, 0], major, "letters")).toEqual(["C", "Eb", "G", "Eb", "C"]);
    expect(at(48, [0, 3, 7, 3, 0], major, "solfege")).toEqual(["DO", "MIb", "SOL", "MIb", "DO"]);
  });

  it("names a chromatic step at C with a flat for each degree lowered", () => {
    const names = at(48, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], major, "letters");
    expect(names).toEqual(["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]);
    expect(degreeLabel(6, major)).toBe("b5");
  });

  it("names a sharp degree with a sharp", () => {
    expect(degreeLabel(11, minor)).toBe("#7");
    expect(at(57, [10, 11], minor, "letters")).toEqual(["G", "G#"]);
    expect(at(57, [11], minor, "solfege")).toEqual(["SOL#"]);
  });

  it("lowers the seventh at D to a C", () => {
    expect(at(50, [11, 10], major, "letters")).toEqual(["C#", "C"]);
    expect(at(50, [10], major, "solfege")).toEqual(["DO"]);
  });

  it("spells a major scale from a flat root with flats", () => {
    expect(at(58, [0, 2, 4, 5, 7, 9, 11], major, "letters")).toEqual(["Bb", "C", "D", "Eb", "F", "G", "A"]);
    expect(at(51, [0, 2, 4, 5, 7, 9, 11], major, "letters")).toEqual(["Eb", "F", "G", "Ab", "Bb", "C", "D"]);
    expect(at(49, [0, 2, 4, 5, 7, 9, 11], major, "solfege")).toEqual(["REb", "MIb", "FA", "SOLb", "LAb", "SIb", "DO"]);
    expect(rootLabel(58, "letters", major)).toBe("Bb3");
    expect(rootLabel(58, "solfege", major)).toBe("SIb3");
  });

  it("spells a major scale from a sharp root with sharps", () => {
    expect(at(54, [0, 2, 4, 5, 7, 9, 11], major, "letters")).toEqual(["F#", "G#", "A#", "B", "C#", "D#", "E#"]);
    expect(rootLabel(54, "letters", major)).toBe("F#3");
    expect(at(64, [0, 2, 4, 5, 7, 9, 11], major, "letters")).toEqual(["E", "F#", "G#", "A", "B", "C#", "D#"]);
  });

  it("picks the spelling of a black-key root from the scale", () => {
    expect(rootLabel(49, "letters", major)).toBe("Db3");
    expect(rootLabel(49, "letters", minor)).toBe("C#3");
    expect(at(49, [0, 2, 3, 5, 7, 8, 10], minor, "letters")).toEqual(["C#", "D#", "E", "F#", "G#", "A", "B"]);
    expect(rootLabel(70, "letters", major)).toBe("Bb4");
  });
});

describe("the saved note names", () => {
  const store = (value: string | null) => ({ getItem: (key: string) => (key === LABELS_KEY ? value : null) });
  const refusing = {
    getItem: () => {
      throw new Error("storage is off");
    },
  };

  it("reads one of the three modes and nothing else", () => {
    expect(savedLabelMode(store("solfege"))).toBe("solfege");
    expect(savedLabelMode(store("letters"))).toBe("letters");
    expect(savedLabelMode(store("degrees"))).toBe("degrees");
    expect(savedLabelMode(store("roman"))).toBeUndefined();
    expect(savedLabelMode(store(null))).toBeUndefined();
    expect(savedLabelMode(refusing)).toBeUndefined();
  });

  it("starts a page from the saved mode, else from the page language's own", () => {
    expect(startLabelMode("letters", store("degrees"))).toBe("degrees");
    expect(startLabelMode("solfege", store(null))).toBe("solfege");
    expect(startLabelMode("solfege", refusing)).toBe("solfege");
  });
});

describe("stepName", () => {
  const major = SCALES["major"] as number[];
  const minor = SCALES["minor"] as number[];

  it("names the rows of the grid from the root, with the octave: the third above C3 is E3, the root an octave up C4", () => {
    expect([0, 2, 4, 7, 9].map((step) => stepName(step, 48, major, "letters"))).toEqual(["C3", "E3", "G3", "C4", "E4"]);
  });

  it("names the rows below the root: the fifth below C3 is G2", () => {
    expect([-1, -3, -7].map((step) => stepName(step, 48, major, "letters"))).toEqual(["B2", "G2", "C2"]);
  });

  it("names them in solfège in the language of the singer", () => {
    expect([0, 2, 4].map((step) => stepName(step, 48, major, "solfege"))).toEqual(["DO3", "MI3", "SOL3"]);
  });

  it("follows the root's spelling and the scale", () => {
    expect([0, 2, 4].map((step) => stepName(step, 58, major, "letters"))).toEqual(["Bb3", "D4", "F4"]);
    expect([0, 2, 4].map((step) => stepName(step, 57, minor, "letters"))).toEqual(["A3", "C4", "E4"]);
  });

  it("has no name in degrees mode, which the rows keep as they were", () => {
    expect(stepName(2, 48, major, "degrees")).toBeUndefined();
  });
});
