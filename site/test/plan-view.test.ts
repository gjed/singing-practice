import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import { chartOf, newRunStart, sessionMinutes, viewOf, weekRows } from "../assets/js/plan-view";
import type { ActivePlan, NoPlan } from "../assets/js/plan-view";
import { planPlayed, schedule } from "../assets/js/schedule";
import type { Choice, SitePlan, Weekday } from "../assets/js/schedule";

const local = (month: number, day: number, hour = 12): Date => new Date(2026, month - 1, day, hour);

const climbing: SitePlan = {
  id: "range-builder",
  title: "Range builder",
  translations: {},
  weeks: 3,
  sessionsPerWeek: 2,
  session: [
    { kind: "exercise", id: "warm-up/siren", seconds: 120 },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", progress: { end: 1, tempo: 4 }, seconds: 160 },
  ],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
};
const habit: SitePlan = { id: "daily-warm-up-habit", title: "Daily warm-up habit", translations: {}, sessionsPerWeek: 7, session: [{ kind: "exercise", id: "warm-up/siren", seconds: 300 }], rules: { advance: ["easy"], hold: [] } };
const plans = [habit, climbing];

/** Monday 7 December 2026. */
const choice = (days: Weekday[] = [1, 3, 5], start = "2026-12-07"): Choice => ({ plan: "range-builder", start, days });
const sung = (day: number, rating: Rating = "comfortable", hour = 18): CheckinRecord => ({
  at: local(12, day, hour).toISOString(),
  played: planPlayed("range-builder"),
  rating,
  items: [{ id: "range/major-arpeggio", tempo: 90, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "C4" }],
});

const active = (view: ReturnType<typeof viewOf>): ActivePlan => {
  if (view.kind !== "active") throw new Error("not active");
  return view;
};

describe("no plan", () => {
  it("lists the library's plans when nothing was chosen", () => {
    expect(viewOf(plans, undefined, [], local(12, 7))).toEqual<NoPlan>({ kind: "none", plans });
  });

  it("lists them when the plan chosen is no longer in the library", () => {
    expect(viewOf(plans, { ...choice(), plan: "gone" }, [], local(12, 7)).kind).toBe("none");
  });

  it("is none, not an error, with an empty library", () => {
    expect(viewOf([], choice(), [], local(12, 7))).toEqual({ kind: "none", plans: [] });
  });
});

describe("a plan that is due", () => {
  const view = active(viewOf(plans, choice(), [], local(12, 7, 9)));

  it("offers Start on a practice day with nothing sung yet", () => {
    expect(view).toMatchObject({ status: "due", canStart: true, today: "2026-12-07", noDays: false });
    expect(view.schedule).toMatchObject({ due: true, week: 1, level: 0, next: "2026-12-09" });
  });

  it("offers the other plans to switch to, not the one being followed", () => {
    expect(view.others).toEqual([habit]);
  });

  it("has the first session of the week next and the rest to come", () => {
    expect(view.week).toEqual([
      { n: 1, state: "next" },
      { n: 2, state: "to-come" },
    ]);
  });
});

describe("a day that is done", () => {
  it("offers nothing once a session was sung today", () => {
    const view = active(viewOf(plans, choice(), [sung(7)], local(12, 7, 20)));
    expect(view).toMatchObject({ status: "done", canStart: false });
    expect(view.week).toEqual([
      { n: 1, state: "done" },
      { n: 2, state: "next" },
    ]);
    expect(view.schedule.next).toBe("2026-12-09");
  });

  it("is done for a session rated too hard as well: it was sung today", () => {
    expect(active(viewOf(plans, choice(), [sung(7, "too-hard")], local(12, 7, 20)))).toMatchObject({ status: "done", canStart: false });
  });
});

