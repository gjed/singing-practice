import { describe, expect, it } from "vitest";
import {
  HOLD_MS,
  MIN_LEVEL,
  SMOOTHING,
  TOLERANCE_CENTS,
  centsFrom,
  detectPitch,
  follow,
  frequencyToMidi,
  tuneState,
} from "../assets/js/pitch";

const FRAME = 2048;

/** A small seeded generator, so a noisy test gives the same noise every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32 - 0.5;
  };
}

interface Voice {
  amplitude?: number;
  /** Amplitudes of the 2nd, 3rd, ... harmonic, relative to the fundamental's. */
  harmonics?: number[];
  /** The standard deviation of white noise added to the samples. */
  noise?: number;
  /** The frequency the tone has reached at the end of the frame, for a glide. */
  to?: number;
  seed?: number;
}

/** A frame of a voice at `frequency` Hz: a sine, with harmonics, noise or a glide if asked. */
function voice(frequency: number, sampleRate: number, { amplitude = 0.3, harmonics = [], noise = 0, to = frequency, seed = 1 }: Voice = {}): Float32Array {
  const next = random(seed);
  const frame = new Float32Array(FRAME);
  let phase = 0;
  for (let i = 0; i < FRAME; i++) {
    const now = frequency + ((to - frequency) * i) / FRAME;
    phase += (2 * Math.PI * now) / sampleRate;
    let sample = Math.sin(phase);
    harmonics.forEach((weight, index) => (sample += weight * Math.sin((index + 2) * phase)));
    // A uniform draw of width `w` has a deviation of w / sqrt(12).
    frame[i] = amplitude * sample + noise * Math.sqrt(12) * next();
  }
  return frame;
}

const cents = (found: number, wanted: number): number => 1200 * Math.log2(found / wanted);

describe("detecting a pitch", () => {
  const NOTES = { E2: 82.41, A2: 110, E3: 164.81, A3: 220, C4: 261.63, E4: 329.63, A4: 440, E5: 659.26, A5: 880, C6: 1046.5 };

  for (const sampleRate of [44100, 48000]) {
    it(`reads a sine across a singer's range, bass to soprano, at ${sampleRate} Hz`, () => {
      for (const [name, frequency] of Object.entries(NOTES)) {
        const found = detectPitch(voice(frequency, sampleRate), sampleRate);
        expect(found, name).toBeDefined();
        expect(Math.abs(cents(found?.frequency ?? 0, frequency)), name).toBeLessThan(5);
        expect(found?.confidence, name).toBeGreaterThan(0.95);
      }
    });
  }

  it("reads a tone with noise added, and says it is less sure", () => {
    // 15 dB of signal over noise: amplitude 0.3 has a power of 0.045, so the noise has a deviation of about 0.038.
    const clean = detectPitch(voice(220, 48000), 48000);
    const noisy = detectPitch(voice(220, 48000, { noise: 0.038 }), 48000);
    expect(noisy).toBeDefined();
    expect(Math.abs(cents(noisy?.frequency ?? 0, 220))).toBeLessThan(10);
    expect((noisy?.confidence ?? 1) < (clean?.confidence ?? 0)).toBe(true);
    expect(noisy?.confidence).toBeGreaterThan(0.85);
  });

  it("reads nothing from noise alone, whatever the noise", () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      expect(detectPitch(voice(220, 48000, { amplitude: 0, noise: 0.1, seed }), 48000), `seed ${seed}`).toBeUndefined();
    }
  });

  it("reads nothing from a tone buried in noise", () => {
    // Under 0 dB of signal over noise.
    expect(detectPitch(voice(220, 48000, { noise: 0.4 }), 48000)).toBeUndefined();
  });

  it("finds the fundamental of a tone whose harmonics are louder than it", () => {
    for (const frequency of [110, 196, 330, 523.25]) {
      const found = detectPitch(voice(frequency, 48000, { amplitude: 0.15, harmonics: [2, 1.6, 0.8, 0.4] }), 48000);
      expect(found, `${frequency}`).toBeDefined();
      expect(Math.abs(cents(found?.frequency ?? 0, frequency)), `${frequency}`).toBeLessThan(8);
    }
  });

  it("reads nothing from silence", () => {
    expect(detectPitch(new Float32Array(FRAME), 48000)).toBeUndefined();
    expect(detectPitch(new Float32Array(FRAME).fill(0.2), 48000)).toBeUndefined();
  });

  it("reads nothing from a tone quieter than the threshold, and reads it once it is louder", () => {
    expect(detectPitch(voice(220, 48000, { amplitude: MIN_LEVEL * 0.5 }), 48000)).toBeUndefined();
    expect(detectPitch(voice(220, 48000, { amplitude: 0.003 }), 48000)).toBeUndefined();
    expect(detectPitch(voice(220, 48000, { amplitude: 0.05 }), 48000)).toBeDefined();
  });

  it("reads the middle of a slow glide", () => {
    // A quarter-tone over one frame, the pace of a slide that is almost steady.
    const found = detectPitch(voice(220, 48000, { to: 226 }), 48000);
    expect(found).toBeDefined();
    expect(Math.abs(cents(found?.frequency ?? 0, 223))).toBeLessThan(25);
  });

  it("gives nothing or a pitch inside the glide for one too fast to have a pitch", () => {
    const found = detectPitch(voice(220, 48000, { to: 440 }), 48000);
    if (found) {
      expect(found.frequency).toBeGreaterThan(200);
      expect(found.frequency).toBeLessThan(480);
    }
  });

  it("reads nothing from a tone below the range, or from a frame too short to hold its period", () => {
    expect(detectPitch(voice(40, 48000), 48000)).toBeUndefined();
    expect(detectPitch(voice(220, 48000).subarray(0, 64), 48000)).toBeUndefined();
    expect(detectPitch(voice(220, 0), 0)).toBeUndefined();
  });

  it("reads a frequency in the range only: a tone above it is read as its octave below, or not at all", () => {
    const found = detectPitch(voice(2200, 48000), 48000);
    if (found) expect(found.frequency).toBeLessThanOrEqual(1200);
  });
});

