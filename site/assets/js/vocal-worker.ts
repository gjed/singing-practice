// Prototype (spike #260, never merged): the vocal remover, built as its own ESM bundle and started as a module worker the first time
// the singer asks for it (the way the editor loads the Strudel runtime, layouts/editor.html, editor-preview.ts). The worker downloads
// the model, keeps it in Cache Storage, runs it and posts the instrumental back. Stopping it is `worker.terminate()`.
import { createSeparator } from "web-audio-separation";
import type { RegisteredModelName } from "web-audio-separation";

export type Provider = "webgpu" | "wasm";

export interface VocalRequest {
  model: RegisteredModelName;
  url: string;
  providers: Provider[];
  channels: Float32Array[];
}

export type VocalMessage =
  | { type: "download"; loaded: number; total: number }
  | { type: "stage"; stage: "session" | "separating" }
  | { type: "progress"; fraction: number }
  | { type: "done"; channels: Float32Array[]; provider: string; ms: { download: number; session: number; separate: number } }
  | { type: "error"; message: string };

const CACHE = "web-demix2-models";
const post = (message: VocalMessage, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(message, transfer);

/** Puts the model in the cache the library reads, reporting how much has arrived. A cached model costs nothing. */
async function download(url: string): Promise<number> {
  const started = performance.now();
  const cache = await caches.open(CACHE);
  if (await cache.match(url)) return 0;
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`the model could not be downloaded (${response.status})`);
  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value as Uint8Array<ArrayBuffer>);
    loaded += value.length;
    post({ type: "download", loaded, total });
  }
  await cache.put(url, new Response(new Blob(parts), { headers: { "content-type": "application/octet-stream" } }));
  return performance.now() - started;
}

self.onmessage = async (event: MessageEvent<VocalRequest>) => {
  const { model, url, providers, channels } = event.data;
  try {
    const downloadMs = await download(url);
    post({ type: "stage", stage: "session" });
    const sessionStarted = performance.now();
    const separator = createSeparator(model, {
      common: {
        modelUrl: url,
        logLevel: "error",
        onProgress: (p) => {
          if (p.stage === "demixing") post({ type: "progress", fraction: p.fraction });
        },
      },
      mdx: { executionProviders: providers },
    });
    await separator.loadModel();
    const sessionMs = performance.now() - sessionStarted;
    post({ type: "stage", stage: "separating" });
    const separating = performance.now();
    // The library's demix is private and its chunking leaves the tail of a file silent unless the file ends with a chunk of silence, so
    // the input is padded here and the output cut back. `demix` works on [channel][sample] and returns the model's primary stem.
    const length = channels[0]?.length ?? 0;
    const pad = 261120;
    const padded = channels.map((channel) => {
      const copy = new Float32Array(length + pad);
      copy.set(channel);
      return copy;
    });
    const demix = (separator as unknown as { demix(mix: Float32Array[]): Promise<Float32Array[]> }).demix.bind(separator);
    const primary = await demix(padded);
    const out = primary.map((channel) => channel.slice(0, length));
    post({ type: "done", channels: out, provider: providers.join(","), ms: { download: downloadMs, session: sessionMs, separate: performance.now() - separating } }, out.map((channel) => channel.buffer));
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
