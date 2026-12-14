import { describe, expect, it } from "vitest";
import { BUILT_IN_SETTINGS, VOICES, defaultSettings, formatNote, parseNote, resolveSettings, settingProblem } from "../src/index.js";
import type { Settings } from "../src/index.js";
import { exerciseOf, withHeader } from "./parse-helpers.js";

const C3 = 48;
const C4 = 60;
const A2 = 45;
const E4 = 64;
const G4 = 67;

/** An exercise with the given `{defaults}` pairs and a dropdown and a slider parameter. */
const exercise = (defaults = "") =>
  exerciseOf(
    withHeader(
      "1 3 5\n",
      `${defaults ? `{defaults: ${defaults}}\n` : ""}{param: scale = major | minor}\n{param: speed = 2..5}\n`,
    ),
  );

const resolve = (...args: Parameters<typeof resolveSettings>): Settings => resolveSettings(...args);

describe("resolveSettings: the layers", () => {
  it("is the exercise's own settings with no layer", () => {
    const e = exercise("tempo=120");
    expect(resolve(e)).toEqual(defaultSettings(e));
    expect(resolve(e, {})).toEqual(defaultSettings(e));
    expect(resolve(exercise()).tempo).toBe(BUILT_IN_SETTINGS.tempo);
  });

  it("is off unless a layer turns it on, and takes flip from {defaults}", () => {
    expect(resolve(exercise()).flip).toBe(false);
    expect(resolve(exercise("flip=on")).flip).toBe(true);
    expect(resolve(exercise("flip=on"), { item: { flip: "off" } }).flip).toBe(false);
    expect(resolve(exercise(), { item: { flip: "on" }, panel: { flip: "bad" } }).flip).toBe(true);
    expect(resolve(exercise(), { saved: { flip: "on" } }).flip).toBe(false);
  });

  it("is block unless a layer says otherwise, and takes accompaniment from {defaults}", () => {
    expect(resolve(exercise()).accompaniment).toBe("block");
    expect(resolve(exercise("accompaniment=drone")).accompaniment).toBe("drone");
    expect(resolve(exercise("accompaniment=drone"), { item: { accompaniment: "arpeggio" } }).accompaniment).toBe("arpeggio");
    expect(resolve(exercise(), { item: { accompaniment: "drone" }, panel: { accompaniment: "bad" } }).accompaniment).toBe("drone");
    expect(resolve(exercise(), { saved: { accompaniment: "drone" } }).accompaniment).toBe("block");
  });

  it("lets a higher layer win, setting by setting", () => {
    const e = exercise("tempo=100 step=+1 direction=up");
    const s = resolve(e, {
      saved: { start: "A2" },
      url: { tempo: "90", step: "+2", direction: "down" },
      panel: { tempo: "80" },
    });
    expect(s).toMatchObject({ start: A2, tempo: 80, step: 2, direction: "down" });
  });

  it("keeps a setting that only a lower layer sets", () => {
    const e = exercise("tempo=120 cue=off");
    expect(resolve(e, { url: { tempo: "90" }, panel: { step: "+3" } })).toMatchObject({
      tempo: 90,
      step: 3,
      cue: false,
    });
  });

  it("reads only start and end from the saved range", () => {
    const e = exercise();
    const s = resolve(e, { saved: { start: "A2", end: "E4", tempo: "200", voice: "bass", scale: "minor" } });
    expect(s).toMatchObject({ start: A2, end: E4, tempo: BUILT_IN_SETTINGS.tempo });
    expect(s.params["scale"]).toBe("major");
  });

  it("takes a parameter from the layers like a setting", () => {
    const e = exercise("scale=minor");
    expect(resolve(e).params).toEqual({ scale: "minor", speed: "2" });
    expect(resolve(e, { url: { scale: "major", speed: "4" } }).params).toEqual({ scale: "major", speed: "4" });
    expect(resolve(e, { url: { scale: "major" }, panel: { scale: "minor", speed: "5" } }).params).toEqual({
      scale: "minor",
      speed: "5",
    });
  });
});

