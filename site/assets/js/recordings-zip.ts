import type { Entry } from "./db";
import { slugOf } from "./files";
import { canonical, extensionFor, isTake, stageOf, transposeOf } from "./take";
import type { TakeRecord } from "./take";
import { canonicalTrack, isTrack, kindOf } from "./track";
import type { TrackRecord } from "./track";

/*
 * The zip a singer's recordings leave the device in, and come back from, with no DOM and no IndexedDB: the tracks (track.ts) and takes
 * (take.ts) as audio files plus one JSON index, `recordings.json`, written first:
 *
 *   { "format": "singing-practice-recordings", "version": 1, "exportedAt": "2026-12-07T10:00:00.000Z",
 *     "tracks": [{ "id": 1, "title": "Autumn Leaves", "artist": "Bill Evans", "album": "Portrait in Jazz", "key": "G minor", "kind": "song", "duration": 200.4, "addedAt": "…", "type": "audio/mpeg", "file": "tracks/t1-autumn-leaves.mp3" }],
 *     "takes":  [{ "id": 1, "track": 1, "name": "Take 1", "recordedAt": "…", "duration": 62.4, "type": "audio/webm;codecs=opus", "shift": 0.045, "transpose": 2, "stage": "learning", "section": "Chorus", "file": "takes/k1-take-1.webm" }] }
 *
 * The ids are the index's own: a take's `track` is the id of a track of the index, or `null` for a take whose track was deleted.
 * The keys the device gave them are not carried, since another device gives its own. The latency measured on the device is not in it
 * (latency.ts); each take's own shift is.
 *
 * `kind` of a track and `stage` of a take are always written, and `section` of a take when it has one. They were added to version 1
 * without a new version: a zip with none of them (the first ones written) is read as `song` and `learning`, which is what a record
 * without them means on the device, and an index with one that is not in the lists is `invalid`. A reader of this version that meets
 * a field it does not know leaves it out, so an older build imports a newer zip without the stages rather than refusing it.
 * `artist` and `album` of a track were added the same way, and like `key` are written only when the track has them: a zip without them
 * imports as it always did, and one with a value that is not text, empty or longer than track.ts allows is `invalid`.
 * `transpose` of a take, the key shift it was sung at in semitones, was added the same way and is written only when it is not 0: a zip
 * without it imports as takes at 0, and one with a value that is not a whole number within transpose.ts MAX_TRANSPOSE is `invalid`.
 * `from` of a track, the id of the track of the index it was made from (a karaoke copy, whose own audio is in the zip like any track's, so
 * the takes sung over it keep their track), was added the same way and is written only when the track has one whose source is in the
 * zip: a copy whose source was deleted is written with no `from`. A zip without it imports as it always did, one whose `from` is not a
 * whole number from 1 is `invalid`, one that names no track of the index or itself is read as a track with no source, and in a loop of
 * links every one is kept but the one that would close it.
 *
 * The archive is the plain, stored (method 0) kind: audio is already compressed, so deflate would cost time and gain nothing. A
 * writer builds it from Blob parts and reads each audio blob only in slices (for its CRC-32), so no copy of the audio is held; a
 * reader finds the central directory from the end of the file and slices each entry out of the File, so the zip is never loaded whole.
 * There is no ZIP64: more than 65,535 entries or more than 4 GiB is refused on export, and an archive that needs it is refused on import.
 */

export const RECORDINGS_FORMAT = "singing-practice-recordings";
export const RECORDINGS_VERSION = 1;
export const INDEX_NAME = "recordings.json";

/** The track a take of an index is given while it is checked: `isTake` wants one, and the real key is only known once its track is stored. */
export const PLACEHOLDER_TRACK = 1;

/** Why a zip was refused, or could not be made or stored. Each reason has its own message on the page. */
export type Reason =
  | "not-zip"
  | "unsupported"
  | "unreadable"
  | "no-index"
  | "format"
  | "newer"
  | "invalid"
  | "missing"
  | "crc"
  | "too-many"
  | "too-large"
  | "empty"
  | "space"
  | "storage";

export class RecordingsError extends Error {
  constructor(
    readonly reason: Reason,
    /** The title, name or entry the reason is about, when it is about one. */
    readonly detail?: string,
    /** What had been stored when a write failed part way. */
    readonly added?: { tracks: number; takes: number },
  ) {
    super(reason);
  }
}

