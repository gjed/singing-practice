import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import { calendarOf, chartOf, itemsMinutes, monthWeeks, sessionMinutes, shiftMonth, viewOf, weekDays, weekRows } from "../assets/js/plan-view";
import type { ActivePlan } from "../assets/js/plan-view";
import { planPlayed, schedule } from "../assets/js/schedule";
import type { ContentItem, Planned, SitePlan, Weekday } from "../assets/js/schedule";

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
const choice = (days: Weekday[] = [1, 3, 5], start = "2026-12-07", id = "range-builder", plan = "range-builder"): Planned => ({ id, plan, start, days });
const sung = (day: number, rating: Rating = "comfortable", hour = 18, id = "range-builder"): CheckinRecord => ({
  at: local(12, day, hour).toISOString(),
  played: planPlayed(id),
  rating,
  items: [{ id: "range/major-arpeggio", tempo: 90, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "C4" }],
});

/** The one instance of a view made for one planned instance. */
const active = (view: ReturnType<typeof viewOf>): ActivePlan => {
  const [only, ...more] = view.instances;
  if (only === undefined || more.length > 0) throw new Error("not exactly one instance");
  return only;
};

describe("no plan planned", () => {
  it("has no instance and offers the library's plans when nothing was planned", () => {
    expect(viewOf(plans, [], [], local(12, 7))).toEqual({ instances: [], templates: plans });
  });

  it("leaves out an instance of a plan that is no longer in the library", () => {
    expect(viewOf(plans, [choice([1, 3, 5], "2026-12-07", "range-builder", "gone")], [], local(12, 7)).instances).toEqual([]);
  });

  it("has no instance, not an error, with an empty library", () => {
    expect(viewOf([], [choice()], [], local(12, 7))).toEqual({ instances: [], templates: [] });
  });
});

describe("several planned instances", () => {
  const two = [choice([1, 3, 5], "2026-12-07", "range-builder", "range-builder"), choice([1, 3, 5], "2026-12-07", "p1k2j3h4g5f", "range-builder"), choice([1], "2026-12-07", "pdaily", "daily-warm-up-habit")];
  const checkins = [sung(7, "easy", 18, "range-builder"), sung(9, "easy", 18, "range-builder"), sung(7, "easy", 18, "p1k2j3h4g5f")];
  const view = viewOf(plans, two, checkins, local(12, 11, 9));

  it("has one active view for each instance, in the order they were planned, whatever the plan", () => {
    expect(view.instances.map((one) => [one.planned.id, one.plan.id])).toEqual([
      ["range-builder", "range-builder"],
      ["p1k2j3h4g5f", "range-builder"],
      ["pdaily", "daily-warm-up-habit"],
    ]);
  });

  it("gives each its own week, level and status, as the check-ins that name it say", () => {
    const [first, second, third] = view.instances;
    expect(first?.schedule).toMatchObject({ week: 2, level: 1, sessionsDone: 0 });
    expect(second?.schedule).toMatchObject({ week: 1, level: 0, sessionsDone: 1 });
    expect(third?.schedule).toMatchObject({ week: 1, sessionsDone: 0 });
    expect(first?.status).toBe("due");
    expect(second?.status).toBe("due");
    expect(third?.status).toBe("rest");
  });

  it("offers every library plan to plan again, the ones already planned too", () => {
    expect(view.templates).toEqual(plans);
  });
});

describe("a plan that is due", () => {
  const view = active(viewOf(plans, [choice()], [], local(12, 7, 9)));

  it("offers Start on a practice day with nothing sung yet", () => {
    expect(view).toMatchObject({ status: "due", canStart: true, today: "2026-12-07", noDays: false });
    expect(view.schedule).toMatchObject({ due: true, week: 1, level: 0, next: "2026-12-09" });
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
    const view = active(viewOf(plans, [choice()], [sung(7)], local(12, 7, 20)));
    expect(view).toMatchObject({ status: "done", canStart: false });
    expect(view.week).toEqual([
      { n: 1, state: "done" },
      { n: 2, state: "next" },
    ]);
    expect(view.schedule.next).toBe("2026-12-09");
  });

  it("is done for a session rated too hard as well: it was sung today", () => {
    expect(active(viewOf(plans, [choice()], [sung(7, "too-hard")], local(12, 7, 20)))).toMatchObject({ status: "done", canStart: false });
  });
});

