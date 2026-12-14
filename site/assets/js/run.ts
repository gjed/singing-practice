import type { Event, Settings } from "@singing-practice/engine";

/*
 * The decisions of a run's lifecycle that need no DOM, so the player (player.ts) stays a wiring of them and
 * they can be tested on their own: whether a changed setting is waiting for a restart, what the status line
 * says, what happens when a pass ends, and the trailing-edge write of the address.
 */

/**
 * Whether the settings now in the panel differ from the ones the run in progress was started with, so that a
 * restart (or, when looping, the next pass) would sound different. `undefined` is no run in progress.
 * Settings from `resolveSettings` always list their keys in the same order, so their JSON is comparable.
 */
export function pendingChange(running: Settings | undefined, next: Settings): boolean {
  return running !== undefined && JSON.stringify(running) !== JSON.stringify(next);
}

/**
 * The settings of the run in progress once the tempo of `next` is in force. Tempo is the one setting that goes
 * live (the player's `setTempo`), so the run now has the panel's tempo and every other setting as it started
 * with it; `pendingChange` against the result is true only for those others.
 */
export function withLiveTempo(running: Settings, next: Settings): Settings {
  return running.tempo === next.tempo ? running : { ...running, tempo: next.tempo };
}

/** Where a run is: nothing, loading the piano, or sounding. */
export type Phase = "idle" | "loading" | "playing";

/** The key of the string the status line shows for a run, or `undefined` when it shows nothing. */
export function statusKey(phase: Phase, pending: boolean, loop: boolean): "loading" | "playing" | "pendingChange" | "pendingChangeLoop" | undefined {
  if (phase === "idle") return undefined;
  if (phase === "loading") return "loading";
  if (!pending) return "playing";
  return loop ? "pendingChangeLoop" : "pendingChange";
}

/**
 * What follows a pass that played to its end: another pass when Loop is on and the settings of that pass leave a
 * repetition to sing, the end of the run when Loop is off, and `blocked` when Loop is on but a change made during
 * the pass left nothing to play, which the page says instead of going quiet.
 */
export function afterPass(loop: boolean, hasRepetition: boolean): "again" | "end" | "blocked" {
  if (!loop) return "end";
  return hasRepetition ? "again" : "blocked";
}

/**
 * The settings of a pass. A run starts with its count-in, and the passes of a loop that follow do not repeat it:
 * the singer is already in the tempo, and a bar of clicks between passes would be dead time.
 */
export function passSettings(settings: Settings, again: boolean): Settings {
  return again ? { ...settings, countIn: 0 } : settings;
}

/** Whether `event` is the `{cue}` chord, which has its own box: a chord, a drone or an arpeggio tone under the pattern is not. */
export const isCueChord = (event: Event): boolean => event.kind === "chord" && event.cue === true;

/**
 * The event that holds the sounding mark once `event` fires. The latest event takes it, except that a body
 * chord (a chord that is not the cue, `cue` false) leaves a note or glide that is still sounding where it is:
 * the chord has no block in the pattern, and events that start together fire in no fixed order. The tones of an
 * arpeggio and a drone are such chords, and start while the notes they accompany sound.
 */
export function markHolder(current: Event | undefined, event: Event, cue: boolean): Event {
  if (cue || event.kind !== "chord") return event;
  if (current?.kind !== "note" && current?.kind !== "glide") return event;
  const sounding = current.time <= event.time && event.time < current.time + current.duration;
  return sounding && current.repetition === event.repetition ? current : event;
}

export interface AddressWriter {
  /** Writes `value` after `delay` ms with no further call; a call before then replaces it. */
  schedule(value: string): void;
  /** Writes a waiting value now. */
  flush(): void;
}

/**
 * Coalesces writes to the address bar. A held key or a dragged slider changes the panel dozens of times a second,
 * and Safari throws once `history.replaceState` runs about 100 times in 30 seconds, after which the address no
 * longer follows the panel. Only the last value of a burst is written; `flush` writes it at once (the page is
 * being left). A write that throws is dropped: the run does not depend on the address.
 */
export function createAddressWriter(write: (value: string) => void, delay = 250): AddressWriter {
  let waiting: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const value = waiting;
    waiting = undefined;
    if (value === undefined) return;
    try {
      write(value);
    } catch {
      // The settings are in force; only the address misses this change.
    }
  }

  return {
    schedule(value) {
      waiting = value;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
  };
}
