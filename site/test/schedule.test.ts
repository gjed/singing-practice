import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import {
  HORIZON_DAYS,
  MAX_EDITS,
  MAX_MOVES,
  MAX_STEP,
  editSession,
  moveSession,
  planPlayed,
  project,
  pruneAdjust,
  pruneMoves,
  schedule,
  sessionItems,
  skipSession,
  stepSession,
  unmoveSession,
  unsetEdit,
  withoutAdjust,
} from "../assets/js/schedule";
import type { ContentItem, Planned, SitePlan, Weekday } from "../assets/js/schedule";

/** A local date and time: days are the singer's own, so the tests build them the same way and hold in any time zone. */
const local = (month: number, day: number, hour = 12, minute = 0, year = 2026): Date => new Date(year, month - 1, day, hour, minute);

const ymd = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const MON = 1;
const WED = 3;
const FRI = 5;
const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5];

function plan(overrides: Partial<SitePlan> = {}): SitePlan {
  return {
    id: "range-builder",
    title: "Range builder",
    translations: {},
    weeks: 6,
    sessionsPerWeek: 2,
    session: [
      { kind: "exercise", id: "warm-up/siren", seconds: 120 },
      { kind: "pause", seconds: 15 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "90", direction: "up" }, progress: { end: 1, tempo: 4 }, seconds: 180 },
    ],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
    ...overrides,
  };
}

/** Monday 7 December 2026, the start of most tests. */
const START = "2026-12-07";
const choice = (days: Weekday[] = [MON, WED, FRI], start = START): Planned => ({ id: "range-builder", plan: "range-builder", start, days });

function session(when: Date, rating: Rating = "comfortable", played = planPlayed("range-builder")): CheckinRecord {
  return {
    at: when.toISOString(),
    played,
    rating,
    items: [{ id: "range/major-arpeggio", tempo: 90, start: "C3", end: "C5", direction: "up", lowest: "C3", highest: "G4" }],
  };
}

/** `count` sessions on consecutive days from Monday 7 December, each rated `rating`. */
const run = (count: number, rating: Rating = "comfortable", from = 7): CheckinRecord[] =>
  Array.from({ length: count }, (_, index) => session(local(12, from + index, 18), rating));

describe("planPlayed", () => {
  it("is plan/<id> of the instance", () => {
    expect(planPlayed("range-builder")).toBe("plan/range-builder");
    expect(planPlayed("p1k2j3h4g5f")).toBe("plan/p1k2j3h4g5f");
  });
});

describe("schedule: the first day", () => {
  const first = schedule(plan(), choice(), [], local(12, 7, 9));

  it("is a practice day with the first session due, at level 0", () => {
    expect(first).toMatchObject({
      started: true,
      practiceDay: true,
      doneToday: false,
      due: true,
      next: "2026-12-09",
      week: 1,
      level: 0,
      weeks: 6,
      sessionsDone: 0,
      sessionsPerWeek: 2,
      finished: false,
    });
  });

  it("lists the items with their own settings and no offsets yet", () => {
    expect(first.items).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: {}, offsets: { end: 0, tempo: 0 }, seconds: 120 },
      { kind: "pause", seconds: 15 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "90", direction: "up" }, offsets: { end: 0, tempo: 0 }, seconds: 180 },
    ]);
  });

  it("climbs one entry per week with the offsets of the first item that has a progress", () => {
    expect(first.climb).toEqual([
      { week: 1, level: 0, state: "current", end: 0, tempo: 0 },
      { week: 2, level: 1, state: "to-come", end: 1, tempo: 4 },
      { week: 3, level: 2, state: "to-come", end: 2, tempo: 8 },
      { week: 4, level: 3, state: "to-come", end: 3, tempo: 12 },
      { week: 5, level: 4, state: "to-come", end: 4, tempo: 16 },
      { week: 6, level: 5, state: "to-come", end: 5, tempo: 20 },
    ]);
  });

  it("does not share the settings of the plan with the schedule", () => {
    const item = first.items[2];
    if (item?.kind !== "exercise") throw new Error("expected an exercise");
    item.settings["tempo"] = "1";
    expect(schedule(plan(), choice(), [], local(12, 7, 9)).items[2]).toMatchObject({ settings: { tempo: "90" } });
  });

  it("has no climb offsets for a plan whose items have no progress", () => {
    const flat = plan({ session: [{ kind: "exercise", id: "warm-up/siren", seconds: 60 }] });
    expect(schedule(flat, choice(), [], local(12, 7)).climb.map(({ end, tempo }) => [end, tempo])).toEqual(Array(6).fill([0, 0]));
  });
});

describe("schedule: practice days", () => {
  it("is not a practice day on a day that is not chosen, and names the next one", () => {
    const tuesday = schedule(plan(), choice(), [], local(12, 8));
    expect(tuesday).toMatchObject({ practiceDay: false, due: false, next: "2026-12-09" });
    expect(schedule(plan(), choice(), [], local(12, 11))).toMatchObject({ practiceDay: true, next: "2026-12-14" });
  });

  it("skips the weekend when only weekdays are chosen", () => {
    const friday = schedule(plan(), choice(WEEKDAYS), [], local(12, 11));
    expect(friday).toMatchObject({ practiceDay: true, next: "2026-12-14" });
    expect(schedule(plan(), choice(WEEKDAYS), [], local(12, 12))).toMatchObject({ practiceDay: false, due: false, next: "2026-12-14" });
    expect(schedule(plan(), choice(WEEKDAYS), [], local(12, 13))).toMatchObject({ practiceDay: false, next: "2026-12-14" });
  });

  it("has no next day when there are no practice days", () => {
    expect(schedule(plan(), choice([]), [], local(12, 9))).toMatchObject({ practiceDay: false, due: false, next: null });
  });

  it("is done for the day once a session was sung, even on a day that is not a practice day", () => {
    const sung = [session(local(12, 8, 18))];
    expect(schedule(plan(), choice(), sung, local(12, 8, 20))).toMatchObject({ doneToday: true, due: false, sessionsDone: 1 });
    expect(schedule(plan(), choice(), [session(local(12, 7, 18))], local(12, 7, 20))).toMatchObject({ practiceDay: true, doneToday: true, due: false });
  });
});

describe("schedule: a missed day", () => {
  const monday = [session(local(12, 7, 18))];

  it("moves the session to the next practice day, which is not today", () => {
    const thursday = schedule(plan(), choice(), monday, local(12, 10));
    expect(thursday).toMatchObject({ practiceDay: false, due: false, next: "2026-12-11", sessionsDone: 1 });
  });

  it("is due on the next practice day as the next session, not the one after", () => {
    const friday = schedule(plan(), choice(), monday, local(12, 11, 8));
    expect(friday).toMatchObject({ practiceDay: true, due: true, week: 1, sessionsDone: 1 });
  });

  it("is never doubled: singing the late session finishes the week, and that is all that day asks", () => {
    const sung = [...monday, session(local(12, 11, 18))];
    const friday = schedule(plan(), choice(), sung, local(12, 11, 20));
    expect(friday).toMatchObject({ doneToday: true, due: false, week: 2, level: 1, sessionsDone: 0 });
  });

  it("counts a second session on the same day once, the first one", () => {
    const sung = [session(local(12, 7, 20), "easy"), session(local(12, 7, 9), "too-hard")];
    expect(schedule(plan(), choice(), sung, local(12, 7, 21))).toMatchObject({ week: 1, sessionsDone: 0, doneToday: true });
    const twice = [session(local(12, 7, 9)), session(local(12, 7, 20))];
    expect(schedule(plan(), choice(), twice, local(12, 8))).toMatchObject({ week: 1, sessionsDone: 1 });
  });

  it("does not depend on the order of the check-ins", () => {
    const sung = [session(local(12, 9, 18), "easy"), session(local(12, 7, 18), "too-hard")];
    expect(schedule(plan(), choice(), sung, local(12, 10))).toMatchObject({ week: 1, sessionsDone: 1 });
  });
});

describe("schedule: the week", () => {
  it("is not over with too few sessions, however many calendar weeks go by", () => {
    const sessionsOfFour = plan({ sessionsPerWeek: 4 });
    const three = [7, 9, 11].map((day) => session(local(12, day, 18)));
    const later = schedule(sessionsOfFour, choice(), three, local(12, 28));
    expect(later).toMatchObject({ week: 1, level: 0, sessionsDone: 3, sessionsPerWeek: 4, due: true });
    expect(later.climb[0]).toMatchObject({ state: "current" });
  });

  it("is done after its sessions, on whatever day that is", () => {
    const sung = [session(local(12, 9, 18)), session(local(12, 12, 18))];
    expect(schedule(plan(), choice(), sung, local(12, 14))).toMatchObject({ week: 2, sessionsDone: 0, level: 1 });
  });
});