describe("a day off", () => {
  it("offers the session, as one on a day that is not a practice day, when none was sung", () => {
    const view = active(viewOf(plans, [choice()], [], local(12, 8)));
    expect(view).toMatchObject({ status: "rest", canStart: true });
    expect(view.schedule).toMatchObject({ practiceDay: false, due: false, next: "2026-12-09" });
  });

  it("offers nothing once the day's session was sung", () => {
    expect(active(viewOf(plans, [choice()], [sung(8)], local(12, 8, 20)))).toMatchObject({ status: "done", canStart: false });
  });

  it("counts a session sung on a day off: the next day is the next session, not the one it replaced", () => {
    const view = active(viewOf(plans, [choice()], [sung(8)], local(12, 9)));
    expect(view).toMatchObject({ status: "due", canStart: true });
    expect(view.schedule.sessionsDone).toBe(1);
  });

  it("is a day off every day when there are no practice days, and says so", () => {
    const view = active(viewOf(plans, [choice([])], [], local(12, 8)));
    expect(view).toMatchObject({ status: "rest", noDays: true, canStart: true });
    expect(view.schedule.next).toBeNull();
  });
});

describe("a missed day", () => {
  it("shows its session on the next practice day: due, and the same session as if it had not been missed", () => {
    const missed = active(viewOf(plans, [choice()], [], local(12, 9)));
    expect(missed).toMatchObject({ status: "due", canStart: true });
    expect(missed.week[0]).toEqual({ n: 1, state: "next" });
    expect(missed.schedule.items).toEqual(schedule(climbing, choice(), [], local(12, 7)).items);
  });

  it("moves on by the session sung late, once", () => {
    const view = active(viewOf(plans, [choice()], [sung(9)], local(12, 11)));
    expect(view.week).toEqual([
      { n: 1, state: "done" },
      { n: 2, state: "next" },
    ]);
  });
});

describe("the start day", () => {
  it("offers nothing before it, and names the first practice day", () => {
    const view = active(viewOf(plans, [choice([1, 3, 5], "2026-12-14")], [], local(12, 10)));
    expect(view).toMatchObject({ status: "not-started", canStart: false });
    expect(view.schedule.next).toBe("2026-12-14");
  });

  it("ignores a session from before it", () => {
    const view = active(viewOf(plans, [choice([1, 3, 5], "2026-12-14")], [sung(10)], local(12, 14, 9)));
    expect(view).toMatchObject({ status: "due", canStart: true });
    expect(view.schedule.sessionsDone).toBe(0);
  });
});

describe("a rating that holds", () => {
  it("repeats the session: the week has not moved and the next session is the same one", () => {
    const view = active(viewOf(plans, [choice()], [sung(7, "too-hard")], local(12, 9)));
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
    const view = active(viewOf(plans, [choice()], [sung(7), sung(9)], local(12, 11)));
    expect(view.schedule).toMatchObject({ week: 2, level: 1 });
    expect(view.chart.map((week) => week.state)).toEqual(["done", "current", "to-come"]);
    expect(view.chart.map((week) => week.level)).toEqual([0, 1, 2]);
  });
});

