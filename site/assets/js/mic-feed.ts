/*
 * Feeds frames of the microphone to the pitch check, and nothing else: the glue between a `MediaStream` and pitch.ts, which
 * works on a frame of samples and knows nothing of where it came from.
 *
 * The frames come from an `AnalyserNode`, read with `getFloatTimeDomainData` on `requestAnimationFrame`, and not from an
 * `AudioWorklet`. A worklet needs its processor in a file of its own (or a Blob URL that a strict Content-Security-Policy
 * refuses), which is a build step this site does not have, and Safari's worklet support came later and has been less steady;
 * the analyser works the same on Chrome, Firefox and Safari, 14.1 and later, and reading the latest 2048 samples (the 43 ms before
 * the call at 48 kHz) about every 25 ms is as often as a pitch can be told. The cost is that frames stop in a background tab,
 * where the browser stops animation frames, which is right: nobody is singing to a page they cannot see.
 *
 * The analyser is connected on to a gain of 0 and the context's output, so that the graph is pulled in every browser whether or
 * not it pulls an analyser alone; nothing is heard.
 */

/** Why a feed stopped by itself: the microphone's track ended (a device unplugged, a permission taken back), or a read failed. */
export type Stopped = "ended" | "failed";

export interface Feed {
  /** Stops reading and lets the microphone graph go. It does not stop the stream or close the context: their owner does. */
  stop(): void;
}

/** The least time between two frames handed over, in ms. */
const GAP_MS = 25;

/** The samples a frame holds: 2048 up to 48 kHz, which holds a 60 Hz period twice over, and 4096 above it. */
const frameSize = (sampleRate: number): number => (sampleRate > 48000 ? 4096 : 2048);

/**
 * Reads `stream` through `context` and hands each frame to `onFrame` with the sample rate and `performance.now()` at the read.
 * `onStopped` is called once when the feed stops by itself; a call to `stop` does not call it. An error thrown by `onFrame`
 * stops the feed as `failed`.
 */
export function startFeed(
  stream: MediaStream,
  context: AudioContext,
  onFrame: (frame: Float32Array, sampleRate: number, at: number) => void,
  onStopped: (reason: Stopped) => void,
): Feed {
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = frameSize(context.sampleRate);
  const silent = context.createGain();
  silent.gain.value = 0;
  source.connect(analyser);
  analyser.connect(silent);
  silent.connect(context.destination);

  const frame = new Float32Array(analyser.fftSize);
  const track = stream.getAudioTracks()[0];
  let live = true;
  let handle = 0;
  let last = 0;

  function stop(): void {
    if (!live) return;
    live = false;
    cancelAnimationFrame(handle);
    track?.removeEventListener("ended", ended);
    source.disconnect();
    analyser.disconnect();
    silent.disconnect();
  }

  function ended(): void {
    if (!live) return;
    stop();
    onStopped("ended");
  }

  function poll(now: number): void {
    if (!live) return;
    handle = requestAnimationFrame(poll);
    if (now - last < GAP_MS) return;
    last = now;
    try {
      analyser.getFloatTimeDomainData(frame);
      onFrame(frame, context.sampleRate, performance.now());
    } catch (error) {
      console.error(error);
      stop();
      onStopped("failed");
    }
  }

  track?.addEventListener("ended", ended);
  handle = requestAnimationFrame(poll);
  return { stop };
}
