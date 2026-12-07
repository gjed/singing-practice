import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { OBJECT_STORES, add, replaceAll } from "../assets/js/db";
import type { Factory } from "../assets/js/db";
import { NO_TRACK, exportRecordings, importRecordings } from "../assets/js/recordings";
import type { Estimate } from "../assets/js/recordings";
import { INDEX_NAME, RECORDINGS_FORMAT, RecordingsError, readZip, writeZip } from "../assets/js/recordings-zip";
import type { Reason } from "../assets/js/recordings-zip";
import { addTake, listTakes, loadTake, renameTake, setStage } from "../assets/js/take";
import type { TakeRecord } from "../assets/js/take";
import { addTrack, editTrack, listTracks, loadAudio } from "../assets/js/track";
import type { TrackRecord } from "../assets/js/track";

const AT = "2026-12-07T10:00:00.000Z";
const NOW = new Date("2026-12-08T09:30:00.000Z");
const blobOf = (text: string, type = ""): Blob => new Blob([text], { type });
const track = (title: string, over: Partial<TrackRecord> = {}): TrackRecord => ({ blob: blobOf(`audio of ${title}`, "audio/mpeg"), type: "audio/mpeg", title, duration: 200.4, addedAt: AT, ...over });
const take = (name: string, over: Partial<TakeRecord> = {}): TakeRecord => ({
  blob: blobOf(`voice of ${name}`, "audio/webm"),
  type: "audio/webm;codecs=opus",
  track: 1,
  name,
  recordedAt: AT,
  duration: 62.4,
  shift: 0.045,
  ...over,
});

const roomy: Estimate = async () => ({ usage: 1_000, quota: 1_000_000_000 });
const unknown: Estimate = async () => ({});

/** A device with two tracks, three takes over them and one take whose track was deleted. */
async function device(): Promise<IDBFactory> {
  const idb = new IDBFactory();
  const autumn = await addTrack(track("Autumn Leaves", { key: "G minor" }), idb);
  const blues = await addTrack(track("Blues in B♭", { duration: 95.5, addedAt: "2026-11-30T18:00:00.000Z" }), idb);
  await addTake(take("Take 1", { track: autumn.id }), idb);
  await addTake(take("Take 2", { track: autumn.id, shift: 0.1, recordedAt: "2026-12-07T11:00:00.000Z" }), idb);
  await addTake(take("Take 1", { track: blues.id, type: "audio/mp4", shift: 0 }), idb);
  await addTake(take("Orphan", { track: 77, recordedAt: "2026-10-01T08:00:00.000Z" }), idb);
  return idb;
}

async function reasonOf(work: Promise<unknown>): Promise<Reason> {
  try {
    await work;
  } catch (error) {
    if (error instanceof RecordingsError) return error.reason;
    throw error;
  }
  throw new Error("it did not reject");
}

/** Everything the two stores hold, with the audio as text, for comparing a device with itself later. */
async function snapshot(idb: IDBFactory): Promise<unknown> {
  const tracks = await listTracks(idb);
  const takes = await listTakes(idb);
  return {
    tracks: await Promise.all(tracks.map(async (item) => ({ ...item, audio: await (await loadAudio(item.id, idb))?.blob.text() }))),
    takes: await Promise.all(takes.map(async (item) => ({ ...item, audio: await (await loadTake(item.id, idb))?.blob.text() }))),
  };
}

/** What a singer sees of a device, by title and name, so two devices whose keys differ can be compared. */
async function shape(idb: IDBFactory): Promise<unknown> {
  const tracks = await listTracks(idb);
  const takes = await listTakes(idb);
  const titleOf = (id: number): string => tracks.find((item) => item.id === id)?.title ?? "(none)";
  return {
    tracks: tracks.map(({ id: _id, ...rest }) => rest),
    takes: takes.map(({ id: _id, track: over, ...rest }) => ({ ...rest, over: titleOf(over) })),
  };
}