describe("a day off", () => {
  it("offers the session, as one on a day that is not a practice day, when none was sung", () => {
    const view = active(viewOf(plans, choice(), [], local(12, 8)));
    expect(view).toMatchObject({ status: "rest", canStart: true });
    expect(view.schedule).toMatchObject({ practiceDay: false, due: false, next: "2026-12-09" });
  });

  it("offers nothing once the day's session was sung", () => {
    expect(active(viewOf(plans, choice(), [sung(8)], local(12, 8, 20)))).toMatchObject({ status: "done", canStart: false });
  });

  it("counts a session sung on a day off: the next day is the next session, not the one it replaced", () => {
    const view = active(viewOf(plans, choice(), [sung(8)], local(12, 9)));
    expect(view).toMatchObject({ status: "due", canStart: true });
    expect(view.schedule.sessionsDone).toBe(1);
  });

  it("is a day off every day when there are no practice days, and says so", () => {
    const view = active(viewOf(plans, choice([]), [], local(12, 8)));
    expect(view).toMatchObject({ status: "rest", noDays: true, canStart: true });
    expect(view.schedule.next).toBeNull();
  });
});

describe("a missed day", () => {
  it("shows its session on the next practice day: due, and the same session as if it had not been missed", () => {
    const missed = active(viewOf(plans, choice(), [], local(12, 9)));
    expect(missed).toMatchObject({ status: "due", canStart: true });
    expect(missed.week[0]).toEqual({ n: 1, state: "next" });
    expect(missed.schedule.items).toEqual(schedule(climbing, choice(), [], local(12, 7)).items);
  });

  it("moves on by the session sung late, once", () => {
    const view = active(viewOf(plans, choice(), [sung(9)], local(12, 11)));
    expect(view.week).toEqual([
      { n: 1, state: "done" },
      { n: 2, state: "next" },
    ]);
  });
});

describe("the start day", () => {
  it("offers nothing before it, and names the first practice day", () => {
    const view = active(viewOf(plans, choice([1, 3, 5], "2026-12-14"), [], local(12, 10)));
    expect(view).toMatchObject({ status: "not-started", canStart: false });
    expect(view.schedule.next).toBe("2026-12-14");
  });

  it("ignores a session from before it", () => {
    const view = active(viewOf(plans, choice([1, 3, 5], "2026-12-14"), [sung(10)], local(12, 14, 9)));
    expect(view).toMatchObject({ status: "due", canStart: true });
    expect(view.schedule.sessionsDone).toBe(0);
  });
});

describe("a rating that holds", () => {
  it("repeats the session: the week has not moved and the next session is the same one", () => {
    const view = active(viewOf(plans, choice(), [sung(7, "too-hard")], local(12, 9)));
    expect(view).toMatchObject({ status: "due" });
    expect(view.week).toEqual([
      { n: 1, state: "next" },
      { n: 2, state: "to-come" },
    ]);
    expect(view.schedule.level).toBe(0);
  });
});

describe("the level", () => {
  it("rises with a clean week and marks the new week in the chart", () => {
    const view = active(viewOf(plans, choice(), [sung(7), sung(9)], local(12, 11)));
    expect(view.schedule).toMatchObject({ week: 2, level: 1 });
    expect(view.chart.map((week) => week.state)).toEqual(["done", "current", "to-come"]);
    expect(view.chart.map((week) => week.level)).toEqual([0, 1, 2]);
  });
});

describe("a finished plan", () => {
  const history = [sung(7), sung(9), sung(11), sung(14), sung(16), sung(18)];
  const view = active(viewOf(plans, choice(), history, local(12, 21)));

  it("offers nothing and has no week to sing", () => {
    expect(view).toMatchObject({ status: "finished", canStart: false, week: [] });
  });

  it("offers every plan again, itself included, so it can be done again", () => {
    expect(view.others).toEqual(plans);
  });

  it("is finished even on the day its last session was sung", () => {
    expect(active(viewOf(plans, choice(), history, local(12, 18, 20))).status).toBe("finished");
  });
});

