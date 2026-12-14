import { describe, expect, it, vi } from "vitest";
import { MAX_TRANSPOSE, ShiftCancelled, createShifter, isTranspose, transposeText } from "../assets/js/transpose";
import type { Engine } from "../assets/js/transpose";

const buffer = (name: string): AudioBuffer => ({ name }) as unknown as AudioBuffer;

/** An engine whose renders end when the test says so, and that remembers what it was asked. */
function fakeEngine() {
  const calls: { source: AudioBuffer; semitones: number; signal: AbortSignal; progress: (fraction: number) => void; finish: (result?: AudioBuffer) => void; fail: (error: Error) => void }[] = [];
  const engine: Engine = {
    shift: (source, semitones, progress, signal) =>
      new Promise<AudioBuffer>((resolve, reject) => {
        calls.push({ source, semitones, signal, progress, finish: (result) => resolve(result ?? buffer(`${semitones}`)), fail: reject });
      }),
  };
  return { engine, calls };
}

const quiet = async (promise: Promise<unknown>): Promise<unknown> => promise.then(
  (value) => value,
  (error: unknown) => error,
);

describe("a key shift", () => {
  it("is a whole number of semitones within the range, 0 included", () => {
    for (const value of [0, 1, -1, 2, -2, MAX_TRANSPOSE, -MAX_TRANSPOSE]) expect(isTranspose(value), String(value)).toBe(true);
    for (const value of [0.5, MAX_TRANSPOSE + 1, -MAX_TRANSPOSE - 1, Number.NaN, Number.POSITIVE_INFINITY, "2", null, undefined]) expect(isTranspose(value), String(value)).toBe(false);
  });

  it("is written with its sign, and a real minus", () => {
    expect(transposeText(2)).toBe("+2");
    expect(transposeText(-2)).toBe("\u22122");
    expect(transposeText(0)).toBe("0");
  });
});

