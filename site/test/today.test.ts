import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import { fill } from "../assets/js/i18n";
import { planWords } from "../assets/js/plan-text";
import type { UserRoutine } from "../assets/js/routines";
import { planPlayed } from "../assets/js/schedule";
import type { Planned, ScheduledItem } from "../assets/js/schedule";
import type { TakeInfo } from "../assets/js/take";
import { greetingOf, itemDetail, latestTake, quickRoutines, rangeCard, routineMinutes, stripLabel, stripOf, takeDay, weekOf } from "../assets/js/today";
import type { LibraryRoutine } from "../assets/js/today";

const strings: Record<string, string> = {
  planRest: "Rest {n} s",
  routineMinutes: "{n} min",
  bpm: "{n} bpm",
  planSemitoneOne: "{n} semitone",
  planSemitoneMany: "{n} semitones",
  planBpm: "{n} bpm",
};
const t = (key: string, values?: Readonly<Record<string, string | number>>): string => fill(strings[key] ?? key, values);
const { climbText } = planWords(t, "en-GB");

/** Monday 7 December 2026 at midday. */
const monday = new Date(2026, 11, 7, 12);
const local = (day: number, hour = 12): Date => new Date(2026, 11, day, hour);

const record = (when: Date, played: string, rating: Rating = "comfortable", lowest = "A2", highest = "D4"): CheckinRecord => ({
  at: when.toISOString(),
  played,
  rating,
  items: [{ id: "range/major-arpeggio", tempo: 90, start: "A2", end: "E4", direction: "up", lowest, highest }],
});

describe("greetingOf", () => {
  it("is morning from five to noon, afternoon until six, evening after, and through the night", () => {
    expect([5, 8, 11].map(greetingOf)).toEqual(["morning", "morning", "morning"]);
    expect([12, 15, 17].map(greetingOf)).toEqual(["afternoon", "afternoon", "afternoon"]);
    expect([18, 21, 23, 0, 3, 4].map(greetingOf)).toEqual(["evening", "evening", "evening", "evening", "evening", "evening"]);
  });
});

describe("the strip of a session", () => {
  const items: ScheduledItem[] = [
    { kind: "exercise", id: "warm-up/lip-trill", settings: {}, offsets: { end: 0, tempo: 0 }, seconds: 180 },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "90" }, offsets: { end: 1, tempo: 4 }, seconds: 300 },
    { kind: "exercise", id: "gone/exercise", settings: {}, offsets: { end: 0, tempo: 0 }, seconds: 60 },
  ];
  const exercises = { "warm-up/lip-trill": { title: "Lip trill", category: "warm-up" }, "range/major-arpeggio": { title: "Major arpeggio", category: "range" } };

  it("has one segment for each item, in order, sized by its seconds", () => {
    expect(stripOf(items, exercises)).toEqual([
      { kind: "exercise", id: "warm-up/lip-trill", title: "Lip trill", category: "warm-up", seconds: 180 },
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "range/major-arpeggio", title: "Major arpeggio", category: "range", seconds: 300 },
      { kind: "exercise", id: "gone/exercise", title: "gone/exercise", category: undefined, seconds: 60 },
    ]);
  });

  it("has no segment for a session with no items", () => {
    expect(stripOf([], exercises)).toEqual([]);
  });

  it("names every segment for assistive technology", () => {
    expect(stripLabel(stripOf(items, exercises), t)).toBe("Lip trill 3 min, Rest 20 s, Major arpeggio 5 min, gone/exercise 1 min");
  });
});

describe("itemDetail", () => {
  const exercise = (settings: Record<string, string>, end: number, tempo: number): Extract<ScheduledItem, { kind: "exercise" }> => ({
    kind: "exercise",
    id: "range/major-arpeggio",
    settings,
    offsets: { end, tempo },
    seconds: 300,
  });

  it("says the tempo of the item moved by the level, and what the level adds to the top note", () => {
    expect(itemDetail(exercise({ tempo: "90" }, 2, 8), t, climbText)).toBe("98 bpm · +2 semitones");
  });

  it("says only what the level adds when the item sets no tempo", () => {
    expect(itemDetail(exercise({}, 1, 4), t, climbText)).toBe("+1 semitone, +4 bpm");
  });

  it("says the tempo alone at level 0, and nothing for an item as written", () => {
    expect(itemDetail(exercise({ tempo: "90" }, 0, 0), t, climbText)).toBe("90 bpm");
    expect(itemDetail(exercise({}, 0, 0), t, climbText)).toBe("");
  });

  it("holds the tempo to what the player allows", () => {
    expect(itemDetail(exercise({ tempo: "298" }, 0, 8), t, climbText)).toBe("300 bpm");
  });

  it("ignores a tempo that is not a number", () => {
    expect(itemDetail(exercise({ tempo: "fast" }, 0, 0), t, climbText)).toBe("");
  });
});