describe("resolveSettings: values that do not fit are ignored", () => {
  const url = (layer: Record<string, string>, defaults = "") => resolve(exercise(defaults), { url: layer });

  it.each([
    ["tempo", "19"],
    ["tempo", "301"],
    ["tempo", "fast"],
    ["tempo", "90.5"],
    ["tempo", "-90"],
    ["tempo", "+90"],
    ["tempo", ""],
    ["step", "2"],
    ["step", "+0"],
    ["step", "+13"],
    ["step", "-2"],
    ["step", "+1.5"],
    ["direction", "sideways"],
    ["direction", "UP"],
    ["flip", "yes"],
    ["flip", "true"],
    ["flip", "ON"],
    ["cue", "yes"],
    ["cue", "true"],
    ["accompaniment", "strings"],
    ["accompaniment", "Drone"],
    ["accompaniment", "on"],
    ["count-in", "5bar"],
    ["count-in", "0bar"],
    ["count-in", "1"],
    ["count-in", "1 bar"],
    ["count-in", "10bar"],
    ["start", "H3"],
    ["start", "c3"],
    ["start", "C"],
    ["start", "C3x"],
    ["end", "G11"],
    ["scale", "locrian"],
    ["speed", "1"],
    ["speed", "6"],
    ["speed", "2.5"],
    ["speed", ""],
  ])("%s=%j leaves the layer below", (key, value) => {
    const e = exercise("tempo=111 step=+3 direction=down cue=off count-in=2bar start=D3 end=B4 scale=minor speed=3");
    expect(resolve(e, { url: { [key]: value } })).toEqual(resolve(e));
  });

  it("falls to the layer below, not to the built-in value", () => {
    const e = exercise("tempo=120");
    expect(resolve(e, { saved: { start: "A2" }, url: { tempo: "90" }, panel: { tempo: "slow", start: "x" } })).toMatchObject({
      start: A2,
      tempo: 90,
    });
  });

  it("ignores keys that name nothing, and never reads the prototype", () => {
    const e = exercise();
    const layer = { constructor: "x", toString: "y", __proto__: "z", eval: "alert(1)", "strudel": 's("bd")' };
    expect(resolve(e, { url: layer, panel: layer })).toEqual(resolve(e));
    expect(Object.keys(resolve(e, { url: layer }).params).sort()).toEqual(["scale", "speed"]);
  });

  it("takes every value its syntax allows", () => {
    expect(url({ tempo: "20" }).tempo).toBe(20);
    expect(url({ tempo: "300" }).tempo).toBe(300);
    expect(url({ step: "+12" }).step).toBe(12);
    expect(url({ "count-in": "off" }).countIn).toBe(0);
    expect(url({ "count-in": "4bar" }).countIn).toBe(4);
    expect(url({ flip: "on" }).flip).toBe(true);
    expect(url({ flip: "off" }, "flip=on").flip).toBe(false);
    expect(url({ cue: "off" }).cue).toBe(false);
    expect(url({ cue: "on" }, "cue=off").cue).toBe(true);
    expect(url({ direction: "down-up" }).direction).toBe("down-up");
    for (const value of ["block", "arpeggio", "drone"] as const) expect(url({ accompaniment: value }).accompaniment).toBe(value);
    expect(url({ start: "Bb2", end: "F#4" })).toMatchObject({ start: 46, end: 66 });
    expect(url({ speed: "05" }).params["speed"]).toBe("5");
  });

  it("checks a parameter against its own declaration", () => {
    const e = exerciseOf(withHeader("1\n", "{param: mode = ah | ee}\n{param: width = 0..99}\n"));
    expect(resolve(e, { url: { mode: "ee", width: "99" } }).params).toEqual({ mode: "ee", width: "99" });
    expect(resolve(e, { url: { mode: "oo", width: "100" } }).params).toEqual({ mode: "ah", width: "0" });
  });
});

