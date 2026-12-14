/*
 * Prototype (spike #253, never merged): a backing track a whole number of semitones higher or lower, rendered once and kept.
 * The shifter (transpose-engine.ts) is loaded on demand from the URL the page carries, so the Studio does not download it until
 * the key control is used. The rendered copy has exactly the length of the original, so a take's latency `shift` (latency.ts)
 * means the same over it as over the original.
 */

/** The most the control moves a track, in semitones, either way. */
export const MAX_TRANSPOSE = 6;

export const isTranspose = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= MAX_TRANSPOSE;

/** `+2`, `-1`, `0`: a shift as the page writes it. */
export const transposeText = (semitones: number): string => (semitones > 0 ? `+${semitones}` : semitones < 0 ? `−${-semitones}` : "0");

type Engine = { shift(input: AudioBuffer, semitones: number): Promise<AudioBuffer> };
let engine: Promise<Engine> | undefined;

/** `input` shifted by `semitones`, and how long the render took in milliseconds. */
export async function renderTransposed(engineUrl: string, input: AudioBuffer, semitones: number): Promise<{ buffer: AudioBuffer; ms: number }> {
  engine ??= import(/* @vite-ignore */ engineUrl) as Promise<Engine>;
  const loaded = await engine;
  const started = performance.now();
  const buffer = await loaded.shift(input, semitones);
  return { buffer, ms: Math.round(performance.now() - started) };
}

/** 16-bit PCM WAV of `buffer`, so the page's own audio controls can play (and seek in) the shifted copy. */
export function wavOf(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytes = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  const text = (at: number, value: string): void => [...value].forEach((char, i) => bytes.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  bytes.setUint32(4, 36 + frames * channels * 2, true);
  text(8, "WAVEfmt ");
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, channels, true);
  bytes.setUint32(24, buffer.sampleRate, true);
  bytes.setUint32(28, buffer.sampleRate * channels * 2, true);
  bytes.setUint16(32, channels * 2, true);
  bytes.setUint16(34, 16, true);
  text(36, "data");
  bytes.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (const channel of data) {
      bytes.setInt16(at, Math.max(-1, Math.min(1, channel[i] ?? 0)) * 32767, true);
      at += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}
