import { describe, expect, it } from "vitest";
import { SAVED_RANGE_KEY, savedRange } from "../assets/js/layers";
import { checkRange, clearRange, loadRange, saveRange } from "../assets/js/range";

/** A storage that keeps its entries, with the three calls the helpers use. */
function memory(initial?: string) {
  const entries = new Map<string, string>(initial === undefined ? [] : [[SAVED_RANGE_KEY, initial]]);
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
  };
}

describe("checkRange", () => {
  it("accepts a valid pair and gives the MIDI notes", () => {
    expect(checkRange("A2", "E4")).toEqual({ ok: true, range: { start: "A2", end: "E4", low: 45, high: 64 } });
  });

  it("names notes in the stored form and fixes the case", () => {
    expect(checkRange(" bb2 ", "f#4")).toEqual({ ok: true, range: { start: "A#2", end: "F#4", low: 46, high: 66 } });
  });

  it("allows a single note", () => {
    expect(checkRange("C3", "C3")).toMatchObject({ ok: true });
  });

  it("refuses a low above the high", () => {
    expect(checkRange("E4", "A2")).toEqual({ ok: false, error: "start-above-end" });
  });

  it("refuses a note that does not parse, saying which", () => {
    expect(checkRange("H2", "E4")).toEqual({ ok: false, error: "invalid-start" });
    expect(checkRange("A2", "")).toEqual({ ok: false, error: "invalid-end" });
    expect(checkRange("A2", "middle C")).toEqual({ ok: false, error: "invalid-end" });
  });
});

describe("saveRange and loadRange", () => {
  it("stores the range in the format the saved-range layer reads, and loads it back", () => {
    const storage = memory();
    expect(saveRange("A2", "E4", storage)).toMatchObject({ ok: true });
    expect(storage.entries.get(SAVED_RANGE_KEY)).toBe('{"start":"A2","end":"E4"}');
    expect(loadRange(storage)).toEqual({ start: "A2", end: "E4", low: 45, high: 64 });
    expect(savedRange(storage)).toEqual({ start: "A2", end: "E4" });
  });

  it("writes nothing for a pair that fails the check", () => {
    const storage = memory('{"start":"C3","end":"G4"}');
    expect(saveRange("E4", "A2", storage)).toEqual({ ok: false, error: "start-above-end" });
    expect(saveRange("x", "A2", storage)).toEqual({ ok: false, error: "invalid-start" });
    expect(storage.entries.get(SAVED_RANGE_KEY)).toBe('{"start":"C3","end":"G4"}');
  });

  it("reports a storage that refuses the write", () => {
    const refusing = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(saveRange("A2", "E4", refusing)).toEqual({ ok: false, error: "storage" });
  });

  it("loads nothing when the stored text is not a usable range", () => {
    for (const value of [
      undefined,
      "",
      "nope",
      "[]",
      "null",
      '{"start":"A2"}',
      '{"start":"A2","end":5}',
      '{"start":"H2","end":"E4"}',
      '{"start":"E4","end":"A2"}',
    ]) {
      expect(loadRange(memory(value))).toBeUndefined();
    }
  });

  it("loads nothing from a storage that throws", () => {
    expect(
      loadRange({
        getItem: () => {
          throw new Error("denied");
        },
      }),
    ).toBeUndefined();
  });
});

describe("clearRange", () => {
  it("forgets the saved range", () => {
    const storage = memory();
    saveRange("A2", "E4", storage);
    expect(clearRange(storage)).toBe(true);
    expect(loadRange(storage)).toBeUndefined();
    expect(savedRange(storage)).toEqual({});
  });

  it("is harmless when nothing is saved, and reports a storage that refuses", () => {
    expect(clearRange(memory())).toBe(true);
    expect(
      clearRange({
        removeItem: () => {
          throw new Error("denied");
        },
      }),
    ).toBe(false);
  });
});
