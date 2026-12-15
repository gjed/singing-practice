import { describe, expect, it, vi } from "vitest";
import {
  COPY_TYPE,
  OPUS_BITRATE,
  type Codec,
  type EncoderLike,
  browserCodec,
  encodeCopy,
  lagOf,
  lagsOf,
  linesUp,
  oggCrc,
  oggOpus,
  opusHead,
  packetSamples,
  supportedConfig,
} from "../assets/js/encode";

const RATE = 44100;

/** A repeatable noise: the sort of signal a correlation can tell the place of. */
function noise(length: number, seed = 7): Float32Array {
  const out = new Float32Array(length);
  let state = seed;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = (state / 4294967296) * 2 - 1;
  }
  return out;
}

/** `channel` later by `by` samples (earlier when negative), with the same length. */
const delayed = (channel: Float32Array, by: number): Float32Array => {
  const out = new Float32Array(channel.length);
  for (let i = 0; i < out.length; i++) out[i] = channel[i - by] ?? 0;
  return out;
};

const source = (length = 40000): Float32Array[] => [noise(length, 1), noise(length, 2)];

// ── The support check ─────────────────────────────────────────────────────────

/** A packet of 20 ms of CELT at 48 kHz: its table of contents says so. */
const packet = (tag = 0): Uint8Array => Uint8Array.from([252, tag & 0xff, 0]);

describe("the support check", () => {
  const encoderWith = (isConfigSupported: NonNullable<Codec["encoder"]>["isConfigSupported"]): Codec => ({
    encoder: { isConfigSupported, create: () => ({}) as EncoderLike },
    audioData: () => ({}),
    canPlay: () => true,
  });

  it("gives the config of the copy when the browser supports it: Opus at the rate of the model", async () => {
    const asked = vi.fn(async () => ({ supported: true }));
    await expect(supportedConfig(encoderWith(asked))).resolves.toEqual({ codec: "opus", sampleRate: RATE, numberOfChannels: 2, bitrate: OPUS_BITRATE });
    expect(asked).toHaveBeenCalledWith({ codec: "opus", sampleRate: RATE, numberOfChannels: 2, bitrate: OPUS_BITRATE });
  });

  it("gives nothing when the browser says it does not support it", async () => {
    await expect(supportedConfig(encoderWith(async () => ({ supported: false })))).resolves.toBeUndefined();
    await expect(supportedConfig(encoderWith(async () => ({})))).resolves.toBeUndefined();
  });

  it("gives nothing when isConfigSupported rejects or throws", async () => {
    await expect(supportedConfig(encoderWith(async () => Promise.reject(new Error("no"))))).resolves.toBeUndefined();
    await expect(
      supportedConfig(
        encoderWith(() => {
          throw new TypeError("not a function");
        }),
      ),
    ).resolves.toBeUndefined();
  });

  it("gives nothing when isConfigSupported is missing", async () => {
    const codec: Codec = { encoder: { create: () => ({}) as EncoderLike } as never, audioData: () => ({}), canPlay: () => true };
    await expect(supportedConfig(codec)).resolves.toBeUndefined();
  });

  it("gives nothing when the browser has no AudioEncoder at all", async () => {
    expect(browserCodec().encoder).toBeUndefined();
    await expect(supportedConfig(browserCodec())).resolves.toBeUndefined();
    await expect(supportedConfig({})).resolves.toBeUndefined();
  });

  it("gives nothing when the browser could not play what it encodes", async () => {
    const asked = vi.fn(async () => ({ supported: true }));
    const { canPlay: _kept, ...noPlay } = encoderWith(asked);
    await expect(supportedConfig({ ...noPlay, canPlay: (type: string) => type !== COPY_TYPE })).resolves.toBeUndefined();
    await expect(supportedConfig(noPlay)).resolves.toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
  });
});

// ── The muxer ─────────────────────────────────────────────────────────────────

interface ParsedPage {
  type: number;
  granule: number;
  serial: number;
  sequence: number;
  segments: number[];
  packets: Uint8Array[];
  crcOk: boolean;
}

