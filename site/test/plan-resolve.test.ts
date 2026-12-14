import { describe, expect, it } from "vitest";
import { buildData } from "../../cli/build-data.js";
import { contentOf, libraryOf } from "../assets/js/plan-content";
import type { Library } from "../assets/js/plan-content";
import { itemSeconds, resolvePlan, withContent, withoutContent } from "../assets/js/plan-resolve";
import type { PlanContent, Planned, SitePlan } from "../assets/js/schedule";
import { exercisesOf, repo } from "./library";

const library: Library = libraryOf(exercisesOf());

const content = (): PlanContent => ({
  weeks: 3,
  sessionsPerWeek: 2,
  session: [
    { kind: "exercise", id: "warm-up/siren" },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", settings: { step: "+2", tempo: "88" }, progress: { end: 1, tempo: 4 } },
  ],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
});

describe("resolvePlan", () => {
  const template: SitePlan = {
    id: "range-builder",
    title: "Range builder",
    description: "Six weeks",
    translations: { title: { it: "Estensione vocale" } },
    weeks: 6,
    sessionsPerWeek: 4,
    session: [
      { kind: "exercise", id: "warm-up/lip-trill", seconds: 119 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 }, seconds: 200 },
      { kind: "pause", seconds: 20 },
    ],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
  };
  const instance: Planned = { id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5] };

  it("is the template itself for an instance with no content, and nothing for a plan the library does not have", () => {
    expect(resolvePlan([template], instance, library)).toEqual({ plan: template, changed: false, dropped: [] });
    expect(resolvePlan([template], instance, library)?.plan).toBe(template);
    expect(resolvePlan([template], { ...instance, plan: "gone" }, library)).toBeUndefined();
    expect(resolvePlan([], instance)).toBeUndefined();
  });

  it("is the copy under the template's name for an instance that has content, whatever the template says now", () => {
    const own: PlanContent = { weeks: 2, sessionsPerWeek: 3, session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 15 }], rules: { advance: ["easy"], hold: [] } };
    const resolved = resolvePlan([template], { ...instance, content: own }, library);
    expect(resolved?.changed).toBe(true);
    expect(resolved?.dropped).toEqual([]);
    expect(resolved?.plan).toMatchObject({ id: "range-builder", title: "Range builder", description: "Six weeks", translations: { title: { it: "Estensione vocale" } }, weeks: 2, sessionsPerWeek: 3, rules: { advance: ["easy"], hold: [] } });
    expect(resolved?.plan.session).toEqual([{ kind: "exercise", id: "warm-up/siren", seconds: itemSeconds(library.exercise("warm-up/siren") as never, {}) }, { kind: "pause", seconds: 15 }]);
    // The template changes in the library: the copy does not.
    const edited: SitePlan = { ...template, weeks: 9, sessionsPerWeek: 7, rules: { advance: ["easy"], hold: [] } };
    expect(resolvePlan([edited], { ...instance, content: own }, library)?.plan).toMatchObject({ weeks: 2, sessionsPerWeek: 3 });
    expect(resolvePlan([edited], instance, library)?.plan).toBe(edited);
  });

  it("is ongoing when the copy has no weeks, though the template has", () => {
    const { weeks: _weeks, ...ongoing } = content();
    const plan = resolvePlan([template], { ...instance, content: ongoing }, library)?.plan as SitePlan;
    expect(plan.weeks).toBeUndefined();
    expect("weeks" in plan).toBe(false);
  });

  it("drops an exercise the library no longer has, once, and says which", () => {
    const own: PlanContent = {
      sessionsPerWeek: 2,
      session: [{ kind: "exercise", id: "warm-up/gone" }, { kind: "exercise", id: "warm-up/siren" }, { kind: "exercise", id: "warm-up/gone" }, { kind: "pause", seconds: 10 }, { kind: "exercise", id: "range/also-gone" }],
      rules: { advance: ["easy"], hold: [] },
    };
    const resolved = resolvePlan([template], { ...instance, content: own }, library);
    expect(resolved?.dropped).toEqual(["warm-up/gone", "range/also-gone"]);
    expect(resolved?.plan.session.map((item) => (item.kind === "pause" ? "pause" : item.id))).toEqual(["warm-up/siren", "pause"]);
  });

  it("works out the seconds of an item from the exercise at its settings: a slower tempo takes longer, the same as the build gives a library plan", () => {
    const arpeggio = library.exercise("range/major-arpeggio") as NonNullable<ReturnType<Library["exercise"]>>;
    const at = (tempo: string) => itemSeconds(arpeggio, { tempo });
    expect(at("60")).toBeGreaterThan(at("100"));
    expect(at("100")).toBeGreaterThan(at("200"));
    const own: PlanContent = { sessionsPerWeek: 2, session: [{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "60" } }], rules: { advance: ["easy"], hold: [] } };
    expect((resolvePlan([template], { ...instance, content: own }, library)?.plan.session[0] as { seconds: number }).seconds).toBe(at("60"));
  });

  it("has no library to drop from and takes an item's seconds from the template", () => {
    const own: PlanContent = { sessionsPerWeek: 2, session: [{ kind: "exercise", id: "warm-up/lip-trill" }, { kind: "exercise", id: "warm-up/unknown" }], rules: { advance: ["easy"], hold: [] } };
    const resolved = resolvePlan([template], { ...instance, content: own });
    expect(resolved?.dropped).toEqual([]);
    expect(resolved?.plan.session).toEqual([{ kind: "exercise", id: "warm-up/lip-trill", seconds: 119 }, { kind: "exercise", id: "warm-up/unknown", seconds: 0 }]);
  });
});

