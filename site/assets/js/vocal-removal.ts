import { t } from "./i18n";
import type { VocalMessage, VocalRequest } from "./vocal-worker";

/*
 * Taking the lead vocal out of a backing track, on the device (docs/shell.md#studio). The model runs in a module worker
 * (vocal-worker.ts), a bundle of its own that the page starts only when the singer asks and whose URL the Studio page
 * carries in `data-vocal-worker`. Nothing is loaded before that, the song never leaves the tab, and the one download (the model, once;
 * the ONNX runtime) is from the site's own origin. This file is the page's side: decode, start, cancel, the WAV writer. The
 * checks the worker also uses (the WebGPU gate, the padding, the failure names) are here so they can be tested without a worker.
 *
 * Cancelling terminates the worker: the library has no abort, and a terminated worker keeps nothing.
 */

/** The rate the model takes; the decoded song and the result are at it. */
export const SAMPLE_RATE = 44100;

/** One chunk of the model, in samples. A file that does not end with a chunk of silence can come back with its last seconds silent (docs/shell.md#studio). */
export const CHUNK_SAMPLES = 261120;

export type VocalCode = "no-adapter" | "software-adapter" | "download-failed" | "not-kept" | "out-of-memory" | "failed";

const MESSAGES: Record<VocalCode, string> = {
  "no-adapter": "vocalNoAdapter",
  "software-adapter": "vocalSoftwareAdapter",
  "download-failed": "vocalDownloadFailed",
  "not-kept": "vocalNotKept",
  "out-of-memory": "vocalOutOfMemory",
  failed: "vocalFailed",
};

/**
 * A failure with a name the page can branch on. In the worker (which has no page strings) its message is the code; the errors the page
 * gets from `startRemoval` carry the message in the page language.
 */
export class VocalError extends Error {
  constructor(
    readonly code: VocalCode,
    message: string = code,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "VocalError";
  }
}

/** What a failure is called in the page language, for the page's own use (the Studio says it beside the button). */
export const failureMessage = (code: VocalCode): string => t(MESSAGES[code]);

const pageError = (code: VocalCode, cause?: unknown): VocalError => new VocalError(code, failureMessage(code), { cause });

/** The part of a WebGPU adapter the gate reads: `info.isFallbackAdapter` today, `isFallbackAdapter` on older browsers. */
export interface AdapterFacts {
  info?: { isFallbackAdapter?: boolean };
  isFallbackAdapter?: boolean;
}
export interface GpuFacts {
  requestAdapter(): Promise<AdapterFacts | null>;
}

/**
 * The execution providers to run on: WebGPU, and only WebGPU. With no adapter, or a software one (SwiftShader and the like, which took
 * about 5 hours for 4 minutes), it rejects with the reason and the model is never started: onnxruntime would otherwise fall back to
 * WebAssembly without a word and take 16 to 24 minutes.
 */
export async function providersFor(gpu: GpuFacts | undefined): Promise<["webgpu"]> {
  const adapter = await (gpu?.requestAdapter() ?? Promise.resolve(null)).catch(() => null);
  if (!adapter) throw new VocalError("no-adapter");
  if ((adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter) === true) throw new VocalError("software-adapter");
  return ["webgpu"];
}

/** The file with one chunk of silence at its end, as new arrays. */
export function padTail(channels: Float32Array[], pad = CHUNK_SAMPLES): Float32Array[] {
  return channels.map((channel) => {
    const copy = new Float32Array(channel.length + pad);
    copy.set(channel);
    return copy;
  });
}

/** The first `length` samples of each channel, as new arrays (so the padded buffers can be freed). */
export const cutTo = (channels: Float32Array[], length: number): Float32Array[] => channels.map((channel) => channel.slice(0, length));

/** The name of a failure of the model or the browser: what the worker reports, whatever it threw. */
export function failureCode(error: unknown): VocalCode {
  if (error instanceof VocalError) return error.code;
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (error instanceof RangeError || /out of memory|allocation failed|array buffer allocation|invalid array length|\boom\b|maxbuffersize|createbuffer/i.test(text)) return "out-of-memory";
  return "failed";
}

