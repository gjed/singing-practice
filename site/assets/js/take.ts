import { OBJECT_STORES, add, get, getEntries, remove, update } from "./db";
import type { Factory } from "./db";
import { MAX_SHIFT } from "./latency";
import { MAX_DURATION, MAX_TITLE, cleanTitle } from "./track";
import { isTranspose } from "./transpose";

/*
 * The Studio's takes, with no DOM: a recording of the singer over a backing track, kept on the device in the `takes` object
 * store of the site's database (db.ts), one record per take, read and written one at a time because a record holds audio.
 * Takes are not in the JSON backup (storage.ts), like the tracks (track.ts).
 *
 *   { "blob": Blob, "type": "audio/webm;codecs=opus", "track": 3, "name": "Take 1", "recordedAt": "2026-12-07T10:00:00.000Z",
 *     "duration": 62.4, "shift": 0.045, "stage": "memorised", "section": "Chorus", "transpose": 2 }
 *
 * `type` is the MIME type the recorder produced (Chrome records WebM/Opus, Safari MP4/AAC), kept so the take is decoded and
 * exported as what it is. `track` is the key of the track the take was sung over; the key is never reused, so a take whose track
 * is not in the list any more is one whose track was deleted, and it still plays alone. `duration` is in seconds, measured by the
 * recorder's clock because a streamed WebM carries no length. `shift` is the round-trip latency in seconds the take was recorded
 * with (latency.ts): playback skips that much of the start of the take, and a later measurement does not change it.
 *
 * `stage` says how well the singer knows the song at that take, one of STAGES (the song study of the Studio, study.ts), and `section`
 * is an optional free label such as "Verse" or "Chorus". Both are left out of the record when they are the default: no `stage` is
 * `learning`, no `section` is none, so a take recorded before the stage existed, and a take nobody has changed, are the same shape
 * as the takes of the older versions and no upgrade of the stored records is needed. A record that does carry them passes `isTake`
 * all the same, with `learning` written out too.
 *
 * `transpose` is the key shift of the track the take was sung over (transpose.ts): a signed whole number of semitones, `2` for a take
 * sung over the track a whole tone higher. It is left out of the record when it is 0, like `stage` and `section`, so every take made
 * before it existed is a take at 0 and no upgrade is needed; a record that carries a 0 passes `isTake` all the same. A take plays over
 * the track at its own shift, whatever the page is set to.
 *
 * Nothing here throws into the page: every call that touches IndexedDB rejects when the browser will not open or write it, and the
 * page treats that as "not stored".
 */

/** The stages of a take, in the order a singer goes through them. A fixed list: it is not edited by the singer. */
export const STAGES = ["learning", "getting-there", "memorised"] as const;
export type Stage = (typeof STAGES)[number];

/** The stage a take is recorded in, and the one a record with no `stage` has. */
export const DEFAULT_STAGE: Stage = "learning";

export const isStage = (value: unknown): value is Stage => typeof value === "string" && (STAGES as readonly string[]).includes(value);

/** The longest a section label can be, in characters. Longer text is cut. */
export const MAX_SECTION = 40;

/** A section label as typed: spaces tidied and cut to MAX_SECTION. `undefined` when nothing is left, which is no section. */
export const cleanSection = (text: string): string | undefined => text.replace(/\s+/g, " ").trim().slice(0, MAX_SECTION).trim() || undefined;

export interface TakeRecord {
  blob: Blob;
  type: string;
  track: number;
  name: string;
  recordedAt: string;
  duration: number;
  shift: number;
  /** Left out for `learning`. */
  stage?: Stage;
  section?: string;
  /** Left out for 0. */
  transpose?: number;
}

