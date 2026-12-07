import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { OBJECT_STORES, add, get } from "../assets/js/db";
import type { Factory } from "../assets/js/db";
import {
  DEFAULT_KIND,
  KINDS,
  MAX_DURATION,
  MAX_KEY,
  MAX_TITLE,
  QUOTA_WARNING,
  addTrack,
  cleanKey,
  cleanTitle,
  deleteTrack,
  editTrack,
  formatDuration,
  formatSize,
  isAudioType,
  isTrack,
  kindOf,
  listTracks,
  loadAudio,
  newTrack,
  passesThreshold,
  titleOf,
} from "../assets/js/track";
import type { TrackRecord } from "../assets/js/track";

const AT = "2026-12-05T10:00:00.000Z";
const record = (over: Partial<TrackRecord> = {}): TrackRecord => ({ blob: new Blob(["abc"], { type: "audio/mpeg" }), type: "audio/mpeg", title: "Autumn Leaves", duration: 200.4, addedAt: AT, ...over });
const file = (name: string, content = "audio", type = "audio/mpeg"): Blob & { name: string } => Object.assign(new Blob([content], { type }), { name });
const text = (blob: Blob): Promise<string> => blob.text();

describe("titleOf", () => {
  it("is the file name without its extension", () => {
    expect(titleOf("Autumn Leaves.mp3")).toBe("Autumn Leaves");
    expect(titleOf("a.b.flac")).toBe("a.b");
    expect(titleOf("no extension")).toBe("no extension");
    expect(titleOf(".mp3")).toBe(".mp3");
    expect(titleOf("  spaced   out .wav")).toBe("spaced out");
    expect(titleOf("x".repeat(500) + ".mp3")).toHaveLength(MAX_TITLE);
  });
});

describe("cleanTitle and cleanKey", () => {
  it("tidy the spaces, cut long text, and read nothing as no title or no key", () => {
    expect(cleanTitle("  My   song ")).toBe("My song");
    expect(cleanTitle("   ")).toBe("");
    expect(cleanKey(" G   minor ")).toBe("G minor");
    expect(cleanKey("  ")).toBeUndefined();
    expect(cleanKey("k".repeat(100))).toHaveLength(MAX_KEY);
  });
});

describe("isAudioType", () => {
  it("accepts audio and a file the browser gave no type, and nothing else", () => {
    expect(isAudioType("audio/mpeg")).toBe(true);
    expect(isAudioType("")).toBe(true);
    expect(isAudioType("text/plain")).toBe(false);
    expect(isAudioType("video/mp4")).toBe(false);
    expect(isAudioType("application/pdf")).toBe(false);
  });
});

describe("isTrack", () => {
  it("accepts a record with and without a key", () => {
    expect(isTrack(record())).toBe(true);
    expect(isTrack(record({ key: "G minor" }))).toBe(true);
    expect(isTrack(record({ type: "" }))).toBe(true);
  });

  it("accepts a kind, with or without a key, and refuses one that is not in the list", () => {
    for (const kind of KINDS) {
      expect(isTrack(record({ kind })), kind).toBe(true);
      expect(isTrack(record({ kind, key: "G minor" })), kind).toBe(true);
    }
    for (const kind of ["", "Song", "backing", 1, null, undefined]) expect(isTrack({ ...record(), kind }), String(kind)).toBe(false);
    expect(isTrack({ ...record({ kind: "instrumental" }), extra: 1 })).toBe(false);
  });

  it("refuses what is not a track", () => {
    const bad: unknown[] = [
      null,
      "x",
      [],
      {},
      { ...record(), blob: "abc" },
      { ...record(), extra: 1 },
      { ...record(), title: "" },
      { ...record(), title: "t".repeat(MAX_TITLE + 1) },
      { ...record(), key: "" },
      { ...record(), key: 5 },
      { ...record(), key: "k".repeat(MAX_KEY + 1) },
      { ...record(), type: 5 },
      { ...record(), duration: 0 },
      { ...record(), duration: -1 },
      { ...record(), duration: Number.NaN },
      { ...record(), duration: Infinity },
      { ...record(), duration: MAX_DURATION + 1 },
      { ...record(), duration: "200" },
      { ...record(), addedAt: "yesterday" },
      { ...record(), addedAt: "2026-13-45T10:00:00.000Z" },
    ];
    for (const value of bad) expect(isTrack(value)).toBe(false);
    const missing: Partial<TrackRecord> = record();
    delete missing.addedAt;
    expect(isTrack(missing)).toBe(false);
  });
});

