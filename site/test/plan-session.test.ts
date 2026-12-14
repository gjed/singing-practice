import { parse, resolveSettings } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import type { CheckinRecord } from "../assets/js/checkin";
import { planRange } from "../assets/js/layers";
import { planItems, planSession } from "../assets/js/plan-session";
import { itemLayers } from "../assets/js/queue";
import type { ExerciseItem } from "../assets/js/queue";
import { planPlayed } from "../assets/js/schedule";
import type { Planned, ScheduledItem, SitePlan } from "../assets/js/schedule";

const exerciseOf = (source: string): Exercise => {
  const result = parse(source);
  if (!result.ok) throw new Error("parse");
  return result.exercise;
};

/** What the engine plays for the exercise in a queue item with the saved range and nothing else set: the run the player makes. */
const played = (exercise: Exercise, item: ExerciseItem, saved: Record<string, string>) => planRange(exercise, itemLayers(item, { saved }, {})).settings;

const siren = exerciseOf("{title: Siren}\n{defaults: start=C3 end=C4 tempo=100 step=+1 count-in=off cue=off}\n1 3 5 3 1\n");
const arpeggio = exerciseOf("{title: Arpeggio}\n{defaults: start=C3 end=C4 tempo=100 step=+1 count-in=off cue=off}\n1 3 5 3 1\n");
const library = new Map([
  ["warm-up/siren", siren],
  ["range/major-arpeggio", arpeggio],
]);

const exercise = (id: string, end: number, tempo: number, settings: Record<string, string> = {}): ScheduledItem => ({ kind: "exercise", id, settings, offsets: { end, tempo }, seconds: 60 });