/** The pages of an Ogg stream, read the way RFC 3533 lays them out. */
function pagesOf(bytes: Uint8Array): ParsedPage[] {
  const pages: ParsedPage[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at < bytes.length) {
    expect(String.fromCharCode(...bytes.subarray(at, at + 4))).toBe("OggS");
    expect(bytes[at + 4]).toBe(0);
    const count = bytes[at + 26] as number;
    const segments = Array.from(bytes.subarray(at + 27, at + 27 + count));
    const size = segments.reduce((sum, length) => sum + length, 0);
    const end = at + 27 + count + size;
    const whole = bytes.slice(at, end);
    new DataView(whole.buffer).setUint32(22, 0, true);
    const packets: Uint8Array[] = [];
    let from = at + 27 + count;
    let length = 0;
    for (const segment of segments) {
      length += segment;
      if (segment < 255) {
        packets.push(bytes.slice(from, from + length));
        from += length;
        length = 0;
      }
    }
    pages.push({
      type: bytes[at + 5] as number,
      granule: Number(view.getBigInt64(at + 6, true)),
      serial: view.getUint32(at + 14, true),
      sequence: view.getUint32(at + 18, true),
      segments,
      packets,
      crcOk: oggCrc(whole) === view.getUint32(at + 22, true),
    });
    at = end;
  }
  return pages;
}

const join = (parts: Uint8Array[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => [...part]));
const text = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

