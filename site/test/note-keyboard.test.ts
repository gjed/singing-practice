import { describe, expect, it } from "vitest";
import { keyLayout, neighbour } from "../assets/js/note-keyboard";

describe("keyLayout", () => {
  it("has one key per semitone, named in the stored form", () => {
    const keys = keyLayout(48, 60);
    expect(keys).toHaveLength(13);
    expect(keys.map((key) => key.name)).toEqual(["C3", "C#3", "D3", "D#3", "E3", "F3", "F#3", "G3", "G#3", "A3", "A#3", "B3", "C4"]);
    expect(keys.map((key) => key.midi)).toEqual(Array.from({ length: 13 }, (_, i) => 48 + i));
  });

  it("marks the sharps black and counts the white keys to the left of each", () => {
    const keys = keyLayout(48, 60);
    expect(keys.filter((key) => key.black).map((key) => key.name)).toEqual(["C#3", "D#3", "F#3", "G#3", "A#3"]);
    expect(keys.map((key) => key.whites)).toEqual([0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6, 7]);
  });

  it("starts on a black key without a negative position", () => {
    expect(keyLayout(49, 50).map((key) => key.whites)).toEqual([0, 0]);
  });
});

describe("neighbour", () => {
  it("moves one key left or right and stops at the ends", () => {
    expect(neighbour(3, "ArrowRight", 10)).toBe(4);
    expect(neighbour(3, "ArrowLeft", 10)).toBe(2);
    expect(neighbour(0, "ArrowLeft", 10)).toBe(0);
    expect(neighbour(9, "ArrowRight", 10)).toBe(9);
  });

  it("jumps to the first and last key with Home and End", () => {
    expect(neighbour(4, "Home", 10)).toBe(0);
    expect(neighbour(4, "End", 10)).toBe(9);
  });

  it("leaves other keys to the button, so Enter and Space press it", () => {
    for (const key of ["Enter", " ", "ArrowUp", "Tab"]) expect(neighbour(4, key, 10)).toBeUndefined();
  });
});
