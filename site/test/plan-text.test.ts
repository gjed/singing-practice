import { describe, expect, it } from "vitest";
import type { CheckinRecord } from "../assets/js/checkin";
import { fill } from "../assets/js/i18n";
import { planWords, signed } from "../assets/js/plan-text";
import type { ActivePlan } from "../assets/js/plan-view";
import { viewOf } from "../assets/js/plan-view";
import type { Planned, SitePlan } from "../assets/js/schedule";

const strings: Record<string, string> = {
  planOngoing: "ongoing",
  planWeeksOne: "{n} week",
  planWeeksMany: "{n} weeks",
  planSessionsOne: "{n} session a week",
  planSessionsMany: "{n} sessions a week",
  planFacts: "{length} · {sessions}",
  planSemitoneOne: "{n} semitone",
  planSemitoneMany: "{n} semitones",
  planBpm: "{n} bpm",
  planToday: "Today",
  planCalTopNote: "Top note {change}",
  planCalTempo: "Tempo {n} bpm",
  planCalTempoMore: "Tempo {change}",
  planCalDirection: "Direction {direction}",
  directionUp: "Up",
  directionUpDown: "Up–down",
  planStatusFinished: "{plan} is finished.",
  planStatusNotStarted: "Starts on {date}.",
  planStatusDue: "Due today.",
  planStatusRest: "Rest day.",
  planStatusRestMoved: "Moved away.",
  planStatusAt: "Planned for {time}.",
  planStatusDone: "Done. Next: {day}.",
  planStatusDoneNoNext: "Done.",
};
const t = (key: string, values?: Readonly<Record<string, string | number>>): string => fill(strings[key] ?? key, values);

const plan: SitePlan = {
  id: "range-builder",
  title: "Range builder",
  translations: {},
  weeks: 2,
  sessionsPerWeek: 1,
  session: [{ kind: "exercise", id: "warm-up/siren", seconds: 120 }],
  rules: { advance: ["easy", "comfortable"], hold: [] },
};
const choice: Planned = { id: "range-builder", plan: "range-builder", start: "2026-12-07", days: [1, 3] };

const sung = (...days: number[]): CheckinRecord[] =>
  days.map((day) => ({ at: new Date(2026, 11, day, 9).toISOString(), played: "plan/range-builder", rating: "comfortable", items: [] }));

const active = (now: Date, checkins: readonly CheckinRecord[] = [], chosen = choice): ActivePlan => {
  const [view] = viewOf([plan], [chosen], checkins, now).instances;
  if (view === undefined) throw new Error("not active");
  return view;
};

/** Monday 7 December 2026 is "now" for the year of a day. */
const words = planWords(t, "en-GB", () => new Date(2026, 11, 7));

describe("signed", () => {
  it("writes the plus of a rise and leaves a fall and zero", () => {
    expect([signed(2), signed(-1), signed(0)]).toEqual(["+2", "-1", "0"]);
  });
});

describe("the length of a plan", () => {
  it("says weeks, one week, or ongoing", () => {
    expect(words.weeksText({ weeks: 6 })).toBe("6 weeks");
    expect(words.weeksText({ weeks: 1 })).toBe("1 week");
    expect(words.weeksText({})).toBe("ongoing");
  });

  it("joins the length and the sessions a week", () => {
    expect(words.factsText({ weeks: 6, sessionsPerWeek: 4 })).toBe("6 weeks · 4 sessions a week");
    expect(words.factsText({ sessionsPerWeek: 1 })).toBe("ongoing · 1 session a week");
  });
});

describe("what a level adds", () => {
  it("lists the semitones and the tempo that moved", () => {
    expect(words.climbText({ end: 2, tempo: 8 })).toBe("+2 semitones, +8 bpm");
    expect(words.climbText({ end: 1, tempo: 0 })).toBe("+1 semitone");
    expect(words.climbText({ end: 0, tempo: -4 })).toBe("-4 bpm");
  });

  it("is empty for the plan as written", () => {
    expect(words.climbText({ end: 0, tempo: 0 })).toBe("");
  });
});

describe("a day", () => {
  it("is written without the year in this year and with it in another", () => {
    expect(words.dayText("2026-11-16")).toBe("16 November");
    expect(words.dayText("2027-01-04")).toBe("4 January 2027");
  });

  it("is written with its weekday on request", () => {
    expect(words.dayText("2026-12-09", true)).toBe("Wednesday 9 December");
  });

  it("comes back as it is when it is no day", () => {
    expect(words.dayText("soon")).toBe("soon");
  });
});