describe("planItems", () => {
  it("starts the session in the saved range: the offsets raise the top note from where the range ends", () => {
    const [warm, main] = planItems([exercise("warm-up/siren", 0, 0), exercise("range/major-arpeggio", 2, 8, { tempo: "88" })], library, { start: "A2", end: "E4" }) as ExerciseItem[];
    expect(played(siren, warm as ExerciseItem, { start: "A2", end: "E4" })).toMatchObject({ start: 45, end: 64 });
    expect(played(arpeggio, main as ExerciseItem, { start: "A2", end: "E4" })).toMatchObject({ start: 45, end: 66, tempo: 96 });
  });

  it("follows the saved range: a different range gives a different session, and the same level raises the new top", () => {
    const items = [exercise("range/major-arpeggio", 3, 0)];
    const [low] = planItems(items, library, { start: "A2", end: "E4" }) as ExerciseItem[];
    const [high] = planItems(items, library, { start: "C3", end: "G4" }) as ExerciseItem[];
    expect(played(arpeggio, low as ExerciseItem, { start: "A2", end: "E4" })).toMatchObject({ start: 45, end: 67 });
    expect(played(arpeggio, high as ExerciseItem, { start: "C3", end: "G4" })).toMatchObject({ start: 48, end: 70 });
  });

  it("never writes a start or a voice, and writes an end only for an item the level moves", () => {
    const [flat, climbing] = planItems([exercise("warm-up/siren", 0, 0), exercise("range/major-arpeggio", 1, 0)], library, { start: "A2", end: "E4" }) as ExerciseItem[];
    expect(flat?.settings).toEqual({});
    expect(climbing?.settings).toEqual({ end: "F4" });
    expect(climbing?.settings).not.toHaveProperty("start");
    expect(climbing?.settings).not.toHaveProperty("voice");
  });

  it("plays the exercise's own range, as an exercise page does, when no range is saved", () => {
    const [flat, climbing] = planItems([exercise("warm-up/siren", 0, 0), exercise("range/major-arpeggio", 2, 0)], library, {}) as ExerciseItem[];
    expect(played(siren, flat as ExerciseItem, {})).toMatchObject({ start: 48, end: 60 });
    expect(played(arpeggio, climbing as ExerciseItem, {})).toMatchObject({ start: 48, end: 62 });
  });

  it("applies the tempo offset to the tempo the item has, or to the exercise's own", () => {
    const [own, set] = planItems([exercise("warm-up/siren", 0, 8), exercise("range/major-arpeggio", 0, -4, { tempo: "88" })], library, {}) as ExerciseItem[];
    expect(own?.settings).toEqual({ tempo: "108" });
    expect(set?.settings).toEqual({ tempo: "84" });
  });

  it("keeps the other settings of the item and does not change the ones it was given", () => {
    const given = { tempo: "88", direction: "down" };
    const [main] = planItems([exercise("range/major-arpeggio", 1, 4, given)], library, {}) as ExerciseItem[];
    expect(main?.settings).toEqual({ tempo: "92", direction: "down", end: "C#4" });
    expect(given).toEqual({ tempo: "88", direction: "down" });
  });

  it("keeps the notes and the tempo in what the engine plays", () => {
    const [top] = planItems([exercise("range/major-arpeggio", 100, 1000)], library, { start: "A2", end: "E4" }) as ExerciseItem[];
    expect(resolveSettings(arpeggio, { saved: { start: "A2", end: "E4" }, item: top?.settings ?? {} })).toMatchObject({ end: 127, tempo: 300 });
  });

  it("leaves the end to the layers when the saved range is too narrow for the exercise, as at level 0, and still moves the tempo", () => {
    const narrow = { start: "C3", end: "F3" };
    const [level0, level2] = [exercise("range/major-arpeggio", 0, 0), exercise("range/major-arpeggio", 2, 8)].map((scheduled) => planItems([scheduled], library, narrow)[0] as ExerciseItem);
    expect(level2?.settings).toEqual({ tempo: "108" });
    expect(level2?.settings).not.toHaveProperty("end");
    const [flat, raised] = [level0, level2].map((queued) => planRange(arpeggio, itemLayers(queued as ExerciseItem, { saved: narrow }, {})));
    expect(flat?.settings).toMatchObject({ start: 48, end: 60 });
    expect(raised?.settings).toMatchObject({ start: 48, end: 60, tempo: 108 });
    expect(raised?.notice).toMatchObject({ kind: "saved" });
  });

  it("keeps pauses, and an exercise it cannot find, as they are", () => {
    expect(planItems([{ kind: "pause", seconds: 20 }, exercise("gone/exercise", 2, 4, { tempo: "90" })], library, { start: "A2", end: "E4" })).toEqual([
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "gone/exercise", settings: { tempo: "90" } },
    ]);
  });
});

