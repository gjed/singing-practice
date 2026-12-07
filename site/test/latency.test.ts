import { describe, expect, it } from "vitest";
import { LATENCY_KEY, MAX_SHIFT, isLatency, onBackingTime, readLatency, reportedBy, roundTrip, saveLatency, startOffset } from "../assets/js/latency";
import { KEYS } from "../assets/js/storage";

function memory(entries: Record<string, string> = {}, refuse = false) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error("quota");
      map.set(key, value);
    },
  };
}

const NOW = new Date("2026-12-07T10:00:00.000Z");

describe("the round trip", () => {
  it("is the sum of the stages the browser reports, in seconds to the millisecond", () => {
    expect(roundTrip({ baseLatency: 0.01, outputLatency: 0.02, inputLatency: 0.0155 })).toBe(0.046);
    expect(roundTrip({ outputLatency: 0.04 })).toBe(0.04);
  });

  it("counts a stage the browser does not report as nothing, so the shift is too small and not too large", () => {
    expect(roundTrip({})).toBe(0);
    expect(roundTrip({ baseLatency: 0.01, outputLatency: Number.NaN, inputLatency: -1 })).toBe(0.01);
  });

  it("never passes the most a take can be shifted", () => {
    expect(roundTrip({ outputLatency: 5 })).toBe(MAX_SHIFT);
  });

  it("is read from the context and the microphone track's settings, leaving out what is missing or zero", () => {
    expect(reportedBy({ baseLatency: 0.005, outputLatency: 0 }, { latency: 0.012 })).toEqual({ baseLatency: 0.005, inputLatency: 0.012 });
    expect(reportedBy({})).toEqual({});
    expect(roundTrip(reportedBy({ baseLatency: 0.005, outputLatency: 0.03 }, { latency: 0.01 }))).toBe(0.045);
  });
});

describe("the shift of a take", () => {
  it("starts the take that far into its audio, never before its start or after its end", () => {
    expect(startOffset(0.045, 60)).toBe(0.045);
    expect(startOffset(0, 60)).toBe(0);
    expect(startOffset(-1, 60)).toBe(0);
    expect(startOffset(0.5, 0.2)).toBe(0.2);
    expect(startOffset(0.5, 0)).toBe(0);
  });

  it("puts a moment of the take on the backing track's timeline that much earlier", () => {
    expect(onBackingTime(10.045, 0.045)).toBeCloseTo(10, 10);
    expect(onBackingTime(0.01, 0.045)).toBe(0);
    expect(onBackingTime(3, 0)).toBe(3);
  });
});

describe("the kept measurement", () => {
  it("is none until one is saved", () => {
    expect(readLatency(memory())).toBeUndefined();
  });

  it("is saved and read back", () => {
    const storage = memory();
    expect(saveLatency(0.046, NOW, storage)).toEqual({ seconds: 0.046, measuredAt: NOW.toISOString() });
    expect(readLatency(storage)).toEqual({ seconds: 0.046, measuredAt: NOW.toISOString() });
  });

  it("is replaced by a later one", () => {
    const storage = memory();
    saveLatency(0.046, NOW, storage);
    saveLatency(0.08, new Date("2026-12-08T10:00:00.000Z"), storage);
    expect(readLatency(storage)?.seconds).toBe(0.08);
  });

  it("is not saved when the figure is no latency or the browser refuses, and says so", () => {
    expect(saveLatency(-1, NOW, memory())).toBeUndefined();
    expect(saveLatency(MAX_SHIFT + 1, NOW, memory())).toBeUndefined();
    expect(saveLatency(Number.NaN, NOW, memory())).toBeUndefined();
    expect(saveLatency(0.04, NOW, memory({}, true))).toBeUndefined();
  });

  it("is none when what is kept is damaged", () => {
    for (const raw of ["", "not json", "null", "[]", "5", JSON.stringify({ seconds: 2, measuredAt: NOW.toISOString() }), JSON.stringify({ seconds: 0.04 }), JSON.stringify({ seconds: 0.04, measuredAt: NOW.toISOString(), extra: 1 })]) {
      expect(readLatency(memory({ [LATENCY_KEY]: raw })), raw).toBeUndefined();
    }
    expect(isLatency({ seconds: 0.04, measuredAt: NOW.toISOString() })).toBe(true);
  });

  it("is none, not an error, when the browser will not give its storage at all", () => {
    expect(readLatency()).toBeUndefined();
    expect(saveLatency(0.04, NOW)).toBeUndefined();
  });

  it("is not one of the keys the backup carries", () => {
    expect(Object.values(KEYS)).not.toContain(LATENCY_KEY);
  });
});
