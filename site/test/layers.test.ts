import { expand, formatNote, hasRepetition, parse } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { nudge } from "../assets/js/keys";
import { SAVED_RANGE_KEY, loopOf, planRange, rangeSource, savedRange, searchWith, semitonesNeeded, urlLayer } from "../assets/js/layers";

const storage = (value: string | null) => ({ getItem: (key: string) => (key === SAVED_RANGE_KEY ? value : null) });

describe("urlLayer", () => {
  it("reads settings and parameters by name", () => {
    expect(urlLayer("?tempo=90&start=A2&scale=minor")).toEqual({ tempo: "90", start: "A2", scale: "minor" });
    expect(urlLayer("")).toEqual({});
  });

  it("decodes a sharp and a sign, and puts back the plus a query turned into a space", () => {
    expect(urlLayer("?end=F%234&step=%2B2")).toEqual({ end: "F#4", step: "+2" });
    expect(urlLayer("?step=+2")).toEqual({ step: "+2" });
  });

  it("keeps the first value of a repeated key and own properties such as __proto__", () => {
    expect(urlLayer("?tempo=90&tempo=80")).toEqual({ tempo: "90" });
    expect(Object.keys(urlLayer("?__proto__=x"))).toEqual(["__proto__"]);
  });
});

describe("searchWith", () => {
  it("writes the panel values over the query and keeps the rest", () => {
    const search = searchWith("?tempo=90&utm=1", { tempo: "80", start: "F#2", step: "+2" });
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ tempo: "80", utm: "1", start: "F#2", step: "+2" });
    expect(urlLayer(search)).toMatchObject({ start: "F#2", step: "+2" });
  });

  it("is empty when there is nothing to write", () => {
    expect(searchWith("", {})).toBe("");
  });
});

describe("loopOf", () => {
  it("is on for loop=1 only, and off by default", () => {
    expect(loopOf(urlLayer("?loop=1"))).toBe(true);
    expect(loopOf(urlLayer("?loop=0"))).toBe(false);
    expect(loopOf(urlLayer("?loop=on"))).toBe(false);
    expect(loopOf({})).toBe(false);
  });

  it("reads the panel over the URL, and travels in the query", () => {
    expect(loopOf({ ...urlLayer("?loop=1"), loop: "0" })).toBe(false);
    expect(loopOf(urlLayer(searchWith("", { loop: "1", tempo: "90" })))).toBe(true);
  });
});

describe("savedRange", () => {
  it("reads start and end", () => {
    expect(savedRange(storage('{"start":"A2","end":"E4"}'))).toEqual({ start: "A2", end: "E4" });
  });

  it("is empty when nothing is saved or the text is not a range", () => {
    for (const value of [null, "", "nope", "[]", "42", "null", '{"start":3,"end":null}']) {
      expect(savedRange(storage(value))).toEqual({});
    }
  });

  it("keeps only start and end, and survives a storage that throws", () => {
    expect(savedRange(storage('{"start":"A2","tempo":"200"}'))).toEqual({ start: "A2" });
    expect(
      savedRange({
        getItem: () => {
          throw new Error("denied");
        },
      }),
    ).toEqual({});
  });
});

