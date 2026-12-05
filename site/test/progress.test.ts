import { parseNote } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import { axisOf, minutesOf, offsetOf, playedKind, summarise, weekStart } from "../assets/js/progress";

/** A local date and time: the weeks are the singer's own, so the tests build them the same way and hold in any time zone. */
const local = (month: number, day: number, hour = 12, year = 2026): Date => new Date(year, month - 1, day, hour);

/** Wednesday 2 December 2026, in the week of Monday 30 November. */
const now = local(12, 2);

function session(when: Date, rating: Rating, lowest: string, highest: string, seconds?: number, played = "a/scale"): CheckinRecord {
  const record: CheckinRecord = {
    at: when.toISOString(),
    played,
    rating,
    items: [{ id: "a/scale", tempo: 80, start: "C3", end: "C5", direction: "up", lowest, highest }],
  };
  if (seconds !== undefined) record.seconds = seconds;
  return record;
}

const midi = (name: string): number => parseNote(name) as number;

describe("weekStart", () => {
  it("is the local Monday at midnight", () => {
    expect(weekStart(local(12, 2))).toEqual(local(11, 30, 0));
    expect(weekStart(local(11, 30, 0))).toEqual(local(11, 30, 0));
  });

  it("puts a Sunday night in the week that is ending", () => {
    expect(weekStart(new Date(2026, 11, 6, 23, 59))).toEqual(local(11, 30, 0));
    expect(weekStart(new Date(2026, 11, 7, 0, 1))).toEqual(local(12, 7, 0));
  });
});

describe("summarise: the bands", () => {
  it("has one week for each week of the period, this one last, starting on a Monday", () => {
    const { weeks } = summarise([], "4w", now);
    expect(weeks.map((week) => week.start)).toEqual([local(11, 9, 0), local(11, 16, 0), local(11, 23, 0), local(11, 30, 0)]);
    expect(summarise([], "8w", now).weeks).toHaveLength(8);
  });

  it("takes the lowest and the highest note of the comfortable and easy sessions of a week", () => {
    const records = [
      session(local(12, 1), "comfortable", "C3", "G4"),
      session(local(12, 2, 8), "easy", "A2", "E4"),
      session(local(12, 2, 9), "easy", "D3", "A4"),
    ];
    const [week] = summarise(records, "4w", now).weeks.slice(-1);
    expect(week).toMatchObject({ lowest: midi("A2"), highest: midi("A4"), sessions: 3 });
  });

  it("is not moved by a session rated a bit hard or too hard, but the session still counts", () => {
    const records = [session(local(12, 1), "comfortable", "C3", "G4"), session(local(12, 2, 8), "a-bit-hard", "A1", "C6"), session(local(12, 2, 9), "too-hard", "A1", "C6")];
    const summary = summarise(records, "4w", now);
    expect(summary.weeks.at(-1)).toMatchObject({ lowest: midi("C3"), highest: midi("G4"), sessions: 3 });
    expect(summary.sessions).toBe(3);
  });

  it("leaves a gap for a week with no session, and for one whose sessions were all hard", () => {
    const records = [session(local(11, 10), "comfortable", "C3", "G4"), session(local(11, 24), "too-hard", "C3", "G5"), session(local(12, 1), "easy", "C3", "A4")];
    const { weeks } = summarise(records, "4w", now);
    expect(weeks.map((week) => [week.lowest, week.highest, week.sessions])).toEqual([
      [midi("C3"), midi("G4"), 1],
      [undefined, undefined, 0],
      [undefined, undefined, 1],
      [midi("C3"), midi("A4"), 1],
    ]);
  });

  it("compares notes as MIDI numbers, not as names", () => {
    // By name "A4" sorts before "C3" and "C10" before "C3", but A4 is the higher note.
    const records = [session(local(12, 1), "easy", "C3", "C3"), session(local(12, 2), "easy", "A4", "A4")];
    const week = summarise(records, "4w", now).weeks.at(-1);
    expect(week).toMatchObject({ lowest: midi("C3"), highest: midi("A4") });
  });

  it("puts a session in the week of its local date", () => {
    const records = [session(new Date(2026, 11, 6, 23, 30), "easy", "C3", "G3"), session(new Date(2026, 11, 7, 0, 30), "easy", "C3", "G3")];
    const { weeks } = summarise(records, "4w", new Date(2026, 11, 8, 12));
    expect(weeks.slice(-2).map((week) => week.sessions)).toEqual([1, 1]);
  });
});