/** What the page lists of a take: everything but the audio, which is read only when the take is played or exported. */
export interface TakeInfo {
  id: number;
  track: number;
  name: string;
  recordedAt: string;
  duration: number;
  shift: number;
  /** The stage the take is in, `learning` for a record that has none. */
  stage: Stage;
  section?: string;
  /** The key shift of the track the take was sung over, in semitones: 0 for a record that has none. */
  transpose: number;
  /** The size of the audio in bytes. */
  size: number;
  type: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const FIELDS = ["blob", "type", "track", "name", "recordedAt", "duration", "shift"];
const OPTIONAL = ["stage", "section", "transpose"];

/** Whether `value` is a stored take: a blob with the fields above, `stage`, `section` and `transpose` when it has them, and nothing else. */
export function isTake(value: unknown): value is TakeRecord {
  if (!isObject(value) || typeof Blob === "undefined" || !(value["blob"] instanceof Blob)) return false;
  const optional = OPTIONAL.filter((field) => Object.hasOwn(value, field));
  if (Object.keys(value).length !== FIELDS.length + optional.length || !FIELDS.every((field) => Object.hasOwn(value, field))) return false;
  const { blob, type, track, name, recordedAt, duration, shift, stage, section, transpose } = value;
  return (
    (!optional.includes("transpose") || isTranspose(transpose)) &&
    (!optional.includes("stage") || isStage(stage)) &&
    (!optional.includes("section") || (typeof section === "string" && section.length > 0 && section.length <= MAX_SECTION)) &&
    (blob as Blob).size > 0 &&
    typeof type === "string" &&
    typeof track === "number" &&
    Number.isInteger(track) &&
    track > 0 &&
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= MAX_TITLE &&
    typeof recordedAt === "string" &&
    AT.test(recordedAt) &&
    !Number.isNaN(Date.parse(recordedAt)) &&
    typeof duration === "number" &&
    Number.isFinite(duration) &&
    duration > 0 &&
    duration <= MAX_DURATION &&
    typeof shift === "number" &&
    Number.isFinite(shift) &&
    shift >= 0 &&
    shift <= MAX_SHIFT
  );
}

/**
 * The record of a take of `duration` seconds finished at `now`, or `undefined` when it has no audio, no usable length or shift, or a name
 * that is empty once tidied. It is in the `learning` stage, which no field says; `section` is the label to give it, when there is one,
 * and `transpose` the key shift of the track it was sung over, which a 0 leaves out.
 */
export function newTake(audio: { blob: Blob; type: string }, over: { track: number; name: string; duration: number; shift: number; section?: string; transpose?: number }, now: Date): TakeRecord | undefined {
  const section = cleanSection(over.section ?? "");
  const record: TakeRecord = {
    blob: audio.blob,
    type: audio.type,
    track: over.track,
    name: cleanTitle(over.name),
    recordedAt: now.toISOString(),
    duration: over.duration,
    shift: over.shift,
    ...(section === undefined ? {} : { section }),
    ...(over.transpose === undefined || over.transpose === 0 ? {} : { transpose: over.transpose }),
  };
  return isTake(record) ? record : undefined;
}

/**
 * The name a new take gets: `label(n)` for the lowest `n`, from one more than the takes `taken` already has, that no take of the
 * track has under that name, so deleting a take never makes the next one repeat a name that is still there.
 */
export function nextName(label: (n: number) => string, taken: readonly string[]): string {
  const names = new Set(taken);
  let n = taken.length + 1;
  while (names.has(label(n))) n++;
  return label(n);
}

/** The recorder's types in the order of preference: Opus in WebM first, then AAC in MP4 (Safari), then whatever the browser names plainly. */
export const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"] as const;

/** The first of RECORDER_TYPES the browser's `MediaRecorder.isTypeSupported` accepts, or `undefined` to let the browser choose. */
export const pickRecorderType = (isSupported: (type: string) => boolean): string | undefined => RECORDER_TYPES.find((type) => isSupported(type));

/** The file extension for audio of a MIME type: `audio/webm;codecs=opus` is `webm`, `audio/mp4` is `m4a`. `audio` for a type this does not know. */
export function extensionFor(type: string): string {
  const base = type.split(";")[0]?.trim().toLowerCase() ?? "";
  const known: Record<string, string> = {
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "aac",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/flac": "flac",
  };
  return known[base] ?? "audio";
}

/** The name of the file a take is exported as: its name with the characters a file name cannot hold made into hyphens, and the extension of its type. */
export function exportName(name: string, type: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "");
  return `${safe || "take"}.${extensionFor(type)}`;
}

/** How many takes each track has, by track key. */
export function countByTrack(takes: readonly Pick<TakeInfo, "track">[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const { track } of takes) counts.set(track, (counts.get(track) ?? 0) + 1);
  return counts;
}

