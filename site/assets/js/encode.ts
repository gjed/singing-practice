import { SAMPLE_RATE, decode44 } from "./vocal-removal";

/*
 * The karaoke copy kept small (docs/shell.md#the-karaoke-copy): the instrumental encoded to Opus by the browser's own WebCodecs
 * `AudioEncoder`, wrapped in an Ogg container by the muxer in this file, and checked by decoding it and comparing it with the samples it
 * came from. Nothing is added to the page: the encoder is the browser's, and the muxer is a page of code and a CRC. Where the browser
 * has no encoder for this (or one whose output does not line up with the source), `encodeCopy` returns nothing and the caller keeps the WAV.
 *
 * Opus in Ogg, because the Ogg container says exactly how many samples to drop at the start (the pre-skip of the header) and where the
 * audio ends (the granule position of the last page), so a decoder gives back the source's length and none of the codec's delay. AAC is not
 * encoded: it needs an MP4 container with an edit list to say the same, and Chromium and Firefox offer no AAC encoder anyway.
 */

/** The bitrate of the copy, in bits a second: 3.8 MB for four minutes, 7.7 MB for the longest copy that is made (`MAX_COPY_SECONDS`). */
export const OPUS_BITRATE = 128_000;

/** The type of the stored copy. */
export const COPY_TYPE = "audio/ogg;codecs=opus";

/** Opus is decoded at 48 kHz whatever the rate of the source; the granule positions and the pre-skip are counted at it. */
const OPUS_RATE = 48000;

/** The pre-skip of libopus at 48 kHz (its look-ahead), for an encoder that does not say. */
const DEFAULT_PRE_SKIP = 312;

/** A second of audio at a time goes to the encoder. */
const STEP = SAMPLE_RATE;

/** Silence after the audio, in samples at 44.1 kHz, which flushes the encoder's look-ahead (312 samples at 48 kHz): without it the last 7 ms of the source is missing from the stream. */
const TAIL = 2048;

/**
 * How far, in samples, a lag is looked for: 46 ms. A copy that is late by a whole period of its loudest note would read as lined up
 * if the search were shorter than that period (a bass at 175 Hz repeats every 252 samples), and a real offset is a millisecond or two.
 */
export const MAX_LAG = 2048;

/** The lag, in samples, a copy may have against its source and be kept: none. */
export const TOLERATED_LAG = 0;

/** How many samples more or fewer than the source a decoder may give back for the length to be corrected rather than refused. */
const MAX_LENGTH_FIX = 64;

/** How many times the offset of a copy is corrected and the copy decoded again before it is given up. */
const FITS = 3;

const WINDOW = 4096;
const WINDOWS = 8;

/** The encoder's output chunk, as far as the muxer reads it. */
export interface PacketLike {
  byteLength: number;
  copyTo(destination: Uint8Array): void;
}

/** The part of `AudioEncoder` the copy uses, so a test can stand one in. */
export interface EncoderLike {
  readonly encodeQueueSize: number;
  configure(config: EncoderConfig): void;
  encode(data: unknown): void;
  flush(): Promise<void>;
  close(): void;
  addEventListener?(type: "dequeue", listener: () => void, options?: { once: boolean }): void;
}

export interface EncoderConfig {
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
}

export interface EncoderOutput {
  chunk: PacketLike;
  description?: AllowSharedBufferSource | undefined;
}

/** What the browser offers for encoding, and for telling whether it can play the result. Every member can be missing. */
export interface Codec {
  /** The browser's `AudioEncoder`, if it has one. */
  encoder?: {
    isConfigSupported(config: EncoderConfig): Promise<{ supported?: boolean | undefined }>;
    create(output: (output: EncoderOutput) => void, error: (error: unknown) => void): EncoderLike;
  };
  /** One second of audio, as [channel][sample], wrapped for the encoder. */
  audioData?(channels: Float32Array[], start: number, frames: number, rate: number): unknown;
  /** Whether the page's player can play `type`. */
  canPlay?(type: string): boolean;
  /** `blob` decoded to 44.1 kHz stereo: what a plain `decodeAudioData` gives back, which is what the player and the recorder hear. */
  decode?(blob: Blob): Promise<Float32Array[]>;
}

