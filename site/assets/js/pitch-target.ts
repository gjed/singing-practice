import type { Event } from "@singing-practice/engine";
import { MAX_SHIFT } from "./latency";
import type { Tune } from "./pitch";

/*
 * Which note a sung pitch is compared with, with no DOM. The voice that reaches the microphone at time t is the singer's answer
 * to a note the page played about one round trip earlier (latency.ts: the sound left the page `outputLatency` before the singer
 * heard it, and their voice reaches the page `inputLatency` after they sang it). So the note to compare with is the one that was
 * sounding at t minus that latency, not the one sounding at t: with a quarter-second round trip and a note of half a second, the
 * check would be comparing every other reading with the wrong note.
 *
 * The player tells this module each note as it sounds (`remember`), at the time `performance.now()` reads then, which is when
 * the audio clock says it plays (the engine's `onEvent` runs with the sound). The microphone frames are stamped on the same
 * clock, and `targetAt` looks the note up in what was remembered.
 *
 * What a note is compared with:
 *   - a note: its pitch, from its start to the end of its written length;
 *   - a glide: nothing but "glide". A glide has no single note to be near, and its pitch bend moves under the singer's own
 *     lag, so a distance in cents would be a number the singer can do nothing with; the indicator says so instead of guessing;
 *   - a chord (the cue, or a chord under the notes) and the count-in clicks: they are not sung, and change nothing, which also
 *     keeps a chord that fires at the same instant as a note from replacing it;
 *   - after a note's written length, with no next note yet (a rest): nothing.
 * Device with no latency figure: the browser reports nothing (latency.ts counts it as 0), the note sounding now is used, and the
 * singer's reading at the edge of a note is a little late: the cost is a flicker for a few frames at each note change.
 */

/** What a sung pitch is compared with: a MIDI note, `glide` for a sliding note, or nothing. */
export type Target = number | "glide" | undefined;

/** One change of what is sounding: at `at` ms on the clock of `performance.now()`, the target became `target`. */
export interface Sounding {
  at: number;
  target: Target;
}

/** How long a change is kept, in ms: past the longest shift a device can have, with room to spare. */
export const KEEP_MS = (MAX_SHIFT + 1) * 1000;

/** What an event of the run sets the target to, and for how many ms, or `undefined` for an event that changes nothing. */
export function targetOf(event: Event, tempo: number): { target: Target; lengthMs: number } | undefined {
  if (event.kind === "note") return { target: event.midi, lengthMs: (event.duration * 60000) / tempo };
  if (event.kind === "glide") return { target: "glide", lengthMs: (event.duration * 60000) / tempo };
  return undefined;
}

/**
 * `history` with a note that starts at `at` and is written for `lengthMs`: the target from `at`, and nothing from the end of its
 * length unless another note follows (the next one replaces that end). A change still waiting in the future is replaced, and one
 * past KEEP_MS is dropped, except the last of them, which is what was sounding when the rest began.
 */
export function remember(history: readonly Sounding[], at: number, target: Target, lengthMs: number): Sounding[] {
  const kept = [...history.filter((entry) => entry.at <= at), { at, target }, { at: at + Math.max(0, lengthMs), target: undefined }];
  const oldest = at - KEEP_MS;
  const first = kept.findIndex((entry) => entry.at >= oldest);
  return first > 0 ? kept.slice(first - 1) : kept;
}

/**
 * What a voice heard at `now` (ms) is compared with: what was sounding `latency` seconds before, or nothing before anything was
 * remembered that early.
 */
export function targetAt(history: readonly Sounding[], now: number, latency: number): Target {
  const when = now - Math.max(0, latency) * 1000;
  let target: Target;
  for (const entry of history) {
    if (entry.at > when) break;
    target = entry.target;
  }
  return target;
}

/** How soon the live region may speak again, in ms. */
export const ANNOUNCE_MS = 2000;

/** What the live region last said: the state, and when. */
export interface Announced {
  state: Tune;
  at: number;
}

/** Whether to speak the state now: the first time, and then only when it differs from the last one said and `ANNOUNCE_MS` have passed. */
export const shouldAnnounce = (last: Announced | undefined, state: Tune, at: number): boolean =>
  last === undefined || (state !== last.state && at - last.at >= ANNOUNCE_MS);
