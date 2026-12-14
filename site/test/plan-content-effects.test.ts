import type { Exercise } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import { contentOf, libraryOf } from "../assets/js/plan-content";
import { planItems, planSession } from "../assets/js/plan-session";
import { calendarOf, sessionMinutes, viewOf } from "../assets/js/plan-view";
import type { ActivePlan } from "../assets/js/plan-view";
import { planPlayed, project, pruneMoves, schedule } from "../assets/js/schedule";
import type { ContentItem, PlanContent, Planned, SitePlan } from "../assets/js/schedule";
import { exercisesOf } from "./library";

/*
 * What a singer's own copy of a plan's content changes in what the scheduler, the projection, the calendar and the player's session give, with a fixed "now":
 * Monday 7 December 2026, an instance that starts that day on Monday, Wednesday and Friday. An instance with no content is the template, as it always was.
 */

const local = (month: number, day: number, hour = 12): Date => new Date(2026, month - 1, day, hour);
const library = libraryOf(exercisesOf());

const template: SitePlan = {
  id: "range-builder",
  title: "Range builder",
  translations: {},
  weeks: 3,
  sessionsPerWeek: 2,
  session: [
    { kind: "exercise", id: "warm-up/siren", seconds: 120 },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 }, seconds: 160 },
  ],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
};
const plans = [template];
const base = (): Planned => ({ id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5] });

/** The instance with its content changed by `change`, from the template's. */
const changed = (change: (content: PlanContent) => Partial<PlanContent>, planned: Planned = base()): Planned => {
  const content = contentOf(template);
  return { ...planned, content: { ...content, ...change(content) } };
};

const sung = (day: number, rating: Rating = "comfortable", hour = 18): CheckinRecord => ({
  at: local(12, day, hour).toISOString(),
  played: planPlayed("p1"),
  rating,
  items: [{ id: "range/major-arpeggio", tempo: 90, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "C4" }],
});

const view = (planned: Planned, checkins: CheckinRecord[] = [], now: Date = local(12, 7, 9), among: readonly SitePlan[] = plans): ActivePlan => {
  const [only] = viewOf(among, [planned], checkins, now, library).instances;
  if (only === undefined) throw new Error("no instance");
  return only;
};

const ids = (items: readonly { kind: string; id?: string }[]): string[] => items.map((item) => (item.kind === "pause" ? "pause" : (item.id as string)));

describe("an instance with no content", () => {
  it("follows the template exactly as before: the same plan, schedule and projection", () => {
    const now = local(12, 9, 9);
    const checkins = [sung(7, "easy")];
    const one = view(base(), checkins, now);
    expect(one.plan).toBe(template);
    expect([one.changed, one.dropped]).toEqual([false, []]);
    expect(one.schedule).toEqual(schedule(template, base(), checkins, now));
    expect(calendarOf([one], checkins, now).instances[0]?.projection).toEqual(project(template, base(), checkins, now));
    expect(viewOf(plans, [base()], checkins, now).instances[0]?.schedule).toEqual(one.schedule);
  });
});

describe("the length and the sessions a week", () => {
  it("ends the plan sooner with fewer weeks, and later with more", () => {
    const history = [sung(7), sung(9)];
    const now = local(12, 11, 9);
    expect(view(base(), history, now).schedule).toMatchObject({ finished: false, weeks: 3, week: 2 });
    const shorter = view(changed(() => ({ weeks: 1 })), history, now);
    expect(shorter.schedule).toMatchObject({ finished: true, weeks: 1, items: [] });
    expect(shorter.status).toBe("finished");
    expect(project(shorter.plan, shorter.planned, history, now).coming).toEqual([]);
    const longer = view(changed(() => ({ weeks: 8 })), history, now);
    expect(longer.schedule).toMatchObject({ finished: false, weeks: 8 });
    expect(project(longer.plan, longer.planned, [], local(12, 7, 9)).coming).toHaveLength(16);
    expect(project(template, base(), [], local(12, 7, 9)).coming).toHaveLength(6);
    expect(view(changed(() => ({ weeks: 2 }))).schedule.climb).toHaveLength(2);
  });

  it("makes the plan ongoing when the weeks are left out", () => {
    const { weeks: _weeks, ...ongoing } = contentOf(template);
    const one = view({ ...base(), content: ongoing });
    expect(one.schedule.weeks).toBeUndefined();
    expect(one.plan.weeks).toBeUndefined();
    expect(project(one.plan, one.planned, [], local(12, 7, 9)).coming.length).toBeGreaterThan(30);
  });

  it("asks for more sessions in a week, and for fewer", () => {
    const history = [sung(7), sung(9)];
    const now = local(12, 11, 9);
    expect(view(base(), history, now).schedule).toMatchObject({ week: 2, sessionsDone: 0 });
    const three = view(changed(() => ({ sessionsPerWeek: 3 })), history, now);
    expect(three.schedule).toMatchObject({ week: 1, sessionsDone: 2, sessionsPerWeek: 3 });
    expect(three.week.map((row) => row.state)).toEqual(["done", "done", "next"]);
    const coming = project(three.plan, three.planned, history, now);
    expect(coming.coming.map((one) => [one.session, one.week, one.n])).toEqual([[3, 1, 3], [4, 2, 1], [5, 2, 2], [6, 2, 3], [7, 3, 1], [8, 3, 2], [9, 3, 3]]);
    expect(project(template, base(), history, now).coming.map((one) => [one.week, one.n]).slice(0, 3)).toEqual([[2, 1], [2, 2], [3, 1]]);
    const one = view(changed(() => ({ sessionsPerWeek: 1 })), history, now);
    expect(one.schedule).toMatchObject({ week: 3, sessionsDone: 0 });
  });
});

