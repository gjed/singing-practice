import type { Exercise } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import type { CheckinRecord, Rating } from "../assets/js/checkin";
import type { MyPlan } from "../assets/js/my-plans";
import { contentOf, libraryOf } from "../assets/js/plan-content";
import { icsOf } from "../assets/js/plan-ics";
import { planSession } from "../assets/js/plan-session";
import { calendarOf, lostOf, sessionMinutes, viewOf } from "../assets/js/plan-view";
import type { ActivePlan } from "../assets/js/plan-view";
import { itemSeconds, keepContent, resolvePlan, templateOf, withContent } from "../assets/js/plan-resolve";
import type { Own } from "../assets/js/plan-resolve";
import { planPlayed, project, schedule } from "../assets/js/schedule";
import type { PlanContent, Planned, SitePlan } from "../assets/js/schedule";
import { exercisesOf } from "./library";

/*
 * An instance of a plan of the singer's is the instance of a library plan with the same content: the scheduler, the projection, the calendar, the export of the sessions and
 * the player's session give the same for both, with a fixed "now": Monday 7 December 2026, an instance that starts that day on Monday, Wednesday and Friday. Which plan an
 * instance follows is `resolvePlan`'s, among the library's plans and the singer's.
 */

const local = (month: number, day: number, hour = 12): Date => new Date(2026, month - 1, day, hour);
const library = libraryOf(exercisesOf());

const CONTENT: PlanContent = {
  weeks: 3,
  sessionsPerWeek: 2,
  session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }, { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 } }],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
};

/** The library's plan with that content: the `seconds` are the ones the build works out. */
const secondsOf = (id: string, settings: Record<string, string> = {}): number => itemSeconds(library.exercise(id) as Exercise, settings);
const template: SitePlan = {
  id: "range-builder",
  title: "Range builder",
  translations: {},
  weeks: 3,
  sessionsPerWeek: 2,
  session: [
    { kind: "exercise", id: "warm-up/siren", seconds: secondsOf("warm-up/siren") },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 }, seconds: secondsOf("range/major-arpeggio", { tempo: "88" }) },
  ],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
};
const plans = [template];

const MINE: MyPlan = { id: "my-k3j2h4g5abcde", title: "Range builder", content: contentOf(template) };
const own = (list: readonly MyPlan[] = [MINE]): Own => ({ plans: list, gone: "A plan you deleted" });

/** The same instance of either plan, with the id `p1`. */
const ofLibrary = (changes: Partial<Planned> = {}): Planned => ({ id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5], ...changes });
const ofMine = (changes: Partial<Planned> = {}): Planned => ({ ...ofLibrary(changes), plan: MINE.id });

const sung = (day: number, rating: Rating = "comfortable", hour = 18): CheckinRecord => ({
  at: local(12, day, hour).toISOString(),
  played: planPlayed("p1"),
  rating,
  items: [{ id: "range/major-arpeggio", tempo: 90, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "C4" }],
});

const view = (planned: Planned, checkins: CheckinRecord[] = [], now: Date = local(12, 7, 9)) => {
  const [only] = viewOf(plans, [planned], checkins, now, library, own()).instances;
  if (only === undefined) throw new Error("no instance");
  return only;
};

/** What a plan says of itself apart from the id it is known by. */
const named = (plan: SitePlan): Omit<SitePlan, "id"> => {
  const { id: _id, ...rest } = plan;
  return rest;
};

