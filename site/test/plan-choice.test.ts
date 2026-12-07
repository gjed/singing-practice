import { describe, expect, it } from "vitest";
import { WEEK, choose, defaultDays, isChoice, loadChoice, saveChoice, withDay, withStart } from "../assets/js/plan-choice";
import { KEYS } from "../assets/js/store-keys";

function memory(entries: Record<string, string> = {}, failOn?: string) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === failOn) throw new Error("quota");
      map.set(key, value);
    },
  };
}

const CHOICE = { plan: "range-builder", start: "2026-12-07", days: [1, 3, 5, 0] as const };

describe("a choice", () => {
  it("is usable with a plan id, a start that is a day and different weekdays", () => {
    expect(isChoice(CHOICE)).toBe(true);
    expect(isChoice({ ...CHOICE, days: [] })).toBe(true);
    expect(isChoice({ ...CHOICE, start: "2028-02-29" })).toBe(true);
  });

  it("is not usable with a start that is not on the calendar, or a weekday out of range", () => {
    expect(isChoice({ ...CHOICE, start: "2027-02-29" })).toBe(false);
    expect(isChoice({ ...CHOICE, start: "2026-12-7" })).toBe(false);
    expect(isChoice({ ...CHOICE, days: [7] })).toBe(false);
    expect(isChoice({ ...CHOICE, days: [1.5] })).toBe(false);
    expect(isChoice(null)).toBe(false);
  });

  it("is checked against the library's plans when they are given", () => {
    expect(isChoice(CHOICE, ["range-builder"])).toBe(true);
    expect(isChoice(CHOICE, ["agility-starter"])).toBe(false);
  });
});

describe("choosing", () => {
  it("starts a first choice on the day given, with days spread through the week for the sessions a week", () => {
    expect(choose({ id: "range-builder", sessionsPerWeek: 4 }, "2026-12-07")).toEqual({ plan: "range-builder", start: "2026-12-07", days: [1, 3, 5, 0] });
    expect(choose({ id: "daily-warm-up-habit", sessionsPerWeek: 7 }, "2026-12-07").days).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("gives every sessions-a-week count of the library days of its own, as many as it asks, all different", () => {
    for (let n = 1; n <= 7; n += 1) {
      const days = defaultDays(n);
      expect(days).toHaveLength(n);
      expect(new Set(days).size).toBe(n);
    }
  });

  it("keeps the practice days of the choice it replaces", () => {
    expect(choose({ id: "agility-starter", sessionsPerWeek: 4 }, "2026-12-10", { plan: "range-builder", start: "2026-12-07", days: [2, 6] })).toEqual({
      plan: "agility-starter",
      start: "2026-12-10",
      days: [2, 6],
    });
  });

  it("turns a weekday on or off and keeps the days in the order of the week, Monday first", () => {
    expect(withDay(CHOICE, 2, true).days).toEqual([1, 2, 3, 5, 0]);
    expect(withDay(CHOICE, 0, false).days).toEqual([1, 3, 5]);
    expect(withDay(CHOICE, 1, true).days).toEqual([1, 3, 5, 0]);
    expect([...WEEK]).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("moves the start", () => {
    expect(withStart(CHOICE, "2026-12-14").start).toBe("2026-12-14");
  });
});

describe("the stored choice", () => {
  it("is read back as saved", () => {
    const storage = memory();
    expect(saveChoice(CHOICE, storage)).toBe(true);
    expect(loadChoice(storage)).toEqual({ plan: "range-builder", start: "2026-12-07", days: [1, 3, 5, 0] });
  });

  it("is none when nothing usable is stored", () => {
    expect(loadChoice(memory())).toBeUndefined();
    expect(loadChoice(memory({ [KEYS.plan]: "{ nope" }))).toBeUndefined();
    expect(loadChoice(memory({ [KEYS.plan]: JSON.stringify({ ...CHOICE, start: "2026-13-01" }) }))).toBeUndefined();
    expect(loadChoice({ getItem: () => { throw new Error("denied"); } })).toBeUndefined();
  });

  it("writes nothing for a choice that is not usable or that the browser refuses", () => {
    const storage = memory();
    expect(saveChoice({ ...CHOICE, start: "soon" }, storage)).toBe(false);
    expect(storage.map.size).toBe(0);
    expect(saveChoice(CHOICE, memory({}, KEYS.plan))).toBe(false);
  });
});
