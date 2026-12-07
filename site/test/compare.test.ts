import { describe, expect, it } from "vitest";
import { LEAD_IN, SWITCH_RAMP, compareTogether, sideForKey } from "../assets/js/compare";

type Call = [name: string, ...args: number[]];

class FakeParam {
  value: number;
  calls: Call[] = [];
  constructor(value: number) {
    this.value = value;
  }
  cancelScheduledValues(at: number): void {
    this.calls.push(["cancel", at]);
  }
  setValueAtTime(value: number, at: number): void {
    this.calls.push(["set", value, at]);
  }
  linearRampToValueAtTime(value: number, at: number): void {
    this.calls.push(["ramp", value, at]);
  }
}

class FakeNode {
  to: unknown;
  connect(to: unknown): void {
    this.to = to;
  }
  disconnect(): void {
    this.to = undefined;
  }
}

class FakeSource extends FakeNode {
  buffer: { duration: number } | undefined;
  started: { when: number; offset: number } | undefined;
  stopped = 0;
  onended: (() => void) | null = null;
  start(when: number, offset: number): void {
    this.started = { when, offset };
  }
  stop(): void {
    this.stopped++;
    this.onended?.();
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam(1);
}

class FakeContext {
  currentTime = 4;
  destination = new FakeNode();
  sources: FakeSource[] = [];
  gains: FakeGain[] = [];
  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
}

const buffer = (duration: number) => ({ duration }) as unknown as AudioBuffer;

function setup(first: "a" | "b" = "a") {
  const context = new FakeContext();
  const volume = new FakeNode();
  const comparison = compareTogether(
    context as unknown as AudioContext,
    { a: { buffer: buffer(60), shift: 0.045 }, b: { buffer: buffer(58), shift: 0.12 } },
    buffer(62),
    volume as unknown as AudioNode,
    first,
  );
  const [a, b, track] = context.sources as [FakeSource, FakeSource, FakeSource];
  const [gainA, gainB] = context.gains as [FakeGain, FakeGain];
  return { context, volume, comparison, a, b, track, gainA, gainB };
}

describe("starting a comparison", () => {
  it("starts both takes and the track at one time, a lead-in after the clock reading", () => {
    const { a, b, track } = setup();
    expect(a.started?.when).toBe(4 + LEAD_IN);
    expect(b.started?.when).toBe(4 + LEAD_IN);
    expect(track.started?.when).toBe(4 + LEAD_IN);
  });

  it("starts each take at its own shift into its audio and the track at its beginning", () => {
    const { a, b, track } = setup();
    expect(a.started?.offset).toBe(0.045);
    expect(b.started?.offset).toBe(0.12);
    expect(track.started?.offset).toBe(0);
  });

  it("never starts a take past its end", () => {
    const context = new FakeContext();
    compareTogether(context as unknown as AudioContext, { a: { buffer: buffer(0.05), shift: 0.2 }, b: { buffer: buffer(5), shift: 0 } }, buffer(5), new FakeNode() as unknown as AudioNode, "a");
    expect(context.sources[0]?.started?.offset).toBe(0.05);
  });

  it("plays the takes through a gain each and the track through the volume it was given", () => {
    const { a, b, track, gainA, gainB, volume, context } = setup();
    expect(a.to).toBe(gainA);
    expect(b.to).toBe(gainB);
    expect(gainA.to).toBe(context.destination);
    expect(gainB.to).toBe(context.destination);
    expect(track.to).toBe(volume);
  });

  it("makes only the first take audible", () => {
    expect(setup("a").gainA.gain.value).toBe(1);
    expect(setup("a").gainB.gain.value).toBe(0);
    const second = setup("b");
    expect(second.gainA.gain.value).toBe(0);
    expect(second.gainB.gain.value).toBe(1);
    expect(second.comparison.side()).toBe("b");
  });
});

describe("switching", () => {
  it("ramps the audible take down and the other up from now, over the ramp", () => {
    const { context, comparison, gainA, gainB } = setup();
    context.currentTime = 10.5;
    expect(comparison.switchTo("b")).toBe(true);
    expect(gainA.gain.calls).toEqual([["cancel", 10.5], ["set", 1, 10.5], ["ramp", 0, 10.5 + SWITCH_RAMP]]);
    expect(gainB.gain.calls).toEqual([["cancel", 10.5], ["set", 0, 10.5], ["ramp", 1, 10.5 + SWITCH_RAMP]]);
    expect(comparison.side()).toBe("b");
  });

  it("starts and stops no source, so nothing restarts and the position is the clock's", () => {
    const { context, comparison, a, b, track } = setup();
    context.currentTime = 7;
    const before = comparison.position();
    comparison.switchTo("b");
    comparison.switchTo("a");
    expect(comparison.position()).toBe(before);
    for (const source of [a, b, track]) {
      expect(source.stopped).toBe(0);
      expect(source.started).toEqual({ when: 4 + LEAD_IN, offset: source.started?.offset });
    }
  });

  it("starts from where a ramp still running has got to", () => {
    const { context, comparison, gainA, gainB } = setup();
    context.currentTime = 10;
    comparison.switchTo("b");
    gainA.gain.value = 0.4;
    gainB.gain.value = 0.6;
    context.currentTime = 10.004;
    comparison.switchTo("a");
    expect(gainA.gain.calls.slice(-3)).toEqual([["cancel", 10.004], ["set", 0.4, 10.004], ["ramp", 1, 10.004 + SWITCH_RAMP]]);
    expect(gainB.gain.calls.slice(-3)).toEqual([["cancel", 10.004], ["set", 0.6, 10.004], ["ramp", 0, 10.004 + SWITCH_RAMP]]);
  });

  it("ramps to the side already audible without changing it", () => {
    const { comparison, gainA } = setup();
    comparison.switchTo("a");
    expect(gainA.gain.calls.at(-1)).toEqual(["ramp", 1, 4 + SWITCH_RAMP]);
    expect(comparison.side()).toBe("a");
  });
});

describe("the position", () => {
  it("is zero until the lead-in is over, then the seconds into the track, never past its end", () => {
    const { context, comparison } = setup();
    expect(comparison.position()).toBe(0);
    context.currentTime = 4 + LEAD_IN + 12.5;
    expect(comparison.position()).toBeCloseTo(12.5, 6);
    context.currentTime = 500;
    expect(comparison.position()).toBe(62);
  });
});

describe("stopping", () => {
  it("stops both takes and the track, and settles done", async () => {
    const { comparison, a, b, track } = setup();
    comparison.stop();
    await comparison.done;
    expect([a.stopped, b.stopped, track.stopped]).toEqual([1, 1, 1]);
  });

  it("settles when everything has played to its end", async () => {
    const { comparison, a, b, track } = setup();
    let settled = false;
    void comparison.done.then(() => (settled = true));
    a.onended?.();
    b.onended?.();
    await Promise.resolve();
    expect(settled).toBe(false);
    track.onended?.();
    await comparison.done;
    expect(settled).toBe(true);
  });

  it("refuses a switch after it has ended and leaves the gains alone", () => {
    const { comparison, gainA, gainB } = setup();
    comparison.stop();
    expect(comparison.switchTo("b")).toBe(false);
    expect(gainA.gain.calls).toEqual([]);
    expect(gainB.gain.calls).toEqual([]);
    expect(comparison.side()).toBe("a");
  });
});

describe("the keys", () => {
  it("are A and B in either case", () => {
    expect(sideForKey({ key: "a" })).toBe("a");
    expect(sideForKey({ key: "A" })).toBe("a");
    expect(sideForKey({ key: "b" })).toBe("b");
    expect(sideForKey({ key: "B" })).toBe("b");
  });

  it("leave Space, Enter and every other key alone", () => {
    for (const key of [" ", "Enter", "c", "ArrowLeft", "Tab", "1", "Escape"]) expect(sideForKey({ key })).toBeUndefined();
  });

  it("leave a key pressed with Control, Command, Alt or Shift to the browser and the screen reader, and ignore a repeat", () => {
    expect(sideForKey({ key: "B", shiftKey: true })).toBeUndefined();
    expect(sideForKey({ key: "a", ctrlKey: true })).toBeUndefined();
    expect(sideForKey({ key: "a", metaKey: true })).toBeUndefined();
    expect(sideForKey({ key: "b", altKey: true })).toBeUndefined();
    expect(sideForKey({ key: "b", repeat: true })).toBeUndefined();
  });
});