describe("exportRecordings", () => {
  it("makes one zip of every track and take, and counts them", async () => {
    const exported = await exportRecordings(NOW, await device());
    expect(exported).toMatchObject({ tracks: 2, takes: 4 });
    expect(exported.size).toBe(exported.blob.size);
    const archive = await readZip(exported.blob);
    expect(archive.names).toHaveLength(1 + 2 + 4);
    expect(await archive.verify(INDEX_NAME)).toBe(true);
    const index = JSON.parse(await (await archive.open(INDEX_NAME)).text()) as { format: string; takes: { track: number | null }[] };
    expect(index.format).toBe(RECORDINGS_FORMAT);
    expect(index.takes.map((item) => item.track)).toEqual([1, 1, 2, null]);
  });

  it("rejects with `empty` when there is nothing to export, and does not export what fails its validator", async () => {
    const idb = new IDBFactory();
    expect(await reasonOf(exportRecordings(NOW, idb))).toBe("empty");
    await add(OBJECT_STORES.tracks, { not: "a track" }, idb);
    await add(OBJECT_STORES.takes, { not: "a take" }, idb);
    expect(await reasonOf(exportRecordings(NOW, idb))).toBe("empty");
  });

  it("exports takes alone, when every track is gone", async () => {
    const idb = new IDBFactory();
    await addTake(take("Orphan", { track: 5 }), idb);
    expect(await exportRecordings(NOW, idb)).toMatchObject({ tracks: 0, takes: 1 });
  });
});