describe("withContent and withoutContent", () => {
  const template: SitePlan = {
    id: "range-builder",
    title: "Range builder",
    translations: {},
    weeks: 3,
    sessionsPerWeek: 2,
    session: [
      { kind: "exercise", id: "warm-up/siren", seconds: 120 },
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88", step: "+2" }, progress: { end: 1, tempo: 4 }, seconds: 160 },
    ],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
  };
  const instance: Planned = { id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5], time: "19:30", moves: { "4": "2026-12-20" } };

  it("keeps a copy only once it differs from the template, and drops it when it is put back", () => {
    expect(contentOf(template)).toEqual(content());
    expect(withContent(instance, content(), template)).toEqual(instance);
    const changed = withContent(instance, { ...content(), weeks: 4 }, template);
    expect(changed).toEqual({ ...instance, content: { ...content(), weeks: 4 } });
    expect(Object.keys(withContent(changed, content(), template)).sort()).toEqual(["days", "id", "moves", "plan", "start", "time"]);
    expect(withContent(changed, content(), template)).toEqual(instance);
    expect(withoutContent(changed)).toEqual(instance);
  });

  it("stores the copy as a canonical text, so two copies that say the same are the same record", () => {
    const a = withContent(instance, { ...content(), rules: { advance: ["comfortable", "easy"], hold: [] } }, template);
    const b = withContent(instance, { ...content(), rules: { hold: [], advance: ["easy", "comfortable"] } }, template);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("the length of an item", () => {
  it("is what the site works out from the exercise and its settings, the one the build writes for the library's plans", () => {
    const built = buildData(repo);
    if (!built.ok) throw new Error(built.findings.map((finding) => finding.message).join("\n"));
    let items = 0;
    for (const plan of built.data.plans) {
      for (const item of plan.session) {
        if (item.kind === "pause") continue;
        items += 1;
        const exercise = library.exercise(item.id);
        expect(exercise, item.id).toBeDefined();
        expect(itemSeconds(exercise as NonNullable<typeof exercise>, item.settings ?? {}), `${plan.id}: ${item.id}`).toBe(item.seconds);
      }
    }
    expect(items).toBeGreaterThan(0);
  });
});

describe("resolvePlan with edited sessions", () => {
  const template: SitePlan = {
    id: "range-builder",
    title: "Range builder",
    translations: {},
    weeks: 6,
    sessionsPerWeek: 4,
    session: [
      { kind: "exercise", id: "warm-up/lip-trill", seconds: 119 },
      { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 }, seconds: 200 },
    ],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
  };
  const instance: Planned = { id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5] };
  const arpeggio = library.exercise("range/major-arpeggio") as NonNullable<ReturnType<Library["exercise"]>>;

  it("is the template itself for an instance whose only change is level steps, which the scheduler applies on its own", () => {
    const resolved = resolvePlan([template], { ...instance, steps: { "3": -1 } }, library);
    expect(resolved?.plan).toBe(template);
    expect(resolved?.changed).toBe(false);
  });

  it("gives the plan the sessions the singer changed, with the seconds the exercise takes at their settings, and leaves the template's session as it is", () => {
    const edits = { "3": { items: [{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "60" } }, { kind: "pause", seconds: 15 }] }, "5": { items: [{ kind: "exercise", id: "warm-up/siren" }], later: true } } as const;
    const resolved = resolvePlan([template], { ...instance, edits: JSON.parse(JSON.stringify(edits)) }, library);
    expect(resolved?.changed).toBe(false);
    expect(resolved?.plan.session).toBe(template.session);
    expect(resolved?.plan.edits).toEqual({
      "3": { items: [{ kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "60" }, seconds: itemSeconds(arpeggio, { tempo: "60" }) }, { kind: "pause", seconds: 15 }], later: false },
      "5": { items: [{ kind: "exercise", id: "warm-up/siren", seconds: itemSeconds(library.exercise("warm-up/siren") as never, {}) }], later: true },
    });
  });

  it("keeps the edits next to the singer's own copy of the plan, whose session the edits replace for their sessions only", () => {
    const own: PlanContent = { weeks: 2, sessionsPerWeek: 3, session: [{ kind: "exercise", id: "warm-up/siren" }], rules: { advance: ["easy"], hold: [] } };
    const resolved = resolvePlan([template], { ...instance, content: own, edits: { "2": { items: [{ kind: "pause", seconds: 30 }] } } }, library);
    expect(resolved?.changed).toBe(true);
    expect(resolved?.plan).toMatchObject({ weeks: 2, sessionsPerWeek: 3, edits: { "2": { items: [{ kind: "pause", seconds: 30 }], later: false } } });
    expect(resolved?.plan.session).toHaveLength(1);
  });

  it("drops an exercise the library no longer has from an edit and says which, and leaves out an edit with nothing left", () => {
    const resolved = resolvePlan([template], { ...instance, edits: { "2": { items: [{ kind: "exercise", id: "warm-up/gone" }, { kind: "pause", seconds: 10 }] }, "4": { items: [{ kind: "exercise", id: "warm-up/gone" }] } } }, library);
    expect(resolved?.dropped).toEqual(["warm-up/gone"]);
    expect(Object.keys(resolved?.plan.edits ?? {})).toEqual(["2"]);
    const alone = resolvePlan([template], { ...instance, edits: { "4": { items: [{ kind: "exercise", id: "warm-up/gone" }] } } }, library);
    expect(alone?.plan).toBe(template);
  });

  it("takes the seconds of an edit's item from the template with no library, as for a copy", () => {
    const resolved = resolvePlan([template], { ...instance, edits: { "2": { items: [{ kind: "exercise", id: "warm-up/lip-trill" }, { kind: "exercise", id: "warm-up/unknown" }] } } });
    expect(resolved?.dropped).toEqual([]);
    expect(resolved?.plan.edits?.["2"]?.items).toEqual([{ kind: "exercise", id: "warm-up/lip-trill", seconds: 119 }, { kind: "exercise", id: "warm-up/unknown", seconds: 0 }]);
  });
});
