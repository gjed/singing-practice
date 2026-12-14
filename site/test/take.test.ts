import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { DB_NAME, OBJECT_STORES, add, get } from "../assets/js/db";
import { MAX_SHIFT } from "../assets/js/latency";
import {
  DEFAULT_STAGE,
  MAX_SECTION,
  STAGES,
  addTake,
  canonical,
  cleanSection,
  countByTrack,
  deleteTake,
  deleteTakesOf,
  exportName,
  extensionFor,
  isTake,
  listTakes,
  loadTake,
  newTake,
  nextName,
  pickRecorderType,
  renameTake,
  setSection,
  setStage,
  stageOf,
} from "../assets/js/take";
import type { TakeRecord } from "../assets/js/take";
import { MAX_DURATION, MAX_TITLE } from "../assets/js/track";

const AT = "2026-12-07T10:00:00.000Z";
const record = (over: Partial<TakeRecord> = {}): TakeRecord => ({
  blob: new Blob(["voice"], { type: "audio/webm" }),
  type: "audio/webm;codecs=opus",
  track: 1,
  name: "Take 1",
  recordedAt: AT,
  duration: 62.4,
  shift: 0.045,
  ...over,
});

describe("isTake", () => {
  it("accepts a good record", () => {
    expect(isTake(record())).toBe(true);
    expect(isTake(record({ shift: 0 }))).toBe(true);
    expect(isTake(record({ type: "" }))).toBe(true);
    expect(isTake(record({ shift: MAX_SHIFT, duration: MAX_DURATION }))).toBe(true);
  });

  it("accepts a stage and a section, and a record with neither", () => {
    for (const stage of STAGES) expect(isTake(record({ stage })), stage).toBe(true);
    expect(isTake(record({ section: "Chorus" }))).toBe(true);
    expect(isTake(record({ stage: "memorised", section: "x".repeat(MAX_SECTION) }))).toBe(true);
    expect(isTake(record())).toBe(true);
  });

  it("refuses a stage that is not in the list and a section that is empty, too long or not text", () => {
    for (const over of [
      { stage: "nearly" },
      { stage: "" },
      { stage: "Learning" },
      { stage: 1 },
      { stage: null },
      { stage: undefined },
      { section: "" },
      { section: "x".repeat(MAX_SECTION + 1) },
      { section: 3 },
      { section: null },
    ]) {
      expect(isTake({ ...record(), ...over }), JSON.stringify(over)).toBe(false);
    }
  });

  it("stays strict about every other field, with the new ones present", () => {
    expect(isTake({ ...record({ stage: "memorised" }), extra: 1 })).toBe(false);
    expect(isTake({ ...record({ section: "Verse" }), kind: "song" })).toBe(false);
    const { shift: _shift, ...lacking } = record({ stage: "memorised", section: "Verse" });
    expect(isTake(lacking)).toBe(false);
  });

  it("refuses what is not a record or has no audio", () => {
    expect(isTake(null)).toBe(false);
    expect(isTake("take")).toBe(false);
    expect(isTake([])).toBe(false);
    expect(isTake({ ...record(), blob: "voice" })).toBe(false);
    expect(isTake(record({ blob: new Blob([]) }))).toBe(false);
  });

  it("refuses a missing or an extra field", () => {
    const { shift: _shift, ...lacking } = record();
    expect(isTake(lacking)).toBe(false);
    expect(isTake({ ...record(), extra: 1 })).toBe(false);
  });

  it("refuses a bad track, name, date, length or shift", () => {
    for (const over of [
      { track: 0 },
      { track: -1 },
      { track: 1.5 },
      { track: "1" as unknown as number },
      { name: "" },
      { name: "x".repeat(MAX_TITLE + 1) },
      { type: 5 as unknown as string },
      { recordedAt: "yesterday" },
      { recordedAt: "2026-13-45T99:00:00.000Z" },
      { duration: 0 },
      { duration: -3 },
      { duration: Number.NaN },
      { duration: MAX_DURATION + 1 },
      { shift: -0.001 },
      { shift: MAX_SHIFT + 0.001 },
      { shift: Number.POSITIVE_INFINITY },
    ]) {
      expect(isTake(record(over)), JSON.stringify(over)).toBe(false);
    }
  });
});

