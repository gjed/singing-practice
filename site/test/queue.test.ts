import { parse, resolveSettings } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { exerciseAt, exerciseSeconds, favouritesQueue, following, itemLayers, neighbour, position, queueSeconds, routineQueue, settingsAway } from "../assets/js/queue";
import type { ExerciseItem, QueueItem } from "../assets/js/queue";
import { planRange } from "../assets/js/layers";
import { secondsLeft, sessionSegments } from "../assets/js/session";

const exerciseOf = (source: string): Exercise => {
  const result = parse(source);
  if (!result.ok) throw new Error("parse");
  return result.exercise;
};

const scale = exerciseOf("{title: Scale}\n{defaults: start=C3 end=G3 tempo=60 step=+1 count-in=off cue=off}\n1 2 3\n");
const arpeggio = exerciseOf("{title: Arpeggio}\n{defaults: start=C3 end=C4 tempo=120 step=+2 count-in=1bar cue=off}\n1 3 5\n");
const library = new Map([
  ["a/scale", scale],
  ["a/arpeggio", arpeggio],
]);

const item = (id: string, settings: Record<string, string> = {}): ExerciseItem => ({ kind: "exercise", id, settings });
const pause = (seconds: number): QueueItem => ({ kind: "pause", seconds });

// exercise, exercise, pause, exercise, pause
const routine: QueueItem[] = [item("a/scale"), item("a/arpeggio"), pause(20), item("a/scale", { tempo: "120" }), pause(5)];

describe("neighbour", () => {
  it("goes to the next or previous exercise and skips pauses", () => {
    expect(neighbour(routine, 0, 1)).toBe(1);
    expect(neighbour(routine, 1, 1)).toBe(3);
    expect(neighbour(routine, 3, -1)).toBe(1);
    expect(neighbour(routine, 1, -1)).toBe(0);
  });

  it("has nowhere to go at the first and the last exercise, even with a pause after it", () => {
    expect(neighbour(routine, 0, -1)).toBeUndefined();
    expect(neighbour(routine, 3, 1)).toBeUndefined();
    expect(neighbour([item("a/scale")], 0, 1)).toBeUndefined();
    expect(neighbour([], 0, 1)).toBeUndefined();
  });

  it("moves out of a pause to the exercise after it, or the one before it", () => {
    expect(neighbour(routine, 2, 1)).toBe(3);
    expect(neighbour(routine, 2, -1)).toBe(1);
    expect(neighbour(routine, 4, 1)).toBeUndefined();
    expect(neighbour(routine, 4, -1)).toBe(3);
  });
});

describe("following", () => {
  it("is the next item, pauses included, and nothing after the last", () => {
    expect(following(routine, 1)).toBe(2);
    expect(following(routine, 2)).toBe(3);
    expect(following(routine, 3)).toBe(4);
    expect(following(routine, 4)).toBeUndefined();
    expect(following([item("a/scale")], 0)).toBeUndefined();
  });
});

describe("exerciseAt", () => {
  it("is the item for an exercise, the next exercise for a pause, the last before it for a trailing pause", () => {
    expect(exerciseAt(routine, 1)).toBe(1);
    expect(exerciseAt(routine, 2)).toBe(3);
    expect(exerciseAt(routine, 4)).toBe(3);
    expect(exerciseAt([pause(5), item("a/scale")], 0)).toBe(1);
    expect(exerciseAt([pause(5)], 0)).toBeUndefined();
  });
});

describe("position", () => {
  it("counts exercises and leaves pauses out", () => {
    expect(position(routine, 0)).toEqual({ n: 1, total: 3 });
    expect(position(routine, 3)).toEqual({ n: 3, total: 3 });
    expect(position(routine, 2)).toBeUndefined();
    expect(position([item("a/scale")], 0)).toEqual({ n: 1, total: 1 });
  });
});

describe("favouritesQueue", () => {
  const known = new Set(["a/scale", "a/arpeggio", "b/third"]);

  it("is the starred exercises in starred order, each with no settings", () => {
    expect(favouritesQueue(["b/third", "a/scale", "a/arpeggio"], known)).toEqual([item("b/third"), item("a/scale"), item("a/arpeggio")]);
  });

  it("skips an id the library no longer has and is empty when nothing is starred", () => {
    expect(favouritesQueue(["gone/one", "a/scale", "gone/two"], known)).toEqual([item("a/scale")]);
    expect(favouritesQueue([], known)).toEqual([]);
    expect(favouritesQueue(["gone/one"], known)).toEqual([]);
  });
});