// ── The archive ─────────────────────────────────────────────────────────────────

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;
const UTF8_NAMES = 0x0800;
const SLICE = 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 of `blob`, read in slices of a megabyte so a long recording is never held whole. */
export async function crc32(blob: Blob): Promise<number> {
  let crc = 0xffffffff;
  for (let at = 0; at < blob.size; at += SLICE) {
    const bytes = new Uint8Array(await blob.slice(at, at + SLICE).arrayBuffer());
    for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipItem {
  name: string;
  blob: Blob;
}

const encoder = new TextEncoder();

/** An MS-DOS time and date, in UTC so the same instant gives the same bytes anywhere; the format starts in 1980. */
function dosStamp(now: Date): { time: number; date: number } {
  const year = Math.max(1980, now.getUTCFullYear());
  return {
    time: (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate(),
  };
}

/** A zip of `items`, each stored as it is, as a Blob of Blob parts. Rejects with `too-many` or `too-large` when it would need ZIP64. */
export async function writeZip(items: readonly ZipItem[], now: Date): Promise<Blob> {
  if (items.length > MAX_ENTRIES) throw new RecordingsError("too-many");
  const names = items.map((item) => encoder.encode(item.name));
  const total = items.reduce((sum, item, i) => sum + 30 + 46 + 2 * (names[i]?.length ?? 0) + item.blob.size, 22);
  if (total > MAX_BYTES) throw new RecordingsError("too-large");

  const { time, date } = dosStamp(now);
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const [i, item] of items.entries()) {
    const name = names[i] as Uint8Array<ArrayBuffer>;
    const crc = await crc32(item.blob);
    const size = item.blob.size;

    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, LOCAL, true);
    header.setUint16(4, 10, true);
    header.setUint16(6, UTF8_NAMES, true);
    header.setUint16(10, time, true);
    header.setUint16(12, date, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, size, true);
    header.setUint32(22, size, true);
    header.setUint16(26, name.length, true);
    local.push(header.buffer, name, item.blob);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, CENTRAL, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 10, true);
    entry.setUint16(8, UTF8_NAMES, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, size, true);
    entry.setUint32(24, size, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(entry.buffer, name);

    offset += 30 + name.length + size;
    centralSize += 46 + name.length;
  }

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, END, true);
  end.setUint16(8, items.length, true);
  end.setUint16(10, items.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.buffer], { type: "application/zip" });
}

export interface ZipArchive {
  names: string[];
  has(name: string): boolean;
  /** The data of entry `name`, as a Blob of `type` that is a slice of the file. */
  open(name: string, type?: string): Promise<Blob>;
  /** Whether the data of entry `name` has the CRC-32 the archive records for it. */
  verify(name: string): Promise<boolean>;
}

interface Located {
  crc: number;
  size: number;
  offset: number;
}

/**
 * Opens `file` as a stored, single-disk, non-ZIP64 zip by its end record and central directory alone. Rejects with `not-zip` for a
 * file that is not a zip, `unsupported` for one that is compressed, encrypted, in several parts or ZIP64, and `unreadable` when the
 * browser cannot read the file.
 */
export async function readZip(file: Blob): Promise<ZipArchive> {
  try {
    return await parse(file);
  } catch (error) {
    throw error instanceof RecordingsError ? error : new RecordingsError("unreadable");
  }
}

const view = async (file: Blob, from: number, to: number): Promise<DataView> => new DataView(await file.slice(from, to).arrayBuffer());

async function parse(file: Blob): Promise<ZipArchive> {
  const notZip = (): RecordingsError => new RecordingsError("not-zip");
  const unsupported = (): RecordingsError => new RecordingsError("unsupported");

  const tailStart = Math.max(0, file.size - (22 + 0xffff));
  const tail = await view(file, tailStart, file.size);
  let end = -1;
  for (let at = tail.byteLength - 22; at >= 0; at--) {
    if (tail.getUint32(at, true) === END && at + 22 + tail.getUint16(at + 20, true) === tail.byteLength) {
      end = at;
      break;
    }
  }
  if (end < 0) throw notZip();
  if (end >= 20 && tail.getUint32(end - 20, true) === ZIP64_LOCATOR) throw unsupported();

  const [disk, centralDisk, onDisk, count] = [4, 6, 8, 10].map((at) => tail.getUint16(end + at, true)) as [number, number, number, number];
  const centralSize = tail.getUint32(end + 12, true);
  const centralOffset = tail.getUint32(end + 16, true);
  if (disk !== 0 || centralDisk !== 0 || onDisk !== count) throw unsupported();
  if (centralOffset + centralSize > tailStart + end) throw notZip();

  const directory = await view(file, centralOffset, centralOffset + centralSize);
  const found = new Map<string, Located>();
  let at = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== CENTRAL) throw notZip();
    const flags = directory.getUint16(at + 8, true);
    const method = directory.getUint16(at + 10, true);
    const crc = directory.getUint32(at + 16, true);
    const packed = directory.getUint32(at + 20, true);
    const size = directory.getUint32(at + 24, true);
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((from) => directory.getUint16(at + from, true)) as [number, number, number];
    const offset = directory.getUint32(at + 42, true);
    if (at + 46 + nameLength > directory.byteLength) throw notZip();
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, at + 46, nameLength));
    if (flags & 1 || method !== 0) throw unsupported();
    if (packed === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) throw unsupported();
    if (packed !== size || found.has(name)) throw notZip();
    found.set(name, { crc, size, offset });
    at += 46 + nameLength + extraLength + commentLength;
  }

  const entry = (name: string): Located => {
    const located = found.get(name);
    if (!located) throw notZip();
    return located;
  };

  const archive: ZipArchive = {
    names: [...found.keys()],
    has: (name) => found.has(name),
    async open(name, type = "") {
      const { offset, size } = entry(name);
      const header = await view(file, offset, offset + 30);
      if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL) throw notZip();
      const start = offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
      if (start + size > centralOffset) throw notZip();
      return file.slice(start, start + size, type);
    },
    async verify(name) {
      return (await crc32(await archive.open(name))) === entry(name).crc;
    },
  };
  return archive;
}