describe("export, clear, import", () => {
  it("gives every track and take back with the links, titles, keys, dates and shifts, and the audio to play", async () => {
    const before = await device();
    const { blob } = await exportRecordings(NOW, before);

    const cleared = new IDBFactory();
    const result = await importRecordings(blob, roomy, cleared);
    expect(result).toEqual({ tracksAdded: 2, tracksSkipped: 0, takesAdded: 4, takesSkipped: 0 });
    expect(await shape(cleared)).toEqual(await shape(before));

    const tracks = await listTracks(cleared);
    const takes = await listTakes(cleared);
    expect(tracks.map((item) => [item.title, item.key, item.duration, item.addedAt, item.type])).toEqual([
      ["Autumn Leaves", "G minor", 200.4, AT, "audio/mpeg"],
      ["Blues in B♭", undefined, 95.5, "2026-11-30T18:00:00.000Z", "audio/mpeg"],
    ]);
    const [autumn, blues] = tracks;
    expect(takes.map((item) => [item.name, item.track, item.shift, item.recordedAt, item.type])).toEqual([
      ["Take 1", autumn?.id, 0.045, AT, "audio/webm;codecs=opus"],
      ["Take 2", autumn?.id, 0.1, "2026-12-07T11:00:00.000Z", "audio/webm;codecs=opus"],
      ["Take 1", blues?.id, 0, AT, "audio/mp4"],
      ["Orphan", NO_TRACK, 0.045, "2026-10-01T08:00:00.000Z", "audio/webm;codecs=opus"],
    ]);
    expect(await (await loadAudio(autumn?.id ?? 0, cleared))?.blob.text()).toBe("audio of Autumn Leaves");
    expect((await loadTake(takes[2]?.id ?? 0, cleared))?.type).toBe("audio/mp4");
    expect(await (await loadTake(takes[1]?.id ?? 0, cleared))?.blob.text()).toBe("voice of Take 2");
  });

  it("also works on the very stores that were emptied", async () => {
    const idb = await device();
    const before = await shape(idb);
    const { blob } = await exportRecordings(NOW, idb);
    await replaceAll(OBJECT_STORES.tracks, [], idb);
    await replaceAll(OBJECT_STORES.takes, [], idb);
    expect(await listTracks(idb)).toEqual([]);
    await importRecordings(blob, roomy, idb);
    expect(await shape(idb)).toEqual(before);
  });

  it("keeps the stages, the sections and the kinds through an export, a wipe and an import", async () => {
    const before = new IDBFactory();
    const song = await addTrack(track("Song base"), before);
    const backing = await addTrack(track("Backing", { addedAt: "2026-11-30T18:00:00.000Z", kind: "instrumental" }), before);
    await addTake(take("Take 1", { track: song.id }), before);
    await addTake(take("Take 2", { track: song.id, stage: "getting-there", section: "Verse", recordedAt: "2026-12-07T11:00:00.000Z" }), before);
    await addTake(take("Take 3", { track: backing.id, stage: "memorised", section: "Chorus" }), before);
    await addTake(take("Orphan", { track: 77, stage: "memorised", recordedAt: "2026-10-01T08:00:00.000Z" }), before);
    const { blob } = await exportRecordings(NOW, before);

    await replaceAll(OBJECT_STORES.tracks, [], before);
    await replaceAll(OBJECT_STORES.takes, [], before);
    expect(await importRecordings(blob, roomy, before)).toEqual({ tracksAdded: 2, tracksSkipped: 0, takesAdded: 4, takesSkipped: 0 });
    const takes = await listTakes(before);
    expect(takes.map((item) => [item.name, item.stage, item.section])).toEqual([
      ["Take 1", "learning", undefined],
      ["Take 2", "getting-there", "Verse"],
      ["Take 3", "memorised", "Chorus"],
      ["Orphan", "memorised", undefined],
    ]);
    expect((await listTracks(before)).map((item) => item.kind)).toEqual(["song", "instrumental"]);
  });

  it("imports a version 1 zip made before stages as songs and takes in the learning stage", async () => {
    const index = {
      format: RECORDINGS_FORMAT,
      version: 1,
      exportedAt: NOW.toISOString(),
      tracks: [{ id: 1, title: "Old", duration: 10, addedAt: AT, type: "audio/mpeg", file: "tracks/t1.mp3" }],
      takes: [{ id: 1, track: 1, name: "Take 1", recordedAt: AT, duration: 5, type: "audio/webm", shift: 0.01, file: "takes/k1.webm" }],
    };
    const zip = await writeZip([{ name: INDEX_NAME, blob: blobOf(JSON.stringify(index)) }, { name: "tracks/t1.mp3", blob: blobOf("a") }, { name: "takes/k1.webm", blob: blobOf("b") }], NOW);
    const idb = new IDBFactory();
    expect(await importRecordings(zip, roomy, idb)).toEqual({ tracksAdded: 1, tracksSkipped: 0, takesAdded: 1, takesSkipped: 0 });
    expect((await listTracks(idb))[0]?.kind).toBe("song");
    expect((await listTakes(idb))[0]).toMatchObject({ stage: "learning" });
  });

  it("does not change the stage of a take that is already there when the zip is imported again", async () => {
    const idb = await device();
    const { blob } = await exportRecordings(NOW, idb);
    const [first] = await listTakes(idb);
    await setStage(first?.id ?? 0, "memorised", idb);
    expect(await importRecordings(blob, roomy, idb)).toEqual({ tracksAdded: 0, tracksSkipped: 2, takesAdded: 0, takesSkipped: 4 });
    expect((await listTakes(idb)).map((item) => item.stage)).toEqual(["memorised", "learning", "learning", "learning"]);
  });

  it("keeps what is already on the device, and remaps the track of each take to the key it got", async () => {
    const { blob } = await exportRecordings(NOW, await device());
    const target = new IDBFactory();
    const mine = await addTrack(track("My own backing", { duration: 10 }), target);
    await addTake(take("Mine", { track: mine.id }), target);
    await importRecordings(blob, roomy, target);
    const tracks = await listTracks(target);
    const takes = await listTakes(target);
    expect(tracks.map((item) => item.title)).toEqual(["My own backing", "Autumn Leaves", "Blues in B♭"]);
    expect(takes.map((item) => [item.name, tracks.find((candidate) => candidate.id === item.track)?.title])).toEqual([
      ["Mine", "My own backing"],
      ["Take 1", "Autumn Leaves"],
      ["Take 2", "Autumn Leaves"],
      ["Take 1", "Blues in B♭"],
      ["Orphan", undefined],
    ]);
  });

  it("does not duplicate when the same zip is imported twice", async () => {
    const { blob } = await exportRecordings(NOW, await device());
    const target = new IDBFactory();
    await importRecordings(blob, roomy, target);
    const once = await snapshot(target);
    const second = await importRecordings(blob, roomy, target);
    expect(second).toEqual({ tracksAdded: 0, tracksSkipped: 2, takesAdded: 0, takesSkipped: 4 });
    expect(await snapshot(target)).toEqual(once);
    expect(await importRecordings(blob, unknown, target)).toEqual(second);
  });

  it("does not duplicate on the device the zip came from", async () => {
    const idb = await device();
    const before = await snapshot(idb);
    const { blob } = await exportRecordings(NOW, idb);
    expect(await importRecordings(blob, roomy, idb)).toEqual({ tracksAdded: 0, tracksSkipped: 2, takesAdded: 0, takesSkipped: 4 });
    expect(await snapshot(idb)).toEqual(before);
  });

  it("adds only the take that is new, under the track that is already there", async () => {
    const idb = await device();
    const first = (await exportRecordings(NOW, idb)).blob;
    const target = new IDBFactory();
    await importRecordings(first, roomy, target);
    const [autumn] = await listTracks(idb);
    await addTake(take("Take 3", { track: autumn?.id ?? 0, recordedAt: "2026-12-08T09:00:00.000Z" }), idb);
    const second = (await exportRecordings(NOW, idb)).blob;
    expect(await importRecordings(second, roomy, target)).toEqual({ tracksAdded: 0, tracksSkipped: 2, takesAdded: 1, takesSkipped: 4 });
    const tracks = await listTracks(target);
    const takes = await listTakes(target);
    expect(takes).toHaveLength(5);
    expect(takes.at(-1)).toMatchObject({ name: "Take 3", track: tracks[0]?.id });
  });

  it("keeps two tracks that look the same apart, each answering for one in the zip", async () => {
    const idb = new IDBFactory();
    await addTrack(track("Same"), idb);
    await addTrack(track("Same"), idb);
    const { blob } = await exportRecordings(NOW, idb);
    const target = new IDBFactory();
    expect((await importRecordings(blob, roomy, target)).tracksAdded).toBe(2);
    expect(await listTracks(target)).toHaveLength(2);
    expect((await importRecordings(blob, roomy, target)).tracksAdded).toBe(0);
    expect(await listTracks(target)).toHaveLength(2);
  });

  it("adds a track that differs in the date it was added, the length or the size from the one that is there", async () => {
    const target = new IDBFactory();
    await addTrack(track("Blues", { duration: 90 }), target);
    const source = new IDBFactory();
    await addTrack(track("Blues", { duration: 91 }), source);
    await addTrack(track("Blues", { duration: 90, blob: blobOf("longer audio of the same blues") }), source);
    await addTrack(track("Blues", { duration: 90, addedAt: "2026-12-06T10:00:00.000Z" }), source);
    await addTrack(track("Blues", { duration: 90 }), source);
    const result = await importRecordings((await exportRecordings(NOW, source)).blob, roomy, target);
    expect(result).toMatchObject({ tracksAdded: 3, tracksSkipped: 1 });
  });

  it("does not bring back as a copy a track or take the singer renamed on the device", async () => {
    const source = await device();
    const { blob } = await exportRecordings(NOW, source);
    const target = new IDBFactory();
    await importRecordings(blob, roomy, target);
    const [autumn] = await listTracks(target);
    const [first] = await listTakes(target);
    expect(await editTrack(autumn?.id ?? 0, { title: "Autumn", key: "Sol minore" }, target)).toBe(true);
    expect(await renameTake(first?.id ?? 0, "My best", target)).toBe(true);
    const before = await shape(target);
    expect(await importRecordings(blob, roomy, target)).toEqual({ tracksAdded: 0, tracksSkipped: 2, takesAdded: 0, takesSkipped: 4 });
    expect(await shape(target)).toEqual(before);
    expect((await listTracks(target))[0]).toMatchObject({ title: "Autumn", key: "Sol minore" });

    // A later export from the other device adds only its new take, under the renamed track.
    const [fromAutumn] = await listTracks(source);
    await addTake(take("Take 3", { track: fromAutumn?.id ?? 0, recordedAt: "2026-12-08T09:00:00.000Z" }), source);
    expect(await importRecordings((await exportRecordings(NOW, source)).blob, roomy, target)).toEqual({ tracksAdded: 0, tracksSkipped: 2, takesAdded: 1, takesSkipped: 4 });
    const tracks = await listTracks(target);
    expect((await listTakes(target)).at(-1)).toMatchObject({ name: "Take 3", track: tracks[0]?.id });
  });

  it("imports a zip with no takes, and one with no tracks", async () => {
    const onlyTracks = new IDBFactory();
    await addTrack(track("Blues"), onlyTracks);
    const target = new IDBFactory();
    expect(await importRecordings((await exportRecordings(NOW, onlyTracks)).blob, roomy, target)).toEqual({ tracksAdded: 1, tracksSkipped: 0, takesAdded: 0, takesSkipped: 0 });
    const onlyTakes = new IDBFactory();
    await addTake(take("Orphan", { track: 3 }), onlyTakes);
    const other = new IDBFactory();
    expect(await importRecordings((await exportRecordings(NOW, onlyTakes)).blob, roomy, other)).toEqual({ tracksAdded: 0, tracksSkipped: 0, takesAdded: 1, takesSkipped: 0 });
    const empty = await writeZip([{ name: INDEX_NAME, blob: blobOf(JSON.stringify({ format: RECORDINGS_FORMAT, version: 1, tracks: [], takes: [] })) }], NOW);
    expect(await importRecordings(empty, roomy, new IDBFactory())).toEqual({ tracksAdded: 0, tracksSkipped: 0, takesAdded: 0, takesSkipped: 0 });
  });
});