describe("routineQueue", () => {
  const known = new Set(["a/scale", "a/arpeggio"]);

  it("is the items of a user routine as a collection's are, with the settings each was saved with", () => {
    expect(
      routineQueue(
        [
          { kind: "exercise", id: "a/scale", settings: { tempo: "90" } },
          { kind: "pause", seconds: 20 },
          { kind: "exercise", id: "a/arpeggio" },
        ],
        known,
      ),
    ).toEqual([item("a/scale", { tempo: "90" }), pause(20), item("a/arpeggio")]);
  });

  it("skips an exercise the library no longer has, and is without exercises when none is left", () => {
    expect(routineQueue([{ kind: "exercise", id: "gone/one" }, { kind: "exercise", id: "a/scale" }], known)).toEqual([item("a/scale")]);
    expect(exerciseAt(routineQueue([{ kind: "exercise", id: "gone/one" }, { kind: "pause", seconds: 5 }], known), 0)).toBeUndefined();
    expect(routineQueue([], known)).toEqual([]);
  });

  it("plays an item with its saved settings between the saved range and the URL, and the panel over them", () => {
    const [saved] = routineQueue([{ kind: "exercise", id: "a/arpeggio", settings: { tempo: "90", start: "D3" } }], known) as ExerciseItem[];
    const play = (below = {}, panel = {}) => planRange(arpeggio, itemLayers(saved as ExerciseItem, below, panel)).settings;
    expect(play({ saved: { start: "A2", end: "E4" } })).toMatchObject({ tempo: 90, start: 50, end: 64 });
    expect(play({ url: { tempo: "100" } })).toMatchObject({ tempo: 100, start: 50 });
    expect(play({ url: { tempo: "100" } }, { tempo: "70" })).toMatchObject({ tempo: 70 });
  });
});

describe("settingsAway", () => {
  const speed = exerciseOf("{title: Run}\n{param: speed = 1..3}\n{param: scale = major | minor}\n{defaults: start=C3 end=C4 tempo=100}\n1 3 5\n");
  const base = (layers = {}) => planRange(speed, layers).settings;
  const shown = (panel: Record<string, string>, below = {}) => planRange(speed, { ...below, panel }).settings;

  it("is empty when the panel is as the exercise plays", () => {
    expect(settingsAway(speed, shown({}), base())).toEqual({});
    expect(settingsAway(speed, shown({ tempo: "100", start: "C3" }), base())).toEqual({});
  });

  it("keeps the tempo, the range, the direction, the step and the exercise's own parameters that were moved", () => {
    expect(settingsAway(speed, shown({ tempo: "80", start: "D3", end: "E4", direction: "down", step: "+3", speed: "3", scale: "minor" }), base())).toEqual({
      tempo: "80",
      start: "D3",
      end: "E4",
      direction: "down",
      step: "+3",
      speed: "3",
      scale: "minor",
    });
  });

  it("keeps a flip the panel turned on or off away from the exercise's own", () => {
    expect(settingsAway(speed, shown({ flip: "on" }), base())).toEqual({ flip: "on" });
    expect(settingsAway(speed, shown({ flip: "off" }), base())).toEqual({});
    const flipped = exerciseOf("{title: Run}\n{defaults: flip=on}\n1 3 5\n");
    const flippedBase = planRange(flipped, {}).settings;
    expect(settingsAway(flipped, planRange(flipped, { panel: { flip: "off" } }).settings, flippedBase)).toEqual({ flip: "off" });
  });

  it("leaves out what the panel holds that is not one of those, and what the saved range already gives", () => {
    expect(settingsAway(speed, shown({ "count-in": "2bar", cue: "off", loop: "1" }), base())).toEqual({});
    expect(settingsAway(speed, shown({ step: "+1" }), base())).toEqual({});
    const saved = { saved: { start: "A2", end: "E4" } };
    expect(settingsAway(speed, shown({}, saved), base(saved))).toEqual({});
    expect(settingsAway(speed, shown({ end: "G4" }, saved), base(saved))).toEqual({ end: "G4" });
  });
});

