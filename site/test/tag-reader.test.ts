import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { readTags } from "../assets/js/tag-reader";

/*
 * The audio files in test/audio are one second of a 440 Hz sine, mono, 8 kHz, made with ffmpeg:
 *   ffmpeg -f lavfi -i sine=frequency=440:duration=1 -ac 1 -ar 8000 -b:a 8k -metadata title="Autumn Leaves" -metadata artist="Bill Evans" \
 *     -metadata album="Portrait in Jazz" -id3v2_version 3 tagged.mp3        (ID3v2.3)
 *   ffmpeg -f lavfi -i sine=frequency=440:duration=1 -ac 1 -ar 8000 -b:a 8k -metadata title="Summertime" -metadata artist="Ella Fitzgerald" \
 *     -metadata album="Porgy and Bess" tagged.m4a                           (MP4 atoms)
 *   ffmpeg -f lavfi -i sine=frequency=440:duration=1 -ac 1 -ar 8000 -b:a 8k plain.mp3   (no tags at all)
 */
const blobOf = async (name: string, type: string): Promise<Blob> => new Blob([await readFile(new URL(`./audio/${name}`, import.meta.url))], { type });

describe("readTags", () => {
  it("reads the title, the artist and the album out of the ID3 tags of an MP3", async () => {
    expect(await readTags(await blobOf("tagged.mp3", "audio/mpeg"))).toEqual({ title: "Autumn Leaves", artist: "Bill Evans", album: "Portrait in Jazz" });
  });

  it("reads them out of the MP4 tags of an M4A", async () => {
    expect(await readTags(await blobOf("tagged.m4a", "audio/mp4"))).toEqual({ title: "Summertime", artist: "Ella Fitzgerald", album: "Porgy and Bess" });
  });

  it("gives none of the three, and no key for them, for a file with no tags", async () => {
    expect(await readTags(await blobOf("plain.mp3", "audio/mpeg"))).toEqual({});
  });

  it("rejects for a file that is not audio, which the Studio takes for one with no tags", async () => {
    await expect(readTags(new Blob(["not audio at all"], { type: "text/plain" }))).rejects.toThrow();
  });
});
