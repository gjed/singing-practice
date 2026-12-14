/*
 * A backing track's key shift, with no DOM: how far the Studio moves a track, in semitones, and how a shift is written. A take
 * records the shift it was sung at (take.ts `transpose`); the track is shifted once and the copy kept (the shifter, below).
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