describe("summarise: the periods", () => {
  const records = [
    session(local(11, 8, 23), "easy", "C3", "G3"), // Sunday, the week before the 4 weeks
    session(local(11, 9, 1), "easy", "C3", "G3"), // Monday, the first day of the 4 weeks
    session(local(10, 11), "easy", "C3", "G3"), // Sunday, the week before the 8 weeks
    session(local(10, 12, 1), "easy", "C3", "G3"), // Monday, the first day of the 8 weeks
    session(local(12, 2), "easy", "C3", "G3"),
  ];

  it("cuts 4 weeks and 8 weeks at a Monday", () => {
    expect(summarise(records, "4w", now).sessions).toBe(2);
    expect(summarise(records, "8w", now).sessions).toBe(4);
  });

  it("covers all time from the week of the first session", () => {
    const all = summarise(records, "all", now);
    expect(all.sessions).toBe(5);
    expect(all.weeks[0]?.start).toEqual(local(10, 5, 0));
    expect(all.weeks.at(-1)?.start).toEqual(local(11, 30, 0));
    expect(all.weeks.length).toBe(9);
  });

  it("is this week alone for all time with no history", () => {
    expect(summarise([], "all", now).weeks.map((week) => week.start)).toEqual([local(11, 30, 0)]);
  });

  it("leaves out a session dated after this week", () => {
    const later = [...records, session(local(12, 8), "easy", "A2", "C6")];
    const summary = summarise(later, "all", now);
    expect(summary.sessions).toBe(5);
    expect(summary.weeks.at(-1)?.highest).toBe(midi("G3"));
  });
});

describe("summarise: the movement", () => {
  it("compares the first week that has a band with the last, for the top and the bottom", () => {
    const records = [
      session(local(11, 10), "comfortable", "A2", "C4"),
      session(local(11, 18), "a-bit-hard", "G2", "G5"),
      session(local(11, 25), "comfortable", "A2", "D4"),
      session(local(12, 1), "easy", "B2", "E4"),
    ];
    expect(summarise(records, "8w", now).movement).toEqual({
      top: { from: midi("C4"), to: midi("E4") },
      bottom: { from: midi("A2"), to: midi("B2") },
    });
  });

  it("is none with fewer than two weeks that have a band", () => {
    expect(summarise([], "8w", now).movement).toBeUndefined();
    expect(summarise([session(local(12, 1), "easy", "A2", "C4")], "8w", now).movement).toBeUndefined();
    const hard = [session(local(11, 10), "too-hard", "A2", "C4"), session(local(12, 1), "a-bit-hard", "A2", "C4")];
    expect(summarise(hard, "8w", now).movement).toBeUndefined();
  });

  it("only looks at the weeks of the period", () => {
    const records = [session(local(10, 1), "easy", "A2", "C4"), session(local(11, 10), "easy", "A2", "D4"), session(local(12, 1), "easy", "A2", "E4")];
    expect(summarise(records, "4w", now).movement?.top).toEqual({ from: midi("D4"), to: midi("E4") });
    expect(summarise(records, "all", now).movement?.top).toEqual({ from: midi("C4"), to: midi("E4") });
  });
});

