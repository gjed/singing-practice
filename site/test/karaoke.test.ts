import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { COPY_TYPE } from "../assets/js/encode";
import { COPY_SUFFIX, MAX_COPY_SECONDS, MODEL_BYTES, MODEL_CACHE, copiesOf, copyPassesQuota, copyRecord, copyTitle, offersCopy, spaceNeeded, tooLong, wavBytes } from "../assets/js/karaoke";
import { MAX_TITLE, QUOTA_WARNING, isTrack } from "../assets/js/track";
import { wavOf } from "../assets/js/vocal-removal";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string): string => readFileSync(join(site, path), "utf8");

describe("which tracks offer a copy", () => {
  it("offers it to a song, with or without a kind in its record", () => {
    expect(offersCopy({})).toBe(true);
    expect(offersCopy({ kind: "song" })).toBe(true);
  });

  it("does not offer it to an instrumental, which has no vocal to take out", () => {
    expect(offersCopy({ kind: "instrumental" })).toBe(false);
  });

  it("does not offer it to a copy, not even one the singer has relabelled as a song", () => {
    expect(offersCopy({ kind: "instrumental", from: 3 })).toBe(false);
    expect(offersCopy({ kind: "song", from: 3 })).toBe(false);
  });

  it("finds the copies of a track by the link they carry", () => {
    const tracks = [{ id: 1 }, { id: 2, from: 1 }, { id: 3, from: 2 }, { id: 4, from: 1 }];
    expect(copiesOf(tracks, 1).map((track) => track.id)).toEqual([2, 4]);
    expect(copiesOf(tracks, 4)).toEqual([]);
  });
});

describe("the length limit", () => {
  it("lets a track through up to the limit and refuses one over it", () => {
    expect(tooLong(4 * 60)).toBe(false);
    expect(tooLong(MAX_COPY_SECONDS)).toBe(false);
    expect(tooLong(MAX_COPY_SECONDS + 0.5)).toBe(true);
    expect(tooLong(3 * 60 * 60)).toBe(true);
  });

  it("is longer than a song and short enough for a phone's memory, by the spike's figures", () => {
    expect(MAX_COPY_SECONDS).toBeGreaterThan(5 * 60);
    expect(MAX_COPY_SECONDS).toBeLessThanOrEqual(10 * 60);
  });
});

describe("the space of a copy", () => {
  it("is 42.3 MB for four minutes of stereo 16-bit audio at 44.1 kHz", () => {
    expect(wavBytes(240)).toBe(44 + 240 * 44100 * 4);
    expect(wavBytes(240) / 1e6).toBeCloseTo(42.3, 1);
  });

  it("is the same as the WAV the writer makes", () => {
    const frames = Math.round(2.5 * 44100);
    expect(wavOf([new Float32Array(frames), new Float32Array(frames)], 44100).size).toBe(wavBytes(2.5));
  });

  it("adds the model until this browser keeps it", () => {
    // The WAV, though a browser that can encode keeps a tenth of it: the check is made before the copy is, and the WAV is what is kept where encoding fails.
    expect(spaceNeeded(240, true)).toBe(wavBytes(240));
    expect(spaceNeeded(240, false)).toBe(wavBytes(240) + MODEL_BYTES);
  });

  it("is told when the copy would pass the warning level, and not before", () => {
    const quota = 1000e6;
    const room = quota * QUOTA_WARNING - wavBytes(240);
    expect(copyPassesQuota(room - 1, quota, 240, true)).toBe(false);
    expect(copyPassesQuota(room + 1, quota, 240, true)).toBe(true);
  });

  it("counts the model of a first run", () => {
    const quota = 1000e6;
    const usage = quota * QUOTA_WARNING - wavBytes(240) - 1;
    expect(copyPassesQuota(usage, quota, 240, true)).toBe(false);
    expect(copyPassesQuota(usage, quota, 240, false)).toBe(true);
  });

  it("does not warn when the browser says nothing of its space", () => {
    expect(copyPassesQuota(undefined, undefined, 240, false)).toBe(false);
    expect(copyPassesQuota(5e9, undefined, 240, false)).toBe(false);
    expect(copyPassesQuota(undefined, 1e9, 240, false)).toBe(false);
  });

  it("names the model and the cache the files say", () => {
    expect(read("static/models/vocal-removal/ATTRIBUTION.md")).toContain(MODEL_BYTES.toLocaleString("en-US"));
    expect(read("assets/js/vocal-worker.ts")).toContain(`const CACHE = "${MODEL_CACHE}";`);
  });
});

describe("the title of a copy", () => {
  it("is the title and the word instrumental", () => {
    expect(copyTitle("Autumn Leaves")).toBe("Autumn Leaves (instrumental)");
    expect(COPY_SUFFIX).toBe(" (instrumental)");
  });

  it("is cut to the longest title, keeping the words after it", () => {
    const title = copyTitle("x".repeat(MAX_TITLE));
    expect(title).toHaveLength(MAX_TITLE);
    expect(title.endsWith(COPY_SUFFIX)).toBe(true);
    expect(copyTitle("y".repeat(MAX_TITLE - COPY_SUFFIX.length))).toHaveLength(MAX_TITLE);
  });
});

describe("the record of a copy", () => {
  const source = { id: 7, title: "Autumn Leaves", key: "G minor" };
  const wav = new Blob([new Uint8Array(44)], { type: "audio/wav" });
  const now = new Date("2026-12-15T10:00:00.000Z");

  it("is a track the store accepts, an instrumental of the source's length, linked to it", () => {
    const record = copyRecord(source, wav, 240 * 44100, now);
    expect(isTrack(record)).toBe(true);
    expect(record).toEqual({ blob: wav, type: "audio/wav", title: "Autumn Leaves (instrumental)", key: "G minor", kind: "instrumental", from: 7, duration: 240, addedAt: "2026-12-15T10:00:00.000Z" });
  });

  it("takes the type of the audio it is given: an Opus copy is stored as Opus in Ogg, a WAV as a WAV", () => {
    const ogg = new Blob([new Uint8Array(100)], { type: COPY_TYPE });
    const record = copyRecord(source, ogg, 240 * 44100, now);
    expect(record).toMatchObject({ blob: ogg, type: "audio/ogg;codecs=opus", kind: "instrumental", from: 7, duration: 240 });
    expect(isTrack(record)).toBe(true);
    expect(copyRecord(source, wav, 44100, now)?.type).toBe("audio/wav");
  });

  it("takes its length from the frames of the audio, so it is the source's length to the sample", () => {
    expect(copyRecord(source, wav, 10_584_000, now)?.duration).toBe(240);
    expect(copyRecord(source, wav, 44100 * 3 + 441, now)?.duration).toBeCloseTo(3.01, 10);
  });

  it("leaves the key out when the source has none", () => {
    const record = copyRecord({ id: 7, title: "Autumn Leaves" }, wav, 44100, now);
    expect(record).toBeDefined();
    expect(Object.hasOwn(record ?? {}, "key")).toBe(false);
  });

  it("cuts a long title to what a track may have", () => {
    const record = copyRecord({ id: 7, title: "t".repeat(MAX_TITLE) }, wav, 44100, now);
    expect(record?.title).toHaveLength(MAX_TITLE);
    expect(isTrack(record)).toBe(true);
  });

  it("is refused when there is no audio to keep", () => {
    expect(copyRecord(source, wav, 0, now)).toBeUndefined();
  });
});
