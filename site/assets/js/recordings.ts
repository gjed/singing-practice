import { OBJECT_STORES, addGroup, getEntries } from "./db";
import type { Factory } from "./db";
import { RecordingsError, packRecordings, unpackRecordings } from "./recordings-zip";
import type { UnpackedTrack } from "./recordings-zip";
import { isTake, listTakes } from "./take";
import type { TakeInfo, TakeRecord } from "./take";
import { isTrack, listTracks, passesThreshold } from "./track";
import type { TrackInfo, TrackRecord } from "./track";

/*
 * Recordings out of the device and back in, as a zip (recordings-zip.ts): every track and take of the `tracks` and `takes` stores
 * (track.ts, take.ts), which the JSON backup (storage.ts) does not carry. With no DOM; the page (recordings-page.ts) holds the buttons.
 *
 * Export reads every record that passes its validator, so a damaged one is left out as the Studio leaves it out, and fails with
 * `empty` when there is nothing to export.
 *
 * Import only ever adds: what is on the device stays, none of it is changed or removed. The zip is read and checked whole before the
 * first write (`unpackRecordings`), then the space is checked, and only then is anything stored. A track the device already has, the
 * same date added, length and size (what the Studio never edits, so a renamed track still matches), is not added again, and the takes
 * of the zip that sit under it attach to the one already there; a take is not added again either when the track already has one of
 * the same date recorded, length and size. So importing the same zip twice
 * adds nothing the second time, and importing it after adding a take adds just that take. Each track goes in with its takes in one
 * transaction (`addGroup`), the takes of the zip without a track in another: a refusal by the browser part way leaves the groups
 * stored before it and nothing of the one it stopped on, never a track without the takes it came with.
 *
 * A karaoke copy comes with the track it was made from (`from`, recordings-zip.ts): the zip lists a source before its copies, and a copy
 * is stored with the key the device gave its source, or the key of the track already there that the source matched. A copy whose source
 * is not in the zip has no `from`, so there is never a link to nothing.
 */

/** The `track` of an imported take whose track was deleted: a whole number no key the browser hands out reaches, so it never meets a track. */
export const NO_TRACK = Number.MAX_SAFE_INTEGER;

export interface Exported {
  blob: Blob;
  tracks: number;
  takes: number;
  /** The size of the zip in bytes. */
  size: number;
}

/** The zip of every track and take on the device. Rejects with `empty` when there are none, and `too-many` or `too-large` when it would not fit a zip without ZIP64. */
export async function exportRecordings(now: Date, idb?: Factory): Promise<Exported> {
  const tracks = await getEntries<TrackRecord>(OBJECT_STORES.tracks, (value) => (isTrack(value) ? value : undefined), idb);
  const takes = await getEntries<TakeRecord>(OBJECT_STORES.takes, (value) => (isTake(value) ? value : undefined), idb);
  if (tracks.length + takes.length === 0) throw new RecordingsError("empty");
  const blob = await packRecordings(tracks, takes, now);
  return { blob, tracks: tracks.length, takes: takes.length, size: blob.size };
}

export interface Imported {
  tracksAdded: number;
  tracksSkipped: number;
  takesAdded: number;
  takesSkipped: number;
}

/** What the browser says about the space the site uses and may use; either figure is missing when it does not say. */
export type Estimate = () => Promise<{ usage?: number; quota?: number }>;

/** Removes and returns the first of `pool` that `match` accepts, so each record already on the device answers for one record of the zip. */
function claim<T>(pool: T[], match: (item: T) => boolean): T | undefined {
  const at = pool.findIndex(match);
  return at < 0 ? undefined : pool.splice(at, 1)[0];
}

// What is compared is what the Studio never edits (a title, key or name can be changed), so a record the singer renamed is still the same one.
const sameTrack = (have: TrackInfo, record: TrackRecord): boolean => have.addedAt === record.addedAt && have.duration === record.duration && have.size === record.blob.size;
const sameTake = (have: TakeInfo, record: TakeRecord): boolean => have.recordedAt === record.recordedAt && have.duration === record.duration && have.size === record.blob.size;

