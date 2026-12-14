// Prototype (spike #253, never merged): the pitch shifter, built as its own ESM bundle that the Studio imports only when the
// singer moves the key control, the way the editor loads the Strudel runtime (layouts/editor.html, editor-preview.ts).
// @ts-expect-error signalsmith-stretch ships no types
import SignalsmithStretch from "signalsmith-stretch";

/**
 * Renders `input` `semitones` higher (or lower) at the same speed. The shifter runs in an AudioWorklet of an
 * OfflineAudioContext, so the page's main thread stays free while it works.
 */
export async function shift(input: AudioBuffer, semitones: number): Promise<AudioBuffer> {
  const channels = Math.min(2, input.numberOfChannels);
  const context = new OfflineAudioContext(channels, input.length, input.sampleRate);
  const node = await SignalsmithStretch(context, { outputChannelCount: [channels] });
  node.connect(context.destination);
  await node.addBuffers(Array.from({ length: channels }, (_, channel) => input.getChannelData(channel)));
  node.schedule({ active: true, input: 0, rate: 1, semitones, output: 0 });
  return context.startRendering();
}
