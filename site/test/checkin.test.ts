import { expand, parse, resolveSettings } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { MAX_CHECKINS, addCheckin, beginSung, checkin, hear, isCheckins, loadCheckins, withTempo } from "../assets/js/checkin";
import type { CheckinRecord, Rating, Sung } from "../assets/js/checkin";
import { playedOf } from "../assets/js/routines";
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

const exerciseOf = (source: string): Exercise => {
  const result = parse(source);
  if (!result.ok) throw new Error("parse");
  return result.exercise;
};

const scale = exerciseOf("{title: Scale}\n{defaults: start=C3 end=G3 tempo=80 step=+1 count-in=1bar}\n{cue: [I:2]}\n1 2 3\n");
const siren = exerciseOf("{title: Siren}\n{defaults: start=C3 end=C4 tempo=100 step=+2 count-in=off}\n1~8:4 8~1:4 | r:4\n");

/** What the player does while a run plays: every event of the run fires, in order. */
function sing(before: Sung | undefined, id: string, exercise: Exercise, layer: Record<string, string> = {}, stopAfter = Infinity): Sung {
  const settings = resolveSettings(exercise, { panel: layer });
  let sung = beginSung(before, id, settings);
  for (const event of expand(exercise, settings).slice(0, stopAfter)) sung = hear(sung, event);
  return sung;
}

const at = new Date("2026-12-04T16:30:00Z");

describe("hear", () => {
  const settings = resolveSettings(scale, {});

  it("takes the lowest and the highest note that sounded", () => {
    const sung = sing(undefined, "a/scale", scale);
    // 1 2 3 from C3 up to G3: the last root that fits is D#3, and its third is G3
    expect(sung.lowest).toBe(48);
    expect(sung.highest).toBe(55);
  });

  it("is the notes sung, not the configured range, when the run stops part way", () => {
    const whole = sing(undefined, "a/scale", scale);
    const events = expand(scale, settings);
    const firstNote = events.findIndex((event) => event.kind === "note");
    const part = sing(undefined, "a/scale", scale, {}, firstNote + 3);
    expect(part.lowest).toBe(48);
    expect(part.highest).toBeLessThan(whole.highest as number);
    expect(part.settings.end).toBe(settings.end);
  });

  it("ignores clicks and chords, so a run that never reached a note has none", () => {
    const events = expand(scale, settings);
    const beforeNotes = events.slice(0, events.findIndex((event) => event.kind === "note"));
    expect(beforeNotes.some((event) => event.kind === "click")).toBe(true);
    expect(beforeNotes.some((event) => event.kind === "chord")).toBe(true);
    let sung = beginSung(undefined, "a/scale", settings);
    for (const event of beforeNotes) sung = hear(sung, event);
    expect(sung.lowest).toBeUndefined();
    expect(sung.highest).toBeUndefined();
  });

  it("counts both ends of a glide", () => {
    const sung = hear(beginSung(undefined, "a/siren", resolveSettings(siren, {})), {
      kind: "glide",
      time: 0,
      duration: 2,
      midi: [60, 52],
      repetition: 0,
      root: 52,
    });
    expect([sung.lowest, sung.highest]).toEqual([52, 60]);
  });

  it("goes on from what an earlier run of the same exercise sang, with the settings of the latest", () => {
    const first = sing(undefined, "a/scale", scale, { start: "C3", end: "E3" });
    const second = sing(first, "a/scale", scale, { start: "D3", end: "G3", tempo: "120" });
    expect(second.lowest).toBe(first.lowest);
    expect(second.highest).toBeGreaterThan(first.highest as number);
    expect(second.settings).toMatchObject({ tempo: 120, start: 50, end: 55 });
  });

  it("takes a tempo the panel moved to during the run", () => {
    expect(withTempo(sing(undefined, "a/scale", scale), 120).settings.tempo).toBe(120);
  });
});

describe("checkin", () => {
  const ratings: Rating[] = ["easy", "comfortable", "a-bit-hard", "too-hard"];

  it("holds when it ended, what was played, the rating, and each exercise with its settings and the notes sung", () => {
    const record = checkin("warm-up/siren", "comfortable", [sing(undefined, "warm-up/siren", siren)], at) as CheckinRecord;
    expect(record).toEqual({
      at: "2026-12-04T16:30:00.000Z",
      played: "warm-up/siren",
      rating: "comfortable",
      items: [{ id: "warm-up/siren", tempo: 100, start: "C3", end: "C4", direction: "up-down", lowest: "C3", highest: "C4" }],
    });
    expect(isCheckins([record])).toBe(true);
  });

  it("takes the settings each exercise played with, in queue order, and leaves out one that sang nothing", () => {
    const skipped = beginSung(undefined, "a/siren", resolveSettings(siren, {}));
    const record = checkin(
      "daily-warm-up",
      "a-bit-hard",
      [sing(undefined, "a/scale", scale, { tempo: "90", direction: "down" }), skipped, sing(undefined, "a/siren", siren)],
      at,
    ) as CheckinRecord;
    expect(record.played).toBe("daily-warm-up");
    expect(record.items.map((item) => item.id)).toEqual(["a/scale", "a/siren"]);
    expect(record.items[0]).toMatchObject({ tempo: 90, direction: "down" });
    expect(isCheckins([record])).toBe(true);
  });

  it("records a user routine as mine/<id>, which the validator accepts and the store keeps", () => {
    const storage = memory();
    const record = checkin(playedOf("daily-warm-up"), "comfortable", [sing(undefined, "a/scale", scale)], at) as CheckinRecord;
    expect(record.played).toBe("mine/daily-warm-up");
    expect(isCheckins([record])).toBe(true);
    expect(addCheckin(record, storage)).toBe(true);
    expect(loadCheckins(storage).map((entry) => entry.played)).toEqual(["mine/daily-warm-up"]);
  });

  it("is nothing when nothing was sung, so there is nothing to ask", () => {
    expect(checkin("a/scale", "easy", [], at)).toBeUndefined();
    expect(checkin("a/scale", "easy", [beginSung(undefined, "a/scale", resolveSettings(scale, {}))], at)).toBeUndefined();
  });

  it("is valid for every rating", () => {
    for (const rating of ratings) expect(isCheckins([checkin("favourites", rating, [sing(undefined, "a/scale", scale)], at)])).toBe(true);
  });
});