describe("planSession", () => {
  const plan: SitePlan = {
    id: "range-builder",
    title: "Range builder",
    translations: {},
    weeks: 6,
    sessionsPerWeek: 2,
    session: [
      { kind: "exercise", id: "warm-up/siren", seconds: 60 },
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 }, seconds: 60 },
    ],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
  };
  const choice: Planned = { id: "range-builder", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5] };
  const sung = (day: number): CheckinRecord => ({
    at: new Date(2026, 11, day, 18).toISOString(),
    played: planPlayed("range-builder"),
    rating: "comfortable",
    items: [{ id: "range/major-arpeggio", tempo: 88, start: "A2", end: "E4", direction: "up", lowest: "A2", highest: "E4" }],
  });
  const saved = { start: "A2", end: "E4" };

  it("is played as plan/<id>, which the scheduler counts", () => {
    expect(planSession(plan, choice, [], new Date(2026, 11, 7, 9), library, saved).played).toBe("plan/range-builder");
  });

  it("is played as plan/<instance id>, so that two instances of one plan are two sessions", () => {
    const second: Planned = { ...choice, id: "p1k2j3h4g5f" };
    expect(planSession(plan, second, [sung(7)], new Date(2026, 11, 7, 20), library, saved)).toMatchObject({ played: "plan/p1k2j3h4g5f", schedule: { sessionsDone: 0, doneToday: false } });
    expect(planSession(plan, choice, [sung(7)], new Date(2026, 11, 7, 20), library, saved)).toMatchObject({ played: "plan/range-builder", schedule: { doneToday: true } });
  });

  it("is the first session at level 0 in the saved range: the plan as written", () => {
    const { items, schedule } = planSession(plan, choice, [], new Date(2026, 11, 7, 9), library, saved);
    expect(schedule.level).toBe(0);
    expect(items).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: {} },
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" } },
    ]);
  });

  it("raises the top note of the saved range by the level once a week is done, and the tempo with it", () => {
    const { items, schedule } = planSession(plan, choice, [sung(7), sung(9)], new Date(2026, 11, 11, 9), library, saved);
    expect(schedule).toMatchObject({ week: 2, level: 1 });
    const main = items[2] as ExerciseItem;
    expect(played(arpeggio, main, saved)).toMatchObject({ start: 45, end: 65, tempo: 92 });
  });

  it("changes where the session is played when the saved range changes, from the same check-ins", () => {
    const history = [sung(7), sung(9), sung(11), sung(14)];
    const now = new Date(2026, 11, 16, 9);
    const [narrow, wide] = [{ start: "A2", end: "E4" }, { start: "C3", end: "A4" }].map((range) => {
      const main = planSession(plan, choice, history, now, library, range).items[2] as ExerciseItem;
      return played(arpeggio, main, range);
    });
    expect(narrow).toMatchObject({ start: 45, end: 66 });
    expect(wide).toMatchObject({ start: 48, end: 71 });
  });

  it("has no items once the plan is finished", () => {
    const short: SitePlan = { ...plan, weeks: 1 };
    expect(planSession(short, choice, [sung(7), sung(9)], new Date(2026, 11, 11, 9), library, saved)).toMatchObject({ schedule: { finished: true }, items: [] });
  });
});

describe("planSession with level steps and edited sessions", () => {
  const plan: SitePlan = {
    id: "range-builder",
    title: "Range builder",
    translations: {},
    weeks: 6,
    sessionsPerWeek: 2,
    session: [
      { kind: "exercise", id: "warm-up/siren", seconds: 60 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 }, seconds: 60 },
    ],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
    edits: { "3": { items: [{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "70" }, progress: { end: 2 }, seconds: 60 }], later: false } },
  };
  const choice: Planned = { id: "range-builder", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5], steps: { "3": -1 } };
  const sung = (day: number): CheckinRecord => ({
    at: new Date(2026, 11, day, 18).toISOString(),
    played: planPlayed("range-builder"),
    rating: "comfortable",
    items: [{ id: "range/major-arpeggio", tempo: 88, start: "A2", end: "E4", direction: "up", lowest: "A2", highest: "E4" }],
  });
  const saved = { start: "A2", end: "E4" };

  it("plays the edited session of the instance at the level the steps make, the climb of its own progress included", () => {
    // Session 3 is the first of week 2, at level 1; the step brings it to level 0, so the edit plays as written.
    const first = planSession(plan, choice, [sung(7), sung(9)], new Date(2026, 11, 11, 9), library, saved);
    expect(first.schedule.level).toBe(0);
    expect(first.items).toEqual([{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "70" } }]);
    // Without the step the level is 1: the item's own progress of 2 semitones raises the top note.
    const climbed = planSession(plan, { ...choice, steps: undefined } as Planned, [sung(7), sung(9)], new Date(2026, 11, 11, 9), library, saved);
    expect(climbed.items).toEqual([{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "70", end: "F#4" } }]);
  });

  it("plays the plan's own session for the sessions an edit is not for, at the level the steps make", () => {
    const second = planSession(plan, choice, [sung(7), sung(9), sung(11)], new Date(2026, 11, 14, 9), library, saved);
    expect(second.schedule.level).toBe(0);
    expect(second.items).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: {} },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" } },
    ]);
  });
});
