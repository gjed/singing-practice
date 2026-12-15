import { startBacking } from "./guide";
import type { Guide } from "./guide";
import { startOffset } from "./latency";

/*
 * The Studio's A/B comparison of two takes of one track, over the browser's Web Audio and with no DOM: the page (studio-page.ts)
 * calls it and says in words what it reports.
 *
 * Both takes and the backing track start from one `AudioContext` clock reading, as `playTogether` (recorder.ts) does for one take,
 * each take `startOffset(its shift, its length)` into its audio, which is where the voice sung to the very start of the track is.
 * Both takes then play all the time; each goes through a gain of its own and only one of the gains is 1. Switching ramps the audible
 * take's gain down to 0 and the other's up to 1 over `SWITCH_RAMP` seconds and starts and stops no source, so the take that becomes
 * audible is at the moment of the track the one that was audible had reached: there is no gap and no jump.
 *
 * SIMPLIFIED: the two ramps run at the same time and add up linearly, which dips about 3 dB halfway through two unrelated voices;
 * `SWITCH_RAMP` is short enough that the dip is not heard as one. The upgrade is an equal-power curve with `setValueCurveAtTime`.
 */

/** Which of the two takes: the one the page calls A or the one it calls B. */
export type Side = "a" | "b";

/**
 * How long a switch takes, in seconds. A gain that jumps from 1 to 0 in one sample is heard as a click; 10 ms is several periods of
 * the lowest voice (about 80 Hz) so the edge is smooth, and well under the 20 to 30 ms at which two sounds are heard to be one
 * after the other, so the singer hears a switch, not a fade.
 */
export const SWITCH_RAMP = 0.01;

/** How long after the call the sources start, in seconds, so they are all scheduled before the clock reaches the start. */
export const LEAD_IN = 0.1;

/** A take to compare: its decoded audio and the latency shift it was recorded with. */
export interface Voice {
  buffer: AudioBuffer;
  shift: number;
}

export interface Comparison {
  /** Which take is audible now, or will be once the lead-in is over. */
  side(): Side;
  /** Makes `side` audible from now on. Does nothing, and answers `false`, once the comparison has ended. */
  switchTo(side: Side): boolean;
  /** How far into the track the comparison is, in seconds, from the clock the sources run on. */
  position(): number;
  /** Ends both takes and the track; `done` then settles. */
  stop(): void;
  /** Settles when everything has played to its end or `stop` was called. */
  done: Promise<void>;
}

/**
 * The side a key chooses, `A` or `B` in either case, or `undefined` for any other key or one pressed with a modifier of the browser
 * or a screen reader (Shift+B is "previous button" in browse mode).
 */
export function sideForKey(event: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean }): Side | undefined {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat) return undefined;
  const key = event.key.toLowerCase();
  return key === "a" || key === "b" ? key : undefined;
}

function stopSource(source: AudioBufferSourceNode): void {
  try {
    source.stop();
  } catch {
    // Already ended, or never started.
  }
}

/**
 * Plays takes `a` and `b` over `backing`, from the same clock reading, with the take of `first` audible. The backing goes through
 * `volume`; the takes are heard as they are, through a gain each. With a `guide`, the song the backing was made from is mixed into the
 * backing at that level (guide.ts), from the same clock reading; with none, nothing changes.
 */
export function compareTogether(context: AudioContext, voices: Record<Side, Voice>, backing: AudioBuffer, volume: AudioNode, first: Side, guide?: Guide): Comparison {
  const when = context.currentTime + LEAD_IN;
  let audible = first;
  let ended = false;

  const gains = {} as Record<Side, GainNode>;
  const sources: AudioBufferSourceNode[] = [];
  for (const side of ["a", "b"] as const) {
    const gain = context.createGain();
    gain.gain.value = side === first ? 1 : 0;
    gain.connect(context.destination);
    gains[side] = gain;
    const source = context.createBufferSource();
    source.buffer = voices[side].buffer;
    source.connect(gain);
    source.start(when, startOffset(voices[side].shift, voices[side].buffer.duration));
    sources.push(source);
  }
  sources.push(...startBacking(context, backing, guide, volume, when));

  let remaining = sources.length;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  for (const source of sources) {
    source.onended = () => {
      source.disconnect();
      if (--remaining === 0) {
        ended = true;
        for (const gain of Object.values(gains)) gain.disconnect();
        finish();
      }
    };
  }

  return {
    side: () => audible,
    switchTo: (side) => {
      if (ended) return false;
      audible = side;
      const now = context.currentTime;
      for (const key of ["a", "b"] as const) {
        const param = gains[key].gain;
        // A switch made while another is still ramping starts from where that one has got to, not from its end.
        param.cancelScheduledValues(now);
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(key === side ? 1 : 0, now + SWITCH_RAMP);
      }
      return true;
    },
    position: () => Math.min(Math.max(0, context.currentTime - when), backing.duration),
    stop: () => {
      ended = true;
      for (const source of sources) stopSource(source);
    },
    done,
  };
}
