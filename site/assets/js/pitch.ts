/*
 * The pitch of a sung voice, with no DOM: what the player's check by microphone (pitch-panel.ts) works out from a frame of
 * samples. The frame comes from the microphone through mic-feed.ts; nothing here knows where it came from.
 *
 * Detection is YIN (de Cheveigné and Kawahara, 2002): the squared difference of the frame against itself `tau` samples later,
 * made relative to its own running mean so that it does not start at zero, and the first dip under a threshold taken as the
 * period, refined by a parabola through the three points around it. It was chosen over plain autocorrelation because a voice is
 * a harmonic tone whose second and third harmonics can be louder than its fundamental, and autocorrelation then locks onto
 * the wrong peak, an octave or a fifth off, where YIN's "first dip, not deepest" rule does not. The dip's depth is also a
 * natural confidence: 1 for a perfectly periodic frame, nearer 0 for noise. No window or FFT is needed, a frame of 2048 samples
 * is enough for the lowest bass at 48 kHz, and a frame costs about a million multiply-adds.
 *
 * The range is 60 Hz to 1.2 kHz: a bass reaches about 80 Hz (E2) and a soprano about 1.05 kHz (C6), and the limits leave room
 * for a sung note a little past each. A sound below or above is not a voice the check can use, and is not read.
 *
 * Nothing is read while the singer is silent (a frame quieter than MIN_LEVEL) or the dip is not deep enough (under
 * MIN_CONFIDENCE): breath, a consonant, the room and the speaker bleeding into the microphone all fall there. A reading is
 * compared with the note in any octave (`centsFrom` folds the distance into one octave around the note), so the octave a
 * detector sometimes lands on, and the octave a singer happens to sing in, cost nothing.
 *
 * The voice preset (soprano to bass) is not used to expect an octave: with the fold there is no octave to expect, and the app
 * does not ask the singer's sex.
 */

/** The lowest and highest sung pitch read, in Hz. */
export const MIN_FREQUENCY = 60;
export const MAX_FREQUENCY = 1200;

/** The quietest frame read, as the RMS of samples that run from -1 to 1: about -40 dBFS, under a voice at a headset microphone and over a quiet room. */
export const MIN_LEVEL = 0.01;

/** How periodic a frame must be to be read, 0 to 1. At 0.85 a tone needs a signal-to-noise ratio of about 6 dB. */
export const MIN_CONFIDENCE = 0.85;

/**
 * How far from the note a voice may be and still be in tune, in cents. 25 is a quarter of a semitone: the figure the issue
 * suggested, wide enough that the drift and vibrato of a held note (a few tens of cents either way) read as one state instead of
 * flickering, narrow enough that a note a quarter-tone off, which is audible to most singers, is called out. Half a semitone (50)
 * is where the sung note would be nearer the next one.
 */
export const TOLERANCE_CENTS = 25;

export interface Pitch {
  /** The fundamental in Hz. */
  frequency: number;
  /** 0 to 1: how periodic the frame was. */
  confidence: number;
}

export interface Options {
  /** The quietest read, as RMS. */
  minLevel?: number;
  /** The least confidence read. */
  minConfidence?: number;
  minFrequency?: number;
  maxFrequency?: number;
}

/**
 * The pitch of `frame`, sampled at `sampleRate`, or `undefined` when it is silent, is not periodic enough or has no
 * fundamental in range.
 */
