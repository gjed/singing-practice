import { parseBlob } from "music-metadata";
import type { FileTags } from "./track";

/*
 * The tag reader of the Studio, a bundle of its own so the Studio's script does not carry music-metadata (MIT): studio-page.ts imports
 * it, by the address in the page's `data-tag-reader`, the first time the singer picks a file. It reads the title, the artist and the album
 * out of the tags of the file (ID3 of an MP3, MP4 atoms of an M4A, Vorbis comments, and the rest the library knows) in the tab: the file is
 * read through `parseBlob`, which slices the Blob it is given, and nothing is sent anywhere. The cover art is not read.
 */

const text = (value: string | undefined): string | undefined => (value === undefined || value.trim() === "" ? undefined : value);

/** What the tags of `file` say, each of title, artist and album only when the file has it. Rejects for a file it cannot read, which the caller treats as one with no tags. */
export async function readTags(file: Blob): Promise<FileTags> {
  const { common } = await parseBlob(file, { skipCovers: true });
  const title = text(common.title);
  const artist = text(common.artist) ?? text(common.albumArtist);
  const album = text(common.album);
  return { ...(title === undefined ? {} : { title }), ...(artist === undefined ? {} : { artist }), ...(album === undefined ? {} : { album }) };
}
