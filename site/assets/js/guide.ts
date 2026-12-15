/*
 * The guide vocal of a karaoke copy (karaoke.ts): the voice of the song mixed back in, quietly, over the copy that has none. The spike
 * (#260) showed that no second stem is needed: `guide(g) = g · mix + (1 − g) · instrumental`, which is the instrumental plus the voice
 * at level `g`, with `mix` the song the copy was made from. So the song plays at gain `g` and the copy at gain `1 − g`: at 0 the output
 * is the copy alone, at 1 it is the song, and the two gains always add up to 1.
 *
 * Nothing here touches the page. `startBacking` is the Web Audio graph `playTogether` (recorder.ts) and `compareTogether` (compare.ts)
 * start their backing with, and `guideBuffer` is the same sum made in memory, for the page's own player, which cannot take a graph.
 * Both read the song and the copy from buffers decoded in one `AudioContext`, so they have one sample rate, and both lay them on the
 * same clock reading and the same offset, so there is no lag between them. The song is cut or padded to the copy's length: a song that
 * is longer is stopped where the copy ends, one that is shorter is silent after its end.
 *
 * A recording is never made over a guide: `record` (recorder.ts) takes the copy alone and a take stores nothing about the guide.
 *
 * SIMPLIFIED: the song's first two channels are the ones mixed, as the copy was made from them (vocal-removal.ts, `decode44`); a song
 * of more channels is heard through the browser's own downmix in the graph and as its left and right in the player. The upgrade is to
 * downmix it once, before the copy is made.
 */

/** The song to mix back in and how loud: 0 is the copy alone, 1 the song. */
export interface Guide {
  /** The decoded song the copy was made from, in the same context as the copy. */
  source: AudioBuffer;
  level: number;
}

/** `level` kept to 0 to 1; anything that is not a number is 0, which is the copy alone. */
export const clampLevel = (level: number): number => (Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0);

/** The gain of the song and of the copy for a level: they add up to 1. */
export function guideGains(level: number): { source: number; copy: number } {
  const source = clampLevel(level);
  return { source, copy: 1 - source };
}

/** One channel of the guide, `g · source + (1 − g) · copy`, over the length of `copy`. `source` is silent past its own end, and when it is missing. */
export function mixChannel(copy: Float32Array, source: Float32Array | undefined, level: number): Float32Array<ArrayBuffer> {
  const gains = guideGains(level);
  const mixed = new Float32Array(copy.length);
  const shared = Math.min(copy.length, source?.length ?? 0);
  for (let i = 0; i < shared; i++) mixed[i] = gains.source * (source as Float32Array)[i]! + gains.copy * copy[i]!;
  for (let i = shared; i < copy.length; i++) mixed[i] = gains.copy * copy[i]!;
  return mixed;
}

/** The guide as a buffer-like of the copy's shape, which `wavOf` (transpose.ts) writes out for the player. A mono song is heard in both channels. */
export function guideBuffer(copy: AudioBuffer, guide: Guide): Pick<AudioBuffer, "numberOfChannels" | "length" | "sampleRate" | "getChannelData"> {
  const channels = Array.from({ length: copy.numberOfChannels }, (_, channel) =>
    mixChannel(copy.getChannelData(channel), guide.source.getChannelData(Math.min(channel, guide.source.numberOfChannels - 1)), guide.level),
  );
  return { numberOfChannels: copy.numberOfChannels, length: copy.length, sampleRate: copy.sampleRate, getChannelData: (channel) => channels[channel] as Float32Array<ArrayBuffer> };
}

/**
 * Starts `backing` into `destination` at `when` on the clock of `context`, from its start. With no guide, or one at 0, that is the one
 * source, connected straight, as the backing always was. With a guide, the song goes through a gain of `g` and the copy through one of
 * `1 − g`, both started at the same `when` and offset and the song stopped where the copy ends. Answers every source that was started.
 */
export function startBacking(context: AudioContext, backing: AudioBuffer, guide: Guide | undefined, destination: AudioNode, when: number): AudioBufferSourceNode[] {
  const gains = guide ? guideGains(guide.level) : undefined;
  if (!guide || !gains || gains.source === 0) {
    const source = context.createBufferSource();
    source.buffer = backing;
    source.connect(destination);
    source.start(when, 0);
    return [source];
  }
  const through = (buffer: AudioBuffer, gain: number): AudioBufferSourceNode => {
    const node = context.createGain();
    node.gain.value = gain;
    node.connect(destination);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(node);
    source.start(when, 0, backing.duration);
    return source;
  };
  return [through(backing, gains.copy), through(guide.source, gains.source)];
}
