import { OBJECT_STORES, add, get, getEntries, remove, update } from "./db";
import type { Factory } from "./db";

/*
 * The Studio's backing tracks, with no DOM apart from `readDuration`: an audio file the singer uploads and keeps on the device,
 * in the `tracks` object store of the site's database (db.ts), one record per track, read and written one at a time because a
 * record holds the audio. Tracks are not in the JSON backup (storage.ts).
 *
 *   { "blob": Blob, "type": "audio/mpeg", "title": "Autumn Leaves", "artist": "Bill Evans", "album": "Portrait in Jazz",
 *     "key": "G minor", "duration": 200.4, "addedAt": "2026-12-05T10:00:00.000Z" }
 *
 * `type` is the MIME type the browser gave the file, empty when it gave none. `title` is the file name without its extension
 * until the singer renames it. `kind` says what the singer takes the file for, `song` (a base to learn a song over) or `instrumental`;
 * it only changes the wording of the Studio and nothing checks the audio. It is left out of the record for `song`, which is also what
 * a record with none is, so the records of older versions need no upgrade. `artist` and `album` are free text too, left out when empty
 * for the same reason: the Studio prefills them from the file's tags and the singer can change them. `key` is free text, left out when the singer sets none: the library has no one list of key names,
 * and a backing track is in whatever the singer calls it ("G minor", "Sol minore", "Bb"). `duration` is in seconds.
 * `from` is the key of the track this one was made from, set on a karaoke copy (an instrumental made out of a song); it is left out of
 * the record for every other track. Like a take's `track`, it is a key the browser never reuses, so a `from` that is not in the list any
 * more names a source that was deleted, and the copy still plays alone.
 *
 * Nothing here throws into the page: every call that touches IndexedDB rejects when the browser will not open or write it
 * (a private window, blocked storage, a full disk), and the page treats that as "not stored".
 */

/** The longest title, artist, album and key, in characters. Longer text is cut. */
export const MAX_TITLE = 120;
export const MAX_ARTIST = 120;
export const MAX_ALBUM = 120;
export const MAX_KEY = 40;

/** The longest a track can last, in seconds: a day. A record that claims more is refused. */
export const MAX_DURATION = 24 * 60 * 60;

/**
 * The share of the quota above which the page warns before an upload. A browser's estimate is approximate (some round it on
 * purpose) and the site's other data shares the quota, so the warning comes with room to spare rather than at the very edge.
 */
export const QUOTA_WARNING = 0.8;

/** What a track is taken for. */
export const KINDS = ["song", "instrumental"] as const;
export type TrackKind = (typeof KINDS)[number];

/** The kind of a track that has none. */
export const DEFAULT_KIND: TrackKind = "song";

export const isKind = (value: unknown): value is TrackKind => typeof value === "string" && (KINDS as readonly string[]).includes(value);

/** The kind of a track: its own, or `song` when the record has none. */
export const kindOf = (track: { kind?: TrackKind }): TrackKind => track.kind ?? DEFAULT_KIND;

export interface TrackRecord {
  blob: Blob;
  type: string;
  title: string;
  artist?: string;
  album?: string;
  key?: string;
  /** Left out for `song`. */
  kind?: TrackKind;
  /** The key of the track this one was made from, left out for a track that was not made from another. */
  from?: number;
  duration: number;
  addedAt: string;
}

