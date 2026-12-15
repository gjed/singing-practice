import { crc32 as nodeCrc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { Entry } from "../assets/js/db";
import { INDEX_NAME, RECORDINGS_FORMAT, RECORDINGS_VERSION, RecordingsError, crc32, packRecordings, readZip, unpackRecordings, writeZip } from "../assets/js/recordings-zip";
import type { Reason } from "../assets/js/recordings-zip";
import type { TakeRecord } from "../assets/js/take";
import type { TrackRecord } from "../assets/js/track";

const AT = "2026-12-07T10:00:00.000Z";
const NOW = new Date("2026-12-08T09:30:00.000Z");
const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());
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
const keyed = <T>(values: readonly T[], first = 10): Entry<T>[] => values.map((value, i) => ({ key: first + i, value }));

/** A zip of `files` with `index` as its recordings.json, written by the writer under test. */
const zipOf = (index: unknown, files: Record<string, string> = {}): Promise<Blob> =>
  writeZip([{ name: INDEX_NAME, blob: blobOf(JSON.stringify(index)) }, ...Object.entries(files).map(([name, text]) => ({ name, blob: blobOf(text) }))], NOW);

const goodTrack = { id: 1, title: "Autumn Leaves", key: "G minor", duration: 200.4, addedAt: AT, type: "audio/mpeg", file: "tracks/t1.mp3" };
const goodTake = { id: 1, track: 1, name: "Take 1", recordedAt: AT, duration: 62.4, type: "audio/webm", shift: 0.045, file: "takes/k1.webm" };
const goodIndex = (over: Record<string, unknown> = {}) => ({ format: RECORDINGS_FORMAT, version: RECORDINGS_VERSION, tracks: [goodTrack], takes: [goodTake], ...over });
const goodFiles = { "tracks/t1.mp3": "track audio", "takes/k1.webm": "take audio" };

async function reasonOf(work: Promise<unknown>): Promise<{ reason: Reason; detail: string | undefined }> {
  try {
    await work;
  } catch (error) {
    if (error instanceof RecordingsError) return { reason: error.reason, detail: error.detail };
    throw error;
  }
  throw new Error("it did not reject");
}

/** `zip` with the first occurrence of `needle` in its bytes changed by one bit. */
async function corrupt(zip: Blob, needle: string): Promise<Blob> {
  const bytes = Buffer.from(await zip.arrayBuffer());
  const at = bytes.indexOf(needle);
  if (at < 0) throw new Error("not in the zip");
  bytes[at] = (bytes[at] as number) ^ 1;
  return new Blob([bytes]);
}

describe("crc32", () => {
  it("is the standard CRC-32", async () => {
    expect(await crc32(blobOf("123456789"))).toBe(0xcbf43926);
    expect(await crc32(blobOf(""))).toBe(0);
  });

  it("reads a blob in slices without changing the answer", async () => {
    const data = new Uint8Array(2.5 * 1024 * 1024 + 7).map((_, i) => (i * 31 + (i >> 8)) & 0xff);
    expect(await crc32(new Blob([data]))).toBe(nodeCrc32(data));
  });
});