describe("a finished plan", () => {
  const history = [sung(7), sung(9), sung(11), sung(14), sung(16), sung(18)];
  const view = active(viewOf(plans, [choice()], history, local(12, 21)));

  it("offers nothing and has no week to sing", () => {
    expect(view).toMatchObject({ status: "finished", canStart: false, week: [] });
  });

  it("is finished even on the day its last session was sung", () => {
    expect(active(viewOf(plans, [choice()], history, local(12, 18, 20))).status).toBe("finished");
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
    expect(chartOf(schedule(habit, { id: habit.id, plan: habit.id, start: "2026-12-07", days: [1] }, [], local(12, 7)), habit)).toEqual([]);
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

describe("a new instance of a plan that was planned before", () => {
  it("starts fresh, so the session just sung for the first counts for nothing in the second", () => {
    const first = choice([1, 2, 3, 4, 5, 6, 0], "2026-12-07", "range-builder");
    const second = choice([1, 2, 3, 4, 5, 6, 0], "2026-12-07", "p1k2j3h4g5f");
    const history = [sung(7)];
    expect(schedule(climbing, first, history, local(12, 8, 9))).toMatchObject({ sessionsDone: 1 });
    expect(schedule(climbing, second, history, local(12, 8, 9))).toMatchObject({ sessionsDone: 0, doneToday: false, due: true });
  });
});

describe("weekRows", () => {
  it("has one row a session of the week, and none when the plan is finished", () => {
    expect(weekRows(schedule(habit, { id: habit.id, plan: habit.id, start: "2026-12-07", days: [1] }, [], local(12, 7)))).toHaveLength(7);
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

describe("calendarOf", () => {
  /** The instances to draw of `planned`, as of `now`. */
  const calendar = (planned: Planned[], checkins: CheckinRecord[], now: Date) => calendarOf(viewOf(plans, planned, checkins, now).instances, checkins, now);
  const evening = choice([2, 4], "2026-12-08", "evening", "range-builder");
  const warm = choice([1, 2, 3, 4, 5, 6, 0], "2026-12-07", "warm", "daily-warm-up-habit");

  it("has the sessions of two plans, each on its own days, told apart by marker and plan", () => {
    const now = local(12, 7, 9);
    const { instances, entries } = calendar([choice(), warm], [], now);
    expect(instances.map((one) => [one.id, one.marker, one.shared])).toEqual([
      ["range-builder", 1, false],
      ["warm", 2, false],
    ]);
    const on = (day: string) => entries.filter((entry) => entry.day === day).map((entry) => [entry.instance.marker, entry.kind]);
    expect(on("2026-12-07")).toEqual([[1, "coming"], [2, "coming"]]);
    expect(on("2026-12-08")).toEqual([[2, "coming"]]);
    expect(on("2026-12-09")).toEqual([[1, "coming"], [2, "coming"]]);
    expect(entries.filter((entry) => entry.instance.marker === 1).map((entry) => entry.day).slice(0, 3)).toEqual(["2026-12-07", "2026-12-09", "2026-12-11"]);
  });

  it("keeps two instances of the same plan apart and says that their title is shared", () => {
    const checkins = [sung(7, "comfortable", 18, "range-builder"), sung(8, "easy", 19, "evening")];
    const { instances, entries } = calendar([choice(), evening], checkins, local(12, 9, 9));
    expect(instances.map((one) => [one.marker, one.shared])).toEqual([[1, true], [2, true]]);
    expect(entries.filter((entry) => entry.kind === "sung").map((entry) => [entry.instance.id, entry.day, entry.rating])).toEqual([
      ["range-builder", "2026-12-07", "comfortable"],
      ["evening", "2026-12-08", "easy"],
    ]);
    expect(entries.filter((entry) => entry.kind === "coming" && entry.day < "2026-12-14").map((entry) => [entry.instance.id, entry.day])).toEqual([
      ["range-builder", "2026-12-09"],
      ["evening", "2026-12-10"],
      ["range-builder", "2026-12-11"],
    ]);
  });

  it("moves the coming sessions to the next practice days after a missed day", () => {
    const { entries } = calendar([choice()], [sung(7)], local(12, 10, 9));
    expect(entries.filter((entry) => entry.kind === "coming").map((entry) => entry.day).slice(0, 3)).toEqual(["2026-12-11", "2026-12-14", "2026-12-16"]);
  });

  it("offers Start only on the due session of today", () => {
    const due = calendar([choice(), evening], [], local(12, 7, 9)).entries;
    expect(due.filter((entry) => entry.due).map((entry) => [entry.instance.id, entry.day])).toEqual([["range-builder", "2026-12-07"]]);
    // Not a practice day: the next session is not for today, so there is none to start.
    expect(calendar([choice()], [], local(12, 8, 9)).entries.some((entry) => entry.due)).toBe(false);
    // Already sung today.
    expect(calendar([choice()], [sung(7)], local(12, 7, 20)).entries.some((entry) => entry.due)).toBe(false);
    // Not started yet.
    expect(calendar([choice([1, 3, 5], "2026-12-14")], [], local(12, 7, 9)).entries.some((entry) => entry.due)).toBe(false);
  });

  it("shows a finished instance with what it sang and nothing to come", () => {
    const checkins = [7, 9, 11, 14, 16, 18].map((day) => sung(day));
    const { entries, instances } = calendar([choice()], checkins, local(12, 21, 9));
    expect(instances[0]?.status).toBe("finished");
    expect(entries.map((entry) => entry.kind)).toEqual(Array(6).fill("sung"));
  });

  it("shows an instance that has not started with only its coming sessions, and one with no practice day with none", () => {
    const future = calendar([choice([1, 3, 5], "2026-12-14")], [], local(12, 7, 9));
    expect(future.entries.map((entry) => [entry.day, entry.kind]).slice(0, 2)).toEqual([["2026-12-14", "coming"], ["2026-12-16", "coming"]]);
    expect(future.instances[0]?.status).toBe("not-started");
    expect(calendar([choice([])], [sung(7)], local(12, 9, 9)).entries.map((entry) => entry.kind)).toEqual(["sung"]);
  });

  it("is empty with nothing planned", () => {
    expect(calendar([], [], local(12, 7))).toEqual({ instances: [], entries: [] });
  });

  describe("with a time of day and moved sessions", () => {
    const coming = (entries: ReturnType<typeof calendar>["entries"]) => entries.filter((entry) => entry.kind === "coming");

    it("puts a moved session where it was moved to, with the sessions after it, at the same levels, and says it was moved", () => {
      const now = local(12, 7, 9);
      const plain = coming(calendar([choice()], [], now).entries).slice(0, 6);
      const moved = coming(calendar([{ ...choice(), moves: { "2": "2026-12-12" } }], [], now).entries).slice(0, 6);
      expect(moved.map((entry) => entry.day)).toEqual(["2026-12-07", "2026-12-12", "2026-12-14", "2026-12-16", "2026-12-18", "2026-12-21"]);
      expect(moved.map((entry) => entry.coming?.level)).toEqual(plain.map((entry) => entry.coming?.level));
      expect(moved.map((entry) => entry.coming?.moved)).toEqual([false, true, false, false, false, false]);
    });

    it("keeps a coming session's key when it moves, so that the entry stays open, and keys a sung one by its day", () => {
      const before = calendar([choice()], [sung(7)], local(12, 8, 9)).entries;
      const after = calendar([{ ...choice(), moves: { "2": "2026-12-12" } }], [sung(7)], local(12, 8, 9)).entries;
      expect(after.find((entry) => entry.coming?.session === 2)?.key).toBe(before.find((entry) => entry.coming?.session === 2)?.key);
      expect(after.find((entry) => entry.coming?.session === 2)?.key).toBe("range-builder/s2");
      expect(after.find((entry) => entry.kind === "sung")?.key).toBe("range-builder/2026-12-07");
      expect(new Set(after.map((entry) => entry.key)).size).toBe(after.length);
    });

    it("offers Start for a session moved onto today, and not for the one moved away from it", () => {
      expect(calendar([{ ...choice(), moves: { "1": "2026-12-08" } }], [], local(12, 7, 9)).entries.some((entry) => entry.due)).toBe(false);
      const onto = calendar([{ ...choice(), moves: { "1": "2026-12-08" } }], [], local(12, 8, 9)).entries.filter((entry) => entry.due);
      expect(onto.map((entry) => [entry.day, entry.coming?.session])).toEqual([["2026-12-08", 1]]);
    });

    it("orders the sessions of a day by their time of day, those with none last, then by marker", () => {
      const early: Planned = { ...choice([1, 3, 5], "2026-12-07", "early"), time: "07:30" };
      const late: Planned = { ...choice([1, 3, 5], "2026-12-07", "late"), time: "19:00" };
      const none = choice([1, 3, 5], "2026-12-07", "none");
      const { entries } = calendar([late, none, early], [], local(12, 7, 9));
      expect(entries.filter((entry) => entry.day === "2026-12-07").map((entry) => entry.instance.id)).toEqual(["early", "late", "none"]);
    });

    it("carries the time on the instance for the calendar to read, and does not move a session", () => {
      const { entries } = calendar([{ ...choice(), time: "07:30" }], [], local(12, 7, 9));
      expect(entries[0]?.instance.planned.time).toBe("07:30");
      expect(entries.slice(0, 3).map((entry) => entry.day)).toEqual(["2026-12-07", "2026-12-09", "2026-12-11"]);
      expect(entries[0]?.due).toBe(true);
    });
  });
});

describe("the days of a week and a month", () => {
  it("lays a week out Monday first, whichever of its days is asked for", () => {
    const week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
    expect(weekDays("2026-12-07")).toEqual(week);
    expect(weekDays("2026-12-13")).toEqual(week);
    expect(weekDays("2026-12-31")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
  });

  it("covers a month with whole weeks, the first and the last holding days of the months around it", () => {
    const december = monthWeeks("2026-12-15");
    expect(december).toHaveLength(5);
    expect(december[0]?.[0]).toBe("2026-11-30");
    expect(december[4]?.[6]).toBe("2027-01-03");
    // February 2021 began on a Monday and had 28 days: four whole weeks.
    expect(monthWeeks("2021-02-10")).toEqual([weekDays("2021-02-01"), weekDays("2021-02-08"), weekDays("2021-02-15"), weekDays("2021-02-22")]);
    expect(monthWeeks("2026-08-01")).toHaveLength(6);
  });

  it("moves by whole months to the first of the month", () => {
    expect(shiftMonth("2026-12-15", 1)).toBe("2027-01-01");
    expect(shiftMonth("2026-01-31", -1)).toBe("2025-12-01");
    expect(shiftMonth("2026-12-15", 0)).toBe("2026-12-01");
  });
});

describe("an instance with level steps and edited sessions", () => {
  const pause: ContentItem = { kind: "pause", seconds: 30 };
  const stepped: Planned = { ...choice(), steps: { "3": -1 } };
  const edited: Planned = { ...choice(), edits: { "2": { items: [{ kind: "exercise", id: "warm-up/siren" }, pause], later: true } } };
  const now = local(12, 7, 9);

  it("shows the calendar, the coming weeks, the week's rows and Today the levels the steps make, the chart in step with them", () => {
    const view = viewOf(plans, [stepped], [], now);
    const one = active(view);
    const entries = calendarOf(view.instances, [], now).entries;
    // Weeks of two sessions climb 0, 0, 1, 1, 2, 2; the step of -1 from session 3 on takes every session from there one level down.
    expect(entries.map((entry) => entry.coming?.level)).toEqual([0, 0, 0, 0, 1, 1]);
    expect(entries.map((entry) => entry.coming?.session)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(one.chart.map((week) => week.level)).toEqual([0, 0, 1]);
    expect(one.schedule.level).toBe(0);
  });

  it("makes the session of the edit what the calendar, Today and the next session ask for", () => {
    const view = viewOf(plans, [edited], [sung(7)], local(12, 9, 9));
    const one = active(view);
    // Session 2 is the next one, and it is edited "and later": every session after it is too.
    expect(one.schedule.items).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: {}, offsets: { end: 0, tempo: 0 }, seconds: 120 },
      { kind: "pause", seconds: 30 },
    ]);
    const { entries } = calendarOf(view.instances, [sung(7)], local(12, 9, 9));
    const coming = entries.filter((entry) => entry.kind === "coming");
    expect(coming.map((entry) => entry.coming?.edit)).toEqual([{ from: 2, later: true }, { from: 2, later: true }, { from: 2, later: true }, { from: 2, later: true }, { from: 2, later: true }]);
    expect(coming.every((entry) => entry.coming?.items.length === 2)).toBe(true);
    expect(itemsMinutes(one.schedule.items)).toBe(3);
  });

  it("numbers every entry of the calendar by its session in the instance, one sung as well as one to come, and says the instance is adjusted", () => {
    const history = [sung(7), sung(9)];
    const view = viewOf(plans, [stepped], history, local(12, 10, 9));
    const { entries } = calendarOf(view.instances, history, local(12, 10, 9));
    expect(entries.map((entry) => [entry.kind, entry.session]).slice(0, 4)).toEqual([["sung", 1], ["sung", 2], ["coming", 3], ["coming", 4]]);
    expect(active(view).adjusted).toBe(true);
    expect(active(viewOf(plans, [edited], [], now)).adjusted).toBe(true);
    expect(active(viewOf(plans, [choice()], [], now)).adjusted).toBe(false);
  });

  it("draws a chart for a plan whose only climbing item is in an edit, and none when nothing climbs", () => {
    const flat: SitePlan = { ...habit, id: "range-builder", weeks: 3, sessionsPerWeek: 2, edits: { "3": { items: [{ kind: "exercise", id: "range/major-arpeggio", progress: { end: 1 }, seconds: 60 }], later: true } } };
    const next = schedule(flat, choice(), [], now);
    expect(chartOf(next, flat)).toHaveLength(3);
    expect(chartOf(next, { ...flat, edits: undefined })).toEqual([]);
  });

  it("is the plan as it was when it has none of them", () => {
    const view = viewOf(plans, [choice()], [], now);
    const entries = calendarOf(view.instances, [], now).entries;
    expect(entries.every((entry) => entry.coming?.edit === undefined)).toBe(true);
    expect(entries.map((entry) => entry.coming?.level)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(itemsMinutes(active(view).schedule.items)).toBe(sessionMinutes(climbing));
  });

  it("gives itemsMinutes at least one minute and whole minutes", () => {
    expect(itemsMinutes([])).toBe(1);
    expect(itemsMinutes([{ seconds: 20 }])).toBe(1);
    expect(itemsMinutes([{ seconds: 100 }, { seconds: 50 }])).toBe(3);
  });
});