/** What the page lists of a track: everything but the audio, which is read only when the track is played. */
export interface TrackInfo {
  id: number;
  title: string;
  artist?: string;
  album?: string;
  key?: string;
  kind: TrackKind;
  /** The key of the track this one was made from, left out for a track that was not made from another. */
  from?: number;
  duration: number;
  addedAt: string;
  /** The size of the audio in bytes. */
  size: number;
  type: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

const isText = (value: unknown, max: number): boolean => typeof value === "string" && value.length > 0 && value.length <= max;

/** Whether `value` is a stored track: a blob with the fields above, `artist`, `album`, `key`, `kind` and `from` when it has them, and nothing else. */
export function isTrack(value: unknown): value is TrackRecord {
  if (!isObject(value) || typeof Blob === "undefined" || !(value["blob"] instanceof Blob)) return false;
  const hasKey = Object.hasOwn(value, "key");
  const hasKind = Object.hasOwn(value, "kind");
  const hasArtist = Object.hasOwn(value, "artist");
  const hasAlbum = Object.hasOwn(value, "album");
  const hasFrom = Object.hasOwn(value, "from");
  const keys = [
    "blob",
    "type",
    "title",
    "duration",
    "addedAt",
    ...(hasKey ? ["key"] : []),
    ...(hasKind ? ["kind"] : []),
    ...(hasArtist ? ["artist"] : []),
    ...(hasAlbum ? ["album"] : []),
    ...(hasFrom ? ["from"] : []),
  ];
  if (Object.keys(value).length !== keys.length || !keys.every((name) => Object.hasOwn(value, name))) return false;
  const { type, title, artist, album, key, kind, from, duration, addedAt } = value;
  return (
    (!hasFrom || (typeof from === "number" && Number.isInteger(from) && from > 0)) &&
    (!hasKind || isKind(kind)) &&
    (!hasArtist || isText(artist, MAX_ARTIST)) &&
    (!hasAlbum || isText(album, MAX_ALBUM)) &&
    typeof type === "string" &&
    isText(title, MAX_TITLE) &&
    (!hasKey || isText(key, MAX_KEY)) &&
    typeof duration === "number" &&
    Number.isFinite(duration) &&
    duration > 0 &&
    duration <= MAX_DURATION &&
    typeof addedAt === "string" &&
    AT.test(addedAt) &&
    !Number.isNaN(Date.parse(addedAt))
  );
}

/** `record` as it is stored: `kind` only when it is not `song`, `artist` and `album` only when they are not empty. */
export function canonicalTrack(record: TrackRecord): TrackRecord {
  const { kind, artist, album, ...rest } = record;
  return { ...rest, ...(artist ? { artist } : {}), ...(album ? { album } : {}), ...(kind === undefined || kind === DEFAULT_KIND ? {} : { kind }) };
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A title as typed: spaces tidied and cut to MAX_TITLE. Empty when nothing is left, which is no title. */
export const cleanTitle = (text: string): string => squash(text).slice(0, MAX_TITLE).trim();

/** A key as typed: spaces tidied and cut to MAX_KEY. `undefined` when nothing is left, which is no key. */
export const cleanKey = (text: string): string | undefined => squash(text).slice(0, MAX_KEY).trim() || undefined;

/** An artist as typed or read from a file's tags: spaces tidied and cut to MAX_ARTIST. `undefined` when nothing is left, which is no artist. */
export const cleanArtist = (text: string): string | undefined => squash(text).slice(0, MAX_ARTIST).trim() || undefined;

/** An album as typed or read from a file's tags: spaces tidied and cut to MAX_ALBUM. `undefined` when nothing is left, which is no album. */
export const cleanAlbum = (text: string): string | undefined => squash(text).slice(0, MAX_ALBUM).trim() || undefined;

/** How every list of the site names a track: `Bill Evans – Autumn Leaves` with an artist, the title alone without. */
export const trackLabel = (track: { title: string; artist?: string }): string => (track.artist ? `${track.artist} – ${track.title}` : track.title);

/** The title a file gets: its name without the extension, `Autumn Leaves.mp3` is `Autumn Leaves`. A name with nothing before the dot keeps it. */
export function titleOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return cleanTitle(dot > 0 ? fileName.slice(0, dot) : fileName);
}

/** Whether a browser could give a file of this MIME type to a player: audio, or no type at all, which the player then decides. */
export const isAudioType = (type: string): boolean => type === "" || type.startsWith("audio/");

/** What the tags of an audio file say of it, each only when the file has it. */
export interface FileTags {
  title?: string;
  artist?: string;
  album?: string;
}

/**
 * The record of a file of `duration` seconds added at `now`, or `undefined` when the file has no name to make a title of or no usable length.
 * The title is the one in the file's `tags` when it has one, else the file name; the artist and the album are the tags' when they have them.
 */
export function newTrack(file: Blob & { name?: string }, duration: number, now: Date, tags: FileTags = {}): TrackRecord | undefined {
  const artist = tags.artist === undefined ? undefined : cleanArtist(tags.artist);
  const album = tags.album === undefined ? undefined : cleanAlbum(tags.album);
  const record: TrackRecord = {
    blob: file.slice(0, file.size, file.type),
    type: file.type,
    title: (tags.title === undefined ? "" : cleanTitle(tags.title)) || titleOf(file.name ?? ""),
    ...(artist === undefined ? {} : { artist }),
    ...(album === undefined ? {} : { album }),
    duration,
    addedAt: now.toISOString(),
  };
  return isTrack(record) ? record : undefined;
}

/** A length as the page writes it: `3:20`, `1:02:05`. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60];
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** A size in bytes as the page writes it, in units of 1000: `850 B`, `4.2 MB`, `2 GB`. */
export function formatSize(bytes: number, lang?: string): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: unit === 0 ? 0 : value < 10 ? 1 : 0 }).format(value)} ${units[unit]}`;
}

/** Whether storing `adding` more bytes on top of `usage` would take the site past QUOTA_WARNING of `quota`. False when the browser does not say. */
export const passesThreshold = (usage: number | undefined, quota: number | undefined, adding: number): boolean =>
  usage !== undefined && quota !== undefined && quota > 0 && usage + adding > quota * QUOTA_WARNING;

/** What the browser says about the space the site uses and may use, or nothing for a browser without the Storage API. */
export async function estimateStorage(): Promise<{ usage?: number; quota?: number }> {
  try {
    const { usage, quota } = (await navigator.storage?.estimate?.()) ?? {};
    return { ...(typeof usage === "number" ? { usage } : {}), ...(typeof quota === "number" ? { quota } : {}) };
  } catch {
    return {};
  }
}

const light = (value: unknown): Omit<TrackInfo, "id"> | undefined => {
  if (!isTrack(value)) return undefined;
  const { blob, type, title, artist, album, key, from, duration, addedAt } = value;
  return { title, ...(artist === undefined ? {} : { artist }), ...(album === undefined ? {} : { album }), ...(key === undefined ? {} : { key }), kind: kindOf(value), ...(from === undefined ? {} : { from }), duration, addedAt, size: blob.size, type };
};

/** The tracks on the device, oldest first, without their audio. A record that is not a track is left out. */
export async function listTracks(idb?: Factory): Promise<TrackInfo[]> {
  const entries = await getEntries(OBJECT_STORES.tracks, light, idb);
  return entries.flatMap(({ key, value }) => (typeof key === "number" ? [{ id: key, ...value }] : []));
}

/** Stores `record` and resolves with the listing of it. Rejects when the browser will not store it. */
export async function addTrack(record: TrackRecord, idb?: Factory): Promise<TrackInfo> {
  const key = await add(OBJECT_STORES.tracks, record, idb);
  const info = light(record);
  if (typeof key !== "number" || !info) throw new Error("the track was not stored");
  return { id: key, ...info };
}

/** The audio of track `id`, or `undefined` when it is gone or unreadable. */
export async function loadAudio(id: number, idb?: Factory): Promise<{ blob: Blob; type: string } | undefined> {
  const record = await get<unknown>(OBJECT_STORES.tracks, id, idb);
  return isTrack(record) ? { blob: record.blob, type: record.type } : undefined;
}

/**
 * Sets the title, the key and, when given, the artist, the album and the kind of track `id`: a title that is empty once tidied is refused
 * (`false`), an empty key, artist or album takes it off, and none given leaves the artist, the album or the kind as it is. The link to the
 * source (`from`) is not editable and is kept. Resolves with whether the track was changed, which it is not when it
 * has been deleted meanwhile.
 */
export async function editTrack(id: number, edit: { title: string; key: string; artist?: string; album?: string; kind?: TrackKind }, idb?: Factory): Promise<boolean> {
  const title = cleanTitle(edit.title);
  if (title === "") return false;
  const key = cleanKey(edit.key);
  return update<unknown>(
    OBJECT_STORES.tracks,
    id,
    (current) => {
      if (!isTrack(current)) return undefined;
      const { blob, type, from, duration, addedAt } = current;
      const kind = edit.kind !== undefined && isKind(edit.kind) ? edit.kind : kindOf(current);
      const artist = edit.artist === undefined ? current.artist : cleanArtist(edit.artist);
      const album = edit.album === undefined ? current.album : cleanAlbum(edit.album);
      return canonicalTrack({ blob, type, title, ...(artist === undefined ? {} : { artist }), ...(album === undefined ? {} : { album }), ...(key === undefined ? {} : { key }), kind, ...(from === undefined ? {} : { from }), duration, addedAt });
    },
    idb,
  );
}

/** Deletes track `id`. */
export const deleteTrack = (id: number, idb?: Factory): Promise<void> => remove(OBJECT_STORES.tracks, id, idb);

/**
 * How long `blob` plays, in seconds, read from its metadata by the same media element the page plays it with: a file that
 * element cannot play is refused here, so what is stored is what can be played. Rejects for a file the browser cannot read, one
 * with no usable length (a stream of unknown length), or one that gives no answer within ten seconds.
 */
export function readDuration(blob: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = document.createElement("audio");
    const url = URL.createObjectURL(blob);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = (finish: () => void): void => {
      clearTimeout(timer);
      audio.onloadedmetadata = audio.onerror = null;
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
      finish();
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const seconds = audio.duration;
      settle(() => {
        if (Number.isFinite(seconds) && seconds > 0 && seconds <= MAX_DURATION) resolve(seconds);
        else reject(new Error("the file has no usable length"));
      });
    };
    audio.onerror = () => settle(() => reject(new Error("the browser cannot play this file")));
    timer = setTimeout(() => settle(() => reject(new Error("the file did not answer in time"))), 10_000);
    audio.src = url;
  });
}