describe("weekOf", () => {
  const choice = (days: Planned["days"] = [1, 3, 5, 0], start = "2026-12-07"): Planned => ({ id: "range-builder", plan: "range-builder", start, days });
  const played = planPlayed("range-builder");
  const states = (days: ReturnType<typeof weekOf>["days"]): string[] => days.map((day) => day.state);

  it("is Monday to Sunday, with the practice days to do and today marked", () => {
    const week = weekOf(choice(), [], monday);
    expect(week.days.map((day) => day.day)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(states(week.days)).toEqual(["todo", "off", "todo", "off", "todo", "off", "todo"]);
    expect(week.days.map((day) => day.today)).toEqual([true, false, false, false, false, false, false]);
    expect([week.done, week.total]).toEqual([0, 4]);
  });

  it("follows a session moved or skipped: the days that ask for one are where the sessions to come are, and a past day is not called missed", () => {
    const skipped: Planned = { ...choice(), moves: { "1": "2026-12-09" } };
    // Session 1 was due today, Monday the 7th, and is skipped to Wednesday; the sessions after it follow, so Friday and Sunday are
    // the same days and Wednesday takes the first.
    const coming = ["2026-12-09", "2026-12-11", "2026-12-13"];
    expect(states(weekOf(skipped, [], monday, coming).days)).toEqual(["off", "off", "todo", "off", "todo", "off", "todo"]);
    expect(weekOf(skipped, [], monday, coming)).toMatchObject({ done: 0, total: 3, completesToday: false });
    // Thursday, the skipped session not sung on Wednesday: Wednesday is not called missed, and it rolled to the next practice day.
    const later = weekOf(skipped, [], local(10), ["2026-12-11", "2026-12-13"]);
    expect(states(later.days)).toEqual(["off", "off", "off", "off", "todo", "off", "todo"]);
    // Moved onto a day off.
    const onto: Planned = { ...choice(), moves: { "1": "2026-12-08" } };
    expect(states(weekOf(onto, [], monday, ["2026-12-08", "2026-12-09"]).days).slice(0, 3)).toEqual(["off", "todo", "todo"]);
  });

  it("is as it was for an instance with no move still to come, even when the projection is given or an old move is kept", () => {
    const plain = weekOf(choice(), [record(local(7, 18), played)], local(10));
    expect(weekOf(choice(), [record(local(7, 18), played)], local(10), ["2026-12-11"])).toEqual(plain);
    const stale: Planned = { ...choice(), moves: { "1": "2026-12-20" } };
    expect(weekOf(stale, [record(local(7, 18), played)], local(10), ["2026-12-11"])).toEqual(plain);
  });

  it("is the week of a Sunday, not the week after", () => {
    const week = weekOf(choice(), [], local(13));
    expect(week.days[0]?.day).toBe("2026-12-07");
    expect(week.days[6]?.today).toBe(true);
  });

  it("fills a day a session was sung and marks a practice day that passed with none as missed", () => {
    const week = weekOf(choice(), [record(local(7, 18), played)], local(10));
    expect(states(week.days)).toEqual(["done", "off", "missed", "off", "todo", "off", "todo"]);
    expect([week.done, week.total]).toEqual([1, 4]);
  });

  it("counts a session sung on a day off", () => {
    const week = weekOf(choice(), [record(local(8, 18), played)], local(10));
    expect(week.days[1]?.state).toBe("done");
    expect([week.done, week.total]).toEqual([1, 5]);
  });

  it("counts one session for a day, whatever the number of check-ins", () => {
    const week = weekOf(choice(), [record(local(7, 9), played), record(local(7, 18), played)], local(8));
    expect([week.done, week.total]).toEqual([1, 4]);
  });

  it("ignores the sessions of another instance, of the same plan too", () => {
    const week = weekOf(choice(), [record(local(7, 9), planPlayed("p1k2j3h4g5f"))], local(10));
    expect(week.done).toBe(0);
    expect(weekOf({ ...choice(), id: "p1k2j3h4g5f" }, [record(local(7, 9), planPlayed("p1k2j3h4g5f"))], local(10)).done).toBe(1);
  });

  it("ignores the sessions of another plan and of a library routine", () => {
    const week = weekOf(choice(), [record(local(7, 9), planPlayed("agility-starter")), record(local(9, 9), "daily-warm-up")], local(10));
    expect(week.done).toBe(0);
  });

  it("ignores a session from before the start day, and no day before it is asked for", () => {
    const week = weekOf(choice([1, 3, 5, 0], "2026-12-09"), [record(local(7, 9), played)], local(10));
    expect(states(week.days)).toEqual(["off", "off", "missed", "off", "todo", "off", "todo"]);
    expect([week.done, week.total]).toEqual([0, 3]);
  });

  it("asks for nothing in a week before the plan starts, or with no practice days", () => {
    expect(weekOf(choice([1, 3], "2026-12-14"), [], monday).total).toBe(0);
    expect(weekOf(choice([]), [], monday).total).toBe(0);
  });

  it("says today completes the week when its session is the last one", () => {
    const sung = [record(local(7, 9), played), record(local(9, 9), played), record(local(11, 9), played)];
    expect(weekOf(choice(), sung, local(13)).completesToday).toBe(true);
    expect(weekOf(choice(), sung.slice(0, 2), local(13)).completesToday).toBe(false);
    expect(weekOf(choice(), sung, local(12)).completesToday).toBe(false);
  });

  it("does not say today completes the week once today's session is sung", () => {
    const sung = [record(local(7, 9), played), record(local(9, 9), played), record(local(11, 9), played), record(local(13, 9), played)];
    expect(weekOf(choice(), sung, local(13, 20)).completesToday).toBe(false);
  });
});

describe("rangeCard", () => {
  const range = { low: 45, high: 64 };

  it("is the saved range with no top note when nothing was sung", () => {
    const card = rangeCard(range, [], monday);
    expect([card.low, card.high, card.thisWeek, card.lastWeek]).toEqual([45, 64, undefined, undefined]);
    expect(card.axis.low).toBeLessThanOrEqual(45);
    expect(card.axis.high).toBeGreaterThanOrEqual(64);
    expect(card.axis.ticks.length).toBeGreaterThan(0);
  });

  it("takes this week's and last week's top from the sessions rated Easy or Comfortable", () => {
    const records = [record(local(1, 12), "warm-up/siren", "comfortable", "A2", "D4"), record(local(7, 12), "warm-up/siren", "easy", "A2", "E4")];
    const card = rangeCard(range, records, local(8));
    expect(card.lastWeek).toBe(62);
    expect(card.thisWeek).toBe(64);
  });

  it("leaves a strained session out of the top", () => {
    const records = [record(local(7, 12), "warm-up/siren", "a-bit-hard", "A2", "G4"), record(local(7, 13), "warm-up/siren", "too-hard", "A2", "A4")];
    expect(rangeCard(range, records, local(8)).thisWeek).toBeUndefined();
  });

  it("has only last week's top when nothing was sung this week", () => {
    const card = rangeCard(range, [record(local(2, 12), "warm-up/siren")], local(8));
    expect([card.thisWeek, card.lastWeek]).toEqual([undefined, 62]);
  });

  it("holds a note above the range on the axis", () => {
    const card = rangeCard(range, [record(local(7, 12), "warm-up/siren", "easy", "A2", "C5")], local(8));
    expect(card.thisWeek).toBe(72);
    expect(card.axis.high).toBeGreaterThanOrEqual(72);
  });

  it("draws a range of one note", () => {
    const card = rangeCard({ low: 60, high: 60 }, [], monday);
    expect(card.axis.high - card.axis.low).toBeGreaterThanOrEqual(12);
  });
});

describe("quickRoutines", () => {
  const library: LibraryRoutine[] = [
    { id: "choir-warm-up", title: "Choir warm-up", exercises: 4, seconds: 480 },
    { id: "daily-warm-up", title: "Daily warm-up", exercises: 5, seconds: 600 },
    { id: "range-builder", title: "Range builder", exercises: 3, seconds: 20 },
    { id: "fourth", title: "Fourth", exercises: 2, seconds: 120 },
  ];
  const own = (id: string, exercises = 2): UserRoutine => ({ id, title: id, items: Array.from({ length: exercises }, () => ({ kind: "exercise" as const, id: "warm-up/siren" })) });
  const known = new Set(["warm-up/siren", "range/major-arpeggio"]);

  it("is the first library routines when the singer has none of their own and nothing starred", () => {
    expect(quickRoutines(library, [], [], known)).toEqual([
      { kind: "library", id: "choir-warm-up", title: "Choir warm-up", minutes: 8 },
      { kind: "library", id: "daily-warm-up", title: "Daily warm-up", minutes: 10 },
      { kind: "library", id: "range-builder", title: "Range builder", minutes: 1 },
    ]);
  });

  it("puts Favourites first, then the newest routine of the singer's own, then the library", () => {
    expect(quickRoutines(library, [own("old"), own("new")], ["warm-up/siren", "range/major-arpeggio"], known)).toEqual([
      { kind: "favourites", exercises: 2 },
      { kind: "mine", id: "new", title: "new", exercises: 2 },
      { kind: "library", id: "choir-warm-up", title: "Choir warm-up", minutes: 8 },
    ]);
  });

  it("leaves out Favourites when no starred exercise is in the library, and a routine with no exercise", () => {
    expect(quickRoutines(library, [own("empty", 0)], ["gone/exercise"], known).map((routine) => routine.kind)).toEqual(["library", "library", "library"]);
  });

  it("leaves out the routine the page offers already", () => {
    expect(quickRoutines(library, [], [], known, "daily-warm-up").map((routine) => (routine.kind === "library" ? routine.id : "")))
      .toEqual(["choir-warm-up", "range-builder", "fourth"]);
  });

  it("is shorter when there is little to offer", () => {
    expect(quickRoutines([], [], [], known)).toEqual([]);
    expect(quickRoutines([], [], ["warm-up/siren"], known)).toEqual([{ kind: "favourites", exercises: 1 }]);
  });
});

describe("routineMinutes", () => {
  it("rounds to whole minutes and is never less than one", () => {
    expect([600, 480, 450, 20, 0].map(routineMinutes)).toEqual([10, 8, 8, 1, 1]);
  });
});

describe("the last recording", () => {
  const take = (id: number, recordedAt: string): TakeInfo => ({ id, track: 1, name: `Take ${id}`, recordedAt, duration: 10, shift: 0, stage: "learning", transpose: 0, size: 100, type: "audio/webm" });

  it("is the newest take, whatever the order of the list", () => {
    const takes = [take(2, "2026-12-05T10:00:00.000Z"), take(3, "2026-12-06T10:00:00.000Z"), take(1, "2026-12-01T10:00:00.000Z")];
    expect(latestTake(takes)?.id).toBe(3);
  });

  it("is nothing for no takes", () => {
    expect(latestTake([])).toBeUndefined();
  });

  it("is dated today and yesterday in words, the weekday in the last week, and the date after", () => {
    const now = local(10, 15);
    expect(takeDay(local(10, 8).toISOString(), now, "en-GB")).toBe("today");
    expect(takeDay(local(9, 23).toISOString(), now, "en-GB")).toBe("yesterday");
    expect(takeDay(local(7, 9).toISOString(), now, "en-GB")).toBe("Monday");
    expect(takeDay(local(3, 9).toISOString(), now, "en-GB")).toBe("3 Dec");
    expect(takeDay(new Date(2026, 5, 1, 9).toISOString(), now, "en-GB")).toBe("1 Jun");
    expect(takeDay(new Date(2025, 11, 30, 9).toISOString(), now, "en-GB")).toBe("30 Dec 2025");
  });

  it("is written in the page language", () => {
    expect(takeDay(local(9, 23).toISOString(), local(10, 15), "it")).toBe("ieri");
  });
});