/** The browser's own. Anything it lacks stays missing, and so does the whole encoder in a browser with no `AudioEncoder` or no secure context. */
export function browserCodec(): Codec {
  const Encoder = (globalThis as { AudioEncoder?: typeof AudioEncoder }).AudioEncoder;
  const Data = (globalThis as { AudioData?: typeof AudioData }).AudioData;
  return {
    ...(Encoder === undefined
      ? {}
      : {
          encoder: {
            isConfigSupported: (config) => Encoder.isConfigSupported(config),
            create: (output, error) => {
              const encoder = new Encoder({
                output: (chunk, metadata) => output({ chunk, description: metadata?.decoderConfig?.description }),
                error,
              });
              return encoder as unknown as EncoderLike;
            },
          },
        }),
    ...(Data === undefined
      ? {}
      : {
          audioData: (channels: Float32Array[], start: number, frames: number, rate: number) => {
            const planar = new Float32Array(frames * channels.length);
            channels.forEach((channel, i) => planar.set(channel.subarray(start, start + frames), i * frames));
            return new Data({ format: "f32-planar", sampleRate: rate, numberOfFrames: frames, numberOfChannels: channels.length, timestamp: Math.round((start / rate) * 1e6), data: planar });
          },
        }),
    canPlay: (type) => typeof document !== "undefined" && document.createElement("audio").canPlayType(type) !== "",
    decode: decode44,
  };
}

/** The config the copy is encoded with, or `undefined` when this browser cannot encode it or could not play the result (a rejected or missing `isConfigSupported` is "cannot"). */
export async function supportedConfig(codec: Codec, channels = 2): Promise<EncoderConfig | undefined> {
  if (!codec.encoder || !codec.audioData || !codec.canPlay || !codec.canPlay(COPY_TYPE)) return undefined;
  const config: EncoderConfig = { codec: "opus", sampleRate: SAMPLE_RATE, numberOfChannels: channels, bitrate: OPUS_BITRATE };
  try {
    const support = await codec.encoder.isConfigSupported(config);
    return support?.supported === true ? config : undefined;
  } catch {
    return undefined;
  }
}

// ── Ogg ───────────────────────────────────────────────────────────────────────

const CRC = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let bit = 0; bit < 8; bit++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    table[i] = r >>> 0;
  }
  return table;
})();

/** The Ogg checksum of `bytes`: CRC-32 with the polynomial 0x04c11db7, no reflection, no inversion. */
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) crc = ((crc << 8) ^ (CRC[((crc >>> 24) ^ byte) & 0xff] as number)) >>> 0;
  return crc;
}

/** How many samples at 48 kHz an Opus packet decodes to, from its table of contents (RFC 6716 §3.1); 0 for a packet that cannot be read. */
export function packetSamples(packet: Uint8Array): number {
  const toc = packet[0];
  if (toc === undefined) return 0;
  const config = toc >> 3;
  // Frame length in tenths of a millisecond: SILK 10/20/40/60 ms, hybrid 10/20 ms, CELT 2.5/5/10/20 ms.
  const tenths = config < 12 ? [100, 200, 400, 600][config % 4] : config < 16 ? [100, 200][config % 2] : [25, 50, 100, 200][config % 4];
  const code = toc & 3;
  const frames = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 0x3f : 2;
  return (((tenths as number) * OPUS_RATE) / 10000) * frames;
}

export interface OggFormat {
  channels: number;
  /** The rate of the source, which the header carries as information. */
  inputRate: number;
  /** Samples at 48 kHz the decoder drops from the start. */
  preSkip: number;
  /** Samples of the source: the decoder gives back this many (at 48 kHz, rounded) and no more. */
  frames: number;
  /** Samples at 48 kHz added to that, to correct a decoder that gives back a different length. */
  adjust?: number;
}