const exerciseOf = (source: string) => {
  const result = parse(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
};

// A 16-semitone pattern (1 up to 10 in major) whose own range is C3 to C5, like Rossini run, and a 7-semitone one.
const wide = exerciseOf("{title: Wide}\n{defaults: start=C3 end=C5}\n1 5 10\n");
const narrow = exerciseOf("{title: Narrow}\n{defaults: start=C3 end=C5}\n1 2 3 4 5\n");
const c3c4 = { start: "C3", end: "C4" };

describe("semitonesNeeded", () => {
  it("is the distance from the root to the highest sung note", () => {
    expect(semitonesNeeded(wide, planRange(wide, {}).settings)).toBe(16);
    expect(semitonesNeeded(narrow, planRange(narrow, {}).settings)).toBe(7);
  });
});

describe("rangeSource", () => {
  it("names the highest layer that sets a range the engine takes", () => {
    expect(rangeSource(wide, {})).toBe("defaults");
    expect(rangeSource(wide, { saved: c3c4 })).toBe("saved");
    expect(rangeSource(wide, { saved: c3c4, url: { start: "A2" } })).toBe("url");
    expect(rangeSource(wide, { saved: c3c4, url: { start: "A2" }, panel: { voice: "tenor" } })).toBe("panel");
  });

  it("skips a layer that sets no range, or one the engine ignores", () => {
    expect(rangeSource(wide, { saved: c3c4, url: { tempo: "90" }, panel: { start: "C5", end: "C3" } })).toBe("saved");
    expect(rangeSource(wide, { saved: { start: "nope" } })).toBe("defaults");
  });
});

describe("planRange", () => {
  it("uses the exercise's own range when the saved range is too narrow, and says so", () => {
    const plan = planRange(wide, { saved: c3c4 });
    expect([formatNote(plan.settings.start), formatNote(plan.settings.end)]).toEqual(["C3", "C5"]);
    expect(plan.notice).toEqual({ kind: "saved", needed: 16, available: 12 });
    expect(hasRepetition(expand(wide, plan.settings))).toBe(true);
  });

  it("keeps the other layers when the saved range is dropped", () => {
    const plan = planRange(wide, { saved: c3c4, url: { tempo: "90" }, panel: { step: "+3" } });
    expect(plan.settings).toMatchObject({ tempo: 90, step: 3 });
    expect(plan.notice?.kind).toBe("saved");
  });

  it("never sings above the end of the range it falls back to", () => {
    const { settings } = planRange(wide, { saved: c3c4 });
    const top = Math.max(...expand(wide, settings).flatMap((e) => (e.kind === "note" ? [e.midi] : [])));
    expect(top).toBeLessThanOrEqual(settings.end);
  });

  it("keeps a range set in the panel or the URL and tells the singer there is no repetition", () => {
    for (const layers of [{ url: c3c4 }, { panel: c3c4 }, { saved: { start: "C2", end: "C6" }, panel: c3c4 }]) {
      const plan = planRange(wide, layers);
      expect([formatNote(plan.settings.start), formatNote(plan.settings.end)]).toEqual(["C3", "C4"]);
      expect(plan.notice).toEqual({ kind: "set", needed: 16, available: 12 });
      expect(hasRepetition(expand(wide, plan.settings))).toBe(false);
    }
  });

  it("moves End up to make room when a typed Start leaves the range too narrow", () => {
    for (const layers of [{ saved: c3c4, panel: { start: "D4" } }, { panel: { start: "D4" } }, { saved: c3c4, url: { start: "D4" } }]) {
      const plan = planRange(wide, layers);
      expect([formatNote(plan.settings.start), formatNote(plan.settings.end)]).toEqual(["D4", "F#5"]);
      expect(plan.notice).toBeUndefined();
      expect(hasRepetition(expand(wide, plan.settings))).toBe(true);
    }
  });

  it("moves Start down to make room when a typed End leaves the range too narrow", () => {
    const plan = planRange(wide, { saved: c3c4, panel: { end: "B3" } });
    expect([formatNote(plan.settings.start), formatNote(plan.settings.end)]).toEqual(["G2", "B3"]);
    expect(plan.notice).toBeUndefined();
    expect(hasRepetition(expand(wide, plan.settings))).toBe(true);
  });

  it("does not apply a typed end that leaves no room above or below it", () => {
    const high = planRange(wide, { saved: c3c4, panel: { start: "C9" } });
    expect([formatNote(high.settings.start), formatNote(high.settings.end)]).toEqual(["C3", "C5"]);
    expect(high.notice?.kind).toBe("saved");
    const low = planRange(wide, { saved: c3c4, panel: { end: "C0" } });
    expect([formatNote(low.settings.start), formatNote(low.settings.end)]).toEqual(["C3", "C5"]);
    expect(low.notice?.kind).toBe("saved");
  });

  it("has no notice when the range fits, and clears it once it does", () => {
    expect(planRange(narrow, { saved: c3c4 })).toEqual({ settings: expect.objectContaining({ end: 60 }) });
    expect(planRange(narrow, { saved: c3c4 }).notice).toBeUndefined();
    expect(planRange(wide, { url: c3c4 }).notice).toBeDefined();
    expect(planRange(wide, { url: c3c4, panel: { end: "C5" } }).notice).toBeUndefined();
    expect(planRange(wide, {}).notice).toBeUndefined();
  });

  it("moves the range that is played when the singer transposes from the fallback", () => {
    const patch = nudge("ArrowRight", planRange(wide, { saved: c3c4 }).settings);
    expect(patch).toEqual({ start: "C#3", end: "C#5" });
    const moved = planRange(wide, { saved: c3c4, panel: patch ?? {} });
    expect(moved.notice).toBeUndefined();
    expect([formatNote(moved.settings.start), formatNote(moved.settings.end)]).toEqual(["C#3", "C#5"]);
  });
});
