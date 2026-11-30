import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAddressWriter } from "../assets/js/run";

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