const bytesOf = (...parts: (string | number[])[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => (typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : part)));
const le = (value: number, size: number): number[] => Array.from({ length: size }, (_, i) => Math.floor(value / 2 ** (8 * i)) & 0xff);

/** The OpusHead packet (RFC 7845 §5.1) for a stream of `format`. */
export const opusHead = (format: OggFormat): Uint8Array => bytesOf("OpusHead", [1, format.channels], le(format.preSkip, 2), le(format.inputRate, 4), le(0, 2), [0]);

/** The OpusTags packet (RFC 7845 §5.2): a vendor string and no comments. */
export const opusTags = (): Uint8Array => bytesOf("OpusTags", le("singing-practice".length, 4), "singing-practice", le(0, 4));

/** One Ogg page: the header, the segment table the lacing of `packets` makes, and the packets themselves. */
function page(packets: readonly Uint8Array[], type: number, granule: number, serial: number, sequence: number): Uint8Array {
  const table = packets.flatMap((packet) => {
    const full = Math.floor(packet.length / 255);
    return [...Array<number>(full).fill(255), packet.length % 255];
  });
  const size = packets.reduce((sum, packet) => sum + packet.length, 0);
  const bytes = new Uint8Array(27 + table.length + size);
  bytes.set(bytesOf("OggS", [0, type], le(granule, 8), le(serial, 4), le(sequence, 4), le(0, 4), [table.length], table));
  let at = 27 + table.length;
  for (const packet of packets) {
    bytes.set(packet, at);
    at += packet.length;
  }
  new DataView(bytes.buffer).setUint32(22, oggCrc(bytes), true);
  return bytes;
}

/** Packets a page holds, about a second of audio. */
const PAGE_PACKETS = 50;

/**
 * An Ogg Opus stream (RFC 7845) of the Opus `packets`: the two header pages, then the audio in pages of about a second. The granule of
 * a page is the samples at 48 kHz, pre-skip included, up to the end of its last packet; the last one is cut to the source's length, and no packet after the one that holds the end is written, so the
 * encoder's padding at the end is dropped by the decoder. Returns nothing when there are no packets or they hold less audio than the source and the pre-skip.
 */
export function oggOpus(packets: readonly Uint8Array[], format: OggFormat, serial = 0x53505241): Uint8Array[] | undefined {
  const decoded = Math.round((format.frames * OPUS_RATE) / format.inputRate) + (format.adjust ?? 0);
  const available = packets.reduce((sum, packet) => sum + packetSamples(packet), 0);
  if (packets.length === 0 || available < format.preSkip + decoded) return undefined;
  const pages = [page([opusHead(format)], 0x02, 0, serial, 0), page([opusTags()], 0, 0, serial, 1)];
  let counted = 0;
  let group: Uint8Array[] = [];
  let segments = 0;
  const flush = (last: boolean): void => {
    pages.push(page(group, last ? 0x04 : 0, last ? format.preSkip + decoded : counted, serial, pages.length));
    group = [];
    segments = 0;
  };
  for (const packet of packets) {
    // Packets past the end are not written: a decoder trims the end only within the packets of the last page, and a page of padding before it is decoded.
    if (counted >= format.preSkip + decoded) break;
    const laced = Math.floor(packet.length / 255) + 1;
    if (group.length >= PAGE_PACKETS || segments + laced > 255) flush(false);
    group.push(packet);
    segments += laced;
    counted += packetSamples(packet);
  }
  flush(true);
  return pages;
}

// ── The check ─────────────────────────────────────────────────────────────────

/**
 * By how many samples `decoded` lags behind `source` (negative: leads it) in each of up to 8 windows of 4096 samples spread over the
 * file, loud enough to measure: the lag of the best cross-correlation of the two channels' sum, within ±`MAX_LAG`. The lags are tried in the
 * order 0, 1, −1, 2, … so a tie, as a pure tone makes, goes to the smaller.
 */
