import { isTrack, kindOf, MAX_TITLE, passesThreshold } from "./track";
import type { TrackKind, TrackRecord } from "./track";
import { SAMPLE_RATE } from "./vocal-removal";

/*
 * The checks and the record of a karaoke copy (docs/shell.md#taking-the-vocal-out), with no DOM and no worker: which tracks offer a copy,
 * how long a track may be, whether the copy fits the space the browser allows, and what the copy is stored as. The Studio page
 * (studio-page.ts) draws the button and runs the work; the work itself is vocal-removal.ts and vocal-worker.ts.
 */

/**
 * The longest track a copy is made of, in seconds. The spike measured the whole browser at 1.42 GB for a 4-minute track, 1.06 GB of it
 * the model's session, so a minute of track costs about 90 MB on top (the decoded song, the padded copy, the stems and the WAV), and the
 * recorder decodes the track whole on its own besides (recorder.ts). At 8 minutes that is about 1.8 GB, which is twice the longest
 * run measured and covers a long song; the limit is a measurement short of a phone's, so it is the one to move once a phone has been tried.
 */
export const MAX_COPY_SECONDS = 8 * 60;

/** The words after the title of a copy. The same in every language: the title is stored text, like the one the singer typed. */
export const COPY_SUFFIX = " (instrumental)";

/** The size of the model, in bytes (site/static/models/vocal-removal/ATTRIBUTION.md): it is kept in Cache Storage, which counts against the same space. */
export const MODEL_BYTES = 66_759_214;

/** The cache the worker keeps the model in (`CACHE` in vocal-worker.ts, which this file cannot import without the model runtime). */
export const MODEL_CACHE = "web-demix2-models";

/** What a track needs to offer a copy: a song that is not itself a copy (an instrumental has no vocal to take out, and a copy that was relabelled still has its link). */
export const offersCopy = (track: { kind?: TrackKind; from?: number }): boolean => kindOf(track) === "song" && track.from === undefined;

/** Whether a track of `seconds` is longer than a copy is made of. Checked before anything is downloaded. */
export const tooLong = (seconds: number): boolean => seconds > MAX_COPY_SECONDS;

/** The copies made from track `id`, in the order of `tracks`. */
export const copiesOf = <T extends { id: number; from?: number }>(tracks: readonly T[], id: number): T[] => tracks.filter((track) => track.from === id);

/**
 * The size of the 16-bit stereo WAV of a copy of a track of `seconds`: a 44-byte header and four bytes a frame. It is what the space check counts
 * although a browser that can encode keeps the copy as Opus (encode.ts, a tenth of it): the WAV is what is kept where it cannot, or where the
 * encoded copy does not line up, and the check is made before anyone knows which it will be.
 */
export const wavBytes = (seconds: number): number => 44 + Math.round(seconds * SAMPLE_RATE) * 2 * 2;

/** The space a copy takes at most: its WAV, and the model too when this browser has not kept it yet. */
export const spaceNeeded = (seconds: number, modelKept: boolean): number => wavBytes(seconds) + (modelKept ? 0 : MODEL_BYTES);

/** Whether making the copy would take the site past the warning level of the space the browser allows (`QUOTA_WARNING`). False when the browser does not say. */
export const copyPassesQuota = (usage: number | undefined, quota: number | undefined, seconds: number, modelKept: boolean): boolean =>
  passesThreshold(usage, quota, spaceNeeded(seconds, modelKept));

/** The title of the copy of a track called `title`: `Autumn Leaves (instrumental)`, the title cut short rather than the words after it when it is too long. */
export function copyTitle(title: string): string {
  const named = `${title}${COPY_SUFFIX}`;
  return named.length <= MAX_TITLE ? named : `${title.slice(0, MAX_TITLE - COPY_SUFFIX.length).trimEnd()}${COPY_SUFFIX}`;
}

/**
 * The record of the copy of `source` (a track as the page lists it) whose audio is `blob`, of `frames` frames at the model's rate, made at `now`:
 * a WAV, or Opus in Ogg where the browser could encode it (encode.ts), and its `type` is the blob's. It has the source's key (the musical one) and carries its id as `from`; `undefined` when the record would not be a valid track.
 */
export function copyRecord(source: { id: number; title: string; key?: string }, blob: Blob, frames: number, now: Date): TrackRecord | undefined {
  const record: TrackRecord = {
    blob,
    type: blob.type,
    title: copyTitle(source.title),
    ...(source.key === undefined ? {} : { key: source.key }),
    kind: "instrumental",
    from: source.id,
    duration: frames / SAMPLE_RATE,
    addedAt: now.toISOString(),
  };
  return isTrack(record) ? record : undefined;
}
