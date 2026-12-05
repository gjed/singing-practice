import { expand, parse, resolveSettings } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { MAX_SECONDS, addCheckin, beginSung, checkin, hear, isCheckins, loadCheckins, migrateCheckins, withTempo } from "../assets/js/checkin";
import type { CheckinRecord, Rating, Sung } from "../assets/js/checkin";
import { OBJECT_STORES, getAll, replaceAll } from "../assets/js/db";
import type { Factory } from "../assets/js/db";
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
    removeItem: (key: string) => void map.delete(key),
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

  it("records a user routine as mine/<id>, which the validator accepts and the store keeps", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    const record = checkin(playedOf("daily-warm-up"), "comfortable", [sing(undefined, "a/scale", scale)], at) as CheckinRecord;
    expect(record.played).toBe("mine/daily-warm-up");
    expect(isCheckins([record])).toBe(true);
    expect(await addCheckin(record, storage, idb)).toBe(true);
    expect((await loadCheckins(storage, idb)).map((entry) => entry.played)).toEqual(["mine/daily-warm-up"]);
  });

  it("holds how long it was sung, in whole seconds, when that is known", () => {
    const sung = [sing(undefined, "a/scale", scale)];
    expect(checkin("a/scale", "easy", sung, at, 312.6)?.seconds).toBe(313);
    expect(checkin("a/scale", "easy", sung, at, 10 * MAX_SECONDS)?.seconds).toBe(MAX_SECONDS);
    expect(isCheckins([checkin("a/scale", "easy", sung, at, 312)])).toBe(true);
  });

  it("has no duration, not a zero one, when none was given or the one given is not a time", () => {
    const sung = [sing(undefined, "a/scale", scale)];
    for (const seconds of [undefined, Number.NaN, Infinity, -5]) {
      const record = checkin("a/scale", "easy", sung, at, seconds) as CheckinRecord;
      expect(Object.hasOwn(record, "seconds")).toBe(false);
      expect(isCheckins([record])).toBe(true);
    }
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

  it("accepts a record with or without a duration, and checks the duration when there is one", () => {
    expect(bad({})).toBe(true);
    expect(bad({ seconds: 0 })).toBe(true);
    expect(bad({ seconds: 312 })).toBe(true);
    expect(bad({ seconds: MAX_SECONDS })).toBe(true);
    expect(bad({ seconds: MAX_SECONDS + 1 })).toBe(false);
    expect(bad({ seconds: -1 })).toBe(false);
    expect(bad({ seconds: Number.NaN })).toBe(false);
    expect(bad({ seconds: Infinity })).toBe(false);
    expect(bad({ seconds: "312" as never })).toBe(false);
    expect(bad({ seconds: undefined })).toBe(false);
  });

  it("accepts a routine id and favourites as what was played", () => {
    expect(bad({ played: "daily-warm-up" })).toBe(true);
    expect(bad({ played: "favourites" })).toBe(true);
  });

  it("accepts plan/<id> as what was played, and not a deeper path", () => {
    expect(bad({ played: "plan/range-builder" })).toBe(true);
    expect(bad({ played: "plan/range-builder/week-2" })).toBe(false);
    expect(bad({ played: "plan/Range Builder" })).toBe(false);
  });

  it("has no bound on how many records it holds", () => {
    expect(isCheckins(Array.from({ length: 5000 }, () => good))).toBe(true);
  });
});

describe("the store", () => {
  const record = (n: number): CheckinRecord => ({
    at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
    played: "a/scale",
    rating: "easy",
    items: [{ id: "a/scale", tempo: 80, start: "C3", end: "G3", direction: "up", lowest: "C3", highest: "B3" }],
  });
  /** A browser that has IndexedDB but refuses to open it, and one whose open request fails. */
  const refusing: Factory = {
    open: () => {
      throw new DOMException("denied", "SecurityError");
    },
  };
  const failing: Factory = {
    open: () => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.call(request, new Event("error")));
      return request;
    },
  };

  it("adds each record after the ones stored", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    expect(await addCheckin(record(1), storage, idb)).toBe(true);
    expect(await addCheckin(record(2), storage, idb)).toBe(true);
    expect((await loadCheckins(storage, idb)).map((stored) => stored.at)).toEqual([record(1).at, record(2).at]);
  });

  it("keeps more than 500 records, all of them, oldest first", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    await replaceAll(OBJECT_STORES.checkins, Array.from({ length: 600 }, (_, n) => record(n)), idb);
    expect(await addCheckin(record(600), storage, idb)).toBe(true);
    const stored = await loadCheckins(storage, idb);
    expect(stored).toHaveLength(601);
    expect(stored[0]).toEqual(record(0));
    expect(stored[600]).toEqual(record(600));
  });

  it("does not throw or store when the browser refuses IndexedDB, and says so", async () => {
    const storage = memory();
    for (const idb of [refusing, failing]) {
      expect(await addCheckin(record(1), storage, idb)).toBe(false);
      expect(await loadCheckins(storage, idb)).toEqual([]);
    }
    // No IndexedDB at all, as in an old browser: this test environment has none.
    expect(await addCheckin(record(1), storage)).toBe(false);
    expect(await loadCheckins(storage)).toEqual([]);
  });

  it("does not throw when localStorage cannot be read either", async () => {
    const idb = new IDBFactory();
    const blocked = {
      getItem: () => {
        throw new Error("storage is off");
      },
      removeItem: () => undefined,
    };
    expect(await addCheckin(record(1), blocked, idb)).toBe(true);
    expect(await loadCheckins(blocked, idb)).toEqual([record(1)]);
  });

  it("refuses a record the store could not read back, and leaves the list as it was", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    await addCheckin(record(1), storage, idb);
    expect(await addCheckin({ ...record(2), played: "morning_routine" }, storage, idb)).toBe(false);
    expect(await loadCheckins(storage, idb)).toEqual([record(1)]);
  });

  it("reads only the records that are valid", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    await replaceAll(OBJECT_STORES.checkins, [record(1), { ...record(2), rating: "fine" }, record(3)], idb);
    expect((await loadCheckins(storage, idb)).map((stored) => stored.at)).toEqual([record(1).at, record(3).at]);
  });
});