describe("writeZip and readZip", () => {
  it("reads back what was written, byte for byte, entry by entry", async () => {
    const zip = await writeZip(
      [
        { name: "a.txt", blob: blobOf("hello") },
        { name: "empty.bin", blob: blobOf("") },
        { name: "dir/ünï-歌.dat", blob: new Blob([new Uint8Array([0, 255, 1, 254])]) },
      ],
      NOW,
    );
    expect(zip.type).toBe("application/zip");
    const archive = await readZip(zip);
    expect(archive.names).toEqual(["a.txt", "empty.bin", "dir/ünï-歌.dat"]);
    expect(await (await archive.open("a.txt")).text()).toBe("hello");
    expect((await archive.open("empty.bin")).size).toBe(0);
    expect([...(await bytesOf(await archive.open("dir/ünï-歌.dat")))]).toEqual([0, 255, 1, 254]);
    for (const name of archive.names) expect(await archive.verify(name)).toBe(true);
    expect((await archive.open("a.txt", "text/plain")).type).toBe("text/plain");
  });

  it("writes a zip with the signatures and the sizes the format says", async () => {
    const zip = await writeZip([{ name: "a.txt", blob: blobOf("hello") }], NOW);
    const bytes = await bytesOf(zip);
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(8, true)).toBe(0);
    expect(view.getUint32(14, true)).toBe(0x3610a686);
    expect(view.getUint32(18, true)).toBe(5);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(1);
    expect(view.getUint32(end + 12, true)).toBe(46 + 5);
    expect(view.getUint32(end + 16, true)).toBe(30 + 5 + 5);
    expect(view.getUint32(view.getUint32(end + 16, true), true)).toBe(0x02014b50);
  });

  it("writes an archive with no entries, which reads back empty", async () => {
    const archive = await readZip(await writeZip([], NOW));
    expect(archive.names).toEqual([]);
  });

  it("refuses more entries than a zip without ZIP64 can count, and more bytes than it can address", async () => {
    const many = Array.from({ length: 65_536 }, (_, i) => ({ name: `f${i}`, blob: blobOf("") }));
    expect((await reasonOf(writeZip(many, NOW))).reason).toBe("too-many");
    const huge = { name: "huge", blob: { size: 0xffffffff } as Blob };
    expect((await reasonOf(writeZip([huge], NOW))).reason).toBe("too-large");
    expect((await writeZip(many.slice(0, 65_535), NOW)).size).toBeGreaterThan(0);
  });

  it("refuses a file that is not a zip", async () => {
    for (const file of [blobOf(""), blobOf("hello, this is plain text"), new Blob([new Uint8Array(100).fill(0x50)])]) {
      expect((await reasonOf(readZip(file))).reason).toBe("not-zip");
    }
    const zip = await writeZip([{ name: "a.txt", blob: blobOf("hello") }], NOW);
    expect((await reasonOf(readZip(zip.slice(0, zip.size - 10)))).reason).toBe("not-zip");
  });

  it("refuses a zip it does not read: deflated, encrypted or ZIP64", async () => {
    const zip = await writeZip([{ name: "a.txt", blob: blobOf("hello") }], NOW);
    const bytes = Buffer.from(await zip.arrayBuffer());
    const central = bytes.length - 22 - 46 - 5;
    const deflated = Buffer.from(bytes);
    deflated.writeUInt16LE(8, central + 10);
    expect((await reasonOf(readZip(new Blob([deflated])))).reason).toBe("unsupported");
    const encrypted = Buffer.from(bytes);
    encrypted.writeUInt16LE(1, central + 8);
    expect((await reasonOf(readZip(new Blob([encrypted])))).reason).toBe("unsupported");
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    const zip64 = new Blob([bytes.subarray(0, bytes.length - 22), locator, bytes.subarray(bytes.length - 22)]);
    expect((await reasonOf(readZip(zip64))).reason).toBe("unsupported");
  });

  it("does not verify an entry whose data changed", async () => {
    const zip = await corrupt(await writeZip([{ name: "a.txt", blob: blobOf("hello") }], NOW), "hello");
    const archive = await readZip(zip);
    expect(await archive.verify("a.txt")).toBe(false);
  });

  it("finds its end record whatever a comment or earlier bytes look like", async () => {
    const inner = await writeZip([{ name: "a.txt", blob: blobOf("PK\u0005\u0006 not an end") }], NOW);
    const archive = await readZip(inner);
    expect(await (await archive.open("a.txt")).text()).toBe("PK\u0005\u0006 not an end");
  });
});

