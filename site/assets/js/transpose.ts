/*
 * A backing track's key shift, with no DOM: how far the Studio moves a track, in semitones, how a shift is written, and the shifter
 * that renders the shifted copy. A take records the shift it was sung at (take.ts `transpose`).
 *
 * The shifter does the work in a bundle of its own (transpose-engine.ts) that it loads the first time a copy is asked for, through the
 * `load` it is given, and keeps for the page: no page that never shifts a track loads it. A copy is rendered once per track and value
 * and kept until another is asked for or `drop` is called, so recording, playing a take and comparing takes at one value share it.
 * Nothing is shifted live: a live shifter adds a delay the latency measurement (latency.ts) does not see, and `detune` or
 * `playbackRate` would change the speed with the pitch. The copy has the length of the original, so a take's latency `shift` is the
 * same over both.
 *
 * SIMPLIFIED: the original and one shifted copy are held decoded, about 21 MB each for each minute of stereo audio at 44.1 kHz, so a
 * 4-minute track takes about 170 MB with its copy, and a very long one can fail on a small device (the page then says the track
 * could not be shifted). The upgrade is to render and keep the copy in pieces, which the shifter's offline render does not do.
 */

/**
 * The most the control moves a track, in semitones, either way. Six reach every key from any other, and a larger move only
 * names the same keys an octave away.
 */
export const MAX_TRANSPOSE = 6;

/** Whether `value` is a shift a take can carry: a whole number of semitones, 0 included, within MAX_TRANSPOSE either way. */
export const isTranspose = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= MAX_TRANSPOSE;

/** A shift as the page writes it: `+2`, `−1` (a real minus sign) and `0`. */
export const transposeText = (semitones: number): string => (semitones > 0 ? `+${semitones}` : semitones < 0 ? `\u2212${-semitones}` : "0");

/** What the shifter bundle (transpose-engine.ts) exports. */
export interface Engine {
  shift(input: AudioBuffer, semitones: number, progress: (fraction: number) => void, signal: AbortSignal): Promise<AudioBuffer>;
}

/** What a render that was cancelled rejects with, whoever cancelled it. */
export class ShiftCancelled extends Error {
  constructor() {
    super("the shift was cancelled");
  }
}

export interface Render {
  /** The shifted copy. Rejects with ShiftCancelled when the render was cancelled, and with the engine's own error when it fails or does not load. */
  result: Promise<AudioBuffer>;
  /** Stops the render, for everyone who asked for it; `result` then rejects with ShiftCancelled. Does nothing to a render that has finished. */
  cancel(): void;
}

export interface Shifter {
  /**
   * `source` shifted by `semitones`, rendered when there is no copy of it yet and shared when one is held or being rendered, in which
   * case `progress` is called as the render goes, from 0 to 1. Asking for another track or value cancels the render under way and drops
   * the copy held, so there is at most one. A shift of 0 is `source` itself and never loads the engine.
   */
  request(source: AudioBuffer, semitones: number, progress?: (fraction: number) => void): Render;
  /** The copy held of `source` at `semitones`, if there is one. */
  held(source: AudioBuffer, semitones: number): AudioBuffer | undefined;
  /** Cancels the render under way and drops the copy held. The engine stays loaded. */
  drop(): void;
}

/** A shifter that gets its engine from `load`, called on the first shift, and again after a load that failed. */
export function createShifter(load: () => Promise<Engine>): Shifter {
  let engine: Promise<Engine> | undefined;
  let kept: { source: AudioBuffer; semitones: number; buffer: AudioBuffer } | undefined;
  let running: { source: AudioBuffer; semitones: number; render: Render; listeners: Set<(fraction: number) => void>; fraction: number } | undefined;

  const loaded = (): Promise<Engine> =>
    (engine ??= load().catch((error: unknown) => {
      engine = undefined;
      throw error;
    }));

  const settled = (buffer: AudioBuffer): Render => ({ result: Promise.resolve(buffer), cancel: () => undefined });

  function start(source: AudioBuffer, semitones: number, listeners: Set<(fraction: number) => void>): NonNullable<typeof running> {
    const controller = new AbortController();
    const cancelled = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new ShiftCancelled()), { once: true }));
    const job: NonNullable<typeof running> = { source, semitones, listeners, fraction: 0, render: { result: cancelled, cancel: () => controller.abort() } };
    const work = (async () => {
      const bundle = await loaded();
      const report = (fraction: number): void => {
        job.fraction = fraction;
        for (const listener of job.listeners) listener(fraction);
      };
      const buffer = await bundle.shift(source, semitones, report, controller.signal);
      if (controller.signal.aborted) throw new ShiftCancelled();
      if (running === job) kept = { source, semitones, buffer };
      return buffer;
    })();
    job.render.result = Promise.race([work, cancelled]).finally(() => {
      if (running === job) running = undefined;
    });
    // Whichever of the two loses the race is read by it; a late failure of the work after a cancel is not an unhandled rejection.
    work.catch(() => undefined);
    return job;
  }

  return {
    request(source, semitones, progress) {
      if (semitones === 0) return settled(source);
      if (kept?.source === source && kept.semitones === semitones) return settled(kept.buffer);
      if (running?.source === source && running.semitones === semitones) {
        if (progress) {
          running.listeners.add(progress);
          progress(running.fraction);
        }
        return running.render;
      }
      running?.render.cancel();
      kept = undefined;
      running = start(source, semitones, new Set(progress ? [progress] : []));
      progress?.(0);
      return running.render;
    },
    held: (source, semitones) => (kept?.source === source && kept.semitones === semitones ? kept.buffer : undefined),
    drop() {
      running?.render.cancel();
      running = undefined;
      kept = undefined;
    },
  };
}

/**
 * 16-bit PCM WAV of `buffer`, so the page's own audio controls can play (and seek in) the shifted copy, which they cannot read from a
 * decoded buffer. It is half the size of the decoded copy and is kept only while the copy is the one the player shows.
 */
export function wavOf(buffer: Pick<AudioBuffer, "numberOfChannels" | "length" | "sampleRate" | "getChannelData">): Blob {
  const { numberOfChannels: channels, length: frames, sampleRate } = buffer;
  const bytes = frames * channels * 2;
  const header = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string): void => [...value].forEach((char, i) => header.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  header.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, channels, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * channels * 2, true);
  header.setUint16(32, channels * 2, true);
  header.setUint16(34, 16, true);
  text(36, "data");
  header.setUint32(40, bytes, true);
  const data = new DataView(new ArrayBuffer(bytes));
  const sources = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  let at = 0;
  for (let frame = 0; frame < frames; frame++) {
    for (const source of sources) {
      const sample = Math.max(-1, Math.min(1, source[frame] ?? 0));
      data.setInt16(at, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true);
      at += 2;
    }
  }
  return new Blob([header, data], { type: "audio/wav" });
}