describe("the MIDI note of a frequency", () => {
  it("counts A4 at 440 Hz as 69 and a semitone as 1", () => {
    expect(frequencyToMidi(440)).toBeCloseTo(69, 10);
    expect(frequencyToMidi(261.6256)).toBeCloseTo(60, 4);
    expect(frequencyToMidi(880)).toBeCloseTo(81, 10);
    expect(frequencyToMidi(220)).toBeCloseTo(57, 10);
    expect(frequencyToMidi(440 * 2 ** (25 / 1200))).toBeCloseTo(69.25, 10);
  });
});

describe("the distance in cents from a note", () => {
  it("is the signed distance in cents, sharp positive", () => {
    expect(centsFrom(60, 60)).toBeCloseTo(0, 10);
    expect(centsFrom(60.25, 60)).toBeCloseTo(25, 10);
    expect(centsFrom(59.5, 60)).toBeCloseTo(-50, 10);
    expect(centsFrom(60.99, 60)).toBeCloseTo(99, 8);
  });

  it("folds a voice an octave or more away onto the note's own octave", () => {
    expect(centsFrom(72, 60)).toBeCloseTo(0, 8);
    expect(centsFrom(48, 60)).toBeCloseTo(0, 8);
    expect(centsFrom(72.1, 60)).toBeCloseTo(10, 8);
    expect(centsFrom(47.9, 60)).toBeCloseTo(-10, 8);
    expect(centsFrom(84.3, 60)).toBeCloseTo(30, 8);
    expect(centsFrom(36 - 0.3, 60)).toBeCloseTo(-30, 8);
  });

  it("gives plus 600 for a tritone either way, and never less than that or more", () => {
    expect(centsFrom(66, 60)).toBeCloseTo(600, 8);
    expect(centsFrom(54, 60)).toBeCloseTo(600, 8);
    expect(centsFrom(78, 60)).toBeCloseTo(600, 8);
    expect(centsFrom(66.01, 60)).toBeCloseTo(-599, 6);
    expect(centsFrom(65.99, 60)).toBeCloseTo(599, 6);
    for (let sung = 20; sung < 100; sung += 0.37) {
      const folded = centsFrom(sung, 60);
      expect(folded).toBeGreaterThan(-600);
      expect(folded).toBeLessThanOrEqual(600);
    }
  });

  it("works from a frequency through the MIDI float, as the player does", () => {
    const a4 = frequencyToMidi(440);
    expect(centsFrom(frequencyToMidi(440 * 2 ** (30 / 1200)), a4)).toBeCloseTo(30, 8);
    expect(centsFrom(frequencyToMidi(220 * 2 ** (-30 / 1200)), a4)).toBeCloseTo(-30, 8);
    expect(centsFrom(frequencyToMidi(880 * 2 ** (10 / 1200)), a4)).toBeCloseTo(10, 8);
  });
});