describe("a zip that is refused", () => {
  const entries = {
    track: { id: 1, title: "Autumn Leaves", duration: 200.4, addedAt: AT, type: "audio/mpeg", file: "tracks/t1.mp3" },
    take: { id: 1, track: 1, name: "Take 1", recordedAt: AT, duration: 62.4, type: "audio/webm", shift: 0.045, file: "takes/k1.webm" },
  };
  const make = (index: unknown, files: Record<string, string>): Promise<Blob> =>
    writeZip([{ name: INDEX_NAME, blob: blobOf(JSON.stringify(index)) }, ...Object.entries(files).map(([name, text]) => ({ name, blob: blobOf(text) }))], NOW);
  const index = (over: Record<string, unknown> = {}) => ({ format: RECORDINGS_FORMAT, version: 1, tracks: [entries.track], takes: [entries.take], ...over });
  const files = { "tracks/t1.mp3": "audio", "takes/k1.webm": "voice" };

  async function corrupt(zip: Blob, needle: string): Promise<Blob> {
    const bytes = Buffer.from(await zip.arrayBuffer());
    const at = bytes.indexOf(needle);
    bytes[at] = (bytes[at] as number) ^ 1;
    return new Blob([bytes]);
  }

  const cases: [string, Reason, () => Promise<Blob>][] = [
    ["is not a zip", "not-zip", async () => blobOf("just some text")],
    ["has no index", "no-index", () => writeZip([{ name: "a.txt", blob: blobOf("x") }], NOW)],
    ["names another format", "format", () => make(index({ format: "something-else" }), files)],
    ["is of a newer version", "newer", () => make(index({ version: 2 }), files)],
    ["has a version that is not a number", "format", () => make(index({ version: "one" }), files)],
    ["has a checksum that does not match", "crc", async () => corrupt(await make(index(), files), "voice")],
    ["lacks an entry the index names", "missing", () => make(index(), { "tracks/t1.mp3": "audio" })],
    ["holds a record that fails validation", "invalid", () => make(index({ takes: [{ ...entries.take, shift: -3 }] }), files)],
    ["holds a take over a track the index lacks", "invalid", () => make(index({ takes: [{ ...entries.take, track: 5 }] }), files)],
  ];

  it.each(cases)("a file that %s is refused and the stores are left as they were", async (_name, reason, build) => {
    const idb = await device();
    const before = await snapshot(idb);
    expect(await reasonOf(importRecordings(await build(), roomy, idb))).toBe(reason);
    expect(await snapshot(idb)).toEqual(before);
    const empty = new IDBFactory();
    expect(await reasonOf(importRecordings(await build(), roomy, empty))).toBe(reason);
    expect(await listTracks(empty)).toEqual([]);
    expect(await listTakes(empty)).toEqual([]);
  });

  it("is refused, with nothing written, when it would take the site past the share of the quota the Studio warns at", async () => {
    const zip = await make(index(), files);
    const idb = await device();
    const before = await snapshot(idb);
    const tight: Estimate = async () => ({ usage: 795, quota: 1000 });
    expect(await reasonOf(importRecordings(zip, tight, idb))).toBe("space");
    expect(await snapshot(idb)).toEqual(before);
    const fits: Estimate = async () => ({ usage: 795, quota: 100_000 });
    expect((await importRecordings(zip, fits, idb)).tracksAdded).toBe(1);
  });

  it("counts only what would be added against the space, and asks nothing of the browser when nothing is", async () => {
    const idb = await device();
    const { blob } = await exportRecordings(NOW, idb);
    const full: Estimate = async () => {
      throw new Error("not asked");
    };
    expect(await importRecordings(blob, full, idb)).toMatchObject({ tracksAdded: 0 });
  });

  it("is refused when the browser will not read the stores, before anything is written", async () => {
    const zip = await make(index(), files);
    const refusing: Factory = {
      open() {
        throw new Error("blocked");
      },
    };
    expect(await reasonOf(importRecordings(zip, roomy, refusing))).toBe("storage");
  });
});