export function lagsOf(source: readonly Float32Array[], decoded: readonly Float32Array[]): number[] {
  const length = Math.min(source[0]?.length ?? 0, decoded[0]?.length ?? 0);
  const sum = (channels: readonly Float32Array[], i: number): number => channels.reduce((total, channel) => total + (channel[i] ?? 0), 0);
  const span = length - WINDOW - 2 * MAX_LAG;
  const lags: number[] = [];
  if (span <= 0) return lags;
  for (let w = 0; w < WINDOWS; w++) {
    const start = MAX_LAG + Math.floor((span * (w + 0.5)) / WINDOWS);
    const reference = Float64Array.from({ length: WINDOW }, (_, i) => sum(source, start + i));
    if (reference.reduce((energy, value) => energy + value * value, 0) < WINDOW * 1e-6) continue;
    const around = Float64Array.from({ length: WINDOW + 2 * MAX_LAG }, (_, i) => sum(decoded, start - MAX_LAG + i));
    let best = 0;
    let bestScore = -Infinity;
    for (let k = 0; k <= 2 * MAX_LAG; k++) {
      const lag = k % 2 === 1 ? (k + 1) / 2 : 0 - k / 2;
      let score = 0;
      for (let i = 0; i < WINDOW; i++) score += (reference[i] as number) * (around[MAX_LAG + lag + i] as number);
      if (score > bestScore) {
        bestScore = score;
        best = lag;
      }
    }
    lags.push(best);
  }
  return lags;
}

/** The lag of `decoded` behind `source` (`lagsOf`): the median of the windows, `undefined` when there is nothing loud enough to measure. */
export function lagOf(source: readonly Float32Array[], decoded: readonly Float32Array[]): number | undefined {
  const lags = lagsOf(source, decoded).sort((a, b) => a - b);
  return lags.length === 0 ? undefined : (lags[Math.floor(lags.length / 2)] as number);
}

/**
 * Whether `decoded` is the length of `source` to the sample and lags it by no more than `TOLERATED_LAG`: the median of the windows says so
 * and three in four of them are within a sample of it, because a lag that the windows do not agree on is a search that found
 * the repeat of a note and not the offset. Nothing loud to measure counts as lined up when the lengths are.
 */
export function linesUp(source: readonly Float32Array[], decoded: readonly Float32Array[]): boolean {
  if (decoded.length !== source.length || decoded.some((channel, i) => channel.length !== source[i]?.length)) return false;
  const lags = lagsOf(source, decoded).sort((a, b) => a - b);
  if (lags.length === 0) return true;
  return Math.abs(lags[Math.floor(lags.length / 2)] as number) <= TOLERATED_LAG && lags.filter((lag) => Math.abs(lag) <= 1).length >= Math.ceil(lags.length * 0.75);
}

// ── The copy ──────────────────────────────────────────────────────────────────

export interface EncodeHooks {
  /** The share of the audio handed to the encoder, 0 to 1. */
  onProgress?(fraction: number): void;
  /** The encoded copy is being decoded and compared with its source. */
  onChecking?(): void;
  /** Stops the work; `encodeCopy` then resolves to nothing, and the caller knows why. */
  signal?: AbortSignal;
}

export interface EncodedCopy {
  blob: Blob;
  type: string;
}

/** The pre-skip an encoder's header (an OpusHead, as `description`) gives, or libopus's. */
const preSkipOf = (description: AllowSharedBufferSource | undefined): number => {
  if (!description) return DEFAULT_PRE_SKIP;
  const bytes = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);
  return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 8)) === "OpusHead" ? (bytes[10] as number) | ((bytes[11] as number) << 8) : DEFAULT_PRE_SKIP;
};

const to48 = (samples: number): number => Math.round((samples * OPUS_RATE) / SAMPLE_RATE);

