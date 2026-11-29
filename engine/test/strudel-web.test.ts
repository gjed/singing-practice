import { describe, expect, it } from "vitest";

// Playback in a browser is checked with the player page (issue #9). This only pins the names the browser
// runtime takes from Strudel, so a renamed export shows up here and not as a failed play.
describe("the Strudel exports the browser runtime relies on", () => {
  it("are all there", async () => {
    const [core, web] = await Promise.all([import("@strudel/core"), import("@strudel/webaudio")]);
    for (const name of ["pure", "stack", "Cyclist"]) expect(typeof core[name], `@strudel/core ${name}`).toBe("function");
    for (const name of [
      "getAudioContext",
      "initAudio",
      "loadBuffer",
      "registerSynthSounds",
      "resetGlobalEffects",
      "samples",
      "webAudioTimeout",
      "webaudioOutput",
    ]) {
      expect(typeof web[name], `@strudel/webaudio ${name}`).toBe("function");
    }
  });
});