describe("the Ogg muxer", () => {
  // 200 packets of 20 ms: 192,000 samples at 48 kHz, which holds 3.9 s of a 44.1 kHz source and a pre-skip.
  const packets = Array.from({ length: 200 }, (_, i) => packet(i));
  const format = { channels: 2, inputRate: RATE, preSkip: 312, frames: 3.9 * RATE };

  it("checks Ogg's CRC the way the format does", () => {
    // The check value of the CRC-32 with the polynomial 0x04c11db7, no reflection and no inversion, on "123456789".
    expect(oggCrc(Uint8Array.from([..."123456789"].map((c) => c.charCodeAt(0))))).toBe(0x89a1897f);
  });

  it("starts with the OpusHead, alone on a page that begins the stream, then the OpusTags", () => {
    const pages = pagesOf(join(oggOpus(packets, format) ?? []));
    const [head, tags] = pages;
    expect(head).toMatchObject({ type: 0x02, granule: 0, sequence: 0 });
    expect(head?.packets).toHaveLength(1);
    const body = head?.packets[0] as Uint8Array;
    expect(text(body.subarray(0, 8))).toBe("OpusHead");
    expect(Array.from(body.subarray(8, 10))).toEqual([1, 2]);
    expect(new DataView(body.buffer, body.byteOffset).getUint16(10, true)).toBe(312);
    expect(new DataView(body.buffer, body.byteOffset).getUint32(12, true)).toBe(RATE);
    expect(Array.from(body.subarray(16))).toEqual([0, 0, 0]);
    expect(tags).toMatchObject({ type: 0, granule: 0, sequence: 1 });
    expect(text((tags?.packets[0] as Uint8Array).subarray(0, 8))).toBe("OpusTags");
  });

  it("writes the same header as opusHead", () => {
    const pages = pagesOf(join(oggOpus(packets, format) ?? []));
    expect(pages[0]?.packets[0]).toEqual(opusHead(format));
  });

  it("has valid pages: one stream, numbered in order, each with a right checksum and at most 255 segments", () => {
    const pages = pagesOf(join(oggOpus(packets, format) ?? []));
    expect(pages.length).toBeGreaterThan(3);
    expect(new Set(pages.map((p) => p.serial)).size).toBe(1);
    expect(pages.map((p) => p.sequence)).toEqual(pages.map((_, i) => i));
    expect(pages.every((p) => p.crcOk)).toBe(true);
    expect(pages.every((p) => p.segments.length <= 255)).toBe(true);
    expect(pages.slice(0, -1).every((p) => (p.type & 0x04) === 0)).toBe(true);
    expect(pages.at(-1)?.type).toBe(0x04);
  });

  it("keeps the packets up to the one that holds the end of the source, whole and in order, in pages of at most about a second", () => {
    const pages = pagesOf(join(oggOpus(packets, format) ?? []));
    const audio = pages.slice(2);
    // 3.9 s and a pre-skip of 312 samples is 187,512 samples at 48 kHz: 196 packets of 960. The other four are padding and are not written.
    expect(audio.flatMap((p) => p.packets)).toEqual(packets.slice(0, 196));
    expect(audio.every((p) => p.packets.length <= 50)).toBe(true);
  });

  it("cuts the end inside the packets of the last page, however many are left on it", () => {
    // 3 s is 144,000 samples and 151 packets with the pre-skip: three pages of 50 and one packet on the last, whose granule is below its end.
    const pages = pagesOf(join(oggOpus(packets, { ...format, frames: 3 * RATE }) ?? [])).slice(2);
    expect(pages.map((p) => p.packets.length)).toEqual([50, 50, 50, 1]);
    expect(pages.at(-1)).toMatchObject({ type: 0x04, granule: 144312 });
    expect(pages.at(-2)?.granule).toBe(144000);
    // and two packets: 144,000 samples and a pre-skip of 1,000 is 151 packets as well, 144,960 samples hold it; 1,500 needs a 152nd.
    const two = pagesOf(join(oggOpus(packets, { ...format, frames: 3 * RATE, preSkip: 1500 }) ?? [])).slice(2);
    expect(two.map((p) => p.packets.length)).toEqual([50, 50, 50, 2]);
    expect(two.at(-1)?.granule).toBe(145500);
    expect(two.at(-2)?.granule).toBe(144000);
  });

  it("counts the granule of each page in samples at 48 kHz from the start, and cuts the last to the source", () => {
    const pages = pagesOf(join(oggOpus(packets, format) ?? []));
    const audio = pages.slice(2);
    // 50 packets of 960 samples a page, so 48,000 a page: the pre-skip is inside the count, not added to it.
    expect(audio.slice(0, -1).map((p) => p.granule)).toEqual([48000, 96000, 144000]);
    // 3.9 s at 44.1 kHz is 3.9 s at 48 kHz, and the decoder drops the pre-skip from the front of the stream: the last granule is both.
    expect(audio.at(-1)?.granule).toBe(312 + 3.9 * 48000);
  });

  it("lets the end of the audio move to correct a decoder, without moving anything else", () => {
    const longer = pagesOf(join(oggOpus(packets, { ...format, adjust: 5 }) ?? []));
    const shorter = pagesOf(join(oggOpus(packets, { ...format, adjust: -5 }) ?? []));
    expect(longer.at(-1)?.granule).toBe(312 + 3.9 * 48000 + 5);
    expect(shorter.at(-1)?.granule).toBe(312 + 3.9 * 48000 - 5);
    expect(longer.slice(0, -1).map((p) => p.granule)).toEqual(shorter.slice(0, -1).map((p) => p.granule));
  });

  it("carries the pre-skip it is given", () => {
    const pages = pagesOf(join(oggOpus(packets, { ...format, preSkip: 347 }) ?? []));
    expect(new DataView((pages[0]?.packets[0] as Uint8Array).buffer).getUint16(10, true)).toBe(347);
    expect(pages.at(-1)?.granule).toBe(347 + 3.9 * 48000);
  });

  it("laces a packet of 255 bytes with a segment of 0 after it, and one of 600 as 255, 255, 90", () => {
    const big = [new Uint8Array(255).fill(252), new Uint8Array(600).fill(252), packet(1)];
    const pages = pagesOf(join(oggOpus(big, { ...format, frames: 2000 }) ?? []));
    expect(pages[2]?.segments).toEqual([255, 0, 255, 255, 90, 3]);
    expect(pages[2]?.packets.map((p) => p.length)).toEqual([255, 600, 3]);
  });

  it("starts a new page before a page would hold more than 255 segments", () => {
    const heavy = Array.from({ length: 60 }, () => new Uint8Array(1275).fill(252));
    const pages = pagesOf(join(oggOpus(heavy, { ...format, frames: 52000 }) ?? [])).slice(2);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((p) => p.segments.length <= 255)).toBe(true);
    expect(pages.flatMap((p) => p.packets)).toHaveLength(60);
  });

  it("gives nothing for no packets, or packets that do not hold the source and the pre-skip", () => {
    expect(oggOpus([], format)).toBeUndefined();
    // 195 packets are the 3.9 s of the source and not the pre-skip after it; 196 are both.
    expect(oggOpus(packets.slice(0, 195), format)).toBeUndefined();
    expect(oggOpus(packets.slice(0, 196), format)).toBeDefined();
  });

  it("reads the length of a packet from its table of contents", () => {
    expect(packetSamples(Uint8Array.from([252]))).toBe(960); // CELT, 20 ms, one frame
    expect(packetSamples(Uint8Array.from([0b11100000]))).toBe(120); // CELT FB, 2.5 ms
    expect(packetSamples(Uint8Array.from([0b01111001]))).toBe(1920); // hybrid FB, 20 ms, two frames
    expect(packetSamples(Uint8Array.from([0b00001011, 3]))).toBe(2880); // SILK NB, 20 ms, three frames (code 3 says how many)
    expect(packetSamples(Uint8Array.from([0b00100000]))).toBe(480); // SILK MB, 10 ms
    expect(packetSamples(new Uint8Array(0))).toBe(0);
  });
});