describe("schedule: the level", () => {
  it("goes up after a week of advancing sessions, and the items carry its offsets", () => {
    const sung = run(2, "comfortable");
    const week2 = schedule(plan(), choice(), sung, local(12, 14));
    expect(week2).toMatchObject({ week: 2, level: 1, sessionsDone: 0 });
    expect(week2.items[2]).toMatchObject({ offsets: { end: 1, tempo: 4 }, settings: { tempo: "90", direction: "up" } });
    expect(week2.items[0]).toMatchObject({ offsets: { end: 0, tempo: 0 } });
    expect(week2.climb.slice(0, 3)).toEqual([
      { week: 1, level: 0, state: "done", end: 0, tempo: 0 },
      { week: 2, level: 1, state: "current", end: 1, tempo: 4 },
      { week: 3, level: 2, state: "to-come", end: 2, tempo: 8 },
    ]);
  });

  it("scales the offsets by the level", () => {
    const week4 = schedule(plan(), choice(), run(6, "easy"), local(12, 20));
    expect(week4).toMatchObject({ week: 4, level: 3 });
    expect(week4.items[2]).toMatchObject({ offsets: { end: 3, tempo: 12 } });
  });

  it("is held by a session rated in hold: it does not count, and the next session is the same one at the same level", () => {
    const sung = [session(local(12, 7, 18), "comfortable"), session(local(12, 9, 18), "too-hard")];
    const wednesday = schedule(plan(), choice(), sung, local(12, 11));
    expect(wednesday).toMatchObject({ week: 1, level: 0, sessionsDone: 1, due: true });
  });

  it("does not climb after a week with a session rated in hold, even when the week is then filled with advancing ones", () => {
    const sung = [session(local(12, 7, 18), "comfortable"), session(local(12, 9, 18), "too-hard"), session(local(12, 11, 18), "comfortable")];
    const next = schedule(plan(), choice(), sung, local(12, 14));
    expect(next).toMatchObject({ week: 2, level: 0, sessionsDone: 0 });
    expect(next.climb.map((week) => week.level)).toEqual([0, 0, 1, 2, 3, 4]);
  });

  it("never climbs sooner for a harder rating than for a milder one", () => {
    const week = (second: Rating): number => {
      const sung = [session(local(12, 7, 18), "easy"), session(local(12, 9, 18), second), session(local(12, 11, 18), "easy"), session(local(12, 14, 18), "easy")];
      return schedule(plan(), choice(), sung, local(12, 16)).level;
    };
    const levels = ["easy", "comfortable", "a-bit-hard", "too-hard"].map((rating) => week(rating as Rating));
    expect(levels).toEqual([2, 2, 1, 0]);
  });

  it("spoils only the week it falls in", () => {
    const sung = [...run(2, "easy"), session(local(12, 14, 18), "too-hard"), ...run(2, "easy", 15)];
    expect(schedule(plan(), choice(), sung, local(12, 20))).toMatchObject({ week: 3, level: 1, sessionsDone: 0 });
    const after = [...sung, ...run(2, "easy", 17)];
    expect(schedule(plan(), choice(), after, local(12, 25))).toMatchObject({ week: 4, level: 2 });
  });

  it("keeps the level for a week when a session counted but was rated in neither list", () => {
    const sung = [session(local(12, 7, 18), "easy"), session(local(12, 9, 18), "a-bit-hard")];
    const next = schedule(plan(), choice(), sung, local(12, 14));
    expect(next).toMatchObject({ week: 2, level: 0, sessionsDone: 0 });
    expect(next.items[2]).toMatchObject({ offsets: { end: 0, tempo: 0 } });
    expect(next.climb.map((week) => [week.week, week.level, week.state])).toEqual([
      [1, 0, "done"],
      [2, 0, "current"],
      [3, 1, "to-come"],
      [4, 2, "to-come"],
      [5, 3, "to-come"],
      [6, 4, "to-come"],
    ]);
  });

  it("projects the weeks to come from a current week that has already been spoiled", () => {
    const sung = [...run(2, "easy"), session(local(12, 14, 18), "a-bit-hard")];
    const mid = schedule(plan(), choice(), sung, local(12, 15));
    expect(mid).toMatchObject({ week: 2, level: 1, sessionsDone: 1 });
    expect(mid.climb.map((week) => week.level)).toEqual([0, 1, 1, 2, 3, 4]);
  });

  it("never goes down: a hold after a level up changes nothing", () => {
    const sung = [...run(2), session(local(12, 14, 18), "too-hard"), session(local(12, 15, 18), "too-hard")];
    expect(schedule(plan(), choice(), sung, local(12, 16))).toMatchObject({ week: 2, level: 1, sessionsDone: 0 });
  });

  it("takes a rating in both lists as hold", () => {
    const both = plan({ rules: { advance: ["comfortable"], hold: ["comfortable"] } });
    expect(schedule(both, choice(), run(2), local(12, 14))).toMatchObject({ week: 1, sessionsDone: 0 });
  });
});

describe("schedule: which check-ins count", () => {
  it("leaves out those of another plan, of a routine, of an exercise and of a plan whose id starts the same", () => {
    const others = [
      session(local(12, 7, 18), "easy", "plan/agility-starter"),
      session(local(12, 8, 18), "easy", "plan/range-builder-2"),
      session(local(12, 9, 18), "easy", "daily-warm-up"),
      session(local(12, 10, 18), "easy", "mine/daily-warm-up"),
      session(local(12, 11, 18), "easy", "favourites"),
      session(local(12, 12, 18), "easy", "range/major-arpeggio"),
      session(local(12, 13, 18), "easy", "range-builder"),
    ];
    const result = schedule(plan(), choice(), others, local(12, 14));
    expect(result).toMatchObject({ week: 1, level: 0, sessionsDone: 0, doneToday: false });
  });

  it("leaves out a check-in of the plan from before the start day, and counts the one on it", () => {
    const sung = [session(local(12, 6, 23, 59), "easy"), session(local(12, 7, 0, 1), "easy")];
    expect(schedule(plan(), choice(), sung, local(12, 7, 12))).toMatchObject({ sessionsDone: 1, doneToday: true });
  });

  it("leaves out a record whose date cannot be read", () => {
    const broken = { ...session(local(12, 7, 18)), at: "not a date" };
    expect(schedule(plan(), choice(), [broken], local(12, 7, 20))).toMatchObject({ sessionsDone: 0 });
  });
});

describe("schedule: an ongoing plan", () => {
  const ongoing = plan({ weeks: undefined });

  it("has no end: it is never finished, and has no weeks", () => {
    const sung = run(40, "easy");
    const result = schedule(ongoing, choice(), sung, local(12, 60));
    expect(result.finished).toBe(false);
    expect(Object.hasOwn(result, "weeks")).toBe(false);
    expect(result).toMatchObject({ week: 21, level: 20, sessionsDone: 0 });
    expect(result.items).toHaveLength(3);
  });

  it("lists the weeks up to the current one", () => {
    expect(schedule(ongoing, choice(), [], local(12, 7)).climb).toEqual([{ week: 1, level: 0, state: "current", end: 0, tempo: 0 }]);
    const third = schedule(ongoing, choice(), run(4), local(12, 14)).climb;
    expect(third.map((week) => [week.week, week.state])).toEqual([
      [1, "done"],
      [2, "done"],
      [3, "current"],
    ]);
  });
});

describe("schedule: a start date in the future", () => {
  const sung = [session(local(12, 8, 18), "easy")];

  it("has nothing due, counts nothing before the start and names the start as the next day", () => {
    const early = schedule(plan(), choice([MON, WED, FRI], "2026-12-14"), sung, local(12, 9));
    expect(early).toMatchObject({ started: false, practiceDay: false, due: false, next: "2026-12-14", week: 1, level: 0, sessionsDone: 0 });
    expect(early.items).toHaveLength(3);
  });

  it("names the first practice day on or after the start when the start is not one", () => {
    const early = schedule(plan(), choice([MON, WED, FRI], "2026-12-15"), [], local(12, 9));
    expect(early).toMatchObject({ started: false, next: "2026-12-16" });
  });

  it("is a practice day on the start day itself, today being the start", () => {
    expect(schedule(plan(), choice([MON, WED, FRI], "2026-12-09"), sung, local(12, 9, 6))).toMatchObject({ started: true, practiceDay: true, due: true, sessionsDone: 0 });
  });

  it("rejects a start that is not a date", () => {
    expect(() => schedule(plan(), choice([MON], "2026-02-30"), [], local(12, 9))).toThrow(RangeError);
    expect(() => schedule(plan(), choice([MON], "7 December"), [], local(12, 9))).toThrow(RangeError);
  });
});

describe("schedule: a finished plan", () => {
  const short = plan({ weeks: 2 });

  it("is finished after its last week, with nothing due and the weeks all done", () => {
    const result = schedule(short, choice(), run(4, "easy"), local(12, 14));
    expect(result).toMatchObject({ finished: true, due: false, week: 2, level: 1, sessionsDone: 2, items: [] });
    expect(result.climb.map((week) => [week.week, week.level, week.state])).toEqual([
      [1, 0, "done"],
      [2, 1, "done"],
    ]);
  });

  it("is finished at the level reached, even when the last week was not clean", () => {
    const result = schedule(short, choice(), [...run(2, "easy"), ...run(2, "a-bit-hard", 14)], local(12, 21));
    expect(result).toMatchObject({ finished: true, level: 1 });
  });

  it("is not finished while the last week still has sessions to go", () => {
    const result = schedule(short, choice(), run(3, "easy"), local(12, 12));
    expect(result).toMatchObject({ finished: false, week: 2, sessionsDone: 1, due: false });
    expect(result.items).toHaveLength(3);
  });

  it("does not count sessions sung after the end", () => {
    const result = schedule(short, choice(), run(7, "easy"), local(12, 20));
    expect(result).toMatchObject({ finished: true, week: 2, level: 1, sessionsDone: 2 });
  });
});

