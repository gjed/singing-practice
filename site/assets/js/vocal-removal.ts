import type { Provider, VocalMessage, VocalRequest } from "./vocal-worker";

/*
 * Prototype (spike #260, never merged): a backing track with the lead vocal taken out, made once on the device and stored as a track of
 * its own (kind `instrumental`), so it is kept, exported and played like any track and a take recorded over it points at it.
 *
 * The model runs in a module worker (vocal-worker.ts) that the page starts on the first request, from the URL the page carries. Nothing
 * leaves the device except the one download of the model, which the worker keeps in Cache Storage. Cancelling terminates the worker, which
 * is the only way to stop the library mid-file (it has no abort).
 */

/** The model the spike tried and the file the worker fetches (the URL the web-audio-separation registry uses). */
export const MODEL = "UVR-MDX-NET-Inst_HQ_3" as const;
export const MODEL_URL = "https://huggingface.co/Blane187/all_public_uvr_models/resolve/main/UVR-MDX-NET-Inst_HQ_3.onnx";

export interface Handlers {
  onDownload(loaded: number, total: number): void;
  onStage(stage: "session" | "separating"): void;
  onProgress(fraction: number): void;
}

export interface Removal {
  cancel(): void;
  /** The instrumental as [channel][sample] at 44.1 kHz, `undefined` when cancelled. Rejects when the model cannot run. */
  result: Promise<{ channels: Float32Array[]; provider: string; ms: { download: number; session: number; separate: number } } | undefined>;
}

/** The execution providers to try: WebGPU when the browser has an adapter, the WebAssembly one otherwise (slow, and it blocks the worker). */
export const providers = (): Provider[] => (typeof navigator !== "undefined" && "gpu" in navigator ? ["webgpu", "wasm"] : ["wasm"]);

/** `blob` decoded to 44.1 kHz stereo, the format the model takes (a mono file is doubled). */
export async function decode44(blob: Blob): Promise<Float32Array[]> {
  const buffer = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await blob.arrayBuffer());
  const left = buffer.getChannelData(0).slice();
  return [left, buffer.numberOfChannels > 1 ? buffer.getChannelData(1).slice() : left.slice()];
}

export function startRemoval(workerUrl: string, channels: Float32Array[], handlers: Handlers): Removal {
  const worker = new Worker(workerUrl, { type: "module" });
  let cancelled = false;
  let finish: (value: Awaited<Removal["result"]>) => void = () => undefined;
  const result = new Promise<Awaited<Removal["result"]>>((resolve, reject) => {
    finish = resolve;
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "the worker failed"));
    };
    worker.onmessage = (event: MessageEvent<VocalMessage>) => {
      const message = event.data;
      if (message.type === "download") handlers.onDownload(message.loaded, message.total);
      else if (message.type === "stage") handlers.onStage(message.stage);
      else if (message.type === "progress") handlers.onProgress(message.fraction);
      else if (message.type === "done") {
        worker.terminate();
        resolve({ channels: message.channels, provider: message.provider, ms: message.ms });
      } else {
        worker.terminate();
        reject(new Error(message.message));
      }
    };
  });
  const request: VocalRequest = { model: MODEL, url: MODEL_URL, providers: providers(), channels };
  worker.postMessage(request, channels.map((channel) => channel.buffer));
  return {
    cancel() {
      if (cancelled) return;
      cancelled = true;
      worker.terminate();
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
      bytes.setInt16(at, Math.max(-1, Math.min(1, channel[i] ?? 0)) * 32767, true);
      at += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}