// ── The alignment check ───────────────────────────────────────────────────────

describe("the alignment check", () => {
  const original = source();

  it("measures no lag in an exact copy", () => {
    expect(lagOf(original, original)).toBe(0);
    expect(linesUp(original, original)).toBe(true);
  });

  it("measures a lag in samples, late as positive and early as negative", () => {
    for (const by of [1, 5, 24, 32, 63, 252, 1000, 2000]) {
      expect(lagOf(original, original.map((c) => delayed(c, by)))).toBe(by);
      expect(lagOf(original, original.map((c) => delayed(c, -by)))).toBe(-by);
    }
  });

  it("measures it in a copy that is not exact, as an encoder's is", () => {
    const worn = original.map((c, k) => {
      const grit = noise(c.length, 99 + k);
      return c.map((v, i) => v * 0.9 + (grit[i] as number) * 0.05);
    });
    expect(lagOf(original, worn)).toBe(0);
    expect(lagOf(original, worn.map((c) => delayed(c, 32)))).toBe(32);
  });

  it("accepts an exact copy", () => {
    expect(linesUp(original, original.map((c) => c.slice()))).toBe(true);
  });

  it("refuses a shifted copy, by one sample too", () => {
    expect(linesUp(original, original.map((c) => delayed(c, 1)))).toBe(false);
    expect(linesUp(original, original.map((c) => delayed(c, -1)))).toBe(false);
    expect(linesUp(original, original.map((c) => delayed(c, 24)))).toBe(false);
  });

  it("refuses a shortened or a lengthened copy, by one sample too", () => {
    expect(linesUp(original, original.map((c) => c.slice(0, c.length - 1)))).toBe(false);
    expect(linesUp(original, original.map((c) => c.slice(0, c.length - 500)))).toBe(false);
    expect(linesUp(original, original.map((c) => Float32Array.from([...c, 0])))).toBe(false);
  });

  it("refuses a copy with another number of channels", () => {
    expect(linesUp(original, [original[0] as Float32Array])).toBe(false);
  });

  it("has nothing to measure in silence, and counts it as lined up when the length is", () => {
    const silent = [new Float32Array(40000), new Float32Array(40000)];
    expect(lagOf(silent, silent)).toBeUndefined();
    expect(linesUp(silent, silent)).toBe(true);
    expect(linesUp(silent, [new Float32Array(39999), new Float32Array(39999)])).toBe(false);
  });

  it("has nothing to measure in a copy that is shorter than a window", () => {
    expect(lagOf([new Float32Array(100)], [new Float32Array(100)])).toBeUndefined();
  });

  it("tells a copy that is late by a whole period of a note from one that is lined up, which a short search could not", () => {
    // A tone of exactly 200 samples a period under noise: the copy 200 samples late looks like the source at lag 0, and is the source at lag 200.
    const grit = noise(40000, 5);
    const tone = Float32Array.from({ length: 40000 }, (_, i) => Math.sin((2 * Math.PI * i) / 200) * 0.8 + (grit[i] as number) * 0.3);
    expect(lagOf([tone], [delayed(tone, 200)])).toBe(200);
    expect(lagOf([tone], [tone])).toBe(0);
    expect(linesUp([tone], [delayed(tone, 200)])).toBe(false);
  });

  it("refuses a copy whose windows do not agree on the lag, even where the median says 0", () => {
    // 3 of the 8 windows (the 2nd, 5th and 8th, which start where the search puts them) are 5 samples late: the median says 0, and 5 of 8 are not 3 in 4.
    const starts = [1, 4, 7].map((w) => 2048 + Math.floor((31808 * (w + 0.5)) / 8));
    const wrong = original.map((c) => c.map((v, i) => (starts.some((start) => i >= start && i < start + 4096) ? (c[i - 5] as number) : v)));
    expect(lagsOf(original, wrong).filter((lag) => lag === 5)).toHaveLength(3);
    expect(lagOf(original, wrong)).toBe(0);
    expect(linesUp(original, wrong)).toBe(false);
  });

  it("tries 0 first, so a tone that is its own copy at many lags is read as lined up", () => {
    const tone = [Float32Array.from({ length: 40000 }, (_, i) => Math.sin((2 * Math.PI * 441 * i) / RATE))];
    expect(lagOf(tone, tone)).toBe(0);
    expect(lagOf(tone, [delayed(tone[0] as Float32Array, 2)])).toBe(2);
  });
});