/** A factory whose `n`th write transaction is refused when it adds a record, as a full disk refuses it. */
function failingWrite(real: IDBFactory, n: number): Factory {
  let writes = 0;
  const bound = <T extends object>(target: T, over: (property: string | symbol, value: unknown) => unknown): T =>
    new Proxy(target, {
      get(object, property) {
        const value = Reflect.get(object, property, object);
        const replaced = over(property, value);
        if (replaced !== undefined) return replaced;
        return typeof value === "function" ? value.bind(object) : value;
      },
      set(object, property, value) {
        Reflect.set(object, property, value);
        return true;
      },
    });
  return {
    open(name, version) {
      const request = real.open(name, version);
      return bound(request, (property, value) => {
        if (property !== "result" || typeof (value as { transaction?: unknown } | null)?.transaction !== "function") return undefined;
        return bound(value as IDBDatabase, (name2, method) => {
          if (name2 !== "transaction") return undefined;
          return (stores: string | string[], mode?: IDBTransactionMode) => {
            const transaction = (method as IDBDatabase["transaction"]).call(value as IDBDatabase, stores, mode);
            if (mode !== "readwrite" || ++writes !== n) return transaction;
            return bound(transaction, (name3, objectStore) => {
              if (name3 !== "objectStore") return undefined;
              return (store: string) =>
                bound((objectStore as IDBTransaction["objectStore"]).call(transaction, store), (name4) => {
                  if (name4 !== "add") return undefined;
                  return () => {
                    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
                  };
                });
            });
          };
        });
      });
    },
  };
}

