import { parse, resolveSettings } from "@singing-practice/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAddressWriter, pendingChange, statusKey } from "../assets/js/run";

const exercise = (() => {
  const result = parse("{title: T}\n{param: scale = major | minor}\n1 3 5\n");
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
})();

const settings = (panel: Record<string, string> = {}) => resolveSettings(exercise, { panel });

describe("pendingChange", () => {
  it("is false with no run, and while the panel says what the run has", () => {
    expect(pendingChange(undefined, settings({ tempo: "120" }))).toBe(false);
    expect(pendingChange(settings(), settings())).toBe(false);
  });

  it("is true once any setting differs from the one the run started with", () => {
    const running = settings();
    const changes: Record<string, string>[] = [{ tempo: "120" }, { start: "C3", end: "D4" }, { step: "+2" }, { direction: "down" }, { cue: "off" }, { "count-in": "off" }, { scale: "minor" }];
    for (const change of changes) {
      expect(pendingChange(running, settings(change)), JSON.stringify(change)).toBe(true);
    }
  });

  it("clears when the change is undone", () => {
    const running = settings();
    expect(pendingChange(running, settings({ tempo: "120" }))).toBe(true);
    expect(pendingChange(running, settings({ tempo: "100" }))).toBe(false);
  });
});

describe("statusKey", () => {
  it("shows nothing while idle, the load, then Playing", () => {
    expect(statusKey("idle", false)).toBeUndefined();
    expect(statusKey("idle", true)).toBeUndefined();
    expect(statusKey("loading", false)).toBe("loading");
    expect(statusKey("playing", false)).toBe("playing");
  });

  it("says a change is waiting once the run is playing", () => {
    expect(statusKey("playing", true)).toBe("pendingChange");
    expect(statusKey("loading", true)).toBe("loading");
  });
});

describe("createAddressWriter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes once, with the last value, after the changes stop", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    for (let tempo = 100; tempo < 160; tempo += 5) {
      address.schedule(`tempo=${tempo}`);
      vi.advanceTimersByTime(33);
    }
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("tempo=155");
  });

  it("keeps a held key under the limit: 10 seconds of repeats at 30 a second are a handful of writes at most", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    for (let i = 0; i < 300; i++) {
      address.schedule(`start=${i}`);
      vi.advanceTimersByTime(33);
    }
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenLastCalledWith("start=299");
  });

  it("writes each change that is followed by a pause", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    address.schedule("a=1");
    vi.advanceTimersByTime(300);
    address.schedule("a=2");
    vi.advanceTimersByTime(300);
    expect(write.mock.calls).toEqual([["a=1"], ["a=2"]]);
  });

  it("flush writes a waiting value now, once, and does nothing when none waits", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    address.flush();
    expect(write).not.toHaveBeenCalled();
    address.schedule("a=1");
    address.flush();
    expect(write).toHaveBeenCalledWith("a=1");
    vi.advanceTimersByTime(1000);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("survives a write that throws and writes the next change", () => {
    const write = vi.fn().mockImplementationOnce(() => {
      throw new Error("SecurityError");
    });
    const address = createAddressWriter(write, 250);
    address.schedule("a=1");
    vi.advanceTimersByTime(250);
    address.schedule("a=2");
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith("a=2");
  });
});