describe("what an item plays with", () => {
  const settingsOf = (exercise: Exercise, queued: ExerciseItem, below = {}, panel = {}) => planRange(exercise, itemLayers(queued, below, panel)).settings;

  it("takes the collection's settings over the exercise's {defaults} and the saved range", () => {
    const saved = { start: "A2", end: "E3" };
    expect(settingsOf(arpeggio, item("a/arpeggio"), { saved })).toMatchObject({ start: 45, end: 52, tempo: 120 });
    expect(settingsOf(arpeggio, item("a/arpeggio", { tempo: "90", direction: "down" }), { saved })).toMatchObject({ start: 45, end: 52, tempo: 90, direction: "down" });
    expect(settingsOf(arpeggio, item("a/arpeggio", { start: "D3", end: "A3" }), { saved })).toMatchObject({ start: 50, end: 57 });
  });

  it("lets the URL and the panel win over the item, the panel last", () => {
    const queued = item("a/scale", { tempo: "90", step: "+3" });
    expect(settingsOf(scale, queued, { url: { tempo: "80" } })).toMatchObject({ tempo: 80, step: 3 });
    expect(settingsOf(scale, queued, { url: { tempo: "80" } }, { tempo: "70" })).toMatchObject({ tempo: 70, step: 3 });
  });

  it("keeps the panel's changes for the exercises after, over their own item settings, and ignores what they cannot take", () => {
    const panel = { tempo: "75", scale: "minor" };
    expect(settingsOf(scale, item("a/scale", { tempo: "90" }), {}, panel).tempo).toBe(75);
    expect(settingsOf(arpeggio, item("a/arpeggio"), {}, panel)).toMatchObject({ tempo: 75, params: {} });
    expect(settingsOf(arpeggio, item("a/arpeggio", { tempo: "90" }), {}, {})).toMatchObject({ tempo: 90 });
  });

  it("falls back to the exercise's own range when only the saved range is too narrow, and keeps the item's settings", () => {
    const octave = exerciseOf("{title: O}\n{defaults: start=C3 end=C4 tempo=100 count-in=off}\n1 8\n");
    const saved = { start: "C3", end: "E3" };
    expect(settingsOf(octave, item("a/o", { tempo: "60" }), { saved })).toMatchObject({ start: 48, end: 60, tempo: 60 });
  });

  it("is what resolveSettings gives for the same layers", () => {
    const layers = itemLayers(item("a/arpeggio", { tempo: "90" }), { saved: { start: "A2", end: "E4" } }, { direction: "down" });
    expect(resolveSettings(arpeggio, layers)).toMatchObject({ start: 45, end: 64, tempo: 90, direction: "down" });
  });
});

describe("seconds across the queue", () => {
  it("is a pause's own length and an exercise's run at the tempo its item gives", () => {
    const seconds = queueSeconds(routine, library, {}, {});
    expect(seconds[2]).toBe(20);
    expect(seconds[4]).toBe(5);
    // The same scale at 120 takes half what it takes at 60.
    expect(seconds[3]).toBeCloseTo((seconds[0] ?? 0) / 2, 6);
    expect(seconds[0]).toBeGreaterThan(0);
  });

  it("counts the count-in of an exercise that has one", () => {
    const withBar = exerciseSeconds(arpeggio, {});
    const without = exerciseSeconds(arpeggio, { item: { "count-in": "off" } });
    expect(withBar - without).toBeCloseTo(2, 6); // four beats at 120 bpm
  });

  it("counts the cue and the pause after it at their seconds, whatever the tempo", () => {
    const cued = exerciseOf("{title: Cued}\n{defaults: start=C3 end=G3 step=+1 count-in=1bar cue=on}\n{cue: [I:2]}\n1 2 3\n");
    // up and down from C3 to D#3 is 7 repetitions: each a 1.2 s cue, a 0.6 s pause and 3 beats, after a bar of 4 clicks.
    for (const tempo of [60, 100, 200]) {
      const seconds = exerciseSeconds(cued, { panel: { tempo: String(tempo) } });
      expect(seconds, `${tempo} bpm`).toBeCloseTo((4 * 60) / tempo + 7 * (1.8 + (3 * 60) / tempo), 9);
    }
  });

  it("follows the panel's tempo for every exercise item, and leaves pauses alone", () => {
    const slow = queueSeconds(routine, library, {}, { tempo: "30" });
    const base = queueSeconds(routine, library, {}, {});
    expect(slow[0]).toBeCloseTo((base[0] ?? 0) * 2, 6);
    expect(slow[2]).toBe(20);
  });

  it("has no length for an exercise the page does not carry", () => {
    expect(queueSeconds([item("gone/one")], library, {}, {})).toEqual([0]);
  });

  it("adds up to the time left across items, whole queue then the rest of the current item", () => {
    const seconds = queueSeconds(routine, library, {}, {});
    const items = routine.map((_, at) => ({ id: String(at), title: "", seconds: seconds[at] ?? 0 }));
    const total = seconds.reduce((sum, s) => sum + s, 0);
    expect(secondsLeft(items, 0, 0)).toBeCloseTo(total, 6);
    expect(secondsLeft(items, 2, 0.5)).toBeCloseTo(10 + (seconds[3] ?? 0) + 5, 6);
    expect(secondsLeft(items, 4, 1)).toBe(0);
    expect(sessionSegments(items, 2, 0.5).map((s) => s.state)).toEqual(["done", "done", "current", "todo", "todo"]);
  });
});