interface Group {
  /** The track to add, or none when the takes go under a track that is already there or under none. */
  track?: TrackRecord;
  /** The track of the zip `track` is, and the one it was made from, when it has one. */
  entry?: UnpackedTrack;
  source?: UnpackedTrack;
  /** The key of the track that is already there. */
  into?: number;
  takes: TakeRecord[];
}

/**
 * Adds what is in `file` and not yet on the device. Rejects with the reason `unpackRecordings` gives for a file that is not a good
 * zip, `space` when what it would add takes the site past the share of the quota the Studio warns at (`passesThreshold`), and `storage`
 * when the browser will not read or write; nothing is changed in the first two cases and for a `storage` failure before the first write.
 */
export async function importRecordings(file: Blob, estimate: Estimate, idb?: Factory): Promise<Imported> {
  const unpacked = await unpackRecordings(file);

  let haveTracks: TrackInfo[];
  let haveTakes: TakeInfo[];
  try {
    [haveTracks, haveTakes] = await Promise.all([listTracks(idb), listTakes(idb)]);
  } catch {
    throw new RecordingsError("storage");
  }

  const freeTracks = [...haveTracks];
  const freeTakes = [...haveTakes];
  const present = new Set(haveTracks.map((track) => track.id));
  const result: Imported = { tracksAdded: 0, tracksSkipped: 0, takesAdded: 0, takesSkipped: 0 };
  const groups: Group[] = [];
  /** The key of the device of every track of the zip, once it is known: the one already there, or the one a new track was given. */
  const keys = new Map<UnpackedTrack, number>();
  let bytes = 0;

  for (const entry of unpacked.tracks) {
    const { record, takes, source } = entry;
    const there = claim(freeTracks, (have) => sameTrack(have, record));
    const group: Group = { takes: [], ...(there ? { into: there.id } : { track: record, entry, ...(source ? { source } : {}) }) };
    if (there) {
      keys.set(entry, there.id);
      result.tracksSkipped++;
    } else {
      result.tracksAdded++;
      bytes += record.blob.size;
    }
    for (const take of takes) {
      if (there && claim(freeTakes, (have) => have.track === there.id && sameTake(have, take))) result.takesSkipped++;
      else {
        group.takes.push(take);
        bytes += take.blob.size;
      }
    }
    if (group.track || group.takes.length > 0) groups.push(group);
  }
  const orphans = unpacked.orphans.filter((take) => {
    if (!claim(freeTakes, (have) => !present.has(have.track) && sameTake(have, take))) {
      bytes += take.blob.size;
      return true;
    }
    result.takesSkipped++;
    return false;
  });
  if (orphans.length > 0) groups.push({ takes: orphans });
  result.takesAdded = groups.reduce((sum, group) => sum + group.takes.length, 0);

  if (groups.length === 0) return result;
  const { usage, quota } = await estimate();
  if (passesThreshold(usage, quota, bytes)) throw new RecordingsError("space");

  const done = { tracks: 0, takes: 0 };
  try {
    for (const group of groups) {
      const from = group.source ? keys.get(group.source) : undefined;
      await addGroup(
        group.track ? { store: OBJECT_STORES.tracks, value: from === undefined ? group.track : { ...group.track, from } } : undefined,
        OBJECT_STORES.takes,
        (key) => {
          const track = group.into ?? (group.track ? key : NO_TRACK);
          if (typeof track !== "number") throw new Error("the track was not stored");
          if (group.entry) keys.set(group.entry, track);
          return group.takes.map((take) => {
            const record = { ...take, track };
            if (!isTake(record)) throw new Error("the take is not valid");
            return record;
          });
        },
        idb,
      );
      if (group.track) done.tracks++;
      done.takes += group.takes.length;
    }
  } catch {
    throw new RecordingsError("storage", undefined, done);
  }
  return result;
}