describe("isCheckins", () => {
  const good = checkin("a/scale", "easy", [sing(undefined, "a/scale", scale)], at) as CheckinRecord;
  const item = good.items[0] as CheckinRecord["items"][number];
  const bad = (change: Partial<CheckinRecord>) => isCheckins([{ ...good, ...change }]);

  it("refuses what is not a list of records of this shape", () => {
    expect(isCheckins([])).toBe(true);
    expect(isCheckins({})).toBe(false);
    expect(isCheckins([null])).toBe(false);
    expect(isCheckins([{ ...good, extra: 1 }])).toBe(false);
    expect(bad({ rating: "fine" as Rating })).toBe(false);
    expect(bad({ at: "yesterday" })).toBe(false);
    expect(bad({ at: "2026-13-45T99:00:00Z" })).toBe(false);
    expect(bad({ played: "Not an id" })).toBe(false);
    expect(bad({ items: [] })).toBe(false);
    expect(bad({ items: [{ ...item, direction: "sideways" as never }] })).toBe(false);
    expect(bad({ items: [{ ...item, lowest: "H9" }] })).toBe(false);
    expect(bad({ items: [{ ...item, lowest: "G4", highest: "C3" }] })).toBe(false);
    expect(bad({ items: [{ ...item, start: "G4", end: "C3" }] })).toBe(false);
    expect(bad({ items: [{ ...item, tempo: 0 }] })).toBe(false);
    expect(bad({ items: [{ ...item, id: "not an id" }] })).toBe(false);
    expect(bad({ items: [{ ...item, extra: true } as never] })).toBe(false);
  });

  it("accepts a routine id and favourites as what was played", () => {
    expect(bad({ played: "daily-warm-up" })).toBe(true);
    expect(bad({ played: "favourites" })).toBe(true);
  });

  it("holds at most MAX_CHECKINS records", () => {
    expect(isCheckins(Array.from({ length: MAX_CHECKINS }, () => good))).toBe(true);
    expect(isCheckins(Array.from({ length: MAX_CHECKINS + 1 }, () => good))).toBe(false);
  });
});

describe("the store", () => {
  const record = (n: number): CheckinRecord => ({
    at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
    played: "a/scale",
    rating: "easy",
    items: [{ id: "a/scale", tempo: 80, start: "C3", end: "G3", direction: "up", lowest: "C3", highest: "B3" }],
  });

  it("adds each record after the ones stored", () => {
    const storage = memory();
    expect(addCheckin(record(1), storage)).toBe(true);
    expect(addCheckin(record(2), storage)).toBe(true);
    expect(loadCheckins(storage).map((stored) => stored.at)).toEqual([record(1).at, record(2).at]);
  });

  it("keeps the last MAX_CHECKINS, dropping the oldest first", () => {
    const storage = memory({ [KEYS.checkins]: JSON.stringify(Array.from({ length: MAX_CHECKINS }, (_, n) => record(n))) });
    expect(addCheckin(record(MAX_CHECKINS), storage)).toBe(true);
    const stored = loadCheckins(storage);
    expect(stored).toHaveLength(MAX_CHECKINS);
    expect(stored[0]).toEqual(record(1));
    expect(stored[MAX_CHECKINS - 1]).toEqual(record(MAX_CHECKINS));
  });

  it("does not throw or store when the browser refuses the write, and says so", () => {
    expect(addCheckin(record(1), memory({}, KEYS.checkins))).toBe(false);
    expect(
      addCheckin(record(1), {
        getItem: () => {
          throw new Error("storage is off");
        },
        setItem: () => undefined,
      }),
    ).toBe(false);
  });

  it("refuses a record the store could not read back, and leaves the list as it was", () => {
    const storage = memory();
    addCheckin(record(1), storage);
    const stored = storage.map.get(KEYS.checkins);
    expect(addCheckin({ ...record(2), played: "morning_routine" }, storage)).toBe(false);
    expect(storage.map.get(KEYS.checkins)).toBe(stored);
    expect(loadCheckins(storage)).toHaveLength(1);
  });

  it("never overwrites what is stored but cannot be read", () => {
    const garbage = memory({ [KEYS.checkins]: "{not json" });
    expect(addCheckin(record(1), garbage)).toBe(false);
    expect(garbage.map.get(KEYS.checkins)).toBe("{not json");
    expect(loadCheckins(garbage)).toEqual([]);
    expect(loadCheckins(memory())).toEqual([]);
  });
});