describe("in tune, sharp and flat", () => {
  it("is in tune within 25 cents either way, the edges included", () => {
    expect(TOLERANCE_CENTS).toBe(25);
    expect(tuneState(0)).toBe("in-tune");
    expect(tuneState(25)).toBe("in-tune");
    expect(tuneState(-25)).toBe("in-tune");
    expect(tuneState(24.99)).toBe("in-tune");
  });

  it("is sharp above the tolerance and flat below it", () => {
    expect(tuneState(25.01)).toBe("sharp");
    expect(tuneState(600)).toBe("sharp");
    expect(tuneState(-25.01)).toBe("flat");
    expect(tuneState(-599)).toBe("flat");
  });

  it("takes the tolerance it is given", () => {
    expect(tuneState(12, 10)).toBe("sharp");
    expect(tuneState(10, 10)).toBe("in-tune");
    expect(tuneState(-40, 50)).toBe("in-tune");
  });

  it("calls a voice an octave away in tune when it is on the note", () => {
    expect(tuneState(centsFrom(frequencyToMidi(220), frequencyToMidi(440)))).toBe("in-tune");
    expect(tuneState(centsFrom(frequencyToMidi(880 * 2 ** (40 / 1200)), frequencyToMidi(440)))).toBe("sharp");
  });
});

describe("following the reading across frames", () => {
  it("starts at the first reading", () => {
    expect(follow({}, 1000, 12)).toEqual({ cents: 12, heardAt: 1000 });
  });

  it("moves a share of the way to each new reading", () => {
    const next = follow({ cents: 0, heardAt: 1000 }, 1033, 50);
    expect(next.cents).toBeCloseTo(50 * SMOOTHING, 10);
    expect(next.heardAt).toBe(1033);
    expect(follow({ cents: 20, heardAt: 1000 }, 1033, 20).cents).toBeCloseTo(20, 10);
  });

  it("settles on a steady voice", () => {
    let state = follow({}, 0, -40);
    for (let frame = 1; frame <= 20; frame++) state = follow(state, frame * 33, 10);
    expect(state.cents).toBeCloseTo(10, 1);
  });

  it("holds the reading through a short gap and drops it after", () => {
    const heard = { cents: 18, heardAt: 1000 };
    expect(follow(heard, 1000 + HOLD_MS, undefined)).toBe(heard);
    expect(follow(heard, 1000 + HOLD_MS + 1, undefined)).toEqual({});
    expect(follow({}, 5000, undefined)).toEqual({});
  });

  it("starts afresh after a gap instead of gliding from a stale reading", () => {
    expect(follow({ cents: -40, heardAt: 1000 }, 2000, 30)).toEqual({ cents: 30, heardAt: 2000 });
  });

  it("goes round the fold, not through the middle of the octave", () => {
    const next = follow({ cents: 590, heardAt: 1000 }, 1033, -590);
    // 20 cents on from 590 is 610, which is -590: the shortest way, not a sweep through 0.
    expect(next.cents).toBeCloseTo(598, 8);
    const back = follow({ cents: -590, heardAt: 1000 }, 1033, 590);
    expect(back.cents).toBeCloseTo(-598, 8);
    const crossing = follow({ cents: 598, heardAt: 1000 }, 1033, -598);
    expect(Math.abs(crossing.cents ?? 0)).toBeGreaterThan(590);
  });
});
