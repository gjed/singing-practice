import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CHUNK_SAMPLES,
  type GpuFacts,
  type Handlers,
  VocalError,
  type WorkerLike,
  cutTo,
  failureCode,
  padTail,
  providersFor,
  startRemoval,
  wavOf,
} from "../assets/js/vocal-removal";
import type { VocalMessage, VocalRequest } from "../assets/js/vocal-worker";

// The messages of the page language, as the page carries them (assets/js/i18n.ts).
const STRINGS = {
  vocalNoAdapter: "no adapter message",
  vocalSoftwareAdapter: "software adapter message",
  vocalDownloadFailed: "download message",
  vocalNotKept: "not kept message",
  vocalOutOfMemory: "memory message",
  vocalFailed: "failure message",
};
beforeAll(() => vi.stubGlobal("document", { getElementById: () => ({ textContent: JSON.stringify(STRINGS) }) }));
afterAll(() => vi.unstubAllGlobals());

const gpuWith = (adapter: unknown): GpuFacts => ({ requestAdapter: async () => adapter as never });

describe("the providers gate", () => {
  it("serves a real adapter on WebGPU, and only WebGPU", async () => {
    const providers = await providersFor(gpuWith({ info: { isFallbackAdapter: false } }));
    expect(providers).toEqual(["webgpu"]);
    expect(providers).not.toContain("wasm");
  });

  it("serves an adapter that says nothing about being a fallback", async () => {
    await expect(providersFor(gpuWith({ info: {} }))).resolves.toEqual(["webgpu"]);
  });

  it("refuses a browser with no WebGPU at all, by name", async () => {
    await expect(providersFor(undefined)).rejects.toMatchObject({ name: "VocalError", code: "no-adapter" });
  });

  it("refuses when the browser has WebGPU but no adapter", async () => {
    await expect(providersFor(gpuWith(null))).rejects.toMatchObject({ code: "no-adapter" });
  });

  it("refuses when asking for the adapter fails", async () => {
    const gpu: GpuFacts = {
      requestAdapter: async () => {
        throw new Error("blocked");
      },
    };
    await expect(providersFor(gpu)).rejects.toMatchObject({ code: "no-adapter" });
  });

  it("treats a software adapter as none, in both places the flag has lived", async () => {
    await expect(providersFor(gpuWith({ info: { isFallbackAdapter: true } }))).rejects.toMatchObject({ code: "software-adapter" });
    await expect(providersFor(gpuWith({ isFallbackAdapter: true }))).rejects.toMatchObject({ code: "software-adapter" });
  });

  it("never falls back to WebAssembly: a refusal has no providers to run on", async () => {
    for (const adapter of [null, { info: { isFallbackAdapter: true } }]) {
      const outcome = await providersFor(gpuWith(adapter)).then(
        (providers) => providers,
        (error: unknown) => error,
      );
      expect(outcome).toBeInstanceOf(VocalError);
    }
  });
});

describe("the tail padding", () => {
  const channels = [Float32Array.from([0.5, -0.5, 0.25]), Float32Array.from([1, 2, 3])];

  it("adds one chunk of silence to each channel and leaves the input as it was", () => {
    const padded = padTail(channels);
    expect(CHUNK_SAMPLES).toBe(261120);
    expect(padded.map((channel) => channel.length)).toEqual([3 + CHUNK_SAMPLES, 3 + CHUNK_SAMPLES]);
    expect([...padded[0]!.slice(0, 3)]).toEqual([0.5, -0.5, 0.25]);
    expect(padded[1]!.slice(3).every((sample) => sample === 0)).toBe(true);
    expect(channels[0]!.length).toBe(3);
  });

  it("is cut back to the original length, so the result is as long as the input", () => {
    const length = 75 * 44100;
    const song = [new Float32Array(length).fill(0.1), new Float32Array(length).fill(-0.1)];
    const result = cutTo(padTail(song), length);
    expect(result.map((channel) => channel.length)).toEqual([length, length]);
    expect(result[0]![length - 1]).toBeCloseTo(0.1);
    expect(result[1]![0]).toBeCloseTo(-0.1);
  });
});

