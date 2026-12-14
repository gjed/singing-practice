/*!
 * This bundle carries ONNX Runtime Web (https://onnxruntime.ai/, the npm package onnxruntime-web) and web-audio-separation
 * (https://github.com/incidentist/web-audio-separation), both under the licence below.
 *
 * MIT License
 *
 * Copyright (c) Microsoft Corporation (onnxruntime-web)
 * Copyright (c) 2026 Dan Kurtz (web-audio-separation)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to
 * the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR
 * ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
 * SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * The notices of the other code this bundle and the runtime carry (pffft and the packages of onnxruntime-web) are in
 * site/static/models/vocal-removal/NOTICES.md.
 */
import { env } from "onnxruntime-web";
import { createSeparator } from "web-audio-separation";
import { CHUNK_SAMPLES, VocalError, cutTo, failureCode, padTail, providersFor } from "./vocal-removal";
import type { GpuFacts, VocalCode } from "./vocal-removal";

/*
 * The vocal remover, built as its own ESM bundle and started as a module worker the first time the singer asks for it (the way the
 * editor loads the Strudel runtime, layouts/editor.html, editor-preview.ts; the URL is on the Studio page, `data-vocal-worker`).
 * It refuses at once without a real WebGPU adapter, downloads the model with progress into Cache Storage, runs it and posts the
 * instrumental back. Stopping it is `worker.terminate()` (vocal-removal.ts). It holds no user-facing text: it reports a failure by name.
 *
 * The model and the ONNX runtime's WebAssembly are the site's own files, put in the Pages artifact at release time (`make vocal-assets`,
 * docs/shell.md#studio), so they are found from this bundle's own address: it is at `<site>/js/`, they are at `<site>/models/` and
 * `<site>/vendor/`.
 */

export interface VocalRequest {
  /** 44.1 kHz stereo, [channel][sample]. */
  channels: Float32Array[];
}

export type VocalMessage =
  | { type: "download"; loaded: number; total: number }
  | { type: "stage"; stage: "session" | "separating" }
  | { type: "progress"; fraction: number }
  | { type: "done"; channels: Float32Array[] }
  | { type: "error"; code: VocalCode; detail: string };

const MODEL = "UVR-MDX-NET-Inst_HQ_3";
/** The first 8 hex digits of the model's SHA-256 (site/vocal-assets.sha256): a new model is a new cache entry, and the old one is dropped. */
const MODEL_VERSION = "317554b0";
const MODEL_URL = new URL(`../models/vocal-removal/${MODEL}.onnx?v=${MODEL_VERSION}`, import.meta.url).href;
const RUNTIME_URL = new URL("../vendor/onnxruntime-web/", import.meta.url).href;

/** The cache the library reads the model from (web-audio-separation `fetchModelWithCache`). The site's own cache clean-up leaves it alone (offline.ts). */
const CACHE = "web-demix2-models";

const post = (message: VocalMessage, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(message, transfer);

/**
 * The library points onnxruntime at a CDN every time it loads a model (`env.wasm.wasmPaths`, jsDelivr). The runtime is the site's own file,
 * so the setting is fixed to it and the library's assignment does nothing.
 */
function pinRuntime(): void {
  Object.defineProperty(env.wasm, "wasmPaths", { configurable: true, get: () => RUNTIME_URL, set: () => undefined });
}

/** Puts the model in the cache the library reads, reporting how much has arrived. A cached model costs nothing. */
async function download(): Promise<void> {
  if (typeof caches === "undefined") throw new VocalError("not-kept");
  const cache = await caches.open(CACHE);
  if (await cache.match(MODEL_URL)) return;
  let blob: Blob;
  try {
    const response = await fetch(MODEL_URL);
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
    if (total > 0 && loaded !== total) throw new Error(`the model came down short (${loaded} of ${total} bytes)`);
    blob = new Blob(parts);
  } catch (error) {
    throw new VocalError("download-failed", String(error), { cause: error });
  }
  try {
    await cache.put(MODEL_URL, new Response(blob, { headers: { "content-type": "application/octet-stream" } }));
  } catch (error) {
    throw new VocalError("not-kept", String(error), { cause: error });
  }
  // An older model is of no use any more.
  for (const request of await cache.keys()) if (request.url !== MODEL_URL) await cache.delete(request);
}

async function run(channels: Float32Array[]): Promise<Float32Array[]> {
  // First, before a byte is downloaded: no real WebGPU adapter, no run. There is no WebAssembly fallback.
  const providers = await providersFor((navigator as unknown as { gpu?: GpuFacts }).gpu);
  await download();
  post({ type: "stage", stage: "session" });
  pinRuntime();
  const separator = createSeparator(MODEL, {
    common: {
      modelUrl: MODEL_URL,
      logLevel: "error",
      onProgress: (p) => {
        if (p.stage === "demixing") post({ type: "progress", fraction: p.fraction });
      },
    },
    mdx: { executionProviders: providers },
  });
  await separator.loadModel();
  post({ type: "stage", stage: "separating" });
  // The library's `demix` (private in its types) works on [channel][sample] and gives the model's primary stem as it is. `separate` is not
  // used: it needs an OfflineAudioContext, which a worker does not have, and it rescales the stems by the mix's peak. Its chunking leaves
  // the tail of some files silent unless the file ends with a chunk of silence, so the input is padded here and the output cut back.
  const length = channels[0]?.length ?? 0;
  const demix = (separator as unknown as { demix(mix: Float32Array[]): Promise<Float32Array[]> }).demix.bind(separator);
  return cutTo(await demix(padTail(channels, CHUNK_SAMPLES)), length);
}

self.onmessage = async (event: MessageEvent<VocalRequest>) => {
  try {
    const out = await run(event.data.channels);
    post({ type: "done", channels: out }, out.map((channel) => channel.buffer));
  } catch (error) {
    post({ type: "error", code: failureCode(error), detail: error instanceof Error ? error.message : String(error) });
  }
};