describe("resolveSettings: voice", () => {
  it("sets start and end at its layer", () => {
    const s = resolve(exercise("start=C3 end=G4"), { url: { voice: "tenor" } });
    expect(s).toMatchObject({ start: VOICES.tenor.lowest, end: VOICES.tenor.highest });
  });

  it("lets a higher layer's start or end win over a lower voice", () => {
    const e = exercise();
    expect(resolve(e, { url: { voice: "soprano" }, panel: { start: "C5" } })).toMatchObject({
      start: 72,
      end: VOICES.soprano.highest,
    });
    expect(resolve(e, { url: { voice: "soprano" }, panel: { start: "C3", end: "C4" } })).toMatchObject({
      start: C3,
      end: C4,
    });
  });

  it("lets an explicit start or end in the same layer win over its voice", () => {
    const e = exercise();
    expect(resolve(e, { panel: { voice: "bass", start: "G2" } })).toMatchObject({ start: 43, end: VOICES.bass.highest });
    expect(resolve(e, { panel: { voice: "bass", end: "C4" } })).toMatchObject({ start: VOICES.bass.lowest, end: C4 });
  });

  it("is overridden by a later layer's voice, and ignored when unknown", () => {
    const e = exercise();
    expect(resolve(e, { url: { voice: "bass" }, panel: { voice: "alto" } })).toMatchObject({
      start: VOICES.alto.lowest,
      end: VOICES.alto.highest,
    });
    expect(resolve(e, { url: { voice: "bass" }, panel: { voice: "castrato" } })).toMatchObject({
      start: VOICES.bass.lowest,
      end: VOICES.bass.highest,
    });
    expect(resolve(e, { url: { voice: "toString" } })).toEqual(resolve(e));
  });

  it("starts from the voice of {defaults} the way defaultSettings does", () => {
    const e = exercise("voice=baritone");
    expect(resolve(e)).toMatchObject({ start: VOICES.baritone.lowest, end: VOICES.baritone.highest });
  });
});

describe("resolveSettings: start above end", () => {
  it("ignores a layer's start when it would pass the end below it", () => {
    const e = exercise("start=C3 end=C4");
    expect(resolve(e, { panel: { start: "D4" } })).toMatchObject({ start: C3, end: C4 });
  });

  it("ignores a layer's end when it would fall below the start below it", () => {
    const e = exercise("start=C3 end=C4");
    expect(resolve(e, { panel: { end: "B2" } })).toMatchObject({ start: C3, end: C4 });
  });

  it("accepts the pair when the layer sets both", () => {
    const e = exercise("start=C3 end=C4");
    expect(resolve(e, { panel: { start: "D4", end: "A4" } })).toMatchObject({ start: 62, end: 69 });
  });

  it("accepts start equal to end", () => {
    expect(resolve(exercise(), { panel: { start: "C4", end: "C4" } })).toMatchObject({ start: C4, end: C4 });
  });

  it("ignores the pair as a whole, keeping the result of the layers below", () => {
    const e = exercise("start=C3 end=G4");
    const s = resolve(e, { saved: { start: "A2", end: "E4" }, url: { start: "F4", end: "D4" } });
    expect(s).toMatchObject({ start: A2, end: E4 });
    // A valid end beside an invalid start is still a pair that ends above the start below it.
    expect(resolve(e, { url: { start: "A4", end: "B3" } })).toMatchObject({ start: C3, end: G4 });
  });

  it("ignores a voice's pair too, and still applies the layer's other values", () => {
    const e = exercise("start=C3 end=C4");
    const s = resolve(e, { url: { voice: "soprano", end: "B2", tempo: "90" } });
    expect(s).toMatchObject({ start: C3, end: C4, tempo: 90 });
  });

  it("judges each layer against the result of the layers below it", () => {
    const e = exercise("start=C3 end=C4");
    // The URL moves the range up, so a panel start the defaults alone would reject now fits.
    expect(resolve(e, { url: { start: "C5", end: "C6" }, panel: { start: "D5" } })).toMatchObject({ start: 74, end: 84 });
    // A saved range above the defaults' end is a valid pair on its own.
    expect(resolve(e, { saved: { start: "C5", end: "C6" } })).toMatchObject({ start: 72, end: 84 });
  });

  it("falls back for the next layer when only a later one is invalid", () => {
    const e = exercise("start=C3 end=C4");
    const s = resolve(e, { url: { start: "A2" }, panel: { start: "E4" } });
    expect(s).toMatchObject({ start: A2, end: C4 });
  });
});