describe("summarise: the sessions and the time", () => {
  it("lists the newest sessions first, five at most, with the top note of each whatever its rating", () => {
    const records = Array.from({ length: 7 }, (_, day) => session(local(11, 20 + day), day === 6 ? "too-hard" : "comfortable", "C3", day === 6 ? "C5" : "G3", 600, `r${day}`));
    const { recent, sessions } = summarise(records, "8w", now);
    expect(sessions).toBe(7);
    expect(recent.map((entry) => entry.played)).toEqual(["r6", "r5", "r4", "r3", "r2"]);
    expect(recent[0]).toMatchObject({ rating: "too-hard", top: midi("C5"), seconds: 600 });
    expect(recent[1]).toMatchObject({ top: midi("G3") });
  });

  it("takes the top of a session from the highest of its items", () => {
    const record = session(local(12, 1), "easy", "C3", "G3");
    record.items.push({ ...(record.items[0] as CheckinRecord["items"][number]), id: "a/siren", lowest: "D3", highest: "B4" });
    expect(summarise([record], "4w", now).recent[0]?.top).toBe(midi("B4"));
  });

  it("totals the time of the sessions that have it, whatever their rating", () => {
    const records = [session(local(12, 1), "easy", "C3", "G3", 600), session(local(12, 2), "too-hard", "C3", "G3", 300)];
    expect(summarise(records, "4w", now)).toMatchObject({ sessions: 2, seconds: 900, timed: 2 });
  });

  it("counts a record with no duration as a session and leaves it out of the time", () => {
    const records = [session(local(11, 25), "easy", "C3", "G3"), session(local(12, 1), "easy", "C3", "G3", 840)];
    const summary = summarise(records, "4w", now);
    expect(summary).toMatchObject({ sessions: 2, seconds: 840, timed: 1 });
    expect(summary.recent.map((entry) => entry.seconds)).toEqual([840, undefined]);
    expect(summarise([records[0] as CheckinRecord], "4w", now)).toMatchObject({ sessions: 1, seconds: 0, timed: 0 });
  });

  it("only counts the sessions of the period", () => {
    const records = [session(local(9, 1), "easy", "C3", "G3", 3000), session(local(12, 1), "easy", "C3", "G3", 600)];
    expect(summarise(records, "4w", now)).toMatchObject({ sessions: 1, seconds: 600, timed: 1 });
    expect(summarise(records, "all", now)).toMatchObject({ sessions: 2, seconds: 3600, timed: 2 });
  });

  it("does not change the records it was given", () => {
    const records = [session(local(11, 25), "easy", "C3", "G3"), session(local(12, 1), "easy", "C3", "G3")];
    const before = JSON.stringify(records);
    summarise(records, "all", now);
    expect(JSON.stringify(records)).toBe(before);
  });
});

describe("axisOf", () => {
  const week = (lowest: string, highest: string) => ({ start: now, sessions: 1, lowest: midi(lowest), highest: midi(highest) });

  it("is none when no week has a band", () => {
    expect(axisOf([])).toBeUndefined();
    expect(axisOf([{ start: now, sessions: 2 }])).toBeUndefined();
  });

  it("holds every band with two semitones around it", () => {
    const axis = axisOf([week("A2", "C4"), week("G2", "E5")]);
    expect(axis?.low).toBe(midi("G2") - 2);
    expect(axis?.high).toBe(midi("E5") + 2);
  });

  it("spans an octave at least, around a narrow range", () => {
    const axis = axisOf([week("C4", "C4")]);
    expect((axis?.high ?? 0) - (axis?.low ?? 0)).toBeGreaterThanOrEqual(12);
    expect(axis?.low).toBeLessThan(midi("C4"));
    expect(axis?.high).toBeGreaterThan(midi("C4"));
  });

  it("labels no more than eight notes, from the top down, inside the axis", () => {
    for (const [lowest, highest] of [["C4", "C4"], ["G2", "E5"], ["C2", "C6"]] as const) {
      const axis = axisOf([week(lowest, highest)]);
      const ticks = axis?.ticks ?? [];
      expect(ticks.length).toBeGreaterThan(0);
      expect(ticks.length).toBeLessThanOrEqual(8);
      expect(ticks).toEqual([...ticks].sort((a, b) => b - a));
      expect(Math.min(...ticks)).toBeGreaterThanOrEqual(axis?.low ?? 0);
      expect(Math.max(...ticks)).toBeLessThanOrEqual(axis?.high ?? 0);
    }
  });

  it("places a note as a percentage down from the top", () => {
    const axis = { low: 40, high: 60, ticks: [] };
    expect(offsetOf(axis, 60)).toBe(0);
    expect(offsetOf(axis, 40)).toBe(100);
    expect(offsetOf(axis, 55)).toBe(25);
  });
});

describe("minutesOf", () => {
  it("rounds to whole minutes, and is one for any time under a minute", () => {
    expect(minutesOf(0)).toBe(0);
    expect(minutesOf(5)).toBe(1);
    expect(minutesOf(89)).toBe(1);
    expect(minutesOf(90)).toBe(2);
    expect(minutesOf(840)).toBe(14);
  });
});

describe("playedKind", () => {
  it("tells an exercise, a library routine, a singer's own routine, a session of a plan and the Favourites routine apart", () => {
    expect(playedKind("plan/range-builder")).toBe("plan");
    expect(playedKind("warm-up/siren")).toBe("exercise");
    expect(playedKind("daily-warm-up")).toBe("routine");
    expect(playedKind("mine/r1abc")).toBe("mine");
    expect(playedKind("favourites")).toBe("favourites");
  });
});