describe("the session", () => {
  const siren: ContentItem = { kind: "exercise", id: "warm-up/siren" };
  const arpeggio: ContentItem = { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 } };
  const rest = (seconds: number): ContentItem => ({ kind: "pause", seconds });
  const next = (session: ContentItem[]) => view(changed(() => ({ session })));

  it("drops an exercise, adds one, swaps one and reorders them, and the scheduler, the projection and the calendar follow", () => {
    const itemsOf = (session: ContentItem[]) => {
      const one = next(session);
      const coming = project(one.plan, one.planned, [], local(12, 7, 9)).coming[0]?.items ?? [];
      const calendar = calendarOf([one], [], local(12, 7, 9)).entries.find((entry) => entry.kind === "coming")?.coming?.items ?? [];
      expect(ids(coming)).toEqual(ids(one.schedule.items));
      expect(ids(calendar)).toEqual(ids(one.schedule.items));
      return ids(one.schedule.items);
    };
    expect(itemsOf([siren, rest(20), arpeggio])).toEqual(["warm-up/siren", "pause", "range/major-arpeggio"]);
    expect(itemsOf([rest(20), arpeggio])).toEqual(["pause", "range/major-arpeggio"]);
    expect(itemsOf([siren, rest(20), arpeggio, { kind: "exercise", id: "breath/long-tone" }])).toEqual(["warm-up/siren", "pause", "range/major-arpeggio", "breath/long-tone"]);
    expect(itemsOf([{ kind: "exercise", id: "warm-up/lip-trill" }, rest(20), arpeggio])).toEqual(["warm-up/lip-trill", "pause", "range/major-arpeggio"]);
    expect(itemsOf([arpeggio, rest(20), siren])).toEqual(["range/major-arpeggio", "pause", "warm-up/siren"]);
    expect(itemsOf([siren, arpeggio, rest(20), rest(45)])).toEqual(["warm-up/siren", "range/major-arpeggio", "pause", "pause"]);
  });

  it("changes the length of a pause, and the minutes a session takes", () => {
    const short = next([siren, rest(20), arpeggio]);
    const long = next([siren, rest(620), arpeggio]);
    expect(long.schedule.items.find((item) => item.kind === "pause")).toMatchObject({ seconds: 620 });
    expect(sessionMinutes(long.plan) - sessionMinutes(short.plan)).toBe(10);
  });

  it("changes a tempo and the other settings the format allows, and the player's session plays them", () => {
    const slower: ContentItem = { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "60", direction: "up", step: "+2" }, progress: { end: 1, tempo: 4 } };
    const one = next([siren, rest(20), slower]);
    expect(one.schedule.items[2]).toMatchObject({ settings: { tempo: "60", direction: "up", step: "+2" } });
    expect(template.session[2]).toMatchObject({ settings: { tempo: "88" } });
    const exercises = new Map<string, Exercise>(["warm-up/siren", "range/major-arpeggio"].map((id) => [id, library.exercise(id) as Exercise]));
    const saved = { start: "A2", end: "E4" };
    const play = planSession(one.plan, one.planned, [], local(12, 7, 9), exercises, saved);
    expect(play.items[2]).toMatchObject({ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "60", direction: "up", step: "+2" } });
    // A level on, the tempo climbs from the singer's 60: the first week is level 0, the second 1.
    const later = planSession(one.plan, one.planned, [sung(7), sung(9)], local(12, 11, 9), exercises, saved);
    expect(later.items[2]).toMatchObject({ settings: { tempo: "64", direction: "up", step: "+2" } });
    expect(planItems(later.schedule.items, exercises, saved)).toEqual(later.items);
  });

  it("takes longer when the tempo is slower and shorter when it is faster", () => {
    const at = (tempo: string) => (next([{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo } }, rest(20)]).plan.session[0] as { seconds: number }).seconds;
    expect(at("40")).toBeGreaterThan(at("88"));
    expect(at("88")).toBeGreaterThan(at("200"));
    expect(sessionMinutes(next([{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "40" } }]).plan)).toBeGreaterThan(sessionMinutes(next([{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "200" } }]).plan));
  });

  it("follows a changed progress: what a level adds, in the climb of the weeks, the projection and the chart", () => {
    const harder: ContentItem = { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 2, tempo: 6 } };
    const one = view(changed(() => ({ session: [siren, rest(20), harder] })), [sung(7), sung(9)], local(12, 11, 9));
    expect(one.schedule.climb.map((week) => [week.level, week.end, week.tempo])).toEqual([[0, 0, 0], [1, 2, 6], [2, 4, 12]]);
    expect(one.schedule.items[2]).toMatchObject({ offsets: { end: 2, tempo: 6 } });
    const projection = project(one.plan, one.planned, [sung(7), sung(9)], local(12, 11, 9));
    expect(projection.weeks.map((week) => [week.week, week.end, week.tempo])).toEqual([[2, 2, 6], [3, 4, 12]]);
    expect(projection.coming[0]?.items[2]).toMatchObject({ offsets: { end: 2, tempo: 6 } });
    expect(one.chart.map((week) => week.end)).toEqual([0, 2, 4]);
    const flat = view(changed(() => ({ session: [siren, rest(20), { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" } }] })), [], local(12, 7, 9));
    expect(flat.chart).toEqual([]);
    expect(flat.schedule.climb.every((week) => week.end === 0 && week.tempo === 0)).toBe(true);
    const down: ContentItem = { kind: "exercise", id: "range/major-arpeggio", progress: { tempo: -2 } };
    expect(view(changed(() => ({ session: [down] })), [sung(7), sung(9)], local(12, 11, 9)).schedule.items[0]).toMatchObject({ offsets: { end: 0, tempo: -2 } });
  });
});

describe("the rules", () => {
  it("moves a rating from neither to advance: a week sung a bit hard now raises the level", () => {
    const history = [sung(7, "a-bit-hard"), sung(9, "a-bit-hard")];
    const now = local(12, 11, 9);
    expect(view(base(), history, now).schedule).toMatchObject({ week: 2, level: 0 });
    const moved = view(changed(() => ({ rules: { advance: ["easy", "comfortable", "a-bit-hard"], hold: ["too-hard"] } })), history, now);
    expect(moved.schedule).toMatchObject({ week: 2, level: 1 });
    expect(project(moved.plan, moved.planned, history, now).weeks[0]).toMatchObject({ week: 2, level: 1 });
  });

  it("moves a rating from advance to hold: such a session does not count and the next is the same one", () => {
    const history = [sung(7, "comfortable")];
    const now = local(12, 9, 9);
    expect(view(base(), history, now).schedule).toMatchObject({ sessionsDone: 1 });
    const held = view(changed(() => ({ rules: { advance: ["easy"], hold: ["comfortable", "too-hard"] } })), history, now);
    expect(held.schedule).toMatchObject({ sessionsDone: 0 });
    expect(held.week.map((row) => row.state)).toEqual(["next", "to-come"]);
  });

  it("moves a rating from hold to advance, and from advance to neither", () => {
    const now = local(12, 11, 9);
    const tooHard = [sung(7, "too-hard"), sung(9, "too-hard")];
    expect(view(base(), tooHard, now).schedule).toMatchObject({ sessionsDone: 0, week: 1 });
    expect(view(changed(() => ({ rules: { advance: ["too-hard"], hold: [] } })), tooHard, now).schedule).toMatchObject({ week: 2, level: 1 });
    const easy = [sung(7, "easy"), sung(9, "easy")];
    expect(view(base(), easy, now).schedule).toMatchObject({ week: 2, level: 1 });
    expect(view(changed(() => ({ rules: { advance: ["comfortable"], hold: [] } })), easy, now).schedule).toMatchObject({ week: 2, level: 0 });
  });
});

describe("the content of the instance and the template", () => {
  const later: SitePlan = { ...template, weeks: 9, sessionsPerWeek: 5, session: [{ kind: "exercise", id: "warm-up/lip-trill", seconds: 119 }], rules: { advance: ["easy"], hold: [] } };

  it("does not follow a change of the template when the singer changed the instance, and does when they did not", () => {
    const own = changed(() => ({ weeks: 2 }));
    expect(view(own, [], local(12, 7, 9), [later]).schedule).toMatchObject({ weeks: 2, sessionsPerWeek: 2 });
    expect(ids(view(own, [], local(12, 7, 9), [later]).schedule.items)).toEqual(["warm-up/siren", "pause", "range/major-arpeggio"]);
    expect(view(base(), [], local(12, 7, 9), [later]).schedule).toMatchObject({ weeks: 9, sessionsPerWeek: 5 });
    expect(ids(view(base(), [], local(12, 7, 9), [later]).schedule.items)).toEqual(["warm-up/lip-trill"]);
  });

  it("takes the title and the translations of the template, so a copy is still named for its plan", () => {
    const one = view(changed(() => ({ weeks: 2 })), [], local(12, 7, 9), [{ ...template, title: "Estensione", translations: { title: { it: "Estensione vocale" } } }]);
    expect(one.plan).toMatchObject({ title: "Estensione", translations: { title: { it: "Estensione vocale" } } });
    expect(one.template.title).toBe("Estensione");
  });

  it("drops an exercise the library no longer has, from the schedule, the projection and the calendar, and says which", () => {
    const own = changed(() => ({ session: [{ kind: "exercise", id: "warm-up/gone" }, { kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }] }));
    const one = view(own);
    expect(one.dropped).toEqual(["warm-up/gone"]);
    expect(ids(one.schedule.items)).toEqual(["warm-up/siren", "pause"]);
    expect(ids(project(one.plan, one.planned, [], local(12, 7, 9)).coming[0]?.items ?? [])).toEqual(["warm-up/siren", "pause"]);
    expect(ids(calendarOf([one], [], local(12, 7, 9)).entries[0]?.coming?.items ?? [])).toEqual(["warm-up/siren", "pause"]);
    // The singer's content is kept as it was: the exercise is dropped when read, not from what is stored.
    expect(own.content?.session).toHaveLength(3);
  });

  it("keeps the sessions already sung, and the level they reached, under the new content", () => {
    const history = [sung(7, "easy"), sung(9, "easy"), sung(11, "easy"), sung(14, "easy")];
    const now = local(12, 15, 9);
    expect(view(base(), history, now).schedule).toMatchObject({ week: 3, level: 2 });
    expect(view(changed(() => ({ sessionsPerWeek: 4 })), history, now).schedule).toMatchObject({ week: 2, level: 1, sessionsDone: 0 });
    expect(view(changed(() => ({ weeks: 2 })), history, now).schedule).toMatchObject({ finished: true });
  });
});

describe("the moved sessions when the length changes", () => {
  // Sessions 1 and 2 are sung; 3 to 6 are to come in a plan of 3 weeks, 2 a week; two are moved.
  const history = [sung(7), sung(9)];
  const moved: Planned = { ...base(), moves: { "2": "2026-12-10", "4": "2026-12-18", "6": "2026-12-30", "7": "2027-01-04" } };
  const own = (change: Partial<PlanContent>): Pick<SitePlan, "weeks" | "sessionsPerWeek" | "rules"> => ({ ...template, ...change });

  it("drops the moves of sessions already sung, as before, and of no others when the plan is as long as it was", () => {
    expect(pruneMoves(moved, history).moves).toEqual({ "4": "2026-12-18", "6": "2026-12-30", "7": "2027-01-04" });
    expect(pruneMoves(moved, history, template).moves).toEqual({ "4": "2026-12-18", "6": "2026-12-30" });
  });

  it("drops the moves of sessions a shorter plan no longer has, and keeps the others", () => {
    expect(pruneMoves(moved, history, own({ weeks: 2 })).moves).toEqual({ "4": "2026-12-18" });
    expect(pruneMoves(moved, history, own({ weeks: 1 })).moves).toBeUndefined();
    expect(Object.keys(pruneMoves(moved, history, own({ weeks: 1 })))).toEqual(["id", "plan", "start", "days"]);
  });

  it("counts the sessions of a week that has more of them, and keeps the moves of an ongoing plan", () => {
    expect(pruneMoves(moved, history, own({ sessionsPerWeek: 3 })).moves).toEqual({ "4": "2026-12-18", "6": "2026-12-30", "7": "2027-01-04" });
    const { weeks: _weeks, ...ongoing } = template;
    expect(pruneMoves(moved, history, ongoing).moves).toEqual({ "4": "2026-12-18", "6": "2026-12-30", "7": "2027-01-04" });
  });

  it("counts a session held as one more sung, which the plan's weeks do not count, so the plan has one more session to come", () => {
    const held = [sung(7), sung(9, "too-hard"), sung(11)];
    expect(pruneMoves({ ...base(), moves: { "5": "2026-12-23", "6": "2026-12-30", "7": "2027-01-04", "8": "2027-01-06" } }, held, template).moves).toEqual({ "5": "2026-12-23", "6": "2026-12-30", "7": "2027-01-04" });
  });

  it("is the instance itself when there is nothing to drop", () => {
    const only: Planned = { ...base(), moves: { "6": "2026-12-30" } };
    expect(pruneMoves(only, history, template)).toBe(only);
    expect(pruneMoves(base(), history, template)).toEqual(base());
  });
});