/**
 * The Ogg stream of `packets` that decodes lined up with `channels`, or nothing. It is muxed with the pre-skip the encoder gave, decoded and
 * compared. A browser's encoder resamples 44.1 kHz to 48 kHz with a delay of its own that the pre-skip does not count (32 samples in Chromium
 * and Firefox), and a decoder can return a sample more or fewer; both are offsets that are measured, and that the container corrects (a longer
 * pre-skip, a different end), and the copy is decoded and compared again. A copy that is not lined up after `FITS` corrections, or has an offset
 * of `MAX_LAG` or more, which is a measure of nothing, is not kept.
 */
async function fitted(channels: Float32Array[], packets: Uint8Array[], first: number, decode: (blob: Blob) => Promise<Float32Array[]>, hooks: EncodeHooks): Promise<EncodedCopy | undefined> {
  const frames = channels[0]?.length ?? 0;
  let preSkip = first;
  let adjust = 0;
  for (let fit = 0; fit <= FITS; fit++) {
    if (hooks.signal?.aborted || preSkip < 0 || preSkip > 0xffff) return undefined;
    const pages = oggOpus(packets, { channels: channels.length, inputRate: SAMPLE_RATE, preSkip, frames, adjust });
    if (!pages) return undefined;
    const blob = new Blob(pages as BlobPart[], { type: COPY_TYPE });
    hooks.onChecking?.();
    const decoded = await decode(blob);
    if (linesUp(channels, decoded)) return { blob, type: COPY_TYPE };
    const lag = lagOf(channels, decoded) ?? 0;
    const longer = (decoded[0]?.length ?? 0) - frames;
    if (decoded.length !== channels.length || Math.abs(lag) >= MAX_LAG || Math.abs(longer) > MAX_LENGTH_FIX) return undefined;
    preSkip += to48(lag);
    adjust -= to48(longer);
  }
  return undefined;
}

/**
 * Encodes `channels` ([channel][sample] at 44.1 kHz) to Opus in Ogg, decodes the result and keeps it only if it lines up with the samples it
 * came from (`linesUp`). Resolves to nothing when the browser cannot encode (`supportedConfig`), when the encoder fails, when the copy
 * does not line up and when `hooks.signal` is aborted: the caller keeps the WAV, or stops, as it chooses.
 */
export async function encodeCopy(channels: Float32Array[], hooks: EncodeHooks = {}, codec: Codec = browserCodec()): Promise<EncodedCopy | undefined> {
  const config = await supportedConfig(codec, channels.length);
  const frames = channels[0]?.length ?? 0;
  if (!config || !codec.encoder || !codec.audioData || !codec.decode || frames === 0) return undefined;
  const packets: Uint8Array[] = [];
  let description: AllowSharedBufferSource | undefined;
  let failure: unknown;
  const encoder = codec.encoder.create(
    ({ chunk, description: header }) => {
      const packet = new Uint8Array(chunk.byteLength);
      chunk.copyTo(packet);
      packets.push(packet);
      description ??= header;
    },
    (error) => {
      failure = error ?? new Error("the encoder failed");
    },
  );
  try {
    encoder.configure(config);
    for (let start = 0; start < frames; start += STEP) {
      if (hooks.signal?.aborted) return undefined;
      while (encoder.encodeQueueSize > 8 && failure === undefined) await new Promise<void>((resolve) => (encoder.addEventListener ? encoder.addEventListener("dequeue", () => resolve(), { once: true }) : resolve()));
      if (failure !== undefined) throw failure;
      encoder.encode(codec.audioData(channels, start, Math.min(STEP, frames - start), SAMPLE_RATE));
      hooks.onProgress?.(Math.min(1, (start + STEP) / frames));
    }
    encoder.encode(codec.audioData(channels, frames, TAIL, SAMPLE_RATE));
    await encoder.flush();
    if (failure !== undefined) throw failure;
    if (hooks.signal?.aborted) return undefined;
    return await fitted(channels, packets, preSkipOf(description), codec.decode, hooks);
  } catch {
    return undefined;
  } finally {
    try {
      encoder.close();
    } catch {
      // Closing an encoder that has failed throws; there is nothing left to release.
    }
  }
}