describe("resolvePlan with the singer's plans", () => {
  it("finds the plan an instance was made from among the singer's, and the library's first", () => {
    const resolved = resolvePlan(plans, ofMine(), library, own());
    expect(resolved?.changed).toBe(false);
    expect(resolved?.gone).toBeUndefined();
    expect(resolved?.plan).toMatchObject({ id: MINE.id, title: "Range builder", weeks: 3, sessionsPerWeek: 2 });
    expect(resolved?.plan.session).toEqual(template.session);
    expect(resolvePlan(plans, ofLibrary(), library, own())?.plan).toBe(template);
    // A plan of the same id in both is the library's: they never are, but the lookup does not depend on it.
    expect(resolvePlan(plans, ofLibrary(), library, own([{ ...MINE, id: "range-builder", title: "Mine" }]))?.plan).toBe(template);
  });

  it("works out the length of each item from the library, as the build does for a library plan", () => {
    const resolved = resolvePlan([], ofMine(), library, own());
    expect(resolved?.plan.session.map((item) => item.seconds)).toEqual(template.session.map((item) => item.seconds));
    expect(resolved?.plan.session[0]?.seconds).toBeGreaterThan(0);
  });

  it("has no plan for an id nobody has: an instance of a plan of the singer's that is gone and kept no copy resolves to nothing", () => {
    expect(resolvePlan(plans, ofMine(), library, own([]))).toBeUndefined();
    expect(resolvePlan(plans, ofMine(), library)).toBeUndefined();
    expect(resolvePlan(plans, { ...ofLibrary(), plan: "agility-starter" }, library, own())).toBeUndefined();
    expect(templateOf(plans, ofMine(), library, own([]))).toBeUndefined();
  });

  it("names an instance with its own copy by the singer's plan, and puts it back to that plan when the content says what the plan says", () => {
    const longer: PlanContent = { ...CONTENT, weeks: 5 };
    const instance = withContent(ofMine(), longer, resolvePlan(plans, ofMine(), library, own())?.plan as SitePlan);
    expect(instance.content).toEqual(longer);
    const resolved = resolvePlan(plans, instance, library, own());
    expect(resolved).toMatchObject({ changed: true, plan: { id: MINE.id, title: "Range builder", weeks: 5 } });
    expect(resolved?.gone).toBeUndefined();
    expect(templateOf(plans, instance, library, own())).toMatchObject({ id: MINE.id, weeks: 3 });
    expect(withContent(instance, CONTENT, templateOf(plans, instance, library, own()) as SitePlan)).toEqual(ofMine());
  });

  it("follows the plan as it is now: an edit of the plan reaches an instance that has no copy, and not one that has", () => {
    const edited: MyPlan = { ...MINE, title: "Range builder 2", content: { ...CONTENT, weeks: 8 } };
    expect(resolvePlan(plans, ofMine(), library, own([edited]))?.plan).toMatchObject({ title: "Range builder 2", weeks: 8 });
    const copy = ofMine({ content: { ...CONTENT, weeks: 5 } });
    expect(resolvePlan(plans, copy, library, own([edited]))?.plan).toMatchObject({ title: "Range builder 2", weeks: 5 });
  });

  it("drops an exercise the library does not have from a plan of the singer's, and says which", () => {
    const odd: MyPlan = { ...MINE, content: { ...CONTENT, session: [{ kind: "exercise", id: "nowhere/lost" }, ...CONTENT.session] } };
    const resolved = resolvePlan(plans, ofMine(), library, own([odd]));
    expect(resolved?.dropped).toEqual(["nowhere/lost"]);
    expect(resolved?.plan.session).toEqual(template.session);
    // With no library nothing is dropped, and a length is not worked out.
    expect(resolvePlan(plans, ofMine(), undefined, own([odd]))?.dropped).toEqual([]);
  });

  it("applies the steps and edits of an instance of a plan of the singer's as it does to the library's", () => {
    const changes: Partial<Planned> = { steps: { "3": 1 }, edits: { "2": { items: [{ kind: "exercise", id: "warm-up/siren" }], later: true } } };
    const mine = resolvePlan(plans, ofMine(changes), library, own());
    const theirs = resolvePlan(plans, ofLibrary(changes), library, own());
    expect(mine?.plan.edits).toEqual(theirs?.plan.edits);
    expect(Object.keys(mine?.plan.edits ?? {})).toEqual(["2"]);
  });
});