describe("packRecordings and unpackRecordings", () => {
  it("writes the index first and an audio entry for every track and take, with the take-to-track links", async () => {
    const tracks = keyed([track("Autumn Leaves", { key: "G minor" }), track("Blues")], 10);
    const takes = keyed([take("Take 1", { track: 10 }), take("Take 2", { track: 11, shift: 0.1 }), take("Lost", { track: 99 })], 5);
    const zip = await packRecordings(tracks, takes, NOW);
    const archive = await readZip(zip);
    expect(archive.names[0]).toBe(INDEX_NAME);
    expect(archive.names).toHaveLength(1 + 2 + 3);
    const index = JSON.parse(await (await archive.open(INDEX_NAME)).text()) as { format: string; version: number; exportedAt: string; tracks: { id: number; file: string; key?: string }[]; takes: { track: number | null; shift: number; file: string }[] };
    expect(index.format).toBe(RECORDINGS_FORMAT);
    expect(index.version).toBe(RECORDINGS_VERSION);
    expect(index.exportedAt).toBe(NOW.toISOString());
    expect(index.tracks.map((item) => item.id)).toEqual([1, 2]);
    expect(index.tracks[0]?.key).toBe("G minor");
    expect(index.tracks[1]).not.toHaveProperty("key");
    expect(index.takes.map((item) => item.track)).toEqual([1, 2, null]);
    expect(index.takes[1]?.shift).toBe(0.1);
    expect(index.tracks[0]?.file).toBe("tracks/t1-autumn-leaves.mp3");
    expect(index.takes[0]?.file).toBe("takes/k1-take-1.webm");
  });

  it("gives every entry a valid, unique, ASCII name whatever script the title is in", async () => {
    const titles = ["歌の練習", "Тренировка", "Siren: 5ths / up?", "Siren: 5ths / up?", "العربية", "", "..", "x".repeat(120), "Così è già l'è"];
    const tracks = keyed(titles.map((title, i) => track(title || `empty ${i}`, { title: title || " " })));
    const zip = await packRecordings(tracks, keyed(titles.map((title, i) => take(title || "x", { track: 10 + i }))), NOW);
    const names = (await readZip(zip)).names;
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z0-9_\-./]+$/);
    expect(names.every((name) => name === INDEX_NAME || /^(tracks|takes)\/[tk]\d+-[a-z0-9-]+\.(mp3|webm)$/.test(name))).toBe(true);
  });

  it("reads back every record, with the takes under the tracks they were sung over and the audio intact", async () => {
    const tracks = keyed([track("Autumn Leaves", { key: "G minor" }), track("Blues", { type: "", blob: blobOf("raw blues") })]);
    const takes = keyed([take("Take 1", { track: 10 }), take("Take 2", { track: 10, shift: 0.2 }), take("Take 1", { track: 11 }), take("Lost", { track: 99, recordedAt: "2026-11-01T08:00:00.000Z" })]);
    const unpacked = await unpackRecordings(await packRecordings(tracks, takes, NOW));
    expect(unpacked.tracks).toHaveLength(2);
    const [first, second] = unpacked.tracks;
    expect(first?.record).toMatchObject({ title: "Autumn Leaves", key: "G minor", duration: 200.4, addedAt: AT, type: "audio/mpeg" });
    expect(await first?.record.blob.text()).toBe("audio of Autumn Leaves");
    expect(first?.takes.map((item) => [item.name, item.shift, item.type])).toEqual([
      ["Take 1", 0.045, "audio/webm;codecs=opus"],
      ["Take 2", 0.2, "audio/webm;codecs=opus"],
    ]);
    expect(await first?.takes[1]?.blob.text()).toBe("voice of Take 2");
    expect(second?.record).not.toHaveProperty("key");
    expect(second?.record.type).toBe("");
    expect(await second?.record.blob.text()).toBe("raw blues");
    expect(second?.takes.map((item) => item.name)).toEqual(["Take 1"]);
    expect(unpacked.orphans.map((item) => [item.name, item.recordedAt])).toEqual([["Lost", "2026-11-01T08:00:00.000Z"]]);
  });

  it("reads a zip with no takes, and one with nothing in it", async () => {
    const onlyTracks = await unpackRecordings(await packRecordings(keyed([track("Blues")]), [], NOW));
    expect(onlyTracks.tracks).toHaveLength(1);
    expect(onlyTracks.tracks[0]?.takes).toEqual([]);
    expect(onlyTracks.orphans).toEqual([]);
    const nothing = await unpackRecordings(await packRecordings([], [], NOW));
    expect(nothing).toEqual({ tracks: [], orphans: [] });
    const onlyOrphans = await unpackRecordings(await packRecordings([], keyed([take("Lost")]), NOW));
    expect(onlyOrphans.orphans).toHaveLength(1);
  });

  it("reads a zip made by another tool: any order, extra fields, a directory entry", async () => {
    const zip = await writeZip(
      [
        { name: "tracks/", blob: blobOf("") },
        { name: "takes/k1.webm", blob: blobOf("take audio") },
        { name: "tracks/t1.mp3", blob: blobOf("track audio") },
        { name: INDEX_NAME, blob: blobOf(JSON.stringify(goodIndex({ note: "extra", tracks: [{ ...goodTrack, extra: true }] }))) },
      ],
      NOW,
    );
    const unpacked = await unpackRecordings(zip);
    expect(unpacked.tracks[0]?.takes).toHaveLength(1);
  });

  describe("the stage, the section and the kind", () => {
    it("writes the kind of every track and the stage of every take, and the section of a take that has one", async () => {
      const tracks = keyed([track("Song base"), track("Backing", { kind: "instrumental" })]);
      const takes = keyed([take("a", { track: 10 }), take("b", { track: 10, stage: "memorised", section: "Chorus" }), take("c", { track: 11, stage: "getting-there" })]);
      const archive = await readZip(await packRecordings(tracks, takes, NOW));
      const index = JSON.parse(await (await archive.open(INDEX_NAME)).text()) as { tracks: Record<string, unknown>[]; takes: Record<string, unknown>[] };
      expect(index.tracks.map((item) => item["kind"])).toEqual(["song", "instrumental"]);
      expect(index.takes.map((item) => item["stage"])).toEqual(["learning", "memorised", "getting-there"]);
      expect(index.takes.map((item) => item["section"])).toEqual([undefined, "Chorus", undefined]);
      expect(index.takes[0]).not.toHaveProperty("section");
    });

    it("gives back what it wrote, record for record, and the same bytes again from what it read", async () => {
      const tracks = keyed([track("Song base"), track("Backing", { kind: "instrumental" })]);
      const takes = keyed([
        take("a", { track: 10 }),
        take("b", { track: 10, stage: "memorised", section: "Chorus" }),
        take("c", { track: 11, stage: "getting-there", section: "Verse 2" }),
        take("Lost", { track: 99, stage: "memorised" }),
      ]);
      const zip = await packRecordings(tracks, takes, NOW);
      const unpacked = await unpackRecordings(zip);
      expect(unpacked.tracks.map((entry) => entry.record.kind)).toEqual([undefined, "instrumental"]);
      expect(unpacked.tracks[0]?.takes.map((item) => [item.name, item.stage, item.section])).toEqual([
        ["a", undefined, undefined],
        ["b", "memorised", "Chorus"],
      ]);
      expect(unpacked.tracks[1]?.takes.map((item) => [item.stage, item.section])).toEqual([["getting-there", "Verse 2"]]);
      expect(unpacked.orphans.map((item) => item.stage)).toEqual(["memorised"]);

      // Exporting what was imported writes the same index.
      const again = await packRecordings(
        keyed(unpacked.tracks.map((entry) => entry.record)),
        keyed([...unpacked.tracks.flatMap((entry, i) => entry.takes.map((item) => ({ ...item, track: 10 + i }))), ...unpacked.orphans.map((item) => ({ ...item, track: 99 }))]),
        NOW,
      );
      const index = async (blob: Blob): Promise<string> => (await (await readZip(blob)).open(INDEX_NAME)).text();
      expect(await index(again)).toBe(await index(zip));
    });

    it("keeps a stage written as learning out of the record, as the Studio does", async () => {
      const unpacked = await unpackRecordings(await zipOf(goodIndex({ takes: [{ ...goodTake, stage: "learning" }] }), goodFiles));
      expect(unpacked.tracks[0]?.takes[0]).not.toHaveProperty("stage");
      const song = await unpackRecordings(await zipOf(goodIndex({ tracks: [{ ...goodTrack, kind: "song" }] }), goodFiles));
      expect(song.tracks[0]?.record).not.toHaveProperty("kind");
    });

    it("reads a version 1 index with none of them as songs and takes in the learning stage", async () => {
      expect(goodIndex().version).toBe(1);
      const unpacked = await unpackRecordings(await zipOf(goodIndex({ version: 1 }), goodFiles));
      const [entry] = unpacked.tracks;
      expect(entry?.record).not.toHaveProperty("kind");
      expect(entry?.takes[0]).not.toHaveProperty("stage");
      expect(entry?.takes[0]).not.toHaveProperty("section");
      expect(entry?.takes[0]).toMatchObject({ name: "Take 1", shift: 0.045 });
    });

    it("refuses a stage, a section or a kind that is not valid, as invalid", async () => {
      const bad: Record<string, unknown>[] = [
        { takes: [{ ...goodTake, stage: "nearly" }] },
        { takes: [{ ...goodTake, stage: "" }] },
        { takes: [{ ...goodTake, stage: null }] },
        { takes: [{ ...goodTake, stage: 2 }] },
        { takes: [{ ...goodTake, section: "" }] },
        { takes: [{ ...goodTake, section: "x".repeat(41) }] },
        { takes: [{ ...goodTake, section: 7 }] },
        { tracks: [{ ...goodTrack, kind: "karaoke" }] },
        { tracks: [{ ...goodTrack, kind: null }] },
      ];
      for (const over of bad) {
        expect(await reasonOf(unpackRecordings(await zipOf(goodIndex(over), goodFiles))), JSON.stringify(over)).toMatchObject({ reason: "invalid" });
      }
    });
  });

  describe("the key shift", () => {
    it("writes the shift of a take that has one and leaves it out of the index for one that has not", async () => {
      const takes = keyed([take("plain", { track: 10 }), take("up", { track: 10, transpose: 2 }), take("down", { track: 10, transpose: -3, stage: "memorised" }), take("zero", { track: 10, transpose: 0 })]);
      const archive = await readZip(await packRecordings(keyed([track("Song")]), takes, NOW));
      const index = JSON.parse(await (await archive.open(INDEX_NAME)).text()) as { takes: Record<string, unknown>[] };
      expect(index.takes.map((item) => item["transpose"])).toEqual([undefined, 2, -3, undefined]);
      expect(index.takes[0]).not.toHaveProperty("transpose");
      expect(index.takes[3]).not.toHaveProperty("transpose");
      expect(index.takes[1]).toMatchObject({ shift: 0.045, transpose: 2, stage: "learning" });
    });

    it("gives it back when a zip is read, with the other fields as they were, and the same bytes again", async () => {
      const tracks = keyed([track("Song")]);
      const takes = keyed([take("plain", { track: 10 }), take("up", { track: 10, transpose: 2, section: "Chorus", stage: "memorised" }), take("Lost", { track: 99, transpose: -1 })]);
      const zip = await packRecordings(tracks, takes, NOW);
      const unpacked = await unpackRecordings(zip);
      expect(unpacked.tracks[0]?.takes.map((item) => [item.name, item.transpose, item.section, item.stage])).toEqual([
        ["plain", undefined, undefined, undefined],
        ["up", 2, "Chorus", "memorised"],
      ]);
      expect(unpacked.tracks[0]?.takes[0]).not.toHaveProperty("transpose");
      expect(unpacked.orphans.map((item) => item.transpose)).toEqual([-1]);

      const again = await packRecordings(
        keyed(unpacked.tracks.map((entry) => entry.record)),
        keyed([...unpacked.tracks.flatMap((entry) => entry.takes.map((item) => ({ ...item, track: 10 }))), ...unpacked.orphans.map((item) => ({ ...item, track: 99 }))]),
        NOW,
      );
      const index = async (blob: Blob): Promise<string> => (await (await readZip(blob)).open(INDEX_NAME)).text();
      expect(await index(again)).toBe(await index(zip));
    });

    it("keeps a shift written as 0 out of the record, as the Studio does", async () => {
      const unpacked = await unpackRecordings(await zipOf(goodIndex({ takes: [{ ...goodTake, transpose: 0 }] }), goodFiles));
      expect(unpacked.tracks[0]?.takes[0]).not.toHaveProperty("transpose");
    });

    it("still reads a zip in the current format, which has none", async () => {
      expect(goodIndex().version).toBe(1);
      const unpacked = await unpackRecordings(await zipOf(goodIndex(), goodFiles));
      expect(unpacked.tracks[0]?.takes[0]).toMatchObject({ name: "Take 1", shift: 0.045 });
      expect(unpacked.tracks[0]?.takes[0]).not.toHaveProperty("transpose");
    });

    it("refuses a value that is not a whole number or is out of range, as invalid, naming the take", async () => {
      for (const transpose of [0.5, 7, -7, 12, "2", null, true, Number.NaN]) {
        const index = goodIndex({ takes: [{ ...goodTake, transpose }] });
        expect(await reasonOf(unpackRecordings(await zipOf(index, goodFiles))), String(transpose)).toEqual({ reason: "invalid", detail: "Take 1" });
      }
    });
  });

  describe("the artist and the album", () => {
    it("writes them for a track that has them and leaves them out of the index for one that has not", async () => {
      const tracks = keyed([track("Autumn Leaves", { artist: "Bill Evans", album: "Portrait in Jazz" }), track("Plain")]);
      const archive = await readZip(await packRecordings(tracks, [], NOW));
      const index = JSON.parse(await (await archive.open(INDEX_NAME)).text()) as { tracks: Record<string, unknown>[] };
      expect(index.tracks[0]).toMatchObject({ artist: "Bill Evans", album: "Portrait in Jazz" });
      expect(index.tracks[1]).not.toHaveProperty("artist");
      expect(index.tracks[1]).not.toHaveProperty("album");
    });

    it("gives both back when a zip is read, with the other fields as they were", async () => {
      const tracks = keyed([track("Autumn Leaves", { artist: "Bill Evans", album: "Portrait in Jazz", key: "G minor" }), track("Only the artist", { artist: "Nina" }), track("Plain")]);
      const unpacked = await unpackRecordings(await packRecordings(tracks, [], NOW));
      const [first, second, third] = unpacked.tracks.map((entry) => entry.record);
      expect(first).toMatchObject({ title: "Autumn Leaves", artist: "Bill Evans", album: "Portrait in Jazz", key: "G minor", duration: 200.4, addedAt: AT });
      expect(second).toMatchObject({ artist: "Nina" });
      expect(second).not.toHaveProperty("album");
      expect(third).not.toHaveProperty("artist");
      expect(third).not.toHaveProperty("album");
    });

    it("still reads a zip in the current format, which has neither", async () => {
      const unpacked = await unpackRecordings(await zipOf(goodIndex(), goodFiles));
      expect(unpacked.tracks[0]?.record).toMatchObject({ title: "Autumn Leaves", key: "G minor" });
      expect(unpacked.tracks[0]?.record).not.toHaveProperty("artist");
      expect(unpacked.tracks[0]?.record).not.toHaveProperty("album");
    });

    it("refuses a value that is empty, too long or not text, as invalid", async () => {
      const bad: Record<string, unknown>[] = [
        { tracks: [{ ...goodTrack, artist: "" }] },
        { tracks: [{ ...goodTrack, artist: "x".repeat(121) }] },
        { tracks: [{ ...goodTrack, artist: 7 }] },
        { tracks: [{ ...goodTrack, artist: null }] },
        { tracks: [{ ...goodTrack, album: "" }] },
        { tracks: [{ ...goodTrack, album: "x".repeat(121) }] },
        { tracks: [{ ...goodTrack, album: ["a"] }] },
        { tracks: [{ ...goodTrack, album: null }] },
      ];
      for (const over of bad) {
        expect(await reasonOf(unpackRecordings(await zipOf(goodIndex(over), goodFiles))), JSON.stringify(over)).toMatchObject({ reason: "invalid", detail: "Autumn Leaves" });
      }
    });
  });

  describe("the source of a karaoke copy", () => {
    type Index = { tracks: Record<string, unknown>[] };
    const indexOf = async (zip: Blob): Promise<Index> => JSON.parse(await (await (await readZip(zip)).open(INDEX_NAME)).text()) as Index;
    const withCopy = { ...goodTrack, id: 2, title: "Autumn Leaves (instrumental)", kind: "instrumental", file: "tracks/t2.wav", type: "audio/wav", from: 1 };
    const copyFiles = { ...goodFiles, "tracks/t2.wav": "instrumental audio" };

    it("writes the id of the source in the index for a copy, whose audio goes in the zip, and nothing for a track that has no source", async () => {
      const tracks = keyed([track("Autumn Leaves"), track("Autumn Leaves (instrumental)", { kind: "instrumental", from: 10, type: "audio/wav" })]);
      const zip = await packRecordings(tracks, keyed([take("over the copy", { track: 11 })]), NOW);
      const index = await indexOf(zip);
      expect(index.tracks[0]).not.toHaveProperty("from");
      expect(index.tracks[1]).toMatchObject({ id: 2, kind: "instrumental", from: 1, file: "tracks/t2-autumn-leaves-instrumental.wav" });
      const archive = await readZip(zip);
      expect(await (await archive.open("tracks/t2-autumn-leaves-instrumental.wav")).text()).toBe("audio of Autumn Leaves (instrumental)");
    });

    it("writes a copy that was encoded to Opus in Ogg as an .ogg file, and gives it back with its type, its link and its audio", async () => {
      const type = "audio/ogg;codecs=opus";
      const tracks = keyed([track("Autumn Leaves"), track("Autumn Leaves (instrumental)", { kind: "instrumental", from: 10, type, blob: new Blob(["OggS"], { type }) })]);
      const zip = await packRecordings(tracks, [], NOW);
      expect((await indexOf(zip)).tracks[1]).toMatchObject({ kind: "instrumental", from: 1, type, file: "tracks/t2-autumn-leaves-instrumental.ogg" });
      const [, copy] = (await unpackRecordings(zip)).tracks;
      expect(copy?.record).toMatchObject({ kind: "instrumental", type });
      expect(copy?.record.blob.type).toBe(type);
      expect(await copy?.record.blob.text()).toBe("OggS");
      expect(copy?.source).toBeDefined();
    });

    it("writes no source for a copy whose source is not among the tracks, or is itself", async () => {
      const tracks = keyed([track("Copy", { kind: "instrumental", from: 99 }), track("Self", { from: 11 })]);
      const index = await indexOf(await packRecordings(tracks, [], NOW));
      expect(index.tracks[0]).not.toHaveProperty("from");
      expect(index.tracks[1]).not.toHaveProperty("from");
    });

    it("gives the copy back after its source, wherever the index lists it, with no `from` in the record and the audio intact", async () => {
      const tracks = keyed([track("Copy", { kind: "instrumental", from: 11, blob: blobOf("copy audio") }), track("Source"), track("Plain")]);
      const takes = keyed([take("over the copy", { track: 10 }), take("over the source", { track: 11 })]);
      const unpacked = await unpackRecordings(await packRecordings(tracks, takes, NOW));
      expect(unpacked.tracks.map((entry) => entry.record.title)).toEqual(["Source", "Copy", "Plain"]);
      const [source, copy, plain] = unpacked.tracks;
      expect(copy?.source).toBe(source);
      expect(source).not.toHaveProperty("source");
      expect(plain).not.toHaveProperty("source");
      for (const entry of unpacked.tracks) expect(entry.record).not.toHaveProperty("from");
      expect(copy?.record).toMatchObject({ title: "Copy", kind: "instrumental" });
      expect(await copy?.record.blob.text()).toBe("copy audio");
      expect(copy?.takes.map((item) => item.name)).toEqual(["over the copy"]);
      expect(source?.takes.map((item) => item.name)).toEqual(["over the source"]);
    });

    it("reads a copy after a copy, and keeps a source that has a source of its own", async () => {
      const chain = [{ ...withCopy, id: 3, title: "Copy of the copy", file: "tracks/t3.wav", from: 2 }, withCopy, goodTrack];
      const unpacked = await unpackRecordings(await zipOf(goodIndex({ tracks: chain, takes: [] }), { ...copyFiles, "tracks/t3.wav": "c" }));
      expect(unpacked.tracks.map((entry) => entry.record.title)).toEqual(["Autumn Leaves", "Autumn Leaves (instrumental)", "Copy of the copy"]);
      expect(unpacked.tracks[1]?.source).toBe(unpacked.tracks[0]);
      expect(unpacked.tracks[2]?.source).toBe(unpacked.tracks[1]);
    });

    it("reads a link to no track of the index or to itself as no source, drops only the link that closes a loop, and refuses none of them", async () => {
      for (const from of [7, 2]) {
        const unpacked = await unpackRecordings(await zipOf(goodIndex({ tracks: [goodTrack, { ...withCopy, from }], takes: [] }), copyFiles));
        expect(unpacked.tracks.map((entry) => entry.source)).toEqual([undefined, undefined]);
        expect(unpacked.tracks).toHaveLength(2);
      }
      const loop = [{ ...goodTrack, from: 2 }, { ...withCopy, from: 1 }];
      const unpacked = await unpackRecordings(await zipOf(goodIndex({ tracks: loop, takes: [] }), copyFiles));
      expect(unpacked.tracks.map((entry) => !!entry.source).sort()).toEqual([false, true]);
      expect(unpacked.tracks.map((entry) => entry.record.title).sort()).toEqual(["Autumn Leaves", "Autumn Leaves (instrumental)"]);
    });

    it("still reads a zip in the current format, which has no source for any track", async () => {
      expect(goodIndex().version).toBe(1);
      const unpacked = await unpackRecordings(await zipOf(goodIndex(), goodFiles));
      expect(unpacked.tracks).toHaveLength(1);
      expect(unpacked.tracks[0]).not.toHaveProperty("source");
      expect(unpacked.tracks[0]?.record).not.toHaveProperty("from");
    });

    it("refuses a source that is not a whole number from 1, as invalid, naming the track", async () => {
      for (const from of [0, -1, 1.5, "1", null, true, [1], Number.NaN]) {
        const index = goodIndex({ tracks: [goodTrack, { ...withCopy, from }], takes: [] });
        expect(await reasonOf(unpackRecordings(await zipOf(index, copyFiles))), String(from)).toEqual({ reason: "invalid", detail: "Autumn Leaves (instrumental)" });
      }
    });

    it("does not change the version, since the field is optional", () => {
      expect(RECORDINGS_VERSION).toBe(1);
    });
  });

  describe("refuses, with its own reason", () => {
    it("a file that is not a zip", async () => {
      expect((await reasonOf(unpackRecordings(blobOf("{\"format\": 1}")))).reason).toBe("not-zip");
    });

    it("a zip with no index", async () => {
      const zip = await writeZip([{ name: "tracks/t1.mp3", blob: blobOf("x") }], NOW);
      expect((await reasonOf(unpackRecordings(zip))).reason).toBe("no-index");
    });

    it("an index that is not JSON, not an object, or of another format", async () => {
      const notJson = await writeZip([{ name: INDEX_NAME, blob: blobOf("{nope") }], NOW);
      expect((await reasonOf(unpackRecordings(notJson))).reason).toBe("format");
      for (const index of [[], null, "x", { ...goodIndex(), format: "singing-practice-backup" }, { tracks: [], takes: [] }]) {
        expect((await reasonOf(unpackRecordings(await zipOf(index, goodFiles)))).reason).toBe("format");
      }
    });

    it("a version that is not a whole number from 1, or is newer than this one", async () => {
      for (const version of [0, 1.5, "1", undefined, null]) {
        expect((await reasonOf(unpackRecordings(await zipOf(goodIndex({ version }), goodFiles)))).reason).toBe("format");
      }
      expect((await reasonOf(unpackRecordings(await zipOf(goodIndex({ version: RECORDINGS_VERSION + 1 }), goodFiles)))).reason).toBe("newer");
    });

    it("an entry the index names that the zip lacks", async () => {
      const result = await reasonOf(unpackRecordings(await zipOf(goodIndex(), { "tracks/t1.mp3": "track audio" })));
      expect(result).toEqual({ reason: "missing", detail: "takes/k1.webm" });
      expect((await reasonOf(unpackRecordings(await zipOf(goodIndex(), { "takes/k1.webm": "x" })))).detail).toBe("tracks/t1.mp3");
    });

    it("a checksum that does not match, in the audio or in the index", async () => {
      const zip = await zipOf(goodIndex(), goodFiles);
      expect(await reasonOf(unpackRecordings(await corrupt(zip, "take audio")))).toEqual({ reason: "crc", detail: "takes/k1.webm" });
      expect(await reasonOf(unpackRecordings(await corrupt(zip, "Autumn")))).toEqual({ reason: "crc", detail: INDEX_NAME });
    });

    it("a record that fails its validator, naming it", async () => {
      const bad: [string, Record<string, unknown>][] = [
        ["track", { tracks: [{ ...goodTrack, duration: -1 }] }],
        ["track", { tracks: [{ ...goodTrack, title: "" }] }],
        ["track", { tracks: [{ ...goodTrack, addedAt: "yesterday" }] }],
        ["track", { tracks: [{ ...goodTrack, key: 5 }] }],
        ["track", { tracks: [{ ...goodTrack, type: 5 }] }],
        ["track", { tracks: [{ ...goodTrack, id: "1" }] }],
        ["track", { tracks: [goodTrack, goodTrack] }],
        ["track", { tracks: [goodTrack, "x"] }],
        ["take", { takes: [{ ...goodTake, shift: -1 }] }],
        ["take", { takes: [{ ...goodTake, name: "" }] }],
        ["take", { takes: [{ ...goodTake, duration: 0 }] }],
        ["take", { takes: [{ ...goodTake, track: 7 }] }],
        ["take", { takes: [{ ...goodTake, track: "1" }] }],
        ["take", { takes: [goodTake, goodTake] }],
        ["take", { takes: [{ ...goodTake, file: 5 }] }],
        ["index", { tracks: {} }],
        ["index", { takes: null }],
      ];
      for (const [, over] of bad) {
        expect((await reasonOf(unpackRecordings(await zipOf(goodIndex(over), goodFiles)))).reason).toBe("invalid");
      }
      expect((await reasonOf(unpackRecordings(await zipOf(goodIndex({ tracks: [{ ...goodTrack, duration: -1 }] }), goodFiles)))).detail).toBe("Autumn Leaves");
      expect((await reasonOf(unpackRecordings(await zipOf(goodIndex({ takes: [{ ...goodTake, shift: -1 }] }), goodFiles)))).detail).toBe("Take 1");
    });

    it("an empty take, which no take can be", async () => {
      expect((await reasonOf(unpackRecordings(await zipOf(goodIndex(), { ...goodFiles, "takes/k1.webm": "" })))).reason).toBe("invalid");
    });

    it("a zip that is compressed", async () => {
      const zip = await zipOf(goodIndex(), goodFiles);
      const bytes = Buffer.from(await zip.arrayBuffer());
      bytes.writeUInt16LE(8, bytes.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 10);
      expect((await reasonOf(unpackRecordings(new Blob([bytes])))).reason).toBe("unsupported");
    });
  });
});