describe("kind", () => {
  it("is song for a track that has none, and a track is made without one", () => {
    expect(DEFAULT_KIND).toBe("song");
    expect(kindOf({})).toBe("song");
    expect(kindOf({ kind: "instrumental" })).toBe("instrumental");
    expect(newTrack(file("a.mp3"), 10, new Date(AT))).not.toHaveProperty("kind");
  });
});

describe("newTrack", () => {
  it("keeps the audio, its type and the title of the file name", async () => {
    const made = newTrack(file("Summertime.m4a", "data", "audio/mp4"), 168.2, new Date(AT));
    expect(made).toMatchObject({ type: "audio/mp4", title: "Summertime", duration: 168.2, addedAt: AT });
    expect(made && (await text(made.blob))).toBe("data");
    expect(made?.key).toBeUndefined();
  });

  it("makes nothing of a file with no name or no usable length", () => {
    expect(newTrack(file(""), 10, new Date(AT))).toBeUndefined();
    expect(newTrack(file("a.mp3"), 0, new Date(AT))).toBeUndefined();
    expect(newTrack(file("a.mp3"), Number.NaN, new Date(AT))).toBeUndefined();
  });
});

describe("formatDuration", () => {
  it("writes minutes and seconds, and hours when there are some", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(200.4)).toBe("3:20");
    expect(formatDuration(59.6)).toBe("1:00");
    expect(formatDuration(3725)).toBe("1:02:05");
  });
});

describe("formatSize", () => {
  it("writes bytes, kB, MB and GB with the figures that matter", () => {
    expect(formatSize(0, "en")).toBe("0 B");
    expect(formatSize(850, "en")).toBe("850 B");
    expect(formatSize(4_200_000, "en")).toBe("4.2 MB");
    expect(formatSize(310_000_000, "en")).toBe("310 MB");
    expect(formatSize(2_000_000_000, "en")).toBe("2 GB");
    expect(formatSize(4_200_000, "it")).toBe("4,2 MB");
  });
});

describe("passesThreshold", () => {
  it("is true when the upload would take the site past the warning share of the quota", () => {
    expect(QUOTA_WARNING).toBe(0.8);
    expect(passesThreshold(700, 1000, 100)).toBe(false);
    expect(passesThreshold(700, 1000, 101)).toBe(true);
    expect(passesThreshold(900, 1000, 0)).toBe(true);
  });

  it("is false when the browser does not say", () => {
    expect(passesThreshold(undefined, 1000, 1000)).toBe(false);
    expect(passesThreshold(500, undefined, 1000)).toBe(false);
    expect(passesThreshold(500, 0, 1000)).toBe(false);
  });
});

