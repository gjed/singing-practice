import { VOICES, defaultSettings, parse, resolveSettings } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { settingText, settingsSummary, voiceOf } from "../assets/js/panel";

const exercise = (() => {
  const result = parse("{title: T}\n{param: scale = major | minor}\n{param: speed = 1..3}\n1 3 5\n");
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
})();

describe("settingText", () => {
  it("writes every setting in the syntax of a layer, so the engine reads it back", () => {
    const settings = resolveSettings(exercise, {
      panel: { start: "Bb2", end: "F#4", tempo: "90", step: "+3", direction: "down-up", cue: "off", "count-in": "2bar", scale: "minor", speed: "3" },
    });
    const keys = ["start", "end", "tempo", "step", "direction", "cue", "count-in", "scale", "speed"];
    const layer = Object.fromEntries(keys.map((key) => [key, settingText(settings, key)]));
    expect(layer).toEqual({
      start: "A#2",
      end: "F#4",
      tempo: "90",
      step: "+3",
      direction: "down-up",
      cue: "off",
      "count-in": "2bar",
      scale: "minor",
      speed: "3",
    });
    expect(resolveSettings(exercise, { panel: layer as Record<string, string> })).toEqual(settings);
  });

  it("writes count-in off as off, and says nothing of a name that is no setting", () => {
    expect(settingText({ ...defaultSettings(exercise), countIn: 0 }, "count-in")).toBe("off");
    expect(settingText(defaultSettings(exercise), "constructor")).toBeUndefined();
  });
});

describe("voiceOf", () => {
  it("names the preset whose range the run has, and nothing otherwise", () => {
    expect(voiceOf({ start: VOICES.tenor.lowest, end: VOICES.tenor.highest })).toBe("tenor");
    expect(voiceOf({ start: VOICES.tenor.lowest, end: VOICES.tenor.highest - 1 })).toBe("");
    expect(voiceOf({ start: 48, end: 60 })).toBe("");
  });
});

describe("settingsSummary", () => {
  it("is the range, the tempo and the direction on one line", () => {
    expect(settingsSummary({ start: 45, end: 64, tempo: 100 }, "{n} bpm", "Up–down")).toBe("A2–E4 · 100 bpm · Up–down");
  });
});
