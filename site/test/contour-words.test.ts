import { expand, parse, resolveSettings } from "@singing-practice/engine";
import type { GlideEvent, NoteEvent } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { contourOf, contourText } from "../assets/js/contour-words";

const note = (midi: number, duration = 1): NoteEvent => ({ kind: "note", time: 0, duration, midi, repetition: 0, root: 60 });
const glide = (from: number, to: number): GlideEvent => ({ kind: "glide", time: 0, duration: 2, midi: [from, to], repetition: 0, root: 60 });

describe("contourOf, the shape", () => {
  it("is level on one pitch, and counts a repeated pitch once", () => {
    expect(contourOf([note(60), note(60)], []).shape).toBe("level");
  });

  it("is rising or falling while the melody goes one way", () => {
    expect(contourOf([note(60), note(64), note(67)], []).shape).toBe("rising");
    expect(contourOf([note(67), note(67), note(64), note(60)], []).shape).toBe("falling");
  });

  it("is rising then falling, or falling then rising, after one turn", () => {
    expect(contourOf([note(60), note(64), note(67), note(64), note(60)], []).shape).toBe("rising-falling");
    expect(contourOf([note(67), note(64), note(60), note(64)], []).shape).toBe("falling-rising");
  });

  it("weaves after more turns", () => {
    expect(contourOf([note(60), note(64), note(62), note(65)], []).shape).toBe("weaving");
  });

  it("reads the two ends of a glide", () => {
    expect(contourOf([glide(60, 67)], []).shape).toBe("rising");
    expect(contourOf([note(67), glide(67, 60), note(64)], []).shape).toBe("falling-rising");
  });
});

describe("contourOf, how it is sung", () => {
  it("is separate notes by default, legato for the legato techniques", () => {
    expect(contourOf([note(60), note(64)], []).articulation).toBe("separate");
    for (const technique of ["legato", "lip trill", "siren"]) expect(contourOf([note(60), note(64)], [technique]).articulation).toBe("legato");
  });

  it("is staccato when the exercise is staccato and a note is half a beat or less", () => {
    expect(contourOf([note(60, 0.5), note(64, 1)], ["staccato"]).articulation).toBe("staccato");
    expect(contourOf([note(60, 0.5), note(64, 1)], [], "staccato").articulation).toBe("staccato");
    expect(contourOf([note(60, 1), note(64, 1)], ["staccato"]).articulation).toBe("separate");
    expect(contourOf([note(60, 0.5)], []).articulation).toBe("separate");
  });

  it("says so when a pattern with notes also has a glide, and is a glide when it has only glides", () => {
    expect(contourOf([note(60), glide(60, 67)], []).articulation).toBe("separate-glide");
    expect(contourOf([note(60), glide(60, 67)], ["legato"]).articulation).toBe("legato-glide");
    expect(contourOf([note(60, 0.5), glide(60, 67)], ["staccato"]).articulation).toBe("staccato-glide");
    expect(contourOf([glide(60, 67)], ["legato"]).articulation).toBe("glide");
  });
});

describe("contourText", () => {
  const say = (key: string) => ({ "artic-legato": "Legato", "shape-rising-falling": "rising then falling" })[key] ?? key;

  it("joins the two as the tile does", () => {
    expect(contourText({ articulation: "legato", shape: "rising-falling" }, say)).toBe("Legato, rising then falling");
  });
});

describe("an exercise as the engine expands it", () => {
  const sungOf = (source: string): { sung: NoteEvent[]; technique: readonly string[] } => {
    const parsed = parse(source);
    if (!parsed.ok) throw new Error("parse");
    const events = expand(parsed.exercise, resolveSettings(parsed.exercise), { written: true });
    return { sung: events.filter((e): e is NoteEvent => e.kind === "note" && e.repetition === 0), technique: parsed.exercise.facets.technique };
  };

  it("is read from the written durations, which the staccato cut would shorten", () => {
    const { sung, technique } = sungOf("{title: T}\n{technique: staccato}\n1:1/2 3:1/2 5:1/2 3:1/2 1:2\n");
    expect(contourOf(sung, technique)).toEqual({ articulation: "staccato", shape: "rising-falling" });
  });

  it("is separate notes when the exercise says nothing of its technique", () => {
    const { sung, technique } = sungOf("{title: T}\n1 3 5\n");
    expect(contourOf(sung, technique)).toEqual({ articulation: "separate", shape: "rising" });
  });
});