describe("a write the browser refuses part way", () => {
  it("keeps the tracks stored before it with all their takes, nothing of the one it stopped on, and says what was added", async () => {
    const { blob } = await exportRecordings(NOW, await device());
    const target = new IDBFactory();
    let error: unknown;
    try {
      await importRecordings(blob, roomy, failingWrite(target, 2));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(RecordingsError);
    expect((error as RecordingsError).reason).toBe("storage");
    expect((error as RecordingsError).added).toEqual({ tracks: 1, takes: 2 });
    expect((await listTracks(target)).map((item) => item.title)).toEqual(["Autumn Leaves"]);
    expect((await listTakes(target)).map((item) => item.name)).toEqual(["Take 1", "Take 2"]);

    // Importing the same zip again adds what was left.
    expect(await importRecordings(blob, roomy, target)).toEqual({ tracksAdded: 1, tracksSkipped: 1, takesAdded: 2, takesSkipped: 2 });
    expect(await shape(target)).toEqual(await shape(await device()));
  });

  it("leaves nothing of the first track when its own write is the one refused", async () => {
    const { blob } = await exportRecordings(NOW, await device());
    const target = new IDBFactory();
    await expect(importRecordings(blob, roomy, failingWrite(target, 1))).rejects.toMatchObject({ reason: "storage", added: { tracks: 0, takes: 0 } });
    expect(await listTracks(target)).toEqual([]);
    expect(await listTakes(target)).toEqual([]);
  });
});