describe("the chart", () => {
  it("has a bar a week, the tallest at the highest level and none shorter than the floor", () => {
    const chart = chartOf(schedule(climbing, choice(), [], local(12, 7)), climbing);
    expect(chart.map((week) => week.week)).toEqual([1, 2, 3]);
    expect(chart.map((week) => [week.end, week.tempo])).toEqual([
      [0, 0],
      [1, 4],
      [2, 8],
    ]);
    expect(chart[2]?.height).toBe(1);
    expect(chart[0]?.height).toBeGreaterThan(0);
    expect(chart[0]?.height).toBeLessThan(chart[1]?.height ?? 0);
  });

  it("is empty for a plan whose sessions do not get harder", () => {
    expect(chartOf(schedule(habit, { plan: habit.id, start: "2026-12-07", days: [1] }, [], local(12, 7)), habit)).toEqual([]);
  });

  it("marks the current week of an ongoing plan that climbs, and has no future weeks", () => {
    const { weeks, ...ongoing } = climbing;
    expect(weeks).toBe(3);
    const chart = chartOf(schedule(ongoing, choice(), [sung(7), sung(9)], local(12, 11)), ongoing);
    expect(chart.map((week) => week.state)).toEqual(["done", "current"]);
  });

  it("draws the first week of an ongoing plan that climbs, at level 0, instead of calling it flat", () => {
    const { weeks, ...ongoing } = climbing;
    expect(weeks).toBe(3);
    const chart = chartOf(schedule(ongoing, choice(), [], local(12, 7)), ongoing);
    expect(chart).toHaveLength(1);
    expect(chart[0]).toMatchObject({ week: 1, level: 0, state: "current" });
    expect(chart[0]?.height).toBeGreaterThan(0);
  });
});

describe("newRunStart", () => {
  it("is today when the plan was not sung today", () => {
    expect(newRunStart("range-builder", [], local(12, 7))).toBe("2026-12-07");
    expect(newRunStart("range-builder", [sung(4)], local(12, 7))).toBe("2026-12-07");
  });

  it("is tomorrow when a session of the plan was sung today, so it is not the first session of the new run", () => {
    expect(newRunStart("range-builder", [sung(7)], local(12, 7, 20))).toBe("2026-12-08");
    expect(newRunStart("range-builder", [sung(1)], local(12, 1))).toBe("2026-12-02");
  });

  it("is today when only another plan was sung today, and counts the singer's own day, not the UTC one", () => {
    expect(newRunStart("agility-starter", [sung(7)], local(12, 7, 20))).toBe("2026-12-07");
    expect(newRunStart("range-builder", [{ ...sung(7), at: local(12, 7, 0).toISOString() }], local(12, 7, 23))).toBe("2026-12-08");
  });

  it("makes the session just sung count for nothing in the new run", () => {
    const start = newRunStart("range-builder", [sung(7)], local(12, 7, 20));
    expect(schedule(climbing, choice([1, 2, 3, 4, 5, 6, 0], start), [sung(7)], local(12, 8, 9))).toMatchObject({ sessionsDone: 0, doneToday: false, due: true });
  });
});

describe("weekRows", () => {
  it("has one row a session of the week, and none when the plan is finished", () => {
    expect(weekRows(schedule(habit, { plan: habit.id, start: "2026-12-07", days: [1] }, [], local(12, 7)))).toHaveLength(7);
    expect(weekRows(schedule(climbing, choice(), [sung(7), sung(9), sung(11), sung(14), sung(16), sung(18)], local(12, 21)))).toEqual([]);
  });
});

describe("sessionMinutes", () => {
  it("adds the items of the plan as written, in whole minutes, at least one", () => {
    expect(sessionMinutes(climbing)).toBe(5);
    expect(sessionMinutes(habit)).toBe(5);
    expect(sessionMinutes({ session: [{ kind: "pause", seconds: 5 }] })).toBe(1);
  });
});