describe("schedule: time zones and daylight saving", () => {
  it("puts a session late at night on the singer's own day, whatever the UTC date is", () => {
    const night = session(local(12, 7, 23, 30), "easy");
    expect(schedule(plan(), choice(), [night], local(12, 7, 23, 45))).toMatchObject({ doneToday: true, sessionsDone: 1 });
    expect(schedule(plan(), choice(), [night], local(12, 8, 0, 15))).toMatchObject({ doneToday: false, sessionsDone: 1 });
  });

  it("counts a session just after midnight as that day's, before the start day's end too", () => {
    const early = session(local(12, 7, 0, 5), "easy");
    expect(schedule(plan(), choice(), [early], local(12, 7, 6))).toMatchObject({ doneToday: true, sessionsDone: 1 });
    const lateBefore = session(local(12, 6, 23, 55), "easy");
    expect(schedule(plan(), choice(), [lateBefore], local(12, 7, 6))).toMatchObject({ sessionsDone: 0 });
  });

  it("steps through the days of a clock change one calendar day at a time", () => {
    const all: Weekday[] = [0, 1, 2, 3, 4, 5, 6];
    // The clocks change in Europe on 25 October and 29 March, and in the United States on 1 November and 8 March.
    for (const [start, end] of [
      [new Date(2026, 9, 22), new Date(2026, 10, 3)],
      [new Date(2026, 2, 6), new Date(2026, 2, 31)],
    ] as const) {
      for (let day = new Date(start); day < end; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
        const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
        const evening = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 30);
        expect(schedule(plan(), choice(all, ymd(start)), [], evening)).toMatchObject({ practiceDay: true, next: ymd(next) });
      }
    }
  });

  it("keeps the weekday of a practice day across a clock change", () => {
    // Monday 26 October 2026, the day after the clocks change in Europe.
    const afterChange = schedule(plan(), choice([MON], "2026-10-19"), [session(new Date(2026, 9, 19, 18))], new Date(2026, 9, 26, 0, 30));
    expect(afterChange).toMatchObject({ practiceDay: true, due: true, sessionsDone: 1, next: "2026-11-02" });
  });
});

describe("schedule: several planned instances", () => {
  const agility = (): SitePlan => plan({ id: "agility-starter", title: "Agility starter", weeks: undefined, sessionsPerWeek: 3, session: [{ kind: "exercise", id: "warm-up/siren", seconds: 120 }] });
  const sung = (id: string, count: number, rating: Rating = "easy", from = 7): CheckinRecord[] =>
    Array.from({ length: count }, (_, index) => session(local(12, from + index, 18), rating, planPlayed(id)));

  it("runs two instances from two plans side by side, each with its own next session and level", () => {
    const [first, second]: Planned[] = [
      { id: "range-builder", plan: "range-builder", start: START, days: [MON, WED, FRI] },
      { id: "agility-starter", plan: "agility-starter", start: START, days: [MON, WED, FRI] },
    ];
    // Four easy sessions of the first plan close its first two weeks; the second has one session of three.
    const checkins = [...sung("range-builder", 4), ...sung("agility-starter", 1)];
    const now = local(12, 14, 9);
    const a = schedule(plan(), first as Planned, checkins, now);
    const b = schedule(agility(), second as Planned, checkins, now);
    expect(a).toMatchObject({ week: 3, level: 2, sessionsDone: 0, due: true });
    expect(b).toMatchObject({ week: 1, level: 0, sessionsDone: 1, sessionsPerWeek: 3, due: true });
    expect(a.items).toHaveLength(3);
    expect(b.items).toHaveLength(1);
  });

  it("runs two instances of the same plan side by side, each counting only its own check-ins", () => {
    const [one, two] = [
      { id: "range-builder", plan: "range-builder", start: START, days: [MON, WED, FRI] },
      { id: "p1k2j3h4g5f", plan: "range-builder", start: START, days: [MON, WED, FRI] },
    ] as Planned[];
    const checkins = [...sung("range-builder", 4), ...sung("p1k2j3h4g5f", 1)];
    const now = local(12, 14, 9);
    expect(schedule(plan(), one as Planned, checkins, now)).toMatchObject({ week: 3, level: 2, sessionsDone: 0 });
    expect(schedule(plan(), two as Planned, checkins, now)).toMatchObject({ week: 1, level: 0, sessionsDone: 1 });
  });

  it("does not let a session sung for one instance be a session of another that overlaps it on the same day", () => {
    const [one, two] = [
      { id: "range-builder", plan: "range-builder", start: START, days: [MON] },
      { id: "p1k2j3h4g5f", plan: "range-builder", start: START, days: [MON] },
    ] as Planned[];
    const checkins = [session(local(12, 7, 18), "easy", planPlayed("p1k2j3h4g5f"))];
    const now = local(12, 7, 20);
    expect(schedule(plan(), one as Planned, checkins, now)).toMatchObject({ doneToday: false, due: true, sessionsDone: 0 });
    expect(schedule(plan(), two as Planned, checkins, now)).toMatchObject({ doneToday: true, due: false, sessionsDone: 1 });
  });

  it("moves a missed session of one instance on without moving the other", () => {
    const [one, two] = [
      { id: "range-builder", plan: "range-builder", start: START, days: [MON, WED, FRI] },
      { id: "p1k2j3h4g5f", plan: "range-builder", start: START, days: [MON, WED, FRI] },
    ] as Planned[];
    // Monday is sung for the first only; on Wednesday the first is at its second session, the second still at its first.
    const checkins = [session(local(12, 7, 18), "easy", planPlayed("range-builder"))];
    const now = local(12, 9, 9);
    expect(schedule(plan(), one as Planned, checkins, now)).toMatchObject({ sessionsDone: 1, due: true });
    expect(schedule(plan(), two as Planned, checkins, now)).toMatchObject({ sessionsDone: 0, due: true, next: "2026-12-11" });
  });

  it("gives the instance migrated from the single plan the same session and level its check-ins gave the plan", () => {
    // What a device held before the update: the choice with no id, and check-ins named `plan/<plan id>`.
    const before: Omit<Planned, "id"> = { plan: "range-builder", start: START, days: [MON, WED, FRI] };
    const checkins = [...run(2, "easy"), ...run(2, "comfortable", 14), session(local(12, 21, 18), "a-bit-hard")];
    const now = local(12, 23, 9);
    const migrated: Planned = { id: before.plan, ...before };
    const result = schedule(plan(), migrated, checkins, now);
    expect(result).toMatchObject({ week: 3, level: 2, sessionsDone: 1 });
    // The same instance under an id of its own has none of those sessions.
    expect(schedule(plan(), { ...migrated, id: "p1k2j3h4g5f" }, checkins, now)).toMatchObject({ week: 1, level: 0, sessionsDone: 0 });
  });
});

