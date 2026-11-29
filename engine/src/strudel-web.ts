/// <reference path="./strudel-modules.d.ts" />
import type { PlayerRuntime } from "./strudel.js";

/*
 * The browser runtime of the Strudel adapter: the one file that loads Strudel and touches Web Audio.
 *
 * It sits behind `import()`, so a page that never plays a run does not load Strudel, and Node, which only
 * ever sees `PlayerRuntime`, never needs a browser. Like the rest of the adapter it builds no source text
 * and evaluates none: it passes values to Strudel's functions.
 */

export interface WebRuntimeOptions {
  /** URL of the sample map (`strudel.json`). The file paths inside it are relative to the map. */
  samples: string;
  /** Where errors go. Defaults to `console.error`. */
  onError?: (error: unknown) => void;
}

interface Host {
  fetch(url: string): Promise<{ json(): Promise<unknown> }>;
  console: { error(...args: unknown[]): void };
}

type SampleMap = Record<string, Record<string, string>>;

/**
 * Loads Strudel and returns a runtime that plays through the browser's AudioContext.
 *
 * Call it from the page that plays, and call `player.play` from a user gesture: the first `play` resumes
 * the AudioContext and loads the sound files, and a browser only allows audio after a gesture.
 */
export async function loadStrudelRuntime(options: WebRuntimeOptions): Promise<PlayerRuntime> {
  const host = globalThis as unknown as Host;
  const [core, web] = await Promise.all([import("@strudel/core"), import("@strudel/webaudio")]);
  const context = web.getAudioContext();
  const base = options.samples.slice(0, options.samples.lastIndexOf("/") + 1);

  const load = async () => {
    web.registerSynthSounds();
    const map = (await (await host.fetch(options.samples)).json()) as SampleMap;
    await web.samples(map, base);
    await web.initAudio();
    // Strudel loads a sound on its first hap, too late for that hap; fetch and decode them all now.
    const urls = Object.values(map).flatMap((bank) => Object.values(bank).map((path) => base + path));
    await Promise.all(urls.map((url) => web.loadBuffer(url, context)));
  };

  let ready: Promise<void> | undefined;
  return {
    core,
    now: () => context.currentTime,
    at(time, callback) {
      const now: number = context.currentTime;
      web.webAudioTimeout(context, callback, now, Math.max(time, now));
    },
    output: web.webaudioOutput,
    onError: options.onError ?? ((error) => host.console.error(error)),
    async prepare() {
      ready ??= load().catch((error: unknown) => {
        ready = undefined;
        throw error;
      });
      await ready;
      await context.resume();
    },
    silence: () => web.resetGlobalEffects(),
  };
}