describe("resolveSettings: a collection item", () => {
  const e = exercise("start=C3 end=G4 tempo=100 direction=up");

  it("sits over {defaults} and the saved range, under the URL and the panel", () => {
    const item = { tempo: "90", direction: "down", start: "D3", end: "A3" };
    const saved = { start: "A2", end: "E4" };
    expect(resolve(e, { saved, item })).toMatchObject({ start: 50, end: 57, tempo: 90, direction: "down" });
    expect(resolve(e, { saved, item, url: { tempo: "80" } })).toMatchObject({ tempo: 80, direction: "down", start: 50 });
    expect(resolve(e, { saved, item, url: { tempo: "80" }, panel: { tempo: "70", start: "C3" } })).toMatchObject({
      tempo: 70,
      start: C3,
      end: 57,
    });
  });

  it("leaves the saved range alone for a setting the item does not give", () => {
    expect(resolve(e, { saved: { start: "A2", end: "E4" }, item: { tempo: "90" } })).toMatchObject({ start: A2, end: E4, tempo: 90 });
  });

  it("reads parameters and ignores what does not fit, like any layer", () => {
    expect(resolve(e, { item: { scale: "minor", speed: "9", tempo: "fast", nonsense: "1" } })).toMatchObject({
      tempo: 100,
      params: { scale: "minor", speed: "2" },
    });
  });
});

describe("resolveSettings: the worked example", () => {
  const e = exercise("start=C3 end=G4 tempo=100");
  const saved = { start: "A2", end: "E4" };

  it("runs A2 to E4 at 90 from the saved range and the URL", () => {
    expect(resolve(e, { saved, url: { tempo: "90" } })).toMatchObject({ start: A2, end: E4, tempo: 90 });
  });

  it("runs A2 to E4 at 80 once the singer drags the tempo", () => {
    expect(resolve(e, { saved, url: { tempo: "90" }, panel: { tempo: "80" } })).toMatchObject({
      start: A2,
      end: E4,
      tempo: 80,
    });
  });

  it("uses the defaults' G4 end without the saved range", () => {
    expect(resolve(e, { url: { tempo: "90" } })).toMatchObject({ start: C3, end: G4, tempo: 90 });
  });
});

describe("parseNote and formatNote", () => {
  it("round-trips every note name the engine can print", () => {
    for (let midi = 0; midi <= 127; midi++) expect(parseNote(formatNote(midi))).toBe(midi);
    expect([formatNote(60), formatNote(48), formatNote(0), formatNote(70)]).toEqual(["C4", "C3", "C-1", "A#4"]);
  });

  it("reads flats and refuses anything that is not a note name", () => {
    expect(parseNote("Bb2")).toBe(46);
    expect(parseNote("b2")).toBeUndefined();
    expect(parseNote("")).toBeUndefined();
    expect(parseNote(" C3")).toBeUndefined();
    expect(parseNote("G9")).toBe(127);
    expect(parseNote("G#9")).toBeUndefined();
  });
});

describe("settingProblem", () => {
  const e = exercise();

  it("accepts what resolveSettings reads, for a setting and for a declared parameter", () => {
    for (const [key, text] of [["tempo", "88"], ["step", "+2"], ["start", "A2"], ["voice", "tenor"], ["direction", "up"], ["flip", "on"], ["cue", "off"], ["count-in", "2bar"], ["accompaniment", "block"], ["accompaniment", "arpeggio"], ["accompaniment", "drone"], ["scale", "minor"], ["speed", "3"]] as const) {
      expect(settingProblem(e, key, text), `${key}=${text}`).toBeUndefined();
    }
  });

  it("names the syntax a bad value breaks", () => {
    expect(settingProblem(e, "tempo", "fast")).toBe('"fast" is not a value of tempo (an integer, 20 to 300)');
    expect(settingProblem(e, "tempo", "400")).toContain("20 to 300");
    expect(settingProblem(e, "step", "2")).toContain("+1 to +12");
    expect(settingProblem(e, "start", "H3")).toContain("a note name");
    expect(settingProblem(e, "voice", "castrato")).toContain("soprano");
    expect(settingProblem(e, "accompaniment", "strings")).toBe('"strings" is not a value of accompaniment (one of block, arpeggio, drone)');
    expect(settingProblem(e, "scale", "dorian")).toBe('"dorian" is not a value of parameter "scale" (major, minor)');
    expect(settingProblem(e, "speed", "9")).toBe('"9" is not a value of parameter "speed" (an integer, 2 to 5)');
  });

  it("rejects a key that is neither a setting nor a parameter of the exercise", () => {
    expect(settingProblem(e, "volume", "3")).toBe(
      'unknown setting "volume" (known: start, end, voice, tempo, step, direction, flip, cue, count-in, accompaniment, scale, speed)',
    );
  });
});