describe("project", () => {
  const days = (projection: ReturnType<typeof project>): string[] => projection.coming.map((one) => one.day);
  /** Monday 7 December 2026, the day the plan starts, with nothing sung: it is Mon, Wed, Fri, two sessions a week. */
  const first = project(plan(), choice(), [], local(12, 7, 9));

  it("puts the coming sessions on the practice days, two to a week, and goes up a level each week", () => {
    expect(days(first).slice(0, 7)).toEqual(["2026-12-07", "2026-12-09", "2026-12-11", "2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21"]);
    expect(first.coming.slice(0, 7).map((one) => [one.week, one.n, one.level])).toEqual([
      [1, 1, 0],
      [1, 2, 0],
      [2, 1, 1],
      [2, 2, 1],
      [3, 1, 2],
      [3, 2, 2],
      [4, 1, 3],
    ]);
    expect(first.past).toEqual([]);
  });

  it("gives each coming session the plan's items at its level", () => {
    expect(first.coming[4]?.items).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: {}, offsets: { end: 0, tempo: 0 }, seconds: 120 },
      { kind: "pause", seconds: 15 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "90", direction: "up" }, offsets: { end: 2, tempo: 8 }, seconds: 180 },
    ]);
  });

  it("starts with the session schedule() says is next, at the level it says", () => {
    for (const [now, checkins] of [
      [local(12, 7, 9), []],
      [local(12, 8, 9), run(1)],
      [local(12, 10, 9), run(2)],
      [local(12, 16, 9), [...run(2, "easy"), session(local(12, 14), "comfortable")]],
    ] as const) {
      const state = schedule(plan(), choice(), checkins, now);
      const next = project(plan(), choice(), checkins, now).coming[0];
      expect(next?.day).toBe(state.due ? ymd(now) : state.next);
      expect(next).toMatchObject({ week: state.week, n: state.sessionsDone + 1, level: state.level });
      expect(next?.items).toEqual(state.items);
    }
  });

  it("agrees with the climb schedule() reports for every week to come", () => {
    for (const checkins of [[], run(2), [...run(1), session(local(12, 8), "a-bit-hard")], [...run(1), session(local(12, 8), "too-hard")]]) {
      const now = local(12, 10, 9);
      const climb = schedule(plan(), choice(), checkins, now).climb;
      const projected = project(plan(), choice(), checkins, now).weeks;
      for (const week of projected) expect(week).toMatchObject({ level: climb[week.week - 1]?.level, end: climb[week.week - 1]?.end, tempo: climb[week.week - 1]?.tempo });
    }
  });

  it("lists the past sessions as the scheduler counts them, the first of each day", () => {
    const checkins = [session(local(12, 7, 8), "easy"), session(local(12, 7, 19), "too-hard"), session(local(12, 9), "comfortable"), session(local(12, 5), "easy")];
    const projection = project(plan(), choice(), checkins, local(12, 10, 9));
    expect(projection.past).toEqual([
      { day: "2026-12-07", rating: "easy" },
      { day: "2026-12-09", rating: "comfortable" },
    ]);
    expect(projection.coming[0]).toMatchObject({ day: "2026-12-11", week: 2, n: 1, level: 1 });
  });

  it("moves the coming sessions to the next practice days after a missed day", () => {
    const onTime = project(plan(), choice(), run(1), local(12, 8, 9));
    expect(days(onTime).slice(0, 3)).toEqual(["2026-12-09", "2026-12-11", "2026-12-14"]);
    // Wednesday passes without a session: on Thursday the next one is Friday's, and the rest follow it.
    const missed = project(plan(), choice(), run(1), local(12, 10, 9));
    expect(days(missed).slice(0, 4)).toEqual(["2026-12-11", "2026-12-14", "2026-12-16", "2026-12-18"]);
    expect(missed.coming.slice(0, 4).map((one) => [one.week, one.n])).toEqual([
      [1, 2],
      [2, 1],
      [2, 2],
      [3, 1],
    ]);
    // Today is a practice day not yet sung: today's is the first coming session.
    expect(days(project(plan(), choice(), run(1), local(12, 9, 9))).slice(0, 2)).toEqual(["2026-12-09", "2026-12-11"]);
    // Sung today: the next one is the next practice day.
    expect(days(project(plan(), choice(), [session(local(12, 7, 8))], local(12, 7, 20))).slice(0, 2)).toEqual(["2026-12-09", "2026-12-11"]);
  });

  it("repeats a held session and keeps the level in the sung past, then assumes the climb from there on", () => {
    // Week 1: one session comfortable, one too hard. The week is not over, and it is spoiled.
    const checkins = [session(local(12, 7, 18)), session(local(12, 9, 18), "too-hard")];
    const projection = project(plan(), choice(), checkins, local(12, 10, 9));
    expect(projection.past.map((one) => one.rating)).toEqual(["comfortable", "too-hard"]);
    // The held session does not count: the same session, n = 2 of week 1, is next, at level 0.
    expect(projection.coming.slice(0, 4).map((one) => [one.day, one.week, one.n, one.level])).toEqual([
      ["2026-12-11", 1, 2, 0],
      ["2026-12-14", 2, 1, 0],
      ["2026-12-16", 2, 2, 0],
      ["2026-12-18", 3, 1, 1],
    ]);
    // Week 2 stays at level 0 because of the spoiled week 1; the weeks after go up again, one level each.
    expect(projection.weeks.slice(0, 4).map((week) => week.level)).toEqual([0, 0, 1, 2]);
  });

  it("dates the current week from its first session, sung days included, and the weeks after it from their own", () => {
    // Week 1 began on Monday 7 December with a session rated too hard, which does not count but falls in it; Wednesday's counted.
    const checkins = [session(local(12, 7, 18), "too-hard"), session(local(12, 9, 18))];
    const projection = project(plan(), choice(), checkins, local(12, 11, 9));
    expect(projection.weeks.slice(0, 3).map((week) => [week.week, week.current, week.days])).toEqual([
      [1, true, ["2026-12-07", "2026-12-09", "2026-12-11"]],
      [2, false, ["2026-12-14", "2026-12-16"]],
      [3, false, ["2026-12-18", "2026-12-21"]],
    ]);
    // A week that just began has none of the previous week's days.
    const later = project(plan(), choice(), run(2), local(12, 11, 9));
    expect(later.weeks[0]).toMatchObject({ week: 2, current: true, days: ["2026-12-11", "2026-12-14"] });
  });

  it("projects a start in the future from the first practice day on or after it", () => {
    const projection = project(plan(), choice([MON, WED, FRI], "2026-12-16"), [], local(12, 7, 9));
    expect(days(projection).slice(0, 3)).toEqual(["2026-12-16", "2026-12-18", "2026-12-21"]);
    expect(projection.coming[0]).toMatchObject({ week: 1, n: 1, level: 0 });
    expect(projection.past).toEqual([]);
    // The start day is not a practice day: the first session is on the first practice day after it.
    expect(days(project(plan(), choice([MON, WED, FRI], "2026-12-15"), [], local(12, 7, 9)))[0]).toBe("2026-12-16");
  });

  it("counts the horizon from the start day when that is later than today, so a far start is still projected", () => {
    const far = project(plan(), choice([MON, WED, FRI], "2027-06-07"), [], local(12, 7, 9));
    expect(far.horizon).toBe(ymd(new Date(2027, 5, 7 + HORIZON_DAYS)));
    expect(days(far).slice(0, 3)).toEqual(["2027-06-07", "2027-06-09", "2027-06-11"]);
    expect(far.weeks).toHaveLength(6);
  });

  it("stops a plan with weeks at its last week", () => {
    const projection = project(plan({ weeks: 3 }), choice(), [], local(12, 7, 9));
    expect(projection.coming).toHaveLength(6);
    expect(days(projection).at(-1)).toBe("2026-12-18");
    expect(projection.weeks.map((week) => week.week)).toEqual([1, 2, 3]);
  });

  it("projects nothing for a plan that is finished, or for a singer with no practice day", () => {
    expect(project(plan({ weeks: 1 }), choice(), run(2), local(12, 20, 9)).coming).toEqual([]);
    expect(project(plan(), choice([]), [], local(12, 7, 9))).toMatchObject({ coming: [], weeks: [] });
  });

  it("stops a plan without weeks at the horizon, whatever week that is", () => {
    const ongoing = plan();
    delete ongoing.weeks;
    const now = local(12, 7, 9);
    const projection = project(ongoing, choice(), [], now);
    const horizon = ymd(new Date(2026, 11, 7 + HORIZON_DAYS));
    expect(projection.horizon).toBe(horizon);
    expect(days(projection).every((day) => day <= horizon)).toBe(true);
    // Mon, Wed, Fri up to 1 March 2027 (the horizon is a Monday): 12 weeks of three days, and the Monday after them.
    expect(projection.coming).toHaveLength(37);
    expect(days(projection).at(-1)).toBe(horizon);
    expect(projection.weeks.at(-1)).toMatchObject({ week: 19, level: 18 });
  });

  it("keeps the sessions of two instances apart, of two plans and of the same plan", () => {
    const other = plan({ id: "agility", title: "Agility", weeks: 2, sessionsPerWeek: 1, session: [{ kind: "exercise", id: "range/scale", progress: { tempo: 5 }, seconds: 60 }] });
    const evening: Planned = { id: "evening", plan: "range-builder", start: "2026-12-08", days: [2, 4] };
    const agility: Planned = { id: "agility", plan: "agility", start: "2026-12-07", days: [MON] };
    const checkins = [...run(1), session(local(12, 8, 19), "easy", planPlayed("evening"))];
    const now = local(12, 9, 9);
    const a = project(plan(), choice(), checkins, now);
    const b = project(plan(), evening, checkins, now);
    const c = project(other, agility, checkins, now);
    expect(days(a).slice(0, 3)).toEqual(["2026-12-09", "2026-12-11", "2026-12-14"]);
    expect(a.past).toEqual([{ day: "2026-12-07", rating: "comfortable" }]);
    expect(days(b).slice(0, 3)).toEqual(["2026-12-10", "2026-12-15", "2026-12-17"]);
    expect(b.past).toEqual([{ day: "2026-12-08", rating: "easy" }]);
    expect(b.coming[0]).toMatchObject({ week: 1, n: 2 });
    expect(days(c)).toEqual(["2026-12-14", "2026-12-21"]);
    expect(c.past).toEqual([]);
    expect(c.coming.map((one) => one.level)).toEqual([0, 1]);
    expect(c.coming[1]?.items).toEqual([{ kind: "exercise", id: "range/scale", settings: {}, offsets: { end: 0, tempo: 5 }, seconds: 60 }]);
  });
});