/** The stage of a take: its own, or `learning` when the record has none. */
export const stageOf = (take: { stage?: Stage }): Stage => take.stage ?? DEFAULT_STAGE;

/** The key shift of a take: its own, or 0 when the record has none. */
export const transposeOf = (take: { transpose?: number }): number => take.transpose ?? 0;

/** `record` as it is stored: `stage` only when it is not `learning`, `transpose` only when it is not 0. */
export function canonical(record: TakeRecord): TakeRecord {
  const { stage, transpose, ...rest } = record;
  return { ...rest, ...(stage === undefined || stage === DEFAULT_STAGE ? {} : { stage }), ...(transpose === undefined || transpose === 0 ? {} : { transpose }) };
}

const light = (value: unknown): Omit<TakeInfo, "id"> | undefined => {
  if (!isTake(value)) return undefined;
  const { blob, type, track, name, recordedAt, duration, shift, section } = value;
  return { track, name, recordedAt, duration, shift, stage: stageOf(value), ...(section === undefined ? {} : { section }), transpose: transposeOf(value), size: blob.size, type };
};

/** The takes on the device, oldest first, without their audio. A record that is not a take is left out. */
export async function listTakes(idb?: Factory): Promise<TakeInfo[]> {
  const entries = await getEntries(OBJECT_STORES.takes, light, idb);
  return entries.flatMap(({ key, value }) => (typeof key === "number" ? [{ id: key, ...value }] : []));
}

/** Stores `record` and resolves with the listing of it. Rejects when the browser will not store it. */
export async function addTake(record: TakeRecord, idb?: Factory): Promise<TakeInfo> {
  const key = await add(OBJECT_STORES.takes, record, idb);
  const info = light(record);
  if (typeof key !== "number" || !info) throw new Error("the take was not stored");
  return { id: key, ...info };
}

/** The audio of take `id`, or `undefined` when it is gone or unreadable. */
export async function loadTake(id: number, idb?: Factory): Promise<{ blob: Blob; type: string } | undefined> {
  const record = await get<unknown>(OBJECT_STORES.takes, id, idb);
  return isTake(record) ? { blob: record.blob, type: record.type } : undefined;
}

/** Renames take `id`. A name that is empty once tidied is refused (`false`). Resolves with whether the take was changed, which it is not when it has been deleted meanwhile. */
export async function renameTake(id: number, name: string, idb?: Factory): Promise<boolean> {
  const next = cleanTitle(name);
  if (next === "") return false;
  return update<unknown>(OBJECT_STORES.takes, id, (current) => (isTake(current) ? { ...current, name: next } : undefined), idb);
}

/** Sets the stage of take `id`. Resolves with whether the take was changed, which it is not when it has been deleted meanwhile. */
export const setStage = (id: number, stage: Stage, idb?: Factory): Promise<boolean> =>
  update<unknown>(OBJECT_STORES.takes, id, (current) => (isTake(current) && isStage(stage) ? canonical({ ...current, stage }) : undefined), idb);

/** Sets the section label of take `id`, tidied; one that is empty once tidied takes the label off. Resolves with whether the take was changed. */
export async function setSection(id: number, section: string, idb?: Factory): Promise<boolean> {
  const next = cleanSection(section);
  return update<unknown>(
    OBJECT_STORES.takes,
    id,
    (current) => {
      if (!isTake(current)) return undefined;
      const { section: _old, ...rest } = current;
      return next === undefined ? rest : { ...rest, section: next };
    },
    idb,
  );
}

/** Deletes take `id`. */
export const deleteTake = (id: number, idb?: Factory): Promise<void> => remove(OBJECT_STORES.takes, id, idb);

/**
 * Deletes every take sung over track `track`, one at a time, and resolves with how many it deleted. Rejects at the first one the
 * browser will not delete, leaving the rest: the caller does not delete the track then, so nothing is left without its track by accident.
 */
export async function deleteTakesOf(track: number, idb?: Factory): Promise<number> {
  const takes = (await listTakes(idb)).filter((take) => take.track === track);
  for (const take of takes) await deleteTake(take.id, idb);
  return takes.length;
}