// ── The index ───────────────────────────────────────────────────────────────────

/** The index a zip carries, as it is written. */
interface Index {
  format: typeof RECORDINGS_FORMAT;
  version: number;
  exportedAt: string;
  tracks: Record<string, unknown>[];
  takes: Record<string, unknown>[];
}

/**
 * The zip of `tracks` and `takes` as stored (their keys, to tell which take is over which track), made at `now`. Entry names are
 * an ASCII slug of the title and the index id, so a title in any script gives a valid name and two with the same title do not meet.
 * Rejects with `too-many` or `too-large` when the zip would need ZIP64.
 */
export async function packRecordings(tracks: readonly Entry<TrackRecord>[], takes: readonly Entry<TakeRecord>[], now: Date): Promise<Blob> {
  const ids = new Map(tracks.map(({ key }, i) => [key, i + 1] as const));
  const items: ZipItem[] = [];
  const index: Index = { format: RECORDINGS_FORMAT, version: RECORDINGS_VERSION, exportedAt: now.toISOString(), tracks: [], takes: [] };

  for (const [i, { value }] of tracks.entries()) {
    const file = `tracks/t${i + 1}-${slugOf(value.title, "track")}.${extensionFor(value.type)}`;
    const { blob, kind: _kind, from, ...fields } = value;
    const source = from === undefined ? undefined : ids.get(from);
    index.tracks.push({ id: i + 1, ...fields, kind: kindOf(value), ...(source === undefined || source === i + 1 ? {} : { from: source }), file });
    items.push({ name: file, blob });
  }
  for (const [i, { value }] of takes.entries()) {
    const file = `takes/k${i + 1}-${slugOf(value.name, "take")}.${extensionFor(value.type)}`;
    const { blob, track, stage: _stage, section, transpose: _transpose, ...fields } = value;
    const shifted = transposeOf(value);
    index.takes.push({ id: i + 1, track: ids.get(track) ?? null, ...fields, ...(shifted === 0 ? {} : { transpose: shifted }), stage: stageOf(value), ...(section === undefined ? {} : { section }), file });
    items.push({ name: file, blob });
  }

  const indexBlob = new Blob([`${JSON.stringify(index, null, 2)}\n`], { type: "application/json" });
  return writeZip([{ name: INDEX_NAME, blob: indexBlob }, ...items], now);
}

/** A track of a zip with the takes sung over it, and the track of the zip it was made from when it has one. */
export interface UnpackedTrack {
  record: TrackRecord;
  takes: TakeRecord[];
  source?: UnpackedTrack;
}

/**
 * What a zip holds: each track with the takes sung over it, a track after the one it was made from, and the takes that have no track.
 * Takes carry PLACEHOLDER_TRACK until they are stored, and a record has no `from` until its source is: that is the key the device gives it.
 */
export interface Unpacked {
  tracks: UnpackedTrack[];
  orphans: TakeRecord[];
}

