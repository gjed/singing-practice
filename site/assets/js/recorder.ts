import { startBacking } from "./guide";
import type { Guide } from "./guide";
import { reportedBy, roundTrip, startOffset } from "./latency";
import { pickRecorderType } from "./take";

/*
 * The Studio's recorder and the synchronized playback, over the browser's own media APIs (getUserMedia, MediaRecorder and Web
 * Audio). Nothing here touches the page: the Studio page (studio-page.ts) calls it and says in words what it reports. Every
 * failure is a RecorderError with a reason the page has a message for, never an uncaught error.
 *
 * Recording. The microphone is opened only when `openMic` is called, which the page does when the singer presses record, and
 * asked for as sung: echo cancellation, noise suppression and automatic gain are off, so the browser does not reshape the voice
 * or take the backing track out of it. A `MediaRecorder` records the stream in the first type of take.ts RECORDER_TYPES the
 * browser supports (Safari records MP4/AAC, Chrome WebM/Opus). The backing track plays through Web Audio, a decoded buffer on
 * the `AudioContext`'s own clock, and starts once the recorder has reported that it is recording, so the recording does not begin
 * after the track does. The singer stopping, the track ending and the microphone being unplugged all end the take.
 *
 * Playback. The take and the track are decoded and started from one `AudioContext` clock reading; the take starts `shift` seconds
 * into its audio (latency.ts), which is where the voice is that was sung to the very start of the track.
 *
 * SIMPLIFIED: a track is decoded whole into memory (about 10 MB for each minute of stereo audio at 44.1 kHz), so a very long track
 * can fail to decode on a small device; the page then says the track could not be read. The upgrade is to stream it with a
 * MediaElementAudioSourceNode and give up sample-accurate starts.
 */

/** `failed` is a microphone that would not open; `recorder` is a recording that went wrong; `backing` a track that could not be decoded for recording; `unplayable` a take that could not be decoded. */
export type Problem = "unsupported" | "denied" | "missing" | "failed" | "recorder" | "backing" | "unplayable";

export class RecorderError extends Error {
  readonly reason: Problem;
  constructor(reason: Problem, cause?: unknown) {
    super(`recorder: ${reason}`, cause === undefined ? undefined : { cause });
    this.reason = reason;
  }
}

/** What a finished take is: the audio, the type the recorder gave it, and how long it lasted by the audio clock. */
export interface Recorded {
  blob: Blob;
  type: string;
  duration: number;
}

type ContextClass = typeof AudioContext;
const contextClass = (): ContextClass | undefined => (typeof window === "undefined" ? undefined : (window.AudioContext ?? (window as unknown as { webkitAudioContext?: ContextClass }).webkitAudioContext));

/** Whether this browser, on this page, can record at all: a microphone, a recorder and Web Audio (the microphone needs a secure page). */
export function canRecord(): boolean {
  try {
    return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined" && contextClass() !== undefined;
  } catch {
    return false;
  }
}

/** Whether this browser can play a take over a track. Recording needs more, `canRecord`. */
export const canPlay = (): boolean => contextClass() !== undefined;

/** A new audio context, to be made when the singer presses a button, which is what lets the browser start it. */
export function newContext(): AudioContext {
  const Context = contextClass();
  if (!Context) throw new RecorderError("unsupported");
  return new Context({ latencyHint: "interactive" });
}

/** Opens the microphone for the voice as sung. Rejects with `denied`, `missing`, `failed` or `unsupported`. */
export async function openMic(): Promise<MediaStream> {
  if (!canRecord()) throw new RecorderError("unsupported");
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (error) {
    const name = error instanceof DOMException || error instanceof Error ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") throw new RecorderError("denied", error);
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new RecorderError("missing", error);
    throw new RecorderError("failed", error);
  }
}

/** Stops every track of `stream`, which is what turns the browser's recording indicator off. */
export function stopStream(stream: MediaStream | undefined): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/** Decodes audio into a buffer of `context`. Rejects with `unplayable` when the browser cannot decode it. */
export async function decode(context: AudioContext, blob: Blob): Promise<AudioBuffer> {
  try {
    return await context.decodeAudioData(await blob.arrayBuffer());
  } catch (error) {
    throw new RecorderError("unplayable", error);
  }
}

/** A connection of one buffer to `destination`, started `when` on the context's clock, `offset` seconds into it. */
function startSource(context: AudioContext, buffer: AudioBuffer, destination: AudioNode, when: number, offset: number): AudioBufferSourceNode {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(destination);
  source.start(when, offset);
  return source;
}