describe("newTake", () => {
  const audio = { blob: new Blob(["voice"]), type: "audio/mp4" };

  it("makes a record from the audio, the track, the length and the shift, with the name tidied and the time given", () => {
    const made = newTake(audio, { track: 4, name: "  Take   2 ", duration: 12.5, shift: 0.03 }, new Date(AT));
    expect(made).toMatchObject({ type: "audio/mp4", track: 4, name: "Take 2", recordedAt: AT, duration: 12.5, shift: 0.03 });
    expect(made?.blob.size).toBe(5);
  });

  it("is in the learning stage, which no field says, and carries the section it is given, tidied", () => {
    const now = new Date(AT);
    const plain = newTake(audio, { track: 1, name: "a", duration: 1, shift: 0 }, now);
    expect(plain).not.toHaveProperty("stage");
    expect(plain).not.toHaveProperty("section");
    expect(plain && stageOf(plain)).toBe(DEFAULT_STAGE);
    expect(newTake(audio, { track: 1, name: "a", duration: 1, shift: 0, section: "  Verse   2 " }, now)).toMatchObject({ section: "Verse 2" });
    expect(newTake(audio, { track: 1, name: "a", duration: 1, shift: 0, section: "   " }, now)).not.toHaveProperty("section");
  });

  it("refuses a take with no audio, no name, no length or a shift that is not a latency", () => {
    const now = new Date(AT);
    expect(newTake({ blob: new Blob([]), type: "audio/mp4" }, { track: 1, name: "a", duration: 1, shift: 0 }, now)).toBeUndefined();
    expect(newTake(audio, { track: 1, name: "  ", duration: 1, shift: 0 }, now)).toBeUndefined();
    expect(newTake(audio, { track: 1, name: "a", duration: 0, shift: 0 }, now)).toBeUndefined();
    expect(newTake(audio, { track: 1, name: "a", duration: 1, shift: 5 }, now)).toBeUndefined();
  });
});

describe("stages", () => {
  it("are a fixed list in the order a singer goes through them, and a take with none is learning", () => {
    expect(STAGES).toEqual(["learning", "getting-there", "memorised"]);
    expect(DEFAULT_STAGE).toBe("learning");
    expect(stageOf({})).toBe("learning");
    expect(stageOf({ stage: "memorised" })).toBe("memorised");
  });

  it("are stored without the field for learning", () => {
    expect(canonical(record({ stage: "learning" }))).not.toHaveProperty("stage");
    expect(canonical(record({ stage: "getting-there" }))).toHaveProperty("stage", "getting-there");
    expect(canonical(record())).not.toHaveProperty("stage");
  });

  it("tidy a section, cut a long one, and read nothing as none", () => {
    expect(cleanSection("  Pre   chorus ")).toBe("Pre chorus");
    expect(cleanSection("   ")).toBeUndefined();
    expect(cleanSection("s".repeat(100))).toHaveLength(MAX_SECTION);
  });
});

describe("nextName", () => {
  const label = (n: number): string => `Take ${n}`;

  it("counts on from the takes there are", () => {
    expect(nextName(label, [])).toBe("Take 1");
    expect(nextName(label, ["Take 1", "Take 2"])).toBe("Take 3");
  });

  it("does not repeat a name that is still there after a take was deleted", () => {
    expect(nextName(label, ["Take 1", "Take 3"])).toBe("Take 4");
    expect(nextName(label, ["Take 3", "Take 2"])).toBe("Take 4");
    expect(nextName(label, ["Verse", "Take 2"])).toBe("Take 3");
  });
});