describe("where today stands", () => {
  it("is due on a practice day with no session sung", () => {
    const view = active(new Date(2026, 11, 7, 10));
    expect(words.statusText(view)).toBe("Due today.");
    expect(words.whenText(view)).toBe("Today");
  });

  it("is a rest on a day that is not a practice day", () => {
    expect(words.statusText(active(new Date(2026, 11, 8, 10)))).toBe("Rest day.");
  });

  it("names the day of the next session once one is sung", () => {
    const view = active(new Date(2026, 11, 7, 10), sung(7));
    expect(words.statusText(view)).toBe("Done. Next: Wednesday 9 December.");
    expect(words.whenText(view)).toBe("Wednesday 9 December");
  });

  it("says when a plan has not started", () => {
    expect(words.statusText(active(new Date(2026, 11, 1, 10)))).toBe("Starts on 7 December.");
  });

  it("names a finished plan", () => {
    expect(words.statusText(active(new Date(2026, 11, 10, 10), sung(7, 9)))).toBe("Range builder is finished.");
  });

  it("says done with no next day when there are no practice days", () => {
    const view = active(new Date(2026, 11, 7, 10), sung(7), { ...choice, days: [] });
    expect(words.statusText(view)).toBe("Done.");
    expect(words.whenText(view)).toBe("");
  });
});

describe("a time of day", () => {
  it("is written as the page language writes a time, on 24 or on 12 hours", () => {
    expect(words.timeText("19:30")).toBe("19:30");
    expect(words.timeText("07:05")).toBe("7:05");
    expect(planWords(t, "en-US").timeText("19:30")).toMatch(/^7:30\sPM$/);
    expect(planWords(t, "en-US").timeText("00:00")).toMatch(/^12:00\sAM$/);
    expect(planWords(t, "it").timeText("19:30")).toBe("19:30");
  });

  it("comes back as it is when it is no time", () => {
    expect(words.timeText("soon")).toBe("soon");
  });

  it("ends the sentence about the session that is due, or about the next, with the time, and says nothing without one", () => {
    const timed: Planned = { ...choice, time: "19:30" };
    expect(words.statusText(active(new Date(2026, 11, 7, 10), [], timed))).toBe("Due today. Planned for 19:30.");
    expect(words.statusText(active(new Date(2026, 11, 7, 20), sung(7), timed))).toBe("Done. Next: Wednesday 9 December. Planned for 19:30.");
    expect(words.statusText(active(new Date(2026, 11, 8, 10), [], timed))).toBe("Rest day.");
    expect(words.statusText(active(new Date(2026, 11, 7, 10)))).toBe("Due today.");
  });

  it("says a rest on a practice day is for a session that was moved away, and a day off as it did", () => {
    const skipped: Planned = { ...choice, moves: { "1": "2026-12-09" } };
    expect(words.statusText(active(new Date(2026, 11, 7, 10), [], skipped))).toBe("Moved away.");
    expect(words.statusText(active(new Date(2026, 11, 8, 10), [], skipped))).toBe("Rest day.");
    expect(words.statusText(active(new Date(2026, 11, 9, 10), [], skipped))).toBe("Due today.");
  });
});

describe("the settings of a coming exercise", () => {
  const exercise = (settings: Record<string, string>, offsets: { end: number; tempo: number }) => ({ kind: "exercise" as const, id: "range/major-arpeggio", settings, offsets, seconds: 60 });

  it("says the top note as what the level adds, and the tempo as a number when the plan sets one", () => {
    expect(words.settingsText(exercise({ tempo: "88", direction: "up-down" }, { end: 2, tempo: 8 }))).toEqual(["Top note +2 semitones", "Tempo 96 bpm", "Direction up–down"]);
  });

  it("says the tempo as what the level adds when the plan sets none, and leaves out what the level does not move", () => {
    expect(words.settingsText(exercise({}, { end: 0, tempo: 8 }))).toEqual(["Tempo +8 bpm"]);
    expect(words.settingsText(exercise({}, { end: 0, tempo: 0 }))).toEqual([]);
    expect(words.settingsText(exercise({ direction: "up" }, { end: 1, tempo: 0 }))).toEqual(["Top note +1 semitone", "Direction up"]);
  });
});

describe("a range of days", () => {
  it("writes the days of a week, with the year only when it is not this year's", () => {
    // The dash and the spaces round it are the ICU data's, which differ between versions of Node.
    expect(words.rangeText("2026-12-21", "2026-12-27")).toMatch(/^21\s*–\s*27 December$/);
    expect(words.rangeText("2026-12-28", "2027-01-03")).toMatch(/^28 December 2026\s*–\s*3 January 2027$/);
    expect(words.rangeText("2027-01-04", "2027-01-08")).toMatch(/^4\s*–\s*8 January 2027$/);
  });

  it("writes one day when the week has one session", () => {
    expect(words.rangeText("2026-12-21", "2026-12-21")).toBe("21 December");
  });
});