/** The latency of this device in seconds, from what `context` and the microphone track report once the context has been running. */
export async function measureLatency(context: AudioContext, stream: MediaStream): Promise<number> {
  await context.resume();
  // The output latency is only known to the browser once the context is producing sound, so it plays a moment of silence first.
  const silence = startSource(context, context.createBuffer(1, Math.max(1, Math.round(context.sampleRate / 4)), context.sampleRate), context.destination, 0, 0);
  await new Promise((resolve) => setTimeout(resolve, 300));
  silence.stop();
  silence.disconnect();
  return roundTrip(reportedBy(context, stream.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined));
}

export interface Recording {
  /** Ends the take; `result` then settles with what was recorded. */
  stop(): void;
  /** Seconds recorded so far. */
  elapsed(): number;
  /** Settles when the take has ended, however it ended. Rejects with `failed` when the recorder errors or records nothing. */
  result: Promise<Recorded>;
}

/**
 * Records `stream` while `backing` plays through `volume` to the speakers. The backing track starts once the recorder says it is
 * recording, and ends the take when it ends. `backing` is played as it is and never with a guide (guide.ts): a take is sung over the
 * track alone and stores nothing about one.
 */
export async function record(context: AudioContext, stream: MediaStream, backing: AudioBuffer, volume: AudioNode): Promise<Recording> {
  const type = pickRecorderType((candidate) => MediaRecorder.isTypeSupported(candidate));
  let recorder: MediaRecorder;
  try {
    recorder = type === undefined ? new MediaRecorder(stream) : new MediaRecorder(stream, { mimeType: type });
  } catch (error) {
    throw new RecorderError("recorder", error);
  }

  const chunks: Blob[] = [];
  let source: AudioBufferSourceNode | undefined;
  let began = 0;
  let ended = 0;
  let resolveResult!: (recorded: Recorded) => void;
  let rejectResult!: (error: RecorderError) => void;
  const result = new Promise<Recorded>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  // The page reads the rejection through `result`; one that happens before anything awaits it must not be an unhandled rejection.
  result.catch(() => undefined);

  const started = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new RecorderError("recorder")), 5000);
    recorder.onstart = () => {
      clearTimeout(timer);
      resolve();
    };
    recorder.onerror = (event) => {
      clearTimeout(timer);
      const error = new RecorderError("recorder", (event as { error?: unknown }).error);
      stopSource(source);
      stopRecorder(recorder);
      rejectResult(error);
      reject(error);
    };
  });
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    stopSource(source);
    ended = context.currentTime;
    const blob = new Blob(chunks, { type: recorder.mimeType || type || "" });
    if (blob.size === 0) rejectResult(new RecorderError("recorder"));
    else resolveResult({ blob, type: blob.type, duration: Math.max(0, ended - began) });
  };

  try {
    recorder.start();
    await started;
  } catch (error) {
    stopRecorder(recorder);
    throw error instanceof RecorderError ? error : new RecorderError("recorder", error);
  }

  began = context.currentTime;
  source = startSource(context, backing, volume, began, 0);
  source.onended = () => stopRecorder(recorder);

  return {
    stop: () => {
      stopSource(source);
      stopRecorder(recorder);
    },
    elapsed: () => (recorder.state === "inactive" ? Math.max(0, ended - began) : Math.max(0, context.currentTime - began)),
    result,
  };
}

function stopSource(source: AudioBufferSourceNode | undefined): void {
  try {
    source?.stop();
  } catch {
    // Already ended, or never started.
  }
}

function stopRecorder(recorder: MediaRecorder): void {
  try {
    if (recorder.state !== "inactive") recorder.stop();
  } catch {
    // Already stopped.
  }
}

export interface Playback {
  /** Stops both; `done` settles. */
  stop(): void;
  /** Settles when the take (and the track) have played to the end or `stop` was called. */
  done: Promise<void>;
}

/**
 * Plays `take` over `backing` (when there is one) from the same clock reading, the take `shift` seconds into its audio. The
 * backing goes through `volume`; the take is heard as it is. With a `guide`, the song the backing was made from is mixed into the
 * backing at that level (guide.ts), from the same clock reading; with none, nothing changes.
 */
export function playTogether(context: AudioContext, take: AudioBuffer, shift: number, backing: AudioBuffer | undefined, volume: AudioNode, guide?: Guide): Playback {
  const when = context.currentTime + 0.1;
  const sources = [startSource(context, take, context.destination, when, startOffset(shift, take.duration))];
  if (backing) sources.push(...startBacking(context, backing, guide, volume, when));
  let remaining = sources.length;
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  for (const source of sources) {
    source.onended = () => {
      source.disconnect();
      if (--remaining === 0) finish();
    };
  }
  return {
    stop: () => {
      for (const source of sources) stopSource(source);
    },
    done,
  };
}