describe("failure names", () => {
  it("keeps the name a failure already has", () => {
    expect(failureCode(new VocalError("download-failed"))).toBe("download-failed");
    expect(failureCode(new VocalError("not-kept"))).toBe("not-kept");
  });

  it("names an allocation failure out of memory, and any other thing a failure", () => {
    expect(failureCode(new RangeError("Array buffer allocation failed"))).toBe("out-of-memory");
    expect(failureCode(new Error("Failed to execute 'createBuffer' on 'GPUDevice'"))).toBe("out-of-memory");
    expect(failureCode(new Error("Out of memory"))).toBe("out-of-memory");
    expect(failureCode(new Error("something else"))).toBe("failed");
    expect(failureCode("a string")).toBe("failed");
  });
});

describe("the WAV writer", () => {
  const view = async (blob: Blob) => new DataView(await blob.arrayBuffer());
  const tag = (data: DataView, at: number) => String.fromCharCode(data.getUint8(at), data.getUint8(at + 1), data.getUint8(at + 2), data.getUint8(at + 3));

  it("writes a 44-byte PCM header for the channels and the rate", async () => {
    const blob = wavOf([new Float32Array(10), new Float32Array(10)], 44100);
    const data = await view(blob);
    expect(blob.type).toBe("audio/wav");
    expect(tag(data, 0)).toBe("RIFF");
    expect(tag(data, 8)).toBe("WAVE");
    expect(tag(data, 12)).toBe("fmt ");
    expect(data.getUint32(16, true)).toBe(16);
    expect(data.getUint16(20, true)).toBe(1);
    expect(data.getUint16(22, true)).toBe(2);
    expect(data.getUint32(24, true)).toBe(44100);
    expect(data.getUint32(28, true)).toBe(44100 * 2 * 2);
    expect(data.getUint16(32, true)).toBe(4);
    expect(data.getUint16(34, true)).toBe(16);
    expect(tag(data, 36)).toBe("data");
    expect(data.getUint32(40, true)).toBe(10 * 2 * 2);
    expect(data.getUint32(4, true)).toBe(36 + 10 * 2 * 2);
  });

  it("is 44 bytes of header and two bytes a sample, so its length says the track's length", async () => {
    const frames = 44100 * 3;
    const blob = wavOf([new Float32Array(frames), new Float32Array(frames)], 44100);
    expect(blob.size).toBe(44 + frames * 2 * 2);
  });

  it("writes 16-bit samples, interleaved, rounded and clipped", async () => {
    const data = await view(wavOf([Float32Array.from([0, 0.25, -0.25, 1, -1, 2, -2]), Float32Array.from([1, 1, 1, 1, 1, 1, 1])], 48000));
    const sample = (frame: number, channel: number) => data.getInt16(44 + (frame * 2 + channel) * 2, true);
    expect([0, 1, 2, 3, 4, 5, 6].map((frame) => sample(frame, 0))).toEqual([0, 8192, -8192, 32767, -32767, 32767, -32767]);
    expect(sample(0, 1)).toBe(32767);
    expect(data.getUint32(24, true)).toBe(48000);
  });
});

/** A worker that does nothing until the test sends it a message, and counts what was done to it. */
function fakeWorker() {
  const worker = {
    onmessage: null as WorkerLike["onmessage"],
    onerror: null as WorkerLike["onerror"],
    posted: [] as VocalRequest[],
    transferred: [] as Transferable[][],
    terminated: 0,
    postMessage(message: VocalRequest, transfer: Transferable[]) {
      worker.posted.push(message);
      worker.transferred.push(transfer);
    },
    terminate() {
      worker.terminated += 1;
    },
    send(message: VocalMessage) {
      worker.onmessage?.({ data: message } as MessageEvent<VocalMessage>);
    },
  };
  return worker;
}

const handlers = (): Handlers & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    onDownload: (loaded, total) => calls.push(`download ${loaded}/${total}`),
    onStage: (stage) => calls.push(`stage ${stage}`),
    onProgress: (fraction) => calls.push(`progress ${fraction}`),
  };
};

