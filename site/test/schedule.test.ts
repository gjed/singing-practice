import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import { HORIZON_DAYS, planPlayed, project, schedule } from "../assets/js/schedule";
import type { Planned, SitePlan, Weekday } from "../assets/js/schedule";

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