export function detectPitch(frame: ArrayLike<number>, sampleRate: number, options: Options = {}): Pitch | undefined {
  const { minLevel = MIN_LEVEL, minConfidence = MIN_CONFIDENCE, minFrequency = MIN_FREQUENCY, maxFrequency = MAX_FREQUENCY } = options;
  const length = frame.length;
  const window = Math.floor(length / 2);
  const shortest = Math.max(2, Math.floor(sampleRate / maxFrequency));
  // A frame too short for the lowest period reads from the lowest pitch it can hold.
  const longest = Math.min(window - 1, Math.ceil(sampleRate / minFrequency));
  if (!(sampleRate > 0) || longest <= shortest + 1) return undefined;

  let energy = 0;
  for (let i = 0; i < length; i++) energy += (frame[i] as number) ** 2;
  if (!(Math.sqrt(energy / length) >= minLevel)) return undefined;

  // The squared difference function, then its cumulative mean normalisation (YIN steps 2 and 3).
  const normalised = new Float64Array(longest + 2);
  normalised[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= longest + 1; tau++) {
    let sum = 0;
    for (let j = 0; j < window; j++) {
      const delta = (frame[j] as number) - (frame[j + tau] as number);
      sum += delta * delta;
    }
    running += sum;
    normalised[tau] = running === 0 ? 1 : (sum * tau) / running;
  }

  // The first dip under the threshold, followed down to the bottom of it (step 4).
  const threshold = 1 - minConfidence;
  let tau = shortest;
  while (tau <= longest && (normalised[tau] as number) >= threshold) tau++;
  if (tau > longest) return undefined;
  while (tau + 1 <= longest && (normalised[tau + 1] as number) < (normalised[tau] as number)) tau++;

  // A parabola through the dip and its two neighbours (step 5).
  const before = normalised[tau - 1] as number;
  const at = normalised[tau] as number;
  const after = normalised[tau + 1] as number;
  const bend = before - 2 * at + after;
  const refined = bend === 0 ? tau : tau + (before - after) / (2 * bend);
  const frequency = sampleRate / refined;
  if (!(frequency >= minFrequency && frequency <= maxFrequency)) return undefined;
  return { frequency, confidence: Math.min(1, Math.max(0, 1 - at)) };
}

/** The MIDI note of `frequency` in Hz, as a float: 69 is A4 at 440 Hz, and each 1 is a semitone. */
export const frequencyToMidi = (frequency: number): number => 69 + 12 * Math.log2(frequency / 440);

/**
 * How far `sung` (a MIDI float) is from `note`, in cents and folded into one octave around the note: from -600 (exclusive) to
 * +600, so a voice an octave, or two, away reads as the distance to the nearest octave of the note. Positive is sharp.
 */
export function centsFrom(sung: number, note: number): number {
  const folded = ((((sung - note) * 100 + 600) % 1200) + 1200) % 1200 - 600;
  return folded === -600 ? 600 : folded;
}

export type Tune = "in-tune" | "sharp" | "flat";

/** In tune within `tolerance` cents either way, the edges included; otherwise sharp or flat by the sign. */
export function tuneState(cents: number, tolerance: number = TOLERANCE_CENTS): Tune {
  if (Math.abs(cents) <= tolerance) return "in-tune";
  return cents > 0 ? "sharp" : "flat";
}

/** What the check has shown lately: the smoothed distance, and when a pitch was last heard. */
export interface Following {
  cents?: number;
  heardAt?: number;
}

/** How much of a new reading moves the smoothed one: about three frames to settle at thirty a second. */
export const SMOOTHING = 0.4;

/** How long the last reading stays after the voice drops out, in ms: a consonant or a breath is not the end of the note. */
export const HOLD_MS = 300;

/**
 * The reading after a frame at `at` ms that found `cents` from the note, or nothing (`undefined`). The reading is an exponential
 * average, moved by the shortest way round the octave so that a voice crossing the fold does not sweep through the whole range;
 * it holds through a gap of HOLD_MS and is then gone, so the next sound starts a fresh reading instead of gliding from a stale one.
 */
export function follow(previous: Following, at: number, cents: number | undefined): Following {
  if (cents === undefined) {
    return previous.heardAt !== undefined && at - previous.heardAt <= HOLD_MS ? previous : {};
  }
  if (previous.cents === undefined || previous.heardAt === undefined || at - previous.heardAt > HOLD_MS) return { cents, heardAt: at };
  const smoothed = previous.cents + SMOOTHING * centsFrom((cents - previous.cents) / 100, 0);
  return { cents: centsFrom(smoothed / 100, 0), heardAt: at };
}