describe("the tracks on the device", () => {
  it("are listed with their light fields and no audio, in the order they were added, and found again by the next call", async () => {
    const idb = new IDBFactory();
    const a = await addTrack(record({ title: "A" }), idb);
    const b = await addTrack(record({ title: "B", key: "G minor", blob: new Blob(["12345"]), type: "" }), idb);
    expect(a).toMatchObject({ title: "A", size: 3, type: "audio/mpeg", duration: 200.4, addedAt: AT });
    expect(a.key).toBeUndefined();
    const listed = await listTracks(idb);
    expect(listed).toEqual([a, b]);
    expect(listed[1]).toEqual({ id: b.id, title: "B", key: "G minor", kind: "song", duration: 200.4, addedAt: AT, size: 5, type: "" });
    for (const track of listed) expect(track).not.toHaveProperty("blob");
  });

  it("give back the audio of one track, with its bytes and type", async () => {
    const idb = new IDBFactory();
    const { id } = await addTrack(record({ blob: new Blob(["hello"]) }), idb);
    const audio = await loadAudio(id, idb);
    expect(audio?.type).toBe("audio/mpeg");
    expect(audio && (await text(audio.blob))).toBe("hello");
    expect(await loadAudio(id + 1, idb)).toBeUndefined();
  });

  it("leave out a stored record that is not a track", async () => {
    const idb = new IDBFactory();
    await add(OBJECT_STORES.tracks, { title: "not a track" }, idb);
    const kept = await addTrack(record(), idb);
    expect(await listTracks(idb)).toEqual([kept]);
    expect(await loadAudio(1, idb)).toBeUndefined();
  });

  it("are renamed and given a key, or lose it, with the audio and the other tracks untouched", async () => {
    const idb = new IDBFactory();
    const a = await addTrack(record({ title: "A", blob: new Blob(["aaa"]) }), idb);
    const b = await addTrack(record({ title: "B" }), idb);
    expect(await editTrack(a.id, { title: "  New   name ", key: " D  major " }, idb)).toBe(true);
    expect((await listTracks(idb))[0]).toMatchObject({ id: a.id, title: "New name", key: "D major", duration: 200.4, addedAt: AT, size: 3 });
    const audio = await loadAudio(a.id, idb);
    expect(audio && (await text(audio.blob))).toBe("aaa");
    expect((await listTracks(idb))[1]).toEqual(b);

    expect(await editTrack(a.id, { title: "New name", key: "  " }, idb)).toBe(true);
    expect((await listTracks(idb))[0]?.key).toBeUndefined();
    expect(isTrack(await get(OBJECT_STORES.tracks, a.id, idb))).toBe(true);
  });

  it("are read as songs when the record has no kind, and marked as an instrumental or a song again without touching the audio", async () => {
    const idb = new IDBFactory();
    const a = await addTrack(record({ title: "A", key: "D major", blob: new Blob(["aaa"]) }), idb);
    expect(a.kind).toBe("song");
    expect(await get<Record<string, unknown>>(OBJECT_STORES.tracks, a.id, idb)).not.toHaveProperty("kind");

    expect(await editTrack(a.id, { title: "A", key: "D major", kind: "instrumental" }, idb)).toBe(true);
    expect((await listTracks(idb))[0]).toMatchObject({ kind: "instrumental", title: "A", key: "D major", size: 3 });
    expect(isTrack(await get(OBJECT_STORES.tracks, a.id, idb))).toBe(true);
    expect(await loadAudio(a.id, idb).then((audio) => audio?.blob.text())).toBe("aaa");

    // An edit that says nothing of the kind leaves it.
    expect(await editTrack(a.id, { title: "A2", key: "" }, idb)).toBe(true);
    expect((await listTracks(idb))[0]).toMatchObject({ kind: "instrumental", title: "A2" });

    expect(await editTrack(a.id, { title: "A2", key: "", kind: "song" }, idb)).toBe(true);
    expect(await get<Record<string, unknown>>(OBJECT_STORES.tracks, a.id, idb)).not.toHaveProperty("kind");
    expect((await listTracks(idb))[0]?.kind).toBe("song");
  });

  it("are not renamed to nothing, and a track that was deleted is not brought back by an edit", async () => {
    const idb = new IDBFactory();
    const a = await addTrack(record({ title: "A" }), idb);
    expect(await editTrack(a.id, { title: "   ", key: "x" }, idb)).toBe(false);
    expect((await listTracks(idb))[0]?.title).toBe("A");
    await deleteTrack(a.id, idb);
    expect(await editTrack(a.id, { title: "B", key: "" }, idb)).toBe(false);
    expect(await listTracks(idb)).toEqual([]);
  });

  it("are deleted one at a time", async () => {
    const idb = new IDBFactory();
    const a = await addTrack(record({ title: "A" }), idb);
    const b = await addTrack(record({ title: "B" }), idb);
    await deleteTrack(a.id, idb);
    expect(await listTracks(idb)).toEqual([b]);
  });

  it("reject, and throw nothing, in a browser that refuses IndexedDB", async () => {
    const refusing: Factory = {
      open: () => {
        throw new DOMException("denied", "SecurityError");
      },
    };
    await expect(listTracks(refusing)).rejects.toBeInstanceOf(Error);
    await expect(addTrack(record(), refusing)).rejects.toBeInstanceOf(Error);
    await expect(loadAudio(1, refusing)).rejects.toBeInstanceOf(Error);
    await expect(editTrack(1, { title: "a", key: "" }, refusing)).rejects.toBeInstanceOf(Error);
    await expect(deleteTrack(1, refusing)).rejects.toBeInstanceOf(Error);
  });
});