describe("moved and skipped sessions", () => {
  const moved = (moves: Record<string, string>, id = "range-builder"): Planned => ({ ...choice(), id, moves });
  const days = (projection: ReturnType<typeof project>): string[] => projection.coming.map((one) => one.day);
  const plain = days(project(plan(), choice(), [], local(12, 7, 9)));

  it("puts a session moved to a later day there, and every later session after it on the next practice days, at the same levels", () => {
    // Session 2 is Wednesday the 9th; moved to Saturday the 12th, the next ones are Monday the 14th and on.
    const projection = project(plan(), moved({ "2": "2026-12-12" }), [], local(12, 7, 9));
    expect(days(projection).slice(0, 5)).toEqual(["2026-12-07", "2026-12-12", "2026-12-14", "2026-12-16", "2026-12-18"]);
    expect(projection.coming.slice(0, 5).map((one) => [one.session, one.week, one.n, one.level, one.moved])).toEqual([
      [1, 1, 1, 0, false],
      [2, 1, 2, 0, true],
      [3, 2, 1, 1, false],
      [4, 2, 2, 1, false],
      [5, 3, 1, 2, false],
    ]);
    expect(projection.weeks[0]?.days).toEqual(["2026-12-07", "2026-12-12"]);
  });

  it("puts a skipped session on the next practice day and shifts the rest, with the level unchanged and no session lost or doubled", () => {
    const skipped = skipSession(plan(), choice(), [], local(12, 7, 9), 2) as Planned;
    expect(skipped.moves).toEqual({ "2": "2026-12-11" });
    const before = project(plan(), choice(), [], local(12, 7, 9));
    const after = project(plan(), skipped, [], local(12, 7, 9));
    expect(days(after).slice(0, 5)).toEqual(["2026-12-07", "2026-12-11", "2026-12-14", "2026-12-16", "2026-12-18"]);
    // The same sessions, in the same order, at the same levels: every one a practice day later, none missing and none twice.
    expect(after.coming.map((one) => one.session)).toEqual(Array.from({ length: after.coming.length }, (_, index) => index + 1));
    expect(after.coming.slice(0, 20).map((one) => [one.session, one.week, one.n, one.level])).toEqual(before.coming.slice(0, 20).map((one) => [one.session, one.week, one.n, one.level]));
    expect(new Set(days(after)).size).toBe(after.coming.length);
    expect(schedule(plan(), skipped, [], local(12, 7, 9))).toMatchObject({ level: 0, week: 1, sessionsDone: 0 });
  });

  it("is not due today for the session moved away from today, and is due on the day it is moved to", () => {
    const away = moved({ "1": "2026-12-08" });
    expect(schedule(plan(), away, [], local(12, 7, 9))).toMatchObject({ due: false, practiceDay: true, next: "2026-12-08" });
    // A day that is not a practice day: the session is due all of it.
    expect(schedule(plan(), away, [], local(12, 8, 9))).toMatchObject({ due: true, practiceDay: false, doneToday: false, next: "2026-12-09" });
    expect(schedule(plan(), away, [], local(12, 8, 23, 59)).due).toBe(true);
    expect(schedule(plan(), away, [], local(12, 9, 9))).toMatchObject({ due: true, next: "2026-12-11" });
  });

  it("is due on a day it is moved onto that is not a practice day, and a practice day with nothing moved onto it is not due", () => {
    const onto = moved({ "2": "2026-12-12" });
    const sung = run(1);
    expect(schedule(plan(), onto, sung, local(12, 9, 9))).toMatchObject({ due: false, next: "2026-12-12" });
    expect(schedule(plan(), onto, sung, local(12, 12, 9))).toMatchObject({ due: true, next: "2026-12-14", level: 0, sessionsDone: 1 });
    expect(schedule(plan(), onto, sung, local(12, 14, 9))).toMatchObject({ due: true });
  });

  it("agrees with the projection on the session due and the one after, whatever is moved, skipped, sung or missed", () => {
    const cases: [Planned, CheckinRecord[], Date][] = [
      [choice(), [], local(12, 7, 9)],
      [moved({ "1": "2026-12-08" }), [], local(12, 7, 9)],
      [moved({ "1": "2026-12-08" }), [], local(12, 8, 9)],
      [moved({ "1": "2026-12-07" }), [], local(12, 7, 9)],
      [moved({ "1": "2026-12-06" }), [], local(12, 7, 9)],
      [moved({ "1": "2026-12-05" }), [], local(12, 8, 9)],
      [moved({ "1": "2026-12-09", "2": "2026-12-10" }), [], local(12, 9, 9)],
      [moved({ "2": "2026-12-12" }), run(1), local(12, 12, 9)],
      [moved({ "2": "2026-12-12" }), run(1), local(12, 13, 9)],
      [moved({ "2": "2026-12-12", "3": "2026-12-13" }), run(1), local(12, 12, 9)],
      [moved({ "2": "2026-12-09" }), run(1), local(12, 8, 9)],
      [moved({ "2": "2026-12-08" }), run(1), local(12, 7, 20)],
      [moved({ "3": "2026-12-11" }), run(2), local(12, 11, 9)],
      [{ ...moved({ "1": "2026-12-20" }), start: "2026-12-14" }, [], local(12, 8, 9)],
      [{ ...moved({ "1": "2026-12-11" }), start: "2026-12-14" }, [], local(12, 8, 9)],
      [{ ...moved({ "1": "2026-12-14" }), days: [] }, [], local(12, 14, 9)],
    ];
    for (const [planned, checkins, now] of cases) {
      const state = schedule(plan(), planned, checkins, now);
      const projection = project(plan(), planned, checkins, now);
      const today = ymd(now);
      expect(projection.coming[0]?.day === today, `${JSON.stringify(planned)} on ${today}`).toBe(state.due);
      const later = projection.coming.find((one) => one.day > today);
      expect(later?.day ?? null, `${JSON.stringify(planned)} on ${today}`).toBe(state.next);
      expect(projection.coming[0]?.level).toBe(state.level);
    }
  });

  it("does not honour a move to before today, before the start or before the session ahead of it: the session falls on its practice day, as a missed one", () => {
    expect(days(project(plan(), moved({ "1": "2026-12-05" }), [], local(12, 8, 9))).slice(0, 2)).toEqual(["2026-12-09", "2026-12-11"]);
    expect(schedule(plan(), moved({ "1": "2026-12-05" }), [], local(12, 9, 9)).due).toBe(true);
    // Session 2 moved to the day of session 1 or before it: it follows session 1 on a practice day.
    expect(days(project(plan(), moved({ "1": "2026-12-12", "2": "2026-12-12" }), [], local(12, 7, 9))).slice(0, 3)).toEqual(["2026-12-12", "2026-12-14", "2026-12-16"]);
    expect(project(plan(), moved({ "1": "2026-12-12", "2": "2026-12-12" }), [], local(12, 7, 9)).coming[1]?.moved).toBe(false);
    // The start day, and a day already sung today.
    expect(days(project(plan(), { ...moved({ "1": "2026-12-08" }), start: "2026-12-14" }, [], local(12, 7, 9))).slice(0, 2)).toEqual(["2026-12-14", "2026-12-16"]);
    expect(days(project(plan(), moved({ "2": "2026-12-07" }), run(1), local(12, 7, 20))).slice(0, 2)).toEqual(["2026-12-09", "2026-12-11"]);
  });

  it("ignores the move of a session already sung, and the one that follows is as it was", () => {
    const stale = moved({ "1": "2026-12-20", "2": "2026-12-12" });
    expect(days(project(plan(), stale, run(1), local(12, 8, 9))).slice(0, 2)).toEqual(["2026-12-12", "2026-12-14"]);
    expect(schedule(plan(), stale, run(1), local(12, 8, 9))).toMatchObject({ due: false, next: "2026-12-12" });
  });

  it("is the instance's own: two instances of one plan do not see each other's moves, and neither's check-ins", () => {
    const a = moved({ "1": "2026-12-08" }, "range-builder");
    const b = moved({}, "p1k2j3h4g5f");
    const checkins = [session(local(12, 7, 18), "comfortable", planPlayed("p1k2j3h4g5f"))];
    expect(schedule(plan(), a, checkins, local(12, 7, 9))).toMatchObject({ due: false, next: "2026-12-08", sessionsDone: 0 });
    expect(schedule(plan(), b, checkins, local(12, 7, 9))).toMatchObject({ due: false, doneToday: true, sessionsDone: 1 });
    expect(days(project(plan(), b, checkins, local(12, 8, 9))).slice(0, 2)).toEqual(["2026-12-09", "2026-12-11"]);
    expect(days(project(plan(), a, checkins, local(12, 8, 9))).slice(0, 2)).toEqual(["2026-12-08", "2026-12-09"]);
    expect(days(project(plan(), { ...b, moves: undefined }, [], local(12, 7, 9)))).toEqual(plain);
  });

  it("behaves as it always did for an instance with no moves, or an empty list of them", () => {
    expect(project(plan(), moved({}), [], local(12, 7, 9)).coming.map((one) => one.day)).toEqual(plain);
    expect(schedule(plan(), moved({}), run(2), local(12, 10, 9))).toEqual(schedule(plan(), choice(), run(2), local(12, 10, 9)));
    expect(schedule(plan(), { ...choice(), time: "19:30" }, run(2), local(12, 10, 9))).toEqual(schedule(plan(), choice(), run(2), local(12, 10, 9)));
  });

  it("keeps the level and the week of the sessions that were sung, whatever is moved after them", () => {
    const checkins = run(2, "easy", 7);
    const plainState = schedule(plan(), choice(), checkins, local(12, 14, 9));
    const state = schedule(plan(), moved({ "3": "2026-12-19", "4": "2026-12-23" }), checkins, local(12, 14, 9));
    expect([state.level, state.week, state.sessionsDone, state.climb]).toEqual([plainState.level, plainState.week, plainState.sessionsDone, plainState.climb]);
    expect(state.due).toBe(false);
  });

  it("has no practice day to skip to without one, and a move still places its session", () => {
    const none: Planned = { ...choice([]), moves: { "1": "2026-12-10" } };
    expect(skipSession(plan(), choice([]), [], local(12, 7, 9), 1)).toBeUndefined();
    expect(days(project(plan(), none, [], local(12, 7, 9)))).toEqual(["2026-12-10"]);
    expect(schedule(plan(), none, [], local(12, 10, 9)).due).toBe(true);
  });

  describe("moveSession and skipSession", () => {
    const now = local(12, 7, 9);

    it("move a session to a later day, to the day it is on now, or to an earlier one after the session before it", () => {
      expect(moveSession(plan(), choice(), [], now, 2, "2026-12-12")?.moves).toEqual({ "2": "2026-12-12" });
      expect(moveSession(plan(), choice(), [], now, 3, "2026-12-10")?.moves).toEqual({ "3": "2026-12-10" });
      expect(moveSession(plan(), choice(), [], now, 1, "2026-12-07")).toEqual(choice());
      expect(moveSession(plan(), choice(), [], now, 2, "2026-12-08")?.moves).toEqual({ "2": "2026-12-08" });
      const both = moveSession(plan(), moveSession(plan(), choice(), [], now, 2, "2026-12-12") as Planned, [], now, 4, "2026-12-20");
      expect(both?.moves).toEqual({ "2": "2026-12-12", "4": "2026-12-20" });
    });

    it("make no move of a session sent to the practice day it falls on, and remove the one it had, so that it follows the sessions ahead of it", () => {
      const once = moveSession(plan(), choice(), [], now, 3, "2026-12-12") as Planned;
      expect(moveSession(plan(), once, [], now, 3, "2026-12-11")).toEqual(choice());
      // After the skip of session 1, session 2 falls on Friday the 11th: sent there it is not moved, so it follows the session ahead of it.
      const skipped = skipSession(plan(), choice(), [], now, 1) as Planned;
      expect(moveSession(plan(), skipped, [], now, 2, "2026-12-11")).toEqual(skipped);
      expect(Object.keys(moveSession(plan(), choice(), [], now, 2, "2026-12-09") as Planned)).toEqual(["id", "plan", "start", "days"]);
      // A day that is not a practice day, or one that is not where it falls, is a move.
      expect(moveSession(plan(), choice(), [], now, 2, "2026-12-10")?.moves).toEqual({ "2": "2026-12-10" });
      expect(moveSession(plan(), choice(), [], now, 2, "2026-12-11")?.moves).toEqual({ "2": "2026-12-11" });
      // After an earlier skip the usual day of session 2 is Friday the 11th, so Wednesday is a move.
      expect(moveSession(plan(), skipped, [], now, 2, "2026-12-14")?.moves).toEqual({ "1": "2026-12-09", "2": "2026-12-14" });
      expect(moveSession(plan(), skipped, [], now, 2, "2026-12-09")).toBeUndefined();
    });

    it("refuse a session already sung, one that is not coming, and a day before today, before the session ahead of it or beyond the horizon", () => {
      const later = local(12, 10, 9);
      expect(moveSession(plan(), choice(), run(2), later, 1, "2026-12-20")).toBeUndefined();
      expect(moveSession(plan(), choice(), run(2), later, 2, "2026-12-20")).toBeUndefined();
      expect(skipSession(plan(), choice(), run(2), later, 2)).toBeUndefined();
      expect(moveSession(plan(), choice(), run(2), later, 3, "2026-12-20")?.moves).toEqual({ "3": "2026-12-20" });
      expect(moveSession(plan(), choice(), [], now, 0, "2026-12-20")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], now, 1.5, "2026-12-20")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], now, 9999, "2026-12-20")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], local(12, 9, 9), 1, "2026-12-08")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], now, 2, "2026-12-07")).toBeUndefined();
      expect(moveSession(plan(), choice(), run(1), local(12, 7, 20), 2, "2026-12-07")).toBeUndefined();
      expect(moveSession(plan(), { ...choice(), start: "2026-12-14" }, [], now, 1, "2026-12-11")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], now, 1, "2027-03-02")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], now, 1, "2026-02-30")).toBeUndefined();
      expect(moveSession(plan(), choice(), [], now, 1, "soon")).toBeUndefined();
      expect(moveSession(plan({ weeks: 1 }), choice(), run(2), local(12, 20, 9), 3, "2026-12-21")).toBeUndefined();
    });

    it("reach as far as the projection does, and no further", () => {
      const horizon = project(plan(), choice(), [], now).horizon;
      expect(horizon).toBe("2027-03-01");
      expect(moveSession(plan({ weeks: undefined }), choice(), [], now, 1, horizon)?.moves).toEqual({ "1": horizon });
      expect(moveSession(plan({ weeks: undefined }), choice(), [], now, 1, "2027-03-02")).toBeUndefined();
    });

    it("hold at most MAX_MOVES, and drop those of sessions already sung as they go", () => {
      const many = Object.fromEntries(Array.from({ length: MAX_MOVES }, (_, index) => [String(index + 3), "2027-01-01"]));
      expect(moveSession(plan({ weeks: undefined }), { ...choice(), moves: many }, [], now, 2, "2026-12-12")).toBeUndefined();
      const fewer = Object.fromEntries(Object.entries(many).slice(1));
      const pruned = moveSession(plan({ weeks: undefined }), { ...choice(), moves: { ...fewer, "1": "2026-12-08" } }, run(1), local(12, 8, 9), 2, "2026-12-12");
      expect(Object.keys(pruned?.moves ?? {})).toHaveLength(MAX_MOVES);
      expect(pruned?.moves).not.toHaveProperty("1");
    });

    it("skip to the next practice day after where the session is, a moved one included, and again", () => {
      const once = skipSession(plan(), choice(), [], now, 1) as Planned;
      expect(once.moves).toEqual({ "1": "2026-12-09" });
      const twice = skipSession(plan(), once, [], now, 1) as Planned;
      expect(twice.moves).toEqual({ "1": "2026-12-11" });
      const onWeekend = moveSession(plan(), choice(), [], now, 2, "2026-12-12") as Planned;
      expect(skipSession(plan(), onWeekend, [], now, 2)?.moves).toEqual({ "2": "2026-12-14" });
      expect(project(plan(), twice, [], now).coming[0]).toMatchObject({ day: "2026-12-11", moved: true });
    });

    it("never touch the instance given, and leave a record with no moves when the last one is undone", () => {
      const original = choice();
      const skipped = skipSession(plan(), original, [], now, 1) as Planned;
      expect(original).toEqual(choice());
      expect(Object.keys(original)).toEqual(["id", "plan", "start", "days"]);
      const undone = unmoveSession(skipped, 1);
      expect(undone).toEqual(original);
      expect(Object.keys(undone)).toEqual(["id", "plan", "start", "days"]);
      expect(days(project(plan(), undone, [], now))).toEqual(plain);
      expect(unmoveSession({ ...skipped, moves: { "1": "2026-12-09", "3": "2026-12-16" } }, 1).moves).toEqual({ "3": "2026-12-16" });
      expect(unmoveSession(original, 4)).toEqual(original);
    });

    it("keep the time of day of the instance, and its other keys", () => {
      const timed: Planned = { ...choice(), time: "19:30" };
      expect(skipSession(plan(), timed, [], now, 1)).toMatchObject({ time: "19:30", moves: { "1": "2026-12-09" } });
      expect(unmoveSession(skipSession(plan(), timed, [], now, 1) as Planned, 1)).toEqual(timed);
    });
  });

  describe("pruneMoves", () => {
    it("drops the moves of the sessions sung and keeps the rest, and gives back the same instance when there is nothing to drop", () => {
      const planned = moved({ "1": "2026-12-08", "2": "2026-12-12", "3": "2026-12-19" });
      expect(pruneMoves(planned, run(2)).moves).toEqual({ "3": "2026-12-19" });
      expect(pruneMoves(planned, run(1)).moves).toEqual({ "2": "2026-12-12", "3": "2026-12-19" });
      expect(pruneMoves(planned, [])).toBe(planned);
      expect(pruneMoves(choice(), run(2))).toEqual(choice());
      const all = pruneMoves(moved({ "1": "2026-12-08" }), run(1));
      expect(Object.keys(all)).toEqual(["id", "plan", "start", "days"]);
    });

    it("counts only the instance's own sessions", () => {
      const other = [session(local(12, 7, 18), "comfortable", planPlayed("p1k2j3h4g5f"))];
      const planned = moved({ "1": "2026-12-08" });
      expect(pruneMoves(planned, other)).toBe(planned);
    });
  });
});