describe("startRemoval", () => {
  const song = () => [new Float32Array(1000), new Float32Array(1000)];

  it("starts the worker at the address it is given, and not before it is called", () => {
    const worker = fakeWorker();
    const make = vi.fn(() => worker as unknown as WorkerLike);
    expect(make).not.toHaveBeenCalled();
    startRemoval("/js/vocal-worker.abc.js", song(), handlers(), make);
    expect(make).toHaveBeenCalledWith("/js/vocal-worker.abc.js");
    expect(worker.posted).toHaveLength(1);
    expect(worker.transferred[0]).toHaveLength(2);
  });

  it("reports the download, the stages and the progress, then resolves with the channels and ends the worker", async () => {
    const worker = fakeWorker();
    const h = handlers();
    const removal = startRemoval("/w.js", song(), h, () => worker as unknown as WorkerLike);
    worker.send({ type: "download", loaded: 5, total: 10 });
    worker.send({ type: "stage", stage: "session" });
    worker.send({ type: "stage", stage: "separating" });
    worker.send({ type: "progress", fraction: 0.5 });
    const channels = [new Float32Array(3), new Float32Array(3)];
    worker.send({ type: "done", channels });
    await expect(removal.result).resolves.toEqual({ channels });
    expect(h.calls).toEqual(["download 5/10", "stage session", "stage separating", "progress 0.5"]);
    expect(worker.terminated).toBe(1);
  });

  it("rejects with a VocalError of the worker's name, and ends the worker", async () => {
    const worker = fakeWorker();
    const removal = startRemoval("/w.js", song(), handlers(), () => worker as unknown as WorkerLike);
    worker.send({ type: "error", code: "software-adapter", detail: "software-adapter" });
    await expect(removal.result).rejects.toMatchObject({ name: "VocalError", code: "software-adapter", message: "software adapter message" });
    expect(worker.terminated).toBe(1);
  });

  it("rejects when the worker itself fails to load or crashes", async () => {
    const worker = fakeWorker();
    const removal = startRemoval("/w.js", song(), handlers(), () => worker as unknown as WorkerLike);
    worker.onerror?.({ message: "Array buffer allocation failed" } as ErrorEvent);
    await expect(removal.result).rejects.toMatchObject({ code: "out-of-memory", message: "memory message" });
    expect(worker.terminated).toBe(1);
  });

  it("cancels by terminating the worker, resolves to nothing and ignores whatever the worker says afterwards", async () => {
    const worker = fakeWorker();
    const h = handlers();
    const removal = startRemoval("/w.js", song(), h, () => worker as unknown as WorkerLike);
    worker.send({ type: "progress", fraction: 0.25 });
    removal.cancel();
    expect(worker.terminated).toBe(1);
    await expect(removal.result).resolves.toBeUndefined();
    expect(worker.onmessage).toBeNull();
    worker.send({ type: "done", channels: [new Float32Array(3)] });
    expect(h.calls).toEqual(["progress 0.25"]);
  });

  it("cancels once: a second cancel, or one after the end, does nothing", async () => {
    const worker = fakeWorker();
    const removal = startRemoval("/w.js", song(), handlers(), () => worker as unknown as WorkerLike);
    removal.cancel();
    removal.cancel();
    expect(worker.terminated).toBe(1);

    const finished = fakeWorker();
    const done = startRemoval("/w.js", song(), handlers(), () => finished as unknown as WorkerLike);
    finished.send({ type: "done", channels: [new Float32Array(1)] });
    done.cancel();
    expect(finished.terminated).toBe(1);
    await expect(done.result).resolves.toEqual({ channels: [new Float32Array(1)] });
  });

  it("rejects and ends the worker when the song cannot be handed over", async () => {
    const worker = fakeWorker();
    worker.postMessage = () => {
      throw new RangeError("Array buffer allocation failed");
    };
    const removal = startRemoval("/w.js", song(), handlers(), () => worker as unknown as WorkerLike);
    await expect(removal.result).rejects.toMatchObject({ code: "out-of-memory" });
    expect(worker.terminated).toBe(1);
  });
});
