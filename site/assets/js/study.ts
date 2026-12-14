import { STAGES } from "./take";
import type { Stage } from "./take";

/*
 * The song study of the Studio, with no DOM and no IndexedDB: what the takes of a track (a song) say about how the learning is going,
 * worked out from the takes as the Studio lists them (take.ts). Progress is what the singer says and what the app counts: the stage the
 * singer gave each take and the length of each take, never an accuracy score, and nothing here listens to the audio.
 *
 * The time is the sum of the lengths of the takes, as each take records its own length: it is the time RECORDED, not the time practised
 * (the singer who rehearses without recording, or stops a take and starts again, practised more). The figures are of the takes that
 * exist: deleting a take removes it from the timeline, the counts and the time, as nothing is kept apart from the takes.
 */

/** The key of the string that names each stage in the page language (site/i18n). */
export const STAGE_KEYS: Readonly<Record<Stage, string>> = { learning: "studioStageLearning", "getting-there": "studioStageGettingThere", memorised: "studioStageMemorised" };

/** What this module reads of a take. */
export interface StudyTake {
  id: number;
  name: string;
  recordedAt: string;
  duration: number;
  stage: Stage;
  section?: string;
}

/** The takes, oldest first: by the date recorded, and by key for two of the same instant (the key only ever grows). */
export function timeline<T extends Pick<StudyTake, "id" | "recordedAt">>(takes: readonly T[]): T[] {
  return [...takes].sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt) || a.id - b.id);
}

export interface StageTotal {
  stage: Stage;
  takes: number;
  /** The sum of the lengths of the takes, in seconds. */
  seconds: number;
}

/** What each stage holds, for every stage in the order of STAGES, a stage with no takes included. */
export function stageTotals(takes: readonly Pick<StudyTake, "stage" | "duration">[]): StageTotal[] {
  return STAGES.map((stage) => {
    const mine = takes.filter((take) => take.stage === stage);
    return { stage, takes: mine.length, seconds: mine.reduce((sum, take) => sum + take.duration, 0) };
  });
}

export interface Study {
  /** The takes, oldest first. */
  timeline: StudyTake[];
  /** The count and the time of each stage, in the order of STAGES. */
  stages: StageTotal[];
  takes: number;
  seconds: number;
  /** The stage of the newest take, or `undefined` with no takes. */
  latest?: Stage;
}

/** The study of `takes`, which are the takes of one track. */
export function study(takes: readonly StudyTake[]): Study {
  const ordered = timeline(takes);
  const stages = stageTotals(ordered);
  const latest = ordered.at(-1)?.stage;
  return {
    timeline: ordered,
    stages,
    takes: ordered.length,
    seconds: stages.reduce((sum, total) => sum + total.seconds, 0),
    ...(latest === undefined ? {} : { latest }),
  };
}

/** One song of the Progress page's Recordings card. */
export interface SongSummary extends Pick<Study, "takes" | "seconds"> {
  track: number;
  title: string;
  artist?: string;
  latest: Stage;
}

/**
 * What each track that has takes comes to: its takes, their time and the stage of the newest, the song with the newest take first. A take
 * whose track is not in `tracks` is in none of them, and a track with no take is left out.
 */
export function songSummaries(tracks: readonly { id: number; title: string; artist?: string }[], takes: readonly (StudyTake & { track: number })[]): SongSummary[] {
  const summaries: (SongSummary & { at: number })[] = [];
  for (const track of tracks) {
    const mine = takes.filter((take) => take.track === track.id);
    const { takes: count, seconds, latest } = study(mine);
    const newest = timeline(mine).at(-1);
    if (latest === undefined || newest === undefined) continue;
    summaries.push({ track: track.id, title: track.title, ...(track.artist === undefined ? {} : { artist: track.artist }), takes: count, seconds, latest, at: Date.parse(newest.recordedAt) });
  }
  return summaries.sort((a, b) => b.at - a.at || b.track - a.track).map(({ at: _at, ...summary }) => summary);
}