/** The sessions of an instance as the pages read them: a plan whose `edits` are what `planned.edits` says, with the `seconds` the resolver gives (60 each). */
const followed = (base: SitePlan, planned: Planned): SitePlan =>
  Object.keys(planned.edits ?? {}).length === 0
    ? base
    : {
        ...base,
        edits: Object.fromEntries(
          Object.entries(planned.edits ?? {}).map(([key, edit]) => [key, { items: edit.items.map((item) => (item.kind === "pause" ? item : { ...item, seconds: 60 })), later: edit.later === true }]),
        ),
      };

const levels = (planned: Planned, history: CheckinRecord[], now: Date, base: SitePlan = plan()): number[] => project(followed(base, planned), planned, history, now).coming.map((one) => one.level);

describe("level steps", () => {
  const now = local(12, 7, 9);
  const keys = (planned: Planned): string[] => Object.keys(planned);

  it("play the session and every later one one level lower, and leave the earlier ones as they were", () => {
    // Two sessions a week: sessions 1 and 2 are at level 0, 3 and 4 at level 1, 5 and 6 at level 2, and so on.
    expect(levels(choice(), [], now).slice(0, 8)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    const easier = stepSession(plan(), choice(), [], now, 5, -1) as Planned;
    expect(easier.steps).toEqual({ "5": -1 });
    expect(levels(easier, [], now).slice(0, 8)).toEqual([0, 0, 1, 1, 1, 1, 2, 2]);
  });

  it("play it one level higher with harder, the earlier sessions unchanged", () => {
    const harder = stepSession(plan(), choice(), [], now, 3, 1) as Planned;
    expect(harder.steps).toEqual({ "3": 1 });
    expect(levels(harder, [], now).slice(0, 8)).toEqual([0, 0, 2, 2, 3, 3, 4, 4]);
  });

  it("give schedule and project the same level and items for the next session, and move the level of the chart's weeks with them", () => {
    const easier = stepSession(plan(), choice(), run(4), local(12, 11, 9), 5, -1) as Planned;
    const state = schedule(plan(), easier, run(4), local(12, 11, 9));
    const [first] = project(plan(), easier, run(4), local(12, 11, 9)).coming;
    expect(state.level).toBe(1);
    expect(first).toMatchObject({ session: 5, level: 1 });
    expect(state.items).toEqual(first?.items);
    expect(state.items[2]).toMatchObject({ offsets: { end: 1, tempo: 4 } });
    expect(state.climb.map((week) => week.level)).toEqual([0, 1, 1, 2, 3, 4]);
  });

  it("can go below the level the weeks reached, never below 0", () => {
    const history = run(4);
    const day = local(12, 11, 9);
    expect(schedule(plan(), choice(), history, day).level).toBe(2);
    const easier = stepSession(plan(), choice(), history, day, 5, -1) as Planned;
    expect(schedule(plan(), easier, history, day).level).toBe(1);
    const twice = stepSession(plan(), easier, history, day, 5, -1) as Planned;
    expect(twice.steps).toEqual({ "5": -2 });
    expect(schedule(plan(), twice, history, day).level).toBe(0);
    // A third step changes no session at level 0, but the later ones are still above it: the step goes on to lower them.
    const thrice = stepSession(plan(), twice, history, day, 5, -1) as Planned;
    expect(levels(thrice, history, day).every((level) => level >= 0)).toBe(true);
    expect(levels(thrice, history, day)[0]).toBe(0);
    expect(thrice.steps).toEqual({ "5": -3 });
  });

  it("are refused when no session from there on can go lower, and never write a level below 0", () => {
    const single = plan({ weeks: 1 });
    expect(levels(choice(), [], now, single)).toEqual([0, 0]);
    expect(stepSession(single, choice(), [], now, 1, -1)).toBeUndefined();
    expect(stepSession(single, choice(), [], now, 2, -1)).toBeUndefined();
    expect((stepSession(single, choice(), [], now, 2, 1) as Planned).steps).toEqual({ "2": 1 });
  });

  it("make the first step that changes a level when the steps already below 0 hide the one asked", () => {
    const deep: Planned = { ...choice(), steps: { "1": -5 } };
    // Sessions 1 to 10 are at 0, 0, 1, 1, 2, 2, 3, 3, 4, 4 before the steps: all but the last two are 0 now.
    expect(levels(deep, [], now).slice(0, 10)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const harder = stepSession(plan(), deep, [], now, 1, 1) as Planned;
    expect(levels(harder, [], now).slice(0, 10)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(harder.steps).toEqual({ "1": -4 });
    expect(levels(harder, [], now)[levels(harder, [], now).length - 1]).toBeGreaterThan(0);
  });

  it("add up when they come from different sessions, and cancel when they are opposite", () => {
    const down = stepSession(plan(), choice(), [], now, 3, -1) as Planned;
    const both = stepSession(plan(), down, [], now, 7, 1) as Planned;
    expect(both.steps).toEqual({ "3": -1, "7": 1 });
    expect(levels(both, [], now).slice(0, 8)).toEqual([0, 0, 0, 0, 1, 1, 3, 3]);
    const cancelled = stepSession(plan(), down, [], now, 3, 1) as Planned;
    expect(cancelled).toEqual(choice());
    expect(keys(cancelled)).toEqual(["id", "plan", "start", "days"]);
  });

  it("keep the weekly climb going on top of them, from the check-ins as they come", () => {
    const easier = stepSession(plan(), choice(), [], now, 1, -1) as Planned;
    expect(easier.steps).toEqual({ "1": -1 });
    // Two clean sessions climb week 2 to level 1, which the step takes back to 0; a clean week after it is at level 1 again.
    const day = local(12, 9, 9);
    expect(schedule(plan(), easier, run(2), day).level).toBe(0);
    expect(schedule(plan(), easier, run(4), local(12, 11, 9)).level).toBe(1);
    // A week that was not clean does not climb: the level of the next week is the step's under the one that was held.
    const held = [session(local(12, 7, 18), "comfortable"), session(local(12, 8, 18), "too-hard"), session(local(12, 9, 18), "comfortable")];
    expect(schedule(plan(), easier, held, local(12, 10, 9)).level).toBe(0);
  });

  it("say in the coming weeks the level of the first session of a week and, when a step begins inside it, of its last", () => {
    const inside = stepSession(plan(), choice(), [], now, 4, -1) as Planned;
    const weeks = project(plan(), inside, [], now).weeks;
    expect(weeks.slice(0, 3).map((week) => [week.level, week.levelTo])).toEqual([[0, undefined], [1, 0], [1, undefined]]);
    expect("levelTo" in (weeks[0] as object)).toBe(false);
  });

  it("draw a week already done at the level its weeks reached, so that saving the instance does not rewrite it", () => {
    const planned: Planned = { ...choice(), steps: { "3": -1 } };
    const history = run(4);
    const day = local(12, 11, 9);
    const before = schedule(plan(), planned, history, day).climb.map((week) => [week.level, week.state]);
    // Weeks 1 and 2 are done at 0 and 1, the current week 3 (session 5) at 2 minus the step that is now from session 5.
    expect(before.slice(0, 3)).toEqual([[0, "done"], [1, "done"], [1, "current"]]);
    const saved = pruneAdjust(planned, history);
    expect(saved.steps).toEqual({ "5": -1 });
    expect(schedule(plan(), saved, history, day).climb).toEqual(schedule(plan(), planned, history, day).climb);
  });

  it("keep their session after a missed day, on its new day, and after a move", () => {
    const easier = stepSession(plan(), choice(), [], now, 3, -1) as Planned;
    const onTime = project(plan(), easier, [], now).coming;
    // Monday 7 December is missed: today is Tuesday, sessions fall a day later, and session 3 is still the third and still one level lower.
    const late = project(plan(), easier, [], local(12, 8, 9)).coming;
    expect(late[0]?.day).toBe("2026-12-09");
    expect(late.map((one) => one.level).slice(0, 4)).toEqual(onTime.map((one) => one.level).slice(0, 4));
    expect(late[2]).toMatchObject({ session: 3, level: 0 });
    expect(onTime[2]).toMatchObject({ session: 3, level: 0 });
    const moved = moveSession(plan(), easier, [], now, 3, "2026-12-20") as Planned;
    expect(moved.steps).toEqual({ "3": -1 });
    expect(project(plan(), moved, [], now).coming[2]).toMatchObject({ session: 3, day: "2026-12-20", level: 0 });
  });

  it("step from a session already sung, which moves the sessions after it", () => {
    const history = run(4);
    const day = local(12, 11, 9);
    const easier = stepSession(plan(), choice(), history, day, 2, -1) as Planned;
    expect(easier.steps).toEqual({ "2": -1 });
    expect(levels(easier, history, day).slice(0, 4)).toEqual([1, 1, 2, 2]);
    // Saved, the step is from the next session: the same levels, a key that is not behind it.
    const saved = pruneAdjust(easier, history);
    expect(saved.steps).toEqual({ "5": -1 });
    expect(levels(saved, history, day)).toEqual(levels(easier, history, day));
  });

  it("are refused for a session the plan has not, a session that is not a number, and a step beyond the limit", () => {
    expect(stepSession(plan({ weeks: 1 }), choice(), [], now, 3, 1)).toBeUndefined();
    expect(stepSession(plan(), choice(), [], now, 0, 1)).toBeUndefined();
    expect(stepSession(plan(), choice(), [], now, 1.5, 1)).toBeUndefined();
    expect(stepSession(plan(), { ...choice(), steps: { "3": MAX_STEP } }, [], now, 3, 1)).toBeUndefined();
  });

  it("never touch the instance given, and leave no key when the last step is undone", () => {
    const original = choice();
    const down = stepSession(plan(), original, [], now, 3, -1) as Planned;
    expect(original).toEqual(choice());
    expect(keys(down)).toEqual(["id", "plan", "start", "days", "steps"]);
    expect(withoutAdjust({ ...down, edits: { "4": { items: [{ kind: "pause", seconds: 5 }] } } })).toEqual(choice());
  });
});

describe("edited sessions", () => {
  const now = local(12, 7, 9);
  const warm: ContentItem[] = [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "80" } }, { kind: "pause", seconds: 10 }];
  const arpeggio: ContentItem[] = [{ kind: "exercise", id: "range/major-arpeggio", progress: { end: 2, tempo: 3 } }];
  const itemsOf = (planned: Planned, base: SitePlan = plan()) => project(followed(base, planned), planned, [], now).coming.map((one) => one.items.map((item) => (item.kind === "pause" ? `rest ${item.seconds}` : `${item.id}${item.settings["tempo"] === undefined ? "" : `@${item.settings["tempo"]}`}`)).join("+"));
  const plain = "warm-up/siren+rest 15+range/major-arpeggio@90";
  const siren = "warm-up/siren@80+rest 10";
  const arp = "range/major-arpeggio";

  const edit = (planned: Planned, session: number, items: ContentItem[], scope: "only" | "later", history: CheckinRecord[] = [], day = now): Planned =>
    editSession(followed(plan(), planned), planned, history, day, session, items, scope) as Planned;

  it("change the one session with `only`, and no other", () => {
    const planned = edit(choice(), 3, warm, "only");
    expect(planned.edits).toEqual({ "3": { items: warm } });
    expect(itemsOf(planned).slice(0, 5)).toEqual([plain, plain, siren, plain, plain]);
  });

  it("change the session and every later one with `later`, and none before it", () => {
    const planned = edit(choice(), 3, warm, "later");
    expect(planned.edits).toEqual({ "3": { items: warm, later: true } });
    expect(itemsOf(planned).slice(0, 7)).toEqual([plain, plain, siren, siren, siren, siren, siren]);
  });

  it("follow the nearest edit at or before a session: a later edit takes over, an edit of one session does not end an earlier one for the rest", () => {
    let planned = edit(choice(), 3, warm, "later");
    planned = edit(planned, 5, arpeggio, "only");
    planned = edit(planned, 8, arpeggio, "later");
    expect(itemsOf(planned).slice(0, 10)).toEqual([plain, plain, siren, siren, arp, siren, siren, arp, arp, arp]);
    expect(project(followed(plan(), planned), planned, [], now).coming.map((one) => one.edit?.from)).toEqual([undefined, undefined, 3, 3, 5, 3, 3, 8, 8, 8].concat(Array(project(plan(), planned, [], now).coming.length - 10).fill(8)));
  });

  it("replace an edit of the same session, and give the session back to the plan when the items are the plan's", () => {
    const first = edit(choice(), 3, warm, "only");
    const second = edit(first, 3, arpeggio, "later");
    expect(second.edits).toEqual({ "3": { items: arpeggio, later: true } });
    const same = edit(first, 3, plan().session.map((item): ContentItem => (item.kind === "pause" ? item : { kind: "exercise", id: item.id, ...(item.settings === undefined ? {} : { settings: item.settings }), ...(item.progress === undefined ? {} : { progress: item.progress }) })), "only");
    expect(same).toEqual(choice());
    expect(Object.keys(same)).toEqual(["id", "plan", "start", "days"]);
  });

  it("apply the level to the items of an edit, with the offsets of their own progress", () => {
    const planned = edit(choice(), 3, arpeggio, "later");
    const coming = project(followed(plan(), planned), planned, [], now).coming;
    expect(coming[2]?.items).toEqual([{ kind: "exercise", id: "range/major-arpeggio", settings: {}, offsets: { end: 2, tempo: 3 }, seconds: 60 }]);
    expect(coming[4]?.items[0]).toMatchObject({ offsets: { end: 4, tempo: 6 } });
  });

  it("play the edit as the next session, in schedule as well as project, the first coming session being the next", () => {
    const planned = edit(choice(), 1, warm, "only");
    const state = schedule(followed(plan(), planned), planned, [], now);
    expect(state.items).toEqual(project(followed(plan(), planned), planned, [], now).coming[0]?.items);
    expect(state.items).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: { tempo: "80" }, offsets: { end: 0, tempo: 0 }, seconds: 60 },
      { kind: "pause", seconds: 10 },
    ]);
    // Once it is sung the next session is the plan's own again.
    const after = schedule(followed(plan(), planned), planned, run(1), local(12, 8, 9));
    expect(after.items).toHaveLength(3);
  });

  it("keep their session after a missed day, on its new day, and with a move", () => {
    const planned = edit(choice(), 3, warm, "only");
    const late = project(followed(plan(), planned), planned, [], local(12, 8, 9)).coming;
    expect(late[0]?.day).toBe("2026-12-09");
    expect(late[2]).toMatchObject({ session: 3, edit: { from: 3, later: false } });
    expect(itemsOf(planned)[2]).toBe(siren);
    const moved = moveSession(followed(plan(), planned), planned, [], now, 3, "2026-12-20") as Planned;
    expect(project(followed(plan(), moved), moved, [], now).coming[2]).toMatchObject({ session: 3, day: "2026-12-20", edit: { from: 3 } });
  });

  it("do not change the weeks, the sessions a week or the rules: the plan's own, or the singer's copy of it", () => {
    const planned = edit(choice(), 3, warm, "later");
    const base = plan({ weeks: 3, sessionsPerWeek: 3, rules: { advance: ["easy"], hold: [] } });
    const state = schedule(followed(base, planned), planned, run(2), local(12, 9, 9));
    expect(state).toMatchObject({ weeks: 3, sessionsPerWeek: 3, level: 0, sessionsDone: 2 });
    expect(project(followed(base, planned), planned, run(2), local(12, 9, 9)).coming).toHaveLength(7);
  });

  it("are refused for a session sung with `only`, a session the plan has not, no items, and more than the limits", () => {
    const history = run(2);
    const day = local(12, 9, 9);
    expect(editSession(plan(), choice(), history, day, 2, warm, "only")).toBeUndefined();
    expect(editSession(plan(), choice(), history, day, 2, warm, "later")).toMatchObject({ edits: { "2": { items: warm, later: true } } });
    expect(editSession(plan({ weeks: 1 }), choice(), [], now, 3, warm, "only")).toBeUndefined();
    expect(editSession(plan(), choice(), [], now, 3, [], "only")).toBeUndefined();
    // A plan with no end has sessions enough on the calendar for the limit.
    const ongoing = plan({ weeks: undefined });
    let planned = choice();
    for (let session = 1; session <= MAX_EDITS; session += 1) planned = editSession(followed(ongoing, planned), planned, [], now, session, warm, "only") as Planned;
    expect(Object.keys(planned.edits ?? {})).toHaveLength(MAX_EDITS);
    expect(editSession(followed(ongoing, planned), planned, [], now, MAX_EDITS + 1, warm, "only")).toBeUndefined();
    // A session that already has an edit can be edited again at the limit.
    expect(editSession(followed(ongoing, planned), planned, [], now, 1, arpeggio, "only")).toMatchObject({ edits: { "1": { items: arpeggio } } });
  });

  it("are refused when they would take more than the bytes an instance may keep", () => {
    const settings = Object.fromEntries(Array.from({ length: 16 }, (_, n) => [`s${String(n).padStart(2, "0")}`, "9".repeat(32)]));
    const heavy: ContentItem[] = Array.from({ length: 30 }, () => ({ kind: "exercise", id: "warm-up/siren", settings }));
    expect(editSession(plan(), choice(), [], now, 1, heavy, "only")).toBeUndefined();
  });

  it("give sessions back with unsetEdit: those after an edit follow the earlier one, or the plan", () => {
    let planned = edit(choice(), 3, warm, "later");
    planned = edit(planned, 5, arpeggio, "later");
    expect(itemsOf(unsetEdit(planned, 5)).slice(2, 7)).toEqual([siren, siren, siren, siren, siren]);
    expect(unsetEdit(unsetEdit(planned, 5), 3)).toEqual(choice());
    expect(unsetEdit(choice(), 3)).toEqual(choice());
  });

  it("edit from a session already sung, for the sessions to come", () => {
    const history = run(4);
    const day = local(12, 11, 9);
    const planned = edit(choice(), 2, warm, "later", history, day);
    const coming = project(followed(plan(), planned), planned, history, day).coming;
    expect(coming[0]).toMatchObject({ session: 5, edit: { from: 2, later: true } });
    expect(coming[0]?.items).toHaveLength(2);
  });

  it("have the items of a session in sessionItems, the plan's own for one that follows no edit", () => {
    const planned = edit(choice(), 3, arpeggio, "only");
    const resolved = followed(plan(), planned);
    expect(sessionItems(resolved, 3)).toEqual([{ kind: "exercise", id: "range/major-arpeggio", progress: { end: 2, tempo: 3 }, seconds: 60 }]);
    expect(sessionItems(resolved, 2)).toBe(resolved.session);
    const base = plan();
    expect(sessionItems(base, 3)).toBe(base.session);
  });
});