/** `entries` with each one after its source, and no `source` that is itself or leads back to it: the entry that would close a loop has none. */
function sourcesFirst(entries: readonly UnpackedTrack[], links: ReadonlyMap<UnpackedTrack, UnpackedTrack | undefined>): UnpackedTrack[] {
  const ordered: UnpackedTrack[] = [];
  const state = new Map<UnpackedTrack, "open" | "done">();
  const visit = (entry: UnpackedTrack): void => {
    if (state.has(entry)) return;
    state.set(entry, "open");
    const source = links.get(entry);
    if (source && state.get(source) !== "open") {
      visit(source);
      entry.source = source;
    }
    state.set(entry, "done");
    ordered.push(entry);
  };
  entries.forEach(visit);
  return ordered;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const labelOf = (item: Record<string, unknown>, field: string): string => (typeof item[field] === "string" ? item[field] : `#${String(item["id"])}`);

/**
 * Reads the records of `file`, a zip of recordings, and checks all of it before anything is stored: the index (format and version),
 * every record against `isTrack` and `isTake`, that every entry the index names is in the zip, and that every such entry has the
 * CRC-32 the zip records. Rejects with the reason of the first check that fails.
 */
export async function unpackRecordings(file: Blob): Promise<Unpacked> {
  const zip = await readZip(file);
  if (!zip.has(INDEX_NAME)) throw new RecordingsError("no-index");
  if (!(await zip.verify(INDEX_NAME))) throw new RecordingsError("crc", INDEX_NAME);

  let raw: unknown;
  try {
    raw = JSON.parse(await (await zip.open(INDEX_NAME)).text());
  } catch {
    throw new RecordingsError("format");
  }
  if (!isObject(raw) || raw["format"] !== RECORDINGS_FORMAT) throw new RecordingsError("format");
  const version = raw["version"];
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw new RecordingsError("format");
  if (version > RECORDINGS_VERSION) throw new RecordingsError("newer");
  const trackItems = raw["tracks"];
  const takeItems = raw["takes"];
  if (!Array.isArray(trackItems) || !Array.isArray(takeItems)) throw new RecordingsError("invalid", "recordings.json");

  const files = new Set<string>();
  /** The audio of the entry an item names, typed as the item says; the item is not valid when it names none or has no type. */
  const audio = async (item: Record<string, unknown>, label: string): Promise<Blob> => {
    const { file: name, type } = item;
    if (typeof name !== "string" || typeof type !== "string") throw new RecordingsError("invalid", label);
    if (!zip.has(name)) throw new RecordingsError("missing", name);
    files.add(name);
    return zip.open(name, type);
  };

  const unpacked: Unpacked = { tracks: [], orphans: [] };
  const byId = new Map<number, UnpackedTrack>();
  const wanted = new Map<UnpackedTrack, number>();
  for (const item of trackItems) {
    if (!isObject(item)) throw new RecordingsError("invalid", "tracks");
    const label = labelOf(item, "title");
    const id = item["id"];
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || byId.has(id)) throw new RecordingsError("invalid", label);
    const blob = await audio(item, label);
    const candidate: unknown = {
      blob,
      type: item["type"],
      title: item["title"],
      duration: item["duration"],
      addedAt: item["addedAt"],
      ...(Object.hasOwn(item, "artist") ? { artist: item["artist"] } : {}),
      ...(Object.hasOwn(item, "album") ? { album: item["album"] } : {}),
      ...(Object.hasOwn(item, "key") ? { key: item["key"] } : {}),
      ...(Object.hasOwn(item, "kind") ? { kind: item["kind"] } : {}),
      ...(Object.hasOwn(item, "from") ? { from: item["from"] } : {}),
    };
    if (!isTrack(candidate)) throw new RecordingsError("invalid", label);
    // The index's `from` is an id of the index, not a key of this device: it is kept apart from the record until the source is stored.
    const { from, ...record } = canonicalTrack(candidate);
    const entry: UnpackedTrack = { record, takes: [] };
    byId.set(id, entry);
    if (from !== undefined) wanted.set(entry, from);
    unpacked.tracks.push(entry);
  }
  unpacked.tracks = sourcesFirst(
    unpacked.tracks,
    new Map([...wanted].map(([entry, from]) => [entry, byId.get(from)])),
  );

  const takeIds = new Set<unknown>();
  for (const item of takeItems) {
    if (!isObject(item)) throw new RecordingsError("invalid", "takes");
    const label = labelOf(item, "name");
    const id = item["id"];
    const track = item["track"];
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || takeIds.has(id)) throw new RecordingsError("invalid", label);
    takeIds.add(id);
    if (track !== null && (typeof track !== "number" || !byId.has(track))) throw new RecordingsError("invalid", label);
    const blob = await audio(item, label);
    const candidate: unknown = {
      blob,
      type: item["type"],
      track: PLACEHOLDER_TRACK,
      name: item["name"],
      recordedAt: item["recordedAt"],
      duration: item["duration"],
      shift: item["shift"],
      ...(Object.hasOwn(item, "stage") ? { stage: item["stage"] } : {}),
      ...(Object.hasOwn(item, "section") ? { section: item["section"] } : {}),
      ...(Object.hasOwn(item, "transpose") ? { transpose: item["transpose"] } : {}),
    };
    if (!isTake(candidate)) throw new RecordingsError("invalid", label);
    (track === null ? unpacked.orphans : (byId.get(track as number) as UnpackedTrack).takes).push(canonical(candidate));
  }

  for (const name of files) if (!(await zip.verify(name))) throw new RecordingsError("crc", name);
  return unpacked;
}