describe("an instance of a plan of the singer's", () => {
  const now = local(12, 9, 9);
  const history = [sung(7, "easy")];

  it("is scheduled, projected and shown as an instance of the library's plan with the same content is", () => {
    const [mine, theirs] = [view(ofMine(), history, now), view(ofLibrary(), history, now)];
    expect(mine.schedule).toEqual(theirs.schedule);
    expect(mine.chart).toEqual(theirs.chart);
    expect([mine.status, mine.canStart, mine.noDays, mine.week, mine.changed, mine.gone, mine.adjusted, mine.dropped]).toEqual([theirs.status, theirs.canStart, theirs.noDays, theirs.week, theirs.changed, theirs.gone, theirs.adjusted, theirs.dropped]);
    expect(named(mine.plan)).toEqual(named(theirs.plan));
    expect(mine.template.id).toBe(MINE.id);
    expect(project(mine.plan, mine.planned, history, now)).toEqual(project(theirs.plan, theirs.planned, history, now));
    expect(schedule(mine.plan, mine.planned, history, now)).toEqual(schedule(template, ofLibrary(), history, now));
    expect(sessionMinutes(mine.plan)).toBe(sessionMinutes(theirs.plan));
  });

  it("is on the calendar as an instance of the library's plan is, and its changes of days, level steps and edits are the same", () => {
    const changes: Partial<Planned> = { time: "19:30", moves: { "3": "2026-12-16" }, steps: { "3": -1, "4": 2 }, edits: { "4": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "70" } }] } } };
    const [mine, theirs] = [view(ofMine(changes), history, now), view(ofLibrary(changes), history, now)];
    const [a, b] = [calendarOf([mine], history, now), calendarOf([theirs], history, now)];
    const strip = (calendar: ReturnType<typeof calendarOf>) => calendar.entries.map(({ instance: _instance, ...entry }) => entry);
    expect(strip(a)).toEqual(strip(b));
    expect(a.instances[0]?.projection).toEqual(b.instances[0]?.projection);
    expect(a.entries.length).toBeGreaterThan(2);
  });

  it("exports to .ics exactly as the library's plan does, with the title the singer gave it", () => {
    const options = (now: Date) => ({
      now,
      playUrl: "https://gjed.github.io/singing-practice/routines/plan/",
      nameOf: (instance: { plan: SitePlan }) => instance.plan.title,
      titleOf: (id: string) => id,
      placeOf: (instance: { plan: SitePlan }, session: { week: number; n: number }) => `Week ${session.week} · Session ${session.n} · ${sessionMinutes(instance.plan)} min`,
    });
    const file = (planned: Planned) => icsOf(calendarOf([view(planned, history, now)], history, now), options(now));
    const [mine, theirs] = [file(ofMine({ time: "19:30" })), file(ofLibrary({ time: "19:30" }))];
    expect(mine).toBeDefined();
    expect(mine).toBe(theirs);
    expect(mine).toContain("SUMMARY:Range builder");
    // Renamed, the file carries the new title.
    const renamed = viewOf(plans, [ofMine()], history, now, library, own([{ ...MINE, title: "Morning" }]));
    expect(icsOf(calendarOf(renamed.instances, history, now), options(now))).toContain("SUMMARY:Morning");
  });

  it("is played as an instance of the library's plan is: the same session, the same check-in name, the same level", () => {
    const exercises = new Map<string, Exercise>(["warm-up/siren", "range/major-arpeggio"].map((id) => [id, library.exercise(id) as Exercise]));
    const saved = { start: "A2", end: "E4" };
    for (const [when, done] of [[local(12, 7, 9), []], [local(12, 11, 9), [sung(7), sung(9)]]] as const) {
      const [mine, theirs] = [view(ofMine(), [...done], when), view(ofLibrary(), [...done], when)];
      const [a, b] = [planSession(mine.plan, mine.planned, done, when, exercises, saved), planSession(theirs.plan, theirs.planned, done, when, exercises, saved)];
      expect(a.items).toEqual(b.items);
      expect(a.played).toBe("plan/p1");
      expect(a.played).toBe(b.played);
      expect(a.schedule).toEqual(b.schedule);
      expect(a.items.length).toBeGreaterThan(0);
    }
    // A level on, the climb of the plan reaches the second week's session.
    const later = view(ofMine(), [sung(7), sung(9)], local(12, 11, 9));
    expect(planSession(later.plan, later.planned, [sung(7), sung(9)], local(12, 11, 9), exercises, saved).items[2]).toMatchObject({ settings: { tempo: "92" } });
  });

  it("counts its check-ins by the instance's id, not the plan's", () => {
    expect(view(ofMine(), [sung(7)], now).schedule.sessionsDone).toBe(1);
    const other = { ...sung(7), played: planPlayed(MINE.id) };
    expect(view(ofMine(), [other], now).schedule.sessionsDone).toBe(0);
  });
});