// ── The copy ──────────────────────────────────────────────────────────────────

/** Samples at 44.1 kHz a fake encoder is fed, and how its stream is read back. */
interface Fake {
  codec: Codec;
  created: number;
  closed: number;
  fed: number[];
  headers: Uint8Array[];
}

/**
 * An encoder and a decoder of Opus in Ogg that do nothing but count: it emits 20 ms packets for the samples fed (the first with an OpusHead
 * whose pre-skip is 312) and a decoder that reads the pre-skip and the last granule back from the stream and returns the source
 * delayed by what an encoder's own resampler delays it, less what the pre-skip takes off, as a browser's does. `delay` is that delay, in samples at 48 kHz.
 */
function fake(channels: Float32Array[], options: { delay?: number; extra?: number; failWith?: unknown; supported?: boolean } = {}): Fake {
  const state: Fake = { codec: {}, created: 0, closed: 0, fed: [], headers: [] };
  const { delay = 35, extra = 0, supported = true } = options;
  const wait = (): Promise<void> => Promise.resolve();
  state.codec = {
    encoder: {
      isConfigSupported: async () => ({ supported }),
      create(output, error) {
        state.created++;
        let queued = 0;
        const encoder: EncoderLike = {
          get encodeQueueSize() {
            return 0;
          },
          configure: () => undefined,
          encode(data) {
            queued += (data as { frames: number }).frames;
            state.fed.push((data as { frames: number }).frames);
            if (options.failWith !== undefined) error(options.failWith);
          },
          async flush() {
            await wait();
            const count = Math.ceil((queued * 48000) / RATE / 960);
            for (let i = 0; i < count; i++) {
              const bytes = packet(i);
              output({
                chunk: { byteLength: bytes.length, copyTo: (to) => to.set(bytes) },
                description: i === 0 ? Uint8Array.from([..."OpusHead"].map((c) => c.charCodeAt(0)).concat([1, 2, 312 & 0xff, 312 >> 8, 0x44, 0xac, 0, 0, 0, 0, 0])) : undefined,
              });
            }
          },
          close() {
            state.closed++;
          },
        };
        return encoder;
      },
    },
    audioData: (_c, start, frames) => ({ frames, start }),
    canPlay: () => true,
    async decode(blob) {
      const [head, , ...audio] = pagesOf(new Uint8Array(await blob.arrayBuffer()));
      const body = head?.packets[0] as Uint8Array;
      const preSkip = new DataView(body.buffer, body.byteOffset).getUint16(10, true);
      state.headers.push(body);
      const length = Math.round(((audio.at(-1)?.granule ?? 0) - preSkip) * (RATE / 48000)) + extra;
      // The content is `delay` late at 48 kHz, and the pre-skip takes off 312 of it, which a plain 312 of delay is the encoder's.
      const lag = Math.round((delay + 312 - preSkip) * (RATE / 48000));
      const decoded = channels.map((channel) => {
        const out = new Float32Array(length);
        for (let i = 0; i < length; i++) out[i] = channel[i - lag] ?? 0;
        return out;
      });
      return decoded;
    },
  };
  return state;
}