describe("the shifter", () => {
  it("gives the track itself for a shift of 0 and does not load the engine", async () => {
    const load = vi.fn();
    const shifter = createShifter(load);
    const source = buffer("song");
    expect(await shifter.request(source, 0).result).toBe(source);
    expect(load).not.toHaveBeenCalled();
  });

  it("loads the engine on the first shift and only once, however many it renders", async () => {
    const { engine, calls } = fakeEngine();
    const load = vi.fn(() => Promise.resolve(engine));
    const shifter = createShifter(load);
    const source = buffer("song");
    expect(load).not.toHaveBeenCalled();
    const first = shifter.request(source, 2).result;
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.finish();
    await first;
    const second = shifter.request(source, -2).result;
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    calls[1]?.finish();
    await second;
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("renders once for a track and a value and shares the copy", async () => {
    const { engine, calls } = fakeEngine();
    const shifter = createShifter(() => Promise.resolve(engine));
    const source = buffer("song");
    const copy = buffer("copy");
    const one = shifter.request(source, 2);
    const two = shifter.request(source, 2);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.finish(copy);
    expect(await one.result).toBe(copy);
    expect(await two.result).toBe(copy);
    expect(shifter.held(source, 2)).toBe(copy);
    expect(await shifter.request(source, 2).result).toBe(copy);
    expect(calls).toHaveLength(1);
  });

  it("keeps one copy: a new value drops the old copy and cancels a render under way", async () => {
    const { engine, calls } = fakeEngine();
    const shifter = createShifter(() => Promise.resolve(engine));
    const source = buffer("song");
    const up = shifter.request(source, 2);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.finish();
    await up.result;
    expect(shifter.held(source, 2)).toBeDefined();

    const down = shifter.request(source, -2);
    expect(shifter.held(source, 2)).toBeUndefined();
    const again = shifter.request(source, 3);
    expect(await quiet(down.result)).toBeInstanceOf(ShiftCancelled);
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1]?.signal.aborted).toBe(true);
    expect(calls[2]?.signal.aborted).toBe(false);
    calls[2]?.finish();
    await again.result;
    expect(shifter.held(source, 3)).toBeDefined();
    expect(shifter.held(source, -2)).toBeUndefined();
  });

  it("does not share a copy between tracks", async () => {
    const { engine, calls } = fakeEngine();
    const shifter = createShifter(() => Promise.resolve(engine));
    const a = buffer("a");
    const b = buffer("b");
    const first = shifter.request(a, 2);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.finish();
    await first.result;
    const second = shifter.request(b, 2);
    expect(shifter.held(a, 2)).toBeUndefined();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.source).toBe(b);
    calls[1]?.finish();
    await second.result;
  });

  it("reports progress to everyone waiting on a render, and a late one starts from where it is", async () => {
    const { engine, calls } = fakeEngine();
    const shifter = createShifter(() => Promise.resolve(engine));
    const source = buffer("song");
    const seen: number[] = [];
    const late: number[] = [];
    const first = shifter.request(source, 2, (fraction) => seen.push(fraction));
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    calls[0]?.progress(0.25);
    const second = shifter.request(source, 2, (fraction) => late.push(fraction));
    calls[0]?.progress(0.5);
    calls[0]?.progress(1);
    calls[0]?.finish();
    await Promise.all([first.result, second.result]);
    expect(seen).toEqual([0, 0.25, 0.5, 1]);
    expect(late).toEqual([0.25, 0.5, 1]);
  });

  describe("cancelling", () => {
    it("stops the render, rejects with ShiftCancelled and holds nothing", async () => {
      const { engine, calls } = fakeEngine();
      const shifter = createShifter(() => Promise.resolve(engine));
      const source = buffer("song");
      const render = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      render.cancel();
      expect(await quiet(render.result)).toBeInstanceOf(ShiftCancelled);
      expect(calls[0]?.signal.aborted).toBe(true);
      calls[0]?.finish();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(shifter.held(source, 2)).toBeUndefined();
    });

    it("works while the engine is still loading", async () => {
      let ready!: (engine: Engine) => void;
      const shifter = createShifter(() => new Promise<Engine>((resolve) => (ready = resolve)));
      const render = shifter.request(buffer("song"), 2);
      render.cancel();
      expect(await quiet(render.result)).toBeInstanceOf(ShiftCancelled);
      const { engine, calls } = fakeEngine();
      ready(engine);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls.every((call) => call.signal.aborted)).toBe(true);
    });

    it("leaves the shifter ready for the same shift again", async () => {
      const { engine, calls } = fakeEngine();
      const shifter = createShifter(() => Promise.resolve(engine));
      const source = buffer("song");
      const render = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      render.cancel();
      await quiet(render.result);
      const again = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      calls[1]?.finish();
      expect(await again.result).toBeDefined();
    });

    it("does nothing to a render that has finished", async () => {
      const { engine, calls } = fakeEngine();
      const shifter = createShifter(() => Promise.resolve(engine));
      const source = buffer("song");
      const copy = buffer("copy");
      const render = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      calls[0]?.finish(copy);
      await render.result;
      render.cancel();
      expect(shifter.held(source, 2)).toBe(copy);
      expect(await render.result).toBe(copy);
    });

    it("drops the copy and cancels the render with `drop`", async () => {
      const { engine, calls } = fakeEngine();
      const shifter = createShifter(() => Promise.resolve(engine));
      const source = buffer("song");
      const done = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      calls[0]?.finish();
      await done.result;
      shifter.drop();
      expect(shifter.held(source, 2)).toBeUndefined();
      const under = shifter.request(source, -1);
      await vi.waitFor(() => expect(calls).toHaveLength(2));
      shifter.drop();
      expect(await quiet(under.result)).toBeInstanceOf(ShiftCancelled);
    });
  });

  describe("failing", () => {
    it("rejects with the engine's error and holds nothing", async () => {
      const { engine, calls } = fakeEngine();
      const shifter = createShifter(() => Promise.resolve(engine));
      const source = buffer("song");
      const render = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      calls[0]?.fail(new Error("no worklet"));
      expect(await quiet(render.result)).toMatchObject({ message: "no worklet" });
      expect(shifter.held(source, 2)).toBeUndefined();
    });

    it("asks for the engine again after one that did not load", async () => {
      const { engine, calls } = fakeEngine();
      const load = vi.fn<() => Promise<Engine>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(engine);
      const shifter = createShifter(load);
      const source = buffer("song");
      expect(await quiet(shifter.request(source, 2).result)).toMatchObject({ message: "offline" });
      const again = shifter.request(source, 2);
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      calls[0]?.finish();
      await again.result;
      expect(load).toHaveBeenCalledTimes(2);
    });
  });
});