describe("what a level adds to a week", () => {
  const now = local(12, 7, 9);
  const edited = (items: ContentItem[]): Planned => editSession(plan(), choice(), [], now, 3, items, "later") as Planned;

  it("is the first progress of the items of the session the week is drawn at: an edit's when it follows one", () => {
    const planned = edited([{ kind: "exercise", id: "range/major-arpeggio", progress: { end: 2, tempo: 3 } }]);
    const resolved = followed(plan(), planned);
    const climb = schedule(resolved, planned, [], now).climb;
    // Week 1 is the plan's (+1 semitone, +4 bpm a level); from session 3, week 2 on, the edit's (+2, +3): week 2 is at level 1.
    expect(climb.slice(0, 3).map((week) => [week.level, week.end, week.tempo])).toEqual([[0, 0, 0], [1, 2, 3], [2, 4, 6]]);
    expect(project(resolved, planned, [], now).weeks.slice(0, 3).map((week) => [week.level, week.end, week.tempo])).toEqual([[0, 0, 0], [1, 2, 3], [2, 4, 6]]);
  });

  it("is nothing when the edit drops the item that climbs", () => {
    const planned = edited([{ kind: "exercise", id: "warm-up/siren" }]);
    const resolved = followed(plan(), planned);
    expect(schedule(resolved, planned, [], now).climb.slice(0, 3).map((week) => [week.level, week.end, week.tempo])).toEqual([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
    expect(project(resolved, planned, [], now).weeks.slice(1, 3).map((week) => [week.end, week.tempo])).toEqual([[0, 0], [0, 0]]);
  });
});

describe("pruneAdjust", () => {
  const warm: ContentItem[] = [{ kind: "pause", seconds: 10 }];
  const adjusted = (more: Partial<Planned>): Planned => ({ ...choice(), ...more });

  it("folds the steps of sessions sung into the next session, drops a sum of 0, and gives back the same instance when there is nothing to change", () => {
    const planned = adjusted({ steps: { "1": -1, "2": 1, "3": -2, "6": 1 } });
    expect(pruneAdjust(planned, run(3)).steps).toEqual({ "4": -2, "6": 1 });
    expect(pruneAdjust(planned, run(2)).steps).toEqual({ "3": -2, "6": 1 });
    expect(pruneAdjust(planned, [])).toBe(planned);
    const never = choice();
    expect(pruneAdjust(never, run(3))).toBe(never);
    const nothing = pruneAdjust(adjusted({ steps: { "1": -1, "2": 1 } }), run(3));
    expect(Object.keys(nothing)).toEqual(["id", "plan", "start", "days"]);
  });

  it("drops the edits of single sessions already sung, and of the 'and later' ones keeps only the nearest", () => {
    const planned = adjusted({ edits: { "1": { items: warm, later: true }, "2": { items: warm }, "3": { items: warm, later: true }, "4": { items: warm }, "6": { items: warm } } });
    expect(Object.keys(pruneAdjust(planned, run(4)).edits ?? {})).toEqual(["3", "6"]);
    expect(Object.keys(pruneAdjust(planned, run(2)).edits ?? {})).toEqual(["1", "3", "4", "6"]);
    expect(pruneAdjust(planned, [])).toBe(planned);
  });

  it("drops what a shorter plan has no session for, and everything of a plan that is finished", () => {
    const planned = adjusted({ steps: { "3": -1, "9": 1 }, edits: { "4": { items: warm }, "9": { items: warm, later: true } } });
    const short = plan({ weeks: 2 });
    expect(pruneAdjust(planned, [], short)).toEqual(adjusted({ steps: { "3": -1 }, edits: { "4": { items: warm } } }));
    const done = pruneAdjust(adjusted({ steps: { "3": -1 }, edits: { "1": { items: warm, later: true } } }), run(4), short);
    expect(done).toEqual(choice());
  });
});
