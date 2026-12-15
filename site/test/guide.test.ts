import { describe, expect, it } from "vitest";
import { compareTogether } from "../assets/js/compare";
import { clampLevel, guideBuffer, guideGains, mixChannel, startBacking } from "../assets/js/guide";
import type { Guide } from "../assets/js/guide";
import { playTogether } from "../assets/js/recorder";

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
  buffer: unknown;
  started: number[] | undefined;
  onended: (() => void) | null = null;
  start(...args: number[]): void {
    this.started = args;
  }
  stop(): void {
    this.onended?.();
  }
}

class FakeGain extends FakeNode {
  gain = { value: 1 };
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

const buffer = (duration: number, channels: Float32Array[] = []) =>
  ({ duration, length: channels[0]?.length ?? 0, numberOfChannels: channels.length, sampleRate: 48000, getChannelData: (channel: number) => channels[channel] }) as unknown as AudioBuffer;

const setup = () => {
  const context = new FakeContext();
  const volume = new FakeNode();
  const copy = buffer(60);
  const source = buffer(61);
  return { context, volume, copy, source, as: context as unknown as AudioContext, to: volume as unknown as AudioNode };
};

describe("the gains of the guide", () => {
  it("is the copy alone at 0", () => {
    expect(guideGains(0)).toEqual({ source: 0, copy: 1 });
  });

  it("is the song alone at 1", () => {
    expect(guideGains(1)).toEqual({ source: 1, copy: 0 });
  });

  it("adds up to 1 in between", () => {
    for (const level of [0.05, 0.15, 0.3, 0.5, 0.7, 0.999]) {
      const { source, copy } = guideGains(level);
      expect(source).toBe(level);
      expect(source + copy).toBeCloseTo(1, 12);
    }
  });

  it("keeps a level outside 0 to 1 to 0 or 1, and a level that is not a number to 0", () => {
    expect(clampLevel(-0.5)).toBe(0);
    expect(clampLevel(1.5)).toBe(1);
    expect(clampLevel(Infinity)).toBe(0);
    expect(clampLevel(Number.NaN)).toBe(0);
    expect(guideGains(7)).toEqual({ source: 1, copy: 0 });
    expect(guideGains(-3)).toEqual({ source: 0, copy: 1 });
  });
});

describe("the mix of the guide", () => {
  const copy = Float32Array.from([0.5, -0.5, 0.25, 0]);
  const song = Float32Array.from([0.9, 0.1, -0.5, 0.75]);

  it("is the copy at 0 and the song at 1, sample for sample", () => {
    expect([...mixChannel(copy, song, 0)]).toEqual([...copy]);
    expect([...mixChannel(copy, song, 1)]).toEqual([...song]);
  });

  it("is g · song + (1 − g) · copy in between", () => {
    const mixed = mixChannel(copy, song, 0.3);
    copy.forEach((sample, i) => expect(mixed[i]).toBeCloseTo(0.3 * song[i]! + 0.7 * sample, 6));
  });

  it("is cut to the length of the copy, and silent where the song has ended or is missing", () => {
    expect(mixChannel(copy, Float32Array.from([1, 1, 1, 1, 1, 1]), 1).length).toBe(4);
    const short = mixChannel(copy, Float32Array.from([1, 1]), 0.5);
    expect([...short]).toEqual([0.75, 0.25, 0.125, 0]);
    expect([...mixChannel(copy, undefined, 0.5)]).toEqual([0.25, -0.25, 0.125, 0]);
  });

  it("makes a buffer of the shape of the copy, with a mono song in both channels", () => {
    const left = Float32Array.from([0.5, 0.5]);
    const right = Float32Array.from([-0.5, -0.5]);
    const mono = Float32Array.from([1, 1]);
    const guide: Guide = { source: buffer(1, [mono]), level: 0.5 };
    const mixed = guideBuffer(buffer(1, [left, right]), guide);
    expect(mixed.numberOfChannels).toBe(2);
    expect(mixed.length).toBe(2);
    expect(mixed.sampleRate).toBe(48000);
    expect([...mixed.getChannelData(0)]).toEqual([0.75, 0.75]);
    expect([...mixed.getChannelData(1)]).toEqual([0.25, 0.25]);
  });
});

describe("starting the backing", () => {
  it("is the one source, connected straight, started at when and 0, with no guide or one at 0", () => {
    for (const guide of [undefined, { source: buffer(61), level: 0 }, { source: buffer(61), level: -1 }]) {
      const { context, volume, copy, as, to } = setup();
      const started = startBacking(as, copy, guide, to, 4.1);
      expect(started).toHaveLength(1);
      expect(context.gains).toHaveLength(0);
      expect(started[0]).toBe(context.sources[0]);
      expect(context.sources[0]?.buffer).toBe(copy);
      expect(context.sources[0]?.to).toBe(volume);
      expect(context.sources[0]?.started).toEqual([4.1, 0]);
    }
  });

  it("starts the song through g and the copy through 1 − g at the same when and offset, the song cut where the copy ends", () => {
    const { context, volume, copy, source, as, to } = setup();
    const started = startBacking(as, copy, { source, level: 0.3 }, to, 4.1);
    expect(started).toHaveLength(2);
    const [copied, song] = context.sources as [FakeSource, FakeSource];
    const [copyGain, songGain] = context.gains as [FakeGain, FakeGain];
    expect(copied.buffer).toBe(copy);
    expect(song.buffer).toBe(source);
    expect(copied.to).toBe(copyGain);
    expect(song.to).toBe(songGain);
    expect(copyGain.to).toBe(volume);
    expect(songGain.to).toBe(volume);
    expect(copyGain.gain.value).toBeCloseTo(0.7, 12);
    expect(songGain.gain.value).toBe(0.3);
    expect(copied.started).toEqual([4.1, 0, 60]);
    expect(song.started).toEqual([4.1, 0, 60]);
  });

  it("clamps the level it is given", () => {
    const { context, copy, source, as, to } = setup();
    startBacking(as, copy, { source, level: 4 }, to, 4.1);
    expect(context.gains.map((gain) => gain.gain.value)).toEqual([0, 1]);
  });
});

describe("a take played over the guide", () => {
  const voice = buffer(30);

  it("plays as it did with no guide", () => {
    const { context, volume, copy, as, to } = setup();
    playTogether(as, voice, 0.05, copy, to);
    expect(context.sources).toHaveLength(2);
    expect(context.gains).toHaveLength(0);
    expect(context.sources[1]?.to).toBe(volume);
  });

  it("starts the song with the take and the copy, and ends when all have ended", async () => {
    const { context, copy, source, as, to } = setup();
    const playback = playTogether(as, voice, 0.05, copy, to, { source, level: 0.5 });
    expect(context.sources).toHaveLength(3);
    expect(context.sources.map((started) => started.started?.[0])).toEqual([4.1, 4.1, 4.1]);
    let done = false;
    void playback.done.then(() => (done = true));
    playback.stop();
    await Promise.resolve();
    expect(done).toBe(true);
  });

  it("gets none when there is no backing", () => {
    const { context, source, as } = setup();
    playTogether(as, voice, 0.05, undefined, new FakeNode() as unknown as AudioNode, { source, level: 0.5 });
    expect(context.sources).toHaveLength(1);
  });
});

describe("a comparison over the guide", () => {
  const takes = { a: { buffer: buffer(30), shift: 0.05 }, b: { buffer: buffer(30), shift: 0.05 } };

  it("starts the two takes and the copy as it did with no guide", () => {
    const { context, volume, copy, as, to } = setup();
    compareTogether(as, takes, copy, to, "a");
    expect(context.sources).toHaveLength(3);
    expect(context.sources[2]?.to).toBe(volume);
    expect(context.sources[2]?.started).toEqual([4.1, 0]);
  });

  it("adds the song at the level, from the same clock reading", () => {
    const { context, copy, source, as, to } = setup();
    compareTogether(as, takes, copy, to, "a", { source, level: 0.25 });
    expect(context.sources).toHaveLength(4);
    expect(context.sources.map((started) => started.started?.[0])).toEqual([4.1, 4.1, 4.1, 4.1]);
    expect(context.gains.slice(-2).map((gain) => gain.gain.value)).toEqual([0.75, 0.25]);
  });
});