describe("the recorder's type and the export", () => {
  it("picks the first supported type, in the order of preference, or none", () => {
    expect(pickRecorderType(() => true)).toBe("audio/webm;codecs=opus");
    expect(pickRecorderType((type) => type.startsWith("audio/mp4"))).toBe("audio/mp4;codecs=mp4a.40.2");
    expect(pickRecorderType((type) => type === "audio/mp4")).toBe("audio/mp4");
    expect(pickRecorderType(() => false)).toBeUndefined();
  });

  it("gives a file extension for the type, ignoring its parameters", () => {
    expect(extensionFor("audio/webm;codecs=opus")).toBe("webm");
    expect(extensionFor("audio/WEBM")).toBe("webm");
    expect(extensionFor("audio/mp4")).toBe("m4a");
    expect(extensionFor("audio/mp4;codecs=mp4a.40.2")).toBe("m4a");
    expect(extensionFor("audio/ogg; codecs=opus")).toBe("ogg");
    expect(extensionFor("audio/mpeg")).toBe("mp3");
    expect(extensionFor("audio/wav")).toBe("wav");
    expect(extensionFor("")).toBe("audio");
    expect(extensionFor("application/x-unknown")).toBe("audio");
  });

  it("names the exported file after the take, without characters a file name cannot hold", () => {
    expect(exportName("Take 1", "audio/webm;codecs=opus")).toBe("Take 1.webm");
    expect(exportName("A/B: take?", "audio/mp4")).toBe("A-B- take.m4a");
    expect(exportName("  ..hidden.. ", "audio/mp4")).toBe("hidden.m4a");
    expect(exportName("///", "audio/ogg")).toBe("take.ogg");
  });
});

describe("countByTrack", () => {
  it("counts the takes of each track", () => {
    const counts = countByTrack([{ track: 1 }, { track: 2 }, { track: 1 }]);
    expect(counts.get(1)).toBe(2);
    expect(counts.get(2)).toBe(1);
    expect(counts.get(3)).toBeUndefined();
  });
});

