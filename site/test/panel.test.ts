import { VOICES, defaultSettings, parse, resolveSettings } from "@singing-practice/engine";
import type { Param } from "@singing-practice/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { paramControl, paramLabel, settingText, settingsSummary, valueLabel, voiceOf } from "../assets/js/panel";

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

describe("the labels of a {param} control", () => {
  const italian = { "param.scale": "Scala", "param.scale.major": "Maggiore", "param.scale.minor": "Minore", "param.speed": "Velocità" };

  it("reads the control and each option from the page strings, and shows a name or value with none as written", () => {
    expect(paramLabel(italian, "scale")).toBe("Scala");
    expect(valueLabel(italian, "scale", "minor")).toBe("Minore");
    expect(paramLabel(italian, "length")).toBe("length");
    expect(valueLabel(italian, "scale", "dorian")).toBe("dorian");
    expect(valueLabel({}, "length", "8")).toBe("8");
    expect(paramLabel({}, "toString")).toBe("toString");
  });

  // The suite runs without a DOM, so a bare-bones element stands in for the few members paramControl uses.
  class El {
    children: (El | string)[] = [];
    dataset: Record<string, string> = {};
    htmlFor: string | Set<string> = new Set();
    textContent = "";
    constructor(
      readonly tag: string,
      readonly text = "",
      readonly value = "",
    ) {}
    append(...nodes: (El | string)[]): void {
      this.children.push(...nodes);
    }
  }
  const stubDom = () => {
    vi.stubGlobal("document", { createElement: (tag: string) => new El(tag) });
    vi.stubGlobal("Option", class extends El {
      constructor(text: string, value: string) {
        super("option", text, value);
      }
    });
  };
  afterEach(() => vi.unstubAllGlobals());

  it("puts the labels on the control and its options and keeps the raw value as the option value", () => {
    stubDom();
    const { control, field } = paramControl(exercise.params[0] as Param, "param-0", italian);
    const [label] = (control as unknown as El).children as El[];
    expect(label?.textContent).toBe("Scala");
    const options = (field as unknown as El).children as El[];
    expect(options.map((o) => [o.text, o.value])).toEqual([
      ["Maggiore", "major"],
      ["Minore", "minor"],
    ]);
    expect((field as unknown as El).dataset["param"]).toBe("scale");
  });

  it("labels a range by name only", () => {
    stubDom();
    const { control } = paramControl(exercise.params[1] as Param, "param-1", italian);
    expect((((control as unknown as El).children[0]) as El).textContent).toBe("Velocità");
  });

  it("shows the raw name and values for a page with no labels", () => {
    stubDom();
    const { control, field } = paramControl(exercise.params[0] as Param, "param-0");
    expect((((control as unknown as El).children[0]) as El).textContent).toBe("scale");
    expect(((field as unknown as El).children as El[]).map((o) => o.text)).toEqual(["major", "minor"]);
  });
});
