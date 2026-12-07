/*
 * The round-trip latency of this device, with no DOM: how long after the singer hears the backing track the voice reaches the
 * recording. The singer sings to what the headphones play, the sound left the page `outputLatency` seconds before they heard it
 * (and `baseLatency` of buffering), and their voice reaches the page `inputLatency` seconds after they sang it, so a take lags the
 * backing track by the sum. Playback undoes that by starting the take that much into its audio (`startOffset`), and each take stores
 * the shift it was recorded with (take.ts), so measuring again never moves a take already made.
 *
 * It is measured from what the browser reports (`AudioContext.baseLatency` and `outputLatency`, and the `latency` of the
 * microphone track's settings), not by a loopback click: a click heard back through the speaker says nothing of the headphones the
 * singer sings with, and a headphone cable cannot carry it. What the browser reports is an estimate: Chrome gives all three, Safari
 * gives fewer (a missing figure counts as 0, so the shift is then too small, not too large), and a Bluetooth headset can add delay
 * the browser does not know about. The figure is good to a few tens of milliseconds, which a voice does not make audible.
 *
 * The value belongs to the device and the way the singer listens, so it is not part of the backup (storage.ts): a value measured on
 * one device is wrong on another. It is kept in localStorage under a key that is deliberately not one of the backed-up keys of
 * store-keys.ts, and a restore leaves it alone. The pitch check by microphone reuses it through `readLatency`.
 */

/** The most a take can be shifted, in seconds. No real device is a second late, so a record that claims more is refused. */
export const MAX_SHIFT = 1;

/** Where the measurement is kept. Not a `singing-practice.` key on purpose: those are the backed-up ones (store-keys.ts). */
export const LATENCY_KEY = "singing-practice-device.latency";

/** What the browser says about each stage, in seconds. A stage it does not say is left out. */
export interface Reported {
  baseLatency?: number;
  outputLatency?: number;
  inputLatency?: number;
}

export interface Latency {
  /** The round trip in seconds, from 0 to MAX_SHIFT. */
  seconds: number;
  /** When it was measured, as an ISO time. */
  measuredAt: string;
}

/** The part of `localStorage` used here, so a test can hand over its own. */
export interface Keeper {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const usable = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** The round trip, in seconds to the millisecond, from what was reported: the sum of the stages given, cut to MAX_SHIFT. */
export function roundTrip(reported: Reported): number {
  const sum = [reported.baseLatency, reported.outputLatency, reported.inputLatency].filter(usable).reduce((total, value) => total + value, 0);
  return Math.min(MAX_SHIFT, Math.round(sum * 1000) / 1000);
}

/** What `context` and the microphone track report. A browser that has no such figure simply gives none. */
export function reportedBy(context: { baseLatency?: number; outputLatency?: number }, settings?: { latency?: number }): Reported {
  return {
    ...(usable(context.baseLatency) ? { baseLatency: context.baseLatency } : {}),
    ...(usable(context.outputLatency) ? { outputLatency: context.outputLatency } : {}),
    ...(usable(settings?.latency) ? { inputLatency: settings.latency } : {}),
  };
}

/** How far into a take its audio is to start so that it lines up with the backing track: `shift`, but never past the end of the take. */
export const startOffset = (shift: number, duration: number): number => Math.min(Math.max(0, shift), Math.max(0, duration));

/** Where a moment of the take, `taken` seconds into its audio, falls on the backing track's timeline: the voice was `shift` late. Never before the start. */
export const onBackingTime = (taken: number, shift: number): number => Math.max(0, taken - Math.max(0, shift));

/** Whether `value` is something `saveLatency` wrote. */
export function isLatency(value: unknown): value is Latency {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { seconds, measuredAt, ...rest } = value as Record<string, unknown>;
  return (
    Object.keys(rest).length === 0 &&
    typeof seconds === "number" &&
    Number.isFinite(seconds) &&
    seconds >= 0 &&
    seconds <= MAX_SHIFT &&
    typeof measuredAt === "string" &&
    AT.test(measuredAt) &&
    !Number.isNaN(Date.parse(measuredAt))
  );
}

/** The measurement kept on this device, or `undefined` when there is none, it is not readable or the browser will not give localStorage. */
export function readLatency(storage?: Keeper): Latency | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(LATENCY_KEY);
    if (raw === null) return undefined;
    const value: unknown = JSON.parse(raw);
    return isLatency(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Keeps a measurement of `seconds` taken at `now`, and resolves with it, or `undefined` when the browser will not store it or `seconds` is not a latency. */
export function saveLatency(seconds: number, now: Date, storage?: Keeper): Latency | undefined {
  const latency: Latency = { seconds, measuredAt: now.toISOString() };
  if (!isLatency(latency)) return undefined;
  try {
    (storage ?? localStorage).setItem(LATENCY_KEY, JSON.stringify(latency));
    return latency;
  } catch {
    return undefined;
  }
}