describe("the takes on the device", () => {
  it("add a take and list it without its audio, oldest first", async () => {
    const idb = new IDBFactory();
    const first = await addTake(record({ name: "Take 1" }), idb);
    const second = await addTake(record({ name: "Take 2", track: 2, shift: 0.1 }), idb);
    expect(first.id).not.toEqual(second.id);
    expect(await listTakes(idb)).toEqual([
      { id: first.id, track: 1, name: "Take 1", recordedAt: AT, duration: 62.4, shift: 0.045, stage: "learning", transpose: 0, size: 5, type: "audio/webm;codecs=opus" },
      { id: second.id, track: 2, name: "Take 2", recordedAt: AT, duration: 62.4, shift: 0.1, stage: "learning", transpose: 0, size: 5, type: "audio/webm;codecs=opus" },
    ]);
    expect(Object.keys((await listTakes(idb))[0] ?? {})).not.toContain("blob");
    expect(await listTakes(new IDBFactory())).toEqual([]);
  });

  it("record the semitones a take was sung at, and leave out zero", async () => {
    const over = { track: 1, name: "Take 1", duration: 10, shift: 0.05 };
    const audio = { blob: new Blob(["voice"]), type: "audio/webm" };
    expect(newTake(audio, { ...over, transpose: 2 }, new Date(AT))?.transpose).toBe(2);
    expect(newTake(audio, { ...over, transpose: 0 }, new Date(AT))).not.toHaveProperty("transpose");
    expect(newTake(audio, over, new Date(AT))).not.toHaveProperty("transpose");
    expect(newTake(audio, { ...over, transpose: 7 }, new Date(AT))).toBeUndefined();
    expect(newTake(audio, { ...over, transpose: 1.5 }, new Date(AT))).toBeUndefined();
    const idb = new IDBFactory();
    const info = await addTake(record({ transpose: -2 }), idb);
    expect(info.transpose).toBe(-2);
    expect((await listTakes(idb))[0]?.transpose).toBe(-2);
  });

  it("keep the audio and its type, read back by the key", async () => {
    const idb = new IDBFactory();
    const info = await addTake(record(), idb);
    const loaded = await loadTake(info.id, idb);
    expect(await loaded?.blob.text()).toBe("voice");
    expect(loaded?.type).toBe("audio/webm;codecs=opus");
    expect(await loadTake(999, idb)).toBeUndefined();
  });

  it("leave out, and do not load, a record that is not a take", async () => {
    const idb = new IDBFactory();
    const bad = await add(OBJECT_STORES.takes, { blob: "no", name: "x" }, idb);
    const good = await addTake(record(), idb);
    expect((await listTakes(idb)).map((take) => take.id)).toEqual([good.id]);
    expect(await loadTake(typeof bad === "number" ? bad : -1, idb)).toBeUndefined();
  });

  it("rename one take and keep its audio, shift and track", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record({ name: "a" }), idb);
    const b = await addTake(record({ name: "b" }), idb);
    expect(await renameTake(a.id, "  Verse   one ", idb)).toBe(true);
    expect((await listTakes(idb)).map((take) => take.name)).toEqual(["Verse one", "b"]);
    expect(await loadTake(a.id, idb).then((loaded) => loaded?.blob.text())).toBe("voice");
    expect((await listTakes(idb))[0]).toMatchObject({ track: 1, shift: 0.045 });
    expect(b.id).toBeDefined();
  });

  it("refuse an empty name, and do not bring back a take that was deleted meanwhile", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record({ name: "a" }), idb);
    expect(await renameTake(a.id, "   ", idb)).toBe(false);
    expect((await listTakes(idb))[0]?.name).toBe("a");
    await deleteTake(a.id, idb);
    expect(await renameTake(a.id, "back", idb)).toBe(false);
    expect(await listTakes(idb)).toEqual([]);
    expect(await get(OBJECT_STORES.takes, a.id, idb)).toBeUndefined();
  });

  it("delete one take and not mind one that is not there", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record({ name: "a" }), idb);
    const b = await addTake(record({ name: "b" }), idb);
    await deleteTake(a.id, idb);
    await deleteTake(a.id, idb);
    expect((await listTakes(idb)).map((take) => take.id)).toEqual([b.id]);
  });

  it("delete the takes of one track and leave the others", async () => {
    const idb = new IDBFactory();
    await addTake(record({ name: "a", track: 1 }), idb);
    const other = await addTake(record({ name: "b", track: 2 }), idb);
    await addTake(record({ name: "c", track: 1 }), idb);
    expect(await deleteTakesOf(1, idb)).toBe(2);
    expect((await listTakes(idb)).map((take) => take.id)).toEqual([other.id]);
    expect(await deleteTakesOf(1, idb)).toBe(0);
  });

  it("read a take of the old shape, with no stage, as learning, and keep it as it was stored", async () => {
    // A device that has the takes of #178 and nothing newer: version 3 of the database, with the three stores and no step to run.
    const idb = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const open = idb.open(DB_NAME, 3);
      open.onupgradeneeded = () => {
        for (const store of [OBJECT_STORES.checkins, OBJECT_STORES.tracks, OBJECT_STORES.takes]) open.result.createObjectStore(store, { autoIncrement: true });
      };
      open.onsuccess = () => {
        const put = open.result.transaction(OBJECT_STORES.takes, "readwrite");
        put.objectStore(OBJECT_STORES.takes).add(record({ name: "Old take" }));
        put.oncomplete = () => {
          open.result.close();
          resolve();
        };
        put.onerror = () => reject(put.error);
      };
      open.onerror = () => reject(open.error);
    });
    const [old] = await listTakes(idb);
    expect(old).toMatchObject({ name: "Old take", stage: "learning" });
    expect(old).not.toHaveProperty("section");
    expect(await loadTake(old?.id ?? 0, idb).then((loaded) => loaded?.blob.text())).toBe("voice");
    expect(Object.keys((await get<Record<string, unknown>>(OBJECT_STORES.takes, old?.id ?? 0, idb)) ?? {})).not.toContain("stage");
  });

  it("change the stage of one take and keep its audio, name and the others", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record({ name: "a", section: "Verse" }), idb);
    const b = await addTake(record({ name: "b" }), idb);
    expect(await setStage(a.id, "memorised", idb)).toBe(true);
    expect((await listTakes(idb)).map((take) => take.stage)).toEqual(["memorised", "learning"]);
    expect((await listTakes(idb))[0]).toMatchObject({ name: "a", section: "Verse", shift: 0.045 });
    expect(await loadTake(a.id, idb).then((loaded) => loaded?.blob.text())).toBe("voice");
    expect(isTake(await get(OBJECT_STORES.takes, a.id, idb))).toBe(true);

    expect(await setStage(a.id, "learning", idb)).toBe(true);
    expect(await get<Record<string, unknown>>(OBJECT_STORES.takes, a.id, idb)).not.toHaveProperty("stage");
    expect((await listTakes(idb))[0]?.stage).toBe("learning");
    expect((await listTakes(idb))[1]).toMatchObject({ id: b.id, stage: "learning" });
  });

  it("refuse a stage that is not in the list, and do not bring back a take that was deleted meanwhile", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record(), idb);
    expect(await setStage(a.id, "nearly" as never, idb)).toBe(false);
    expect((await listTakes(idb))[0]?.stage).toBe("learning");
    await deleteTake(a.id, idb);
    expect(await setStage(a.id, "memorised", idb)).toBe(false);
    expect(await setSection(a.id, "Verse", idb)).toBe(false);
    expect(await listTakes(idb)).toEqual([]);
  });

  it("set, tidy and take off a section, keeping the stage", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record({ stage: "getting-there" }), idb);
    expect(await setSection(a.id, "  Pre   chorus ", idb)).toBe(true);
    expect((await listTakes(idb))[0]).toMatchObject({ section: "Pre chorus", stage: "getting-there" });
    expect(await setSection(a.id, "  ", idb)).toBe(true);
    const [after] = await listTakes(idb);
    expect(after).not.toHaveProperty("section");
    expect(after?.stage).toBe("getting-there");
    expect(isTake(await get(OBJECT_STORES.takes, a.id, idb))).toBe(true);
  });

  it("keep the stage and the section when a take is renamed", async () => {
    const idb = new IDBFactory();
    const a = await addTake(record({ stage: "memorised", section: "Chorus" }), idb);
    expect(await renameTake(a.id, "Final", idb)).toBe(true);
    expect((await listTakes(idb))[0]).toMatchObject({ name: "Final", stage: "memorised", section: "Chorus" });
  });

  it("reject, and never throw, in a browser that refuses IndexedDB", async () => {
    const refusing = {
      open: () => {
        throw new DOMException("denied", "SecurityError");
      },
    };
    await expect(listTakes(refusing)).rejects.toBeInstanceOf(Error);
    await expect(addTake(record(), refusing)).rejects.toBeInstanceOf(Error);
    await expect(loadTake(1, refusing)).rejects.toBeInstanceOf(Error);
    await expect(renameTake(1, "a", refusing)).rejects.toBeInstanceOf(Error);
    await expect(setStage(1, "memorised", refusing)).rejects.toBeInstanceOf(Error);
    await expect(setSection(1, "Verse", refusing)).rejects.toBeInstanceOf(Error);
    await expect(deleteTake(1, refusing)).rejects.toBeInstanceOf(Error);
    await expect(deleteTakesOf(1, refusing)).rejects.toBeInstanceOf(Error);
  });
});