describe("encoding the copy", () => {
  // A whole number of 441-sample steps, which is a whole number of samples at 48 kHz too: a decoder has no rounding to do.
  const channels = source(RATE * 3 + 882);
  const preSkipOfHeader = (body: Uint8Array | undefined): number => new DataView((body as Uint8Array).buffer, (body as Uint8Array).byteOffset).getUint16(10, true);

  it("keeps the copy as Opus in Ogg when it lines up with the source", async () => {
    const run = fake(channels, { delay: 0 });
    const copy = await encodeCopy(channels, {}, run.codec);
    expect(copy?.type).toBe(COPY_TYPE);
    expect(copy?.blob.type).toBe(COPY_TYPE);
    expect(text(new Uint8Array(await copy?.blob.slice(0, 4).arrayBuffer()!))).toBe("OggS");
    expect(run.headers).toHaveLength(1);
    expect(preSkipOfHeader(run.headers[0])).toBe(312);
    expect(run.closed).toBe(1);
  });

  it("feeds the encoder a second at a time, and then a little silence for its look-ahead", async () => {
    const run = fake(channels, { delay: 0 });
    await encodeCopy(channels, {}, run.codec);
    expect(run.fed).toEqual([RATE, RATE, RATE, 882, 2048]);
  });

  it("reports how far the encoding is, and then that it is checking", async () => {
    const seen: string[] = [];
    await encodeCopy(channels, { onProgress: (f) => seen.push(`p${Math.round(f * 100)}`), onChecking: () => seen.push("check") }, fake(channels, { delay: 0 }).codec);
    expect(seen).toEqual(["p33", "p66", "p99", "p100", "check"]);
  });

  it("corrects the delay of an encoder's own resampler with the pre-skip, and keeps the copy only once it lines up", async () => {
    const run = fake(channels, { delay: 35 });
    const copy = await encodeCopy(channels, {}, run.codec);
    expect(copy).toBeDefined();
    // The first read is 32 samples late; the second, with a pre-skip of 312 + 35, is not.
    expect(run.headers.map(preSkipOfHeader)).toEqual([312, 347]);
  });

  it("corrects a decoder that gives back a sample more", async () => {
    const run = fake(channels, { delay: 0, extra: 1 });
    const copy = await encodeCopy(channels, {}, run.codec);
    expect(copy).toBeDefined();
    expect(run.headers).toHaveLength(2);
  });

  /** A decoder that gives back `decoded` whatever the stream says: an offset that no pre-skip corrects. */
  const stubborn = (decoded: Float32Array[]): { codec: Codec; decoded: ReturnType<typeof vi.fn> } => {
    const run = fake(channels, { delay: 0 });
    const decode = vi.fn(async () => decoded);
    return { codec: { ...run.codec, decode }, decoded: decode };
  };

  it("does not keep a copy that stays shifted, after the few corrections it makes", async () => {
    const { codec, decoded } = stubborn(channels.map((c) => delayed(c, 10)));
    await expect(encodeCopy(channels, {}, codec)).resolves.toBeUndefined();
    expect(decoded.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("does not keep a copy that comes back shorter than a correction can cover, and does not try", async () => {
    const { codec, decoded } = stubborn(channels.map((c) => c.slice(0, c.length - 400)));
    await expect(encodeCopy(channels, {}, codec)).resolves.toBeUndefined();
    expect(decoded).toHaveBeenCalledTimes(1);
  });

  it("does not keep a copy that is shifted by more than can be measured", async () => {
    const { codec, decoded } = stubborn(channels.map((c) => delayed(c, 5000)));
    await expect(encodeCopy(channels, {}, codec)).resolves.toBeUndefined();
    expect(decoded.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("falls back to the WAV where the config is unsupported, without starting an encoder", async () => {
    const run = fake(channels, { supported: false });
    await expect(encodeCopy(channels, {}, run.codec)).resolves.toBeUndefined();
    expect(run.created).toBe(0);
  });

  it("falls back where there is no AudioEncoder at all", async () => {
    await expect(encodeCopy(channels, {}, {})).resolves.toBeUndefined();
    await expect(encodeCopy(channels, {})).resolves.toBeUndefined();
  });

  it("falls back, and closes the encoder, when the encoder fails", async () => {
    const run = fake(channels, { failWith: new Error("encoder error") });
    await expect(encodeCopy(channels, {}, run.codec)).resolves.toBeUndefined();
    expect(run.closed).toBe(1);
  });

  it("falls back when the copy cannot be decoded again", async () => {
    const run = fake(channels, { delay: 0 });
    const codec = { ...run.codec, decode: async () => Promise.reject(new Error("EncodingError")) };
    await expect(encodeCopy(channels, {}, codec)).resolves.toBeUndefined();
  });

  it("encodes nothing for a track with no samples", async () => {
    const run = fake(channels);
    await expect(encodeCopy([new Float32Array(0), new Float32Array(0)], {}, run.codec)).resolves.toBeUndefined();
    expect(run.created).toBe(0);
  });

  it("stops when it is aborted, and closes the encoder", async () => {
    const run = fake(channels, { delay: 0 });
    const abort = new AbortController();
    const copy = await encodeCopy(channels, { signal: abort.signal, onProgress: () => abort.abort() }, run.codec);
    expect(copy).toBeUndefined();
    expect(run.closed).toBe(1);
    expect(run.headers).toHaveLength(0);
  });

  it("is not started at all when it is aborted already", async () => {
    const run = fake(channels, { delay: 0 });
    const abort = new AbortController();
    abort.abort();
    await expect(encodeCopy(channels, { signal: abort.signal }, run.codec)).resolves.toBeUndefined();
    expect(run.fed).toEqual([]);
  });
});