describe("an instance of a plan of the singer's that was deleted", () => {
  const now = local(12, 9, 9);
  const history = [sung(7, "easy")];

  it("is kept by the copy of the plan's content it was given, and goes on as it was, under the title the page gives it", () => {
    const before = view(ofMine(), history, now);
    const kept = keepContent(ofMine(), contentOf(before.plan));
    const after = viewOf(plans, [kept], history, now, library, own([])).instances[0];
    expect(after).toMatchObject({ gone: true, changed: true, status: before.status });
    expect(after?.plan.title).toBe("A plan you deleted");
    expect(after?.template.title).toBe("A plan you deleted");
    expect(after?.schedule).toEqual(before.schedule);
    expect(project(after?.plan as SitePlan, kept, history, now)).toEqual(project(before.plan, ofMine(), history, now));
    expect(named({ ...(after?.plan as SitePlan), title: "", id: "" })).toEqual(named({ ...before.plan, title: "", id: "" }));
  });

  it("keeps its steps and edits, and its check-ins count as before", () => {
    const changes: Partial<Planned> = { steps: { "3": 1 }, edits: { "2": { items: [{ kind: "exercise", id: "warm-up/siren" }] } } };
    const before = view(ofMine(changes), history, now);
    const kept = keepContent(ofMine(changes), contentOf(before.plan));
    expect(kept.steps).toEqual({ "3": 1 });
    expect(kept.edits).toEqual(changes.edits);
    const after = viewOf(plans, [kept], history, now, library, own([])).instances[0];
    expect(after?.schedule).toEqual(before.schedule);
    expect(after?.schedule.sessionsDone).toBe(1);
  });

  it("is played, and exported, as it was", () => {
    const before = view(ofMine({ time: "19:30" }), history, now);
    const kept = keepContent(ofMine({ time: "19:30" }), contentOf(before.plan));
    const after = viewOf(plans, [kept], history, now, library, own([])).instances[0];
    const exercises = new Map<string, Exercise>(["warm-up/siren", "range/major-arpeggio"].map((id) => [id, library.exercise(id) as Exercise]));
    const saved = { start: "A2", end: "E4" };
    expect(planSession(after?.plan as SitePlan, kept, history, now, exercises, saved).items).toEqual(planSession(before.plan, before.planned, history, now, exercises, saved).items);
    expect(planSession(after?.plan as SitePlan, kept, history, now, exercises, saved).played).toBe("plan/p1");
    const options = { now, playUrl: "https://x.test/plan/", nameOf: (i: { plan: SitePlan }) => i.plan.title, titleOf: (id: string) => id, placeOf: () => "" };
    const events = (text: string | undefined): number => (text?.match(/BEGIN:VEVENT/g) ?? []).length;
    expect(events(icsOf(calendarOf([after as ActivePlan], history, now), options))).toBe(events(icsOf(calendarOf([before], history, now), options)));
    expect(events(icsOf(calendarOf([before], history, now), options))).toBeGreaterThan(0);
  });

  it("is kept when its copy is changed, whatever the copy says: there is nothing to put it back to", () => {
    const kept = keepContent(ofMine(), CONTENT);
    expect(keepContent(kept, { ...CONTENT, weeks: 5 }).content?.weeks).toBe(5);
    // A copy that says what the plan said is still a copy, so the instance does not lose its sessions.
    expect(keepContent(kept, CONTENT).content).toEqual(CONTENT);
    expect(resolvePlan(plans, keepContent(kept, CONTENT), library, own([]))?.gone).toBe(true);
  });

  it("is not played without a copy, and the Plan page lists it to be stopped: an instance of a library plan the library lost is not listed", () => {
    expect(viewOf(plans, [ofMine()], history, now, library, own([])).instances).toEqual([]);
    expect(lostOf(plans, [ofMine(), ofLibrary({ id: "p2", plan: "agility-starter" }), ofLibrary({ id: "p3" })], own([]))).toEqual([ofMine()]);
    // One whose plan is there is not lost, and a copy is no loss.
    expect(lostOf(plans, [ofMine()], own())).toEqual([]);
    expect(lostOf(plans, [keepContent(ofMine(), CONTENT)], own([]))).toEqual([]);
  });

  it("does not change what is shown for the plans of the library: no singer's plans, the same view", () => {
    const [bare, withNone] = [viewOf(plans, [ofLibrary()], history, now, library), viewOf(plans, [ofLibrary()], history, now, library, own([]))];
    expect(withNone).toEqual(bare);
    expect(bare.instances[0]?.gone).toBe(false);
  });
});
