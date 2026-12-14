import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VOICES, defaultSettings, expand, hasRepetition, parse, parseNote, resolveSettings } from "@singing-practice/engine";
import type { Param } from "@singing-practice/engine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planRange, urlLayer } from "../assets/js/layers";
import { createPanel, paramControl, paramLabel, settingText, settingsSummary, valueLabel, voiceOf } from "../assets/js/panel";

const exercise = (() => {
  const result = parse("{title: T}\n{param: scale = major | minor}\n{param: speed = 1..3}\n1 3 5\n");
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
})();

describe("settingText", () => {
  it("writes every setting in the syntax of a layer, so the engine reads it back", () => {
    const settings = resolveSettings(exercise, {
      panel: { start: "Bb2", end: "F#4", tempo: "90", step: "+3", direction: "down-up", flip: "on", cue: "off", "count-in": "2bar", accompaniment: "arpeggio", scale: "minor", speed: "3" },
    });
    const keys = ["start", "end", "tempo", "step", "direction", "flip", "cue", "count-in", "accompaniment", "scale", "speed"];
    const layer = Object.fromEntries(keys.map((key) => [key, settingText(settings, key)]));
    expect(layer).toEqual({
      start: "A#2",
      end: "F#4",
      tempo: "90",
      step: "+3",
      direction: "down-up",
      flip: "on",
      cue: "off",
      "count-in": "2bar",
      accompaniment: "arpeggio",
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

describe("createPanel on the range being played", () => {
  const rossini = (() => {
    const result = parse(readFileSync(join(import.meta.dirname, "../../exercises/agility/03-rossini-run.vex"), "utf8"));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return result.exercise;
  })();
  const saved = { start: "C3", end: "C4" };

  // The suite runs without a DOM: a stub input stands in for every control, and the root only finds the Start and End fields.
  class Input {
    dataset: Record<string, string> = {};
    htmlFor = new Set<string>();
    value = "";
    type = "";
    min = "";
    max = "";
    step = "";
    id = "";
    append(): void {}
    setAttribute(): void {}
    getAttribute(): null {
      return null;
    }
  }
  const panelOf = (played: boolean) => {
    vi.stubGlobal("HTMLInputElement", Input);
    vi.stubGlobal("HTMLSelectElement", class {});
    vi.stubGlobal("CSS", { escape: (text: string) => text });
    vi.stubGlobal("document", { createElement: () => new Input() });
    const fields = ["start", "end"].map((key) => Object.assign(new Input(), { dataset: { setting: key } }));
    const root = {
      querySelector: () => null,
      querySelectorAll: (selector: string) => (selector === "[data-setting]" ? fields : []),
      addEventListener: () => undefined,
    };
    const panel = createPanel({
      root: root as unknown as HTMLElement,
      exercise: rossini,
      below: { saved },
      labels: {},
      ...(played ? { played: (layer) => planRange(rossini, { saved, panel: layer }).settings } : {}),
    });
    return { panel, fields };
  };
  afterEach(() => vi.unstubAllGlobals());

  it("takes a Start above the saved End, and moves End up to make room for the run", () => {
    const { panel, fields } = panelOf(true);
    expect(panel.settings()).toMatchObject({ start: parseNote("C3"), end: parseNote("C5") });
    expect(panel.apply({ start: "D4" })).toBe(true);
    expect(panel.layer()).toEqual({ start: "D4" });
    expect(panel.settings()).toMatchObject({ start: parseNote("D4"), end: parseNote("F#5") });
    expect([fields[0]?.value, fields[1]?.value]).toEqual(["D4", "F#5"]);
    const plan = planRange(rossini, { saved, panel: panel.layer() });
    expect(hasRepetition(expand(rossini, plan.settings))).toBe(true);
    expect(plan.notice).toBeUndefined();
  });

  it("takes an End below the saved Start, and moves Start down to make room for the run", () => {
    const { panel, fields } = panelOf(true);
    expect(panel.apply({ end: "B3" })).toBe(true);
    expect([fields[0]?.value, fields[1]?.value]).toEqual(["G2", "B3"]);
  });

  it("takes accompaniment from the panel, refuses a value that is none, and reads a link's accompaniment under the panel", () => {
    const { panel } = panelOf(true);
    expect(panel.settings().accompaniment).toBe("block");
    for (const value of ["arpeggio", "drone", "block"] as const) {
      expect(panel.apply({ accompaniment: value })).toBe(true);
      expect(panel.settings().accompaniment).toBe(value);
    }
    expect(panel.apply({ accompaniment: "strings" })).toBe(false);
    expect(panel.settings().accompaniment).toBe("block");
    expect(planRange(rossini, { saved, url: urlLayer("?accompaniment=drone") }).settings.accompaniment).toBe("drone");
    expect(planRange(rossini, { saved, url: urlLayer("?accompaniment=drone"), panel: { accompaniment: "arpeggio" } }).settings.accompaniment).toBe("arpeggio");
    expect(planRange(rossini, { saved, url: urlLayer("") }).settings.accompaniment).toBe("block");
  });

  it("takes flip, and a link's flip=on turns it on under the panel", () => {
    const { panel } = panelOf(true);
    expect(panel.settings().flip).toBe(false);
    expect(panel.apply({ flip: "on" })).toBe(true);
    expect(panel.settings().flip).toBe(true);
    expect(panel.apply({ flip: "off" })).toBe(true);
    expect(panel.settings().flip).toBe(false);
    expect(planRange(rossini, { saved, url: urlLayer("?flip=on") }).settings.flip).toBe(true);
  });

  it("still refuses a value that leaves no room to sing the run", () => {
    const { panel, fields } = panelOf(true);
    expect(panel.apply({ start: "C9" })).toBe(false);
    expect(panel.apply({ end: "C0" })).toBe(false);
    expect(panel.layer()).toEqual({});
    expect([fields[0]?.value, fields[1]?.value]).toEqual(["C3", "C5"]);
  });

  it("checks against the layers alone when the page gives it no played range, as the editor does", () => {
    const { panel } = panelOf(false);
    expect(panel.apply({ start: "D4" })).toBe(false);
    expect(panel.apply({ start: "B3" })).toBe(true);
  });
});
