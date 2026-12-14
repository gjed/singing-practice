/*!
 * Signalsmith Stretch (https://signalsmith-audio.co.uk/code/stretch/), bundled below through the npm package signalsmith-stretch.
 *
 * MIT License
 *
 * Copyright (c) 2022 Geraint Luff / Signalsmith Audio Ltd.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// @ts-expect-error signalsmith-stretch ships no types
import SignalsmithStretch from "signalsmith-stretch";

/*
 * The pitch shifter of the Studio, a bundle of its own so the Studio's script does not carry Signalsmith Stretch (MIT, about 48 kB
 * gzipped): studio-page.ts imports it, by the address in the page's `data-transpose`, the first time the singer shifts a track, and
 * no other page names it. It renders the track once, faster than it plays, through the shifter's AudioWorklet in an
 * OfflineAudioContext, so the main thread is free while it works and the copy has the length of the original to the frame: the
 * latency `shift` of a take (latency.ts) therefore means the same over the copy as over the original.
 *
 * The render is cut into STEPS stretches with `suspend`/`resume`: each stop reports how far it is and is where a cancel takes
 * effect, since an offline render cannot otherwise be told to stop. A cancel disconnects the shifter and lets the rest render as
 * silence, which is quick, so the context completes and frees its buffers.
 */

/** How many stops a render makes to report progress and look for a cancel. */
const STEPS = 100;

/** The frames of one render quantum of the audio context, which a suspend time is rounded to. */
const QUANTUM = 128;

interface StretchNode extends AudioNode {
  addBuffers(buffers: Float32Array[]): Promise<number>;
  schedule(change: { active: boolean; input: number; rate: number; semitones: number; output: number }): void;
}

/**
 * Resolves with `input` shifted by `semitones` (positive is higher) at the same speed. Calls `progress` with a fraction between 0 and 1
 * as it goes. Rejects with the signal's reason soon after `signal` is aborted and stops working at the next stop of the render.
 */
export async function shift(input: AudioBuffer, semitones: number, progress: (fraction: number) => void, signal: AbortSignal): Promise<AudioBuffer> {
  signal.throwIfAborted();
  const channels = Math.min(2, input.numberOfChannels);
  const context = new OfflineAudioContext(channels, input.length, input.sampleRate);
  const node = (await (SignalsmithStretch as (context: BaseAudioContext, options: { outputChannelCount: number[] }) => Promise<StretchNode>)(context, { outputChannelCount: [channels] })) as StretchNode;
  node.connect(context.destination);
  await node.addBuffers(Array.from({ length: channels }, (_, channel) => input.getChannelData(channel)));
  node.schedule({ active: true, input: 0, rate: 1, semitones, output: 0 });
  signal.throwIfAborted();

  return new Promise<AudioBuffer>((resolve, reject) => {
    const stops = new Set<number>();
    for (let step = 1; step < STEPS; step++) {
      const frame = Math.floor((input.length * step) / STEPS / QUANTUM) * QUANTUM;
      if (frame >= QUANTUM && frame < input.length) stops.add(frame);
    }
    const ordered = [...stops].sort((a, b) => a - b);
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    ordered.forEach((frame, i) => {
      context
        .suspend(frame / input.sampleRate)
        .then(() => {
          // A cancelled render is let finish silent: left suspended, the context would keep its buffers for the rest of the visit.
          if (signal.aborted) {
            node.disconnect();
            return context.resume();
          }
          progress((i + 1) / (ordered.length + 1));
          return context.resume();
        })
        .catch(() => undefined);
    });
    context.startRendering().then(
      (buffer) => {
        signal.removeEventListener("abort", onAbort);
        if (!signal.aborted) progress(1);
        resolve(buffer);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