/** `blob` decoded to 44.1 kHz stereo, the format the model takes (a mono file is doubled). */
export async function decode44(blob: Blob): Promise<Float32Array[]> {
  const buffer = await new OfflineAudioContext(2, 1, SAMPLE_RATE).decodeAudioData(await blob.arrayBuffer());
  const left = buffer.getChannelData(0).slice();
  return [left, buffer.numberOfChannels > 1 ? buffer.getChannelData(1).slice() : left.slice()];
}

export interface Handlers {
  /** `total` is 0 when the server sent no length. */
  onDownload(loaded: number, total: number): void;
  onStage(stage: "session" | "separating"): void;
  onProgress(fraction: number): void;
}

export interface Removal {
  /** Stops the work and keeps nothing; `result` resolves to `undefined`. A run that has finished is left as it is. */
  cancel(): void;
  /** The instrumental as [channel][sample] at 44.1 kHz, with the input's exact length, or `undefined` when cancelled. Rejects with a VocalError. */
  result: Promise<{ channels: Float32Array[] } | undefined>;
}

/** What the controller needs of a worker, so a test can stand one in. */
export interface WorkerLike {
  onmessage: ((event: MessageEvent<VocalMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: VocalRequest, transfer: Transferable[]): void;
  terminate(): void;
}

const moduleWorker = (url: string): WorkerLike => new Worker(url, { type: "module" }) as unknown as WorkerLike;

/**
 * Starts the worker at `workerUrl` on `channels` (44.1 kHz stereo, see decode44), which are handed to it and so left empty here.
 * Nothing is started before this is called.
 */
export function startRemoval(workerUrl: string, channels: Float32Array[], handlers: Handlers, makeWorker: (url: string) => WorkerLike = moduleWorker): Removal {
  const worker = makeWorker(workerUrl);
  let settled = false;
  let finish: (value: Awaited<Removal["result"]>) => void = () => undefined;
  let fail: (error: VocalError) => void = () => undefined;
  const end = (): void => {
    settled = true;
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  };
  const result = new Promise<Awaited<Removal["result"]>>((resolve, reject) => {
    finish = resolve;
    fail = reject;
    worker.onerror = (event) => {
      end();
      reject(pageError(failureCode(new Error(event.message)), event));
    };
    worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === "download") handlers.onDownload(message.loaded, message.total);
      else if (message.type === "stage") handlers.onStage(message.stage);
      else if (message.type === "progress") handlers.onProgress(message.fraction);
      else if (message.type === "done") {
        end();
        resolve({ channels: message.channels });
      } else {
        end();
        reject(pageError(message.code, message.detail));
      }
    };
  });
  const request: VocalRequest = { channels };
  try {
    worker.postMessage(request, channels.map((channel) => channel.buffer));
  } catch (error) {
    end();
    fail(pageError(failureCode(error), error));
  }
  return {
    cancel() {
      if (settled) return;
      end();
      finish(undefined);
    },
    result,
  };
}

/** 16-bit PCM WAV of [channel][sample] at `rate`, which the page's own player and the track store take as they are. */
export function wavOf(channels: Float32Array[], rate: number): Blob {
  const count = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytes = new DataView(new ArrayBuffer(44 + frames * count * 2));
  const text = (at: number, value: string): void => [...value].forEach((char, i) => bytes.setUint8(at + i, char.charCodeAt(0)));
  text(0, "RIFF");
  bytes.setUint32(4, 36 + frames * count * 2, true);
  text(8, "WAVEfmt ");
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, count, true);
  bytes.setUint32(24, rate, true);
  bytes.setUint32(28, rate * count * 2, true);
  bytes.setUint16(32, count * 2, true);
  bytes.setUint16(34, 16, true);
  text(36, "data");
  bytes.setUint32(40, frames * count * 2, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (const channel of channels) {
      bytes.setInt16(at, Math.round(Math.max(-1, Math.min(1, channel[i] ?? 0)) * 32767), true);
      at += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}