describe("the move from localStorage", () => {
  const record = (n: number): CheckinRecord => ({
    at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(),
    played: "a/scale",
    rating: "easy",
    items: [{ id: "a/scale", tempo: 80, start: "C3", end: "G3", direction: "up", lowest: "C3", highest: "B3" }],
  });
  const list = (count: number) => Array.from({ length: count }, (_, n) => record(n));
  const legacy = (records: unknown) => memory({ [KEYS.checkins]: JSON.stringify(records) });

  it("moves the records to IndexedDB, in order, and removes the key", async () => {
    const [storage, idb] = [legacy(list(3)), new IDBFactory()];
    await migrateCheckins(storage, idb);
    expect(storage.map.has(KEYS.checkins)).toBe(false);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual(list(3));
  });

  it("happens when the history is first read or added to", async () => {
    const [read, idbRead] = [legacy(list(2)), new IDBFactory()];
    expect(await loadCheckins(read, idbRead)).toEqual(list(2));
    expect(read.map.has(KEYS.checkins)).toBe(false);
    const [added, idbAdded] = [legacy(list(2)), new IDBFactory()];
    expect(await addCheckin(record(2), added, idbAdded)).toBe(true);
    expect(await loadCheckins(added, idbAdded)).toEqual(list(3));
    expect(added.map.has(KEYS.checkins)).toBe(false);
  });

  it("moves a history longer than the old cap whole", async () => {
    const [storage, idb] = [legacy(list(500)), new IDBFactory()];
    await migrateCheckins(storage, idb);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toHaveLength(500);
  });

  it("keeps the key when IndexedDB would not take the records, and moves them on a later load", async () => {
    const storage = legacy(list(2));
    await migrateCheckins(storage, {
      open: () => {
        throw new Error("blocked");
      },
    });
    expect(JSON.parse(storage.map.get(KEYS.checkins) as string)).toEqual(list(2));
    const idb = new IDBFactory();
    await migrateCheckins(storage, idb);
    expect(storage.map.has(KEYS.checkins)).toBe(false);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual(list(2));
  });

  it("leaves unreadable text where it is and does not move it", async () => {
    const idb = new IDBFactory();
    for (const raw of ["{not json", JSON.stringify({ not: "a list" }), JSON.stringify([record(1), { ...record(2), rating: "fine" }])]) {
      const storage = memory({ [KEYS.checkins]: raw });
      await migrateCheckins(storage, idb);
      expect(storage.map.get(KEYS.checkins)).toBe(raw);
      // New check-ins are still kept, beside it.
      expect(await addCheckin(record(5), storage, idb)).toBe(true);
      expect(storage.map.get(KEYS.checkins)).toBe(raw);
    }
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual([record(5), record(5), record(5)]);
  });

  it("does nothing when nothing is stored", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    await migrateCheckins(storage, idb);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual([]);
  });

  it("does not duplicate anything when it runs twice", async () => {
    const [storage, idb] = [legacy(list(3)), new IDBFactory()];
    await migrateCheckins(storage, idb);
    storage.setItem(KEYS.checkins, JSON.stringify(list(3)));
    await migrateCheckins(storage, idb);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual(list(3));
    expect(storage.map.has(KEYS.checkins)).toBe(false);
  });

  it("does not duplicate anything when two tabs run it at once", async () => {
    const [storage, idb] = [legacy(list(4)), new IDBFactory()];
    await Promise.all([migrateCheckins(storage, idb), migrateCheckins(storage, idb), loadCheckins(storage, idb)]);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual(list(4));
    expect(storage.map.has(KEYS.checkins)).toBe(false);
  });

  it("adds only what a run that stopped half way had not moved", async () => {
    const [storage, idb] = [legacy(list(4)), new IDBFactory()];
    await replaceAll(OBJECT_STORES.checkins, list(2), idb);
    await migrateCheckins(storage, idb);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual(list(4));
  });
});
