import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildData, OUTPUT, serialize } from "../build-data.js";
import type { SiteData } from "../build-data.js";
import { run } from "../vex.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const fixture = path.join(here, "fixtures/build-data");

function vex(argv: string[], root: string) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, { root, cwd: root, stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, lines: stdout.split("\n").filter(Boolean), stderr };
}

/** A fresh copy of the fixture library that a test may write to and break. */
function scratch(name: string): string {
  const root = path.join(here, ".tmp-scratch", name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(path.dirname(root), { recursive: true });
  cpSync(fixture, root, { recursive: true });
  return root;
}

describe("buildData", () => {
  const result = buildData(fixture);
  if (!result.ok) throw new Error(JSON.stringify(result.findings));
  const { data } = result;

  it("orders categories by the focus vocabulary and exercises by file name", () => {
    expect(data.categories.map((c) => c.id)).toEqual(["warm-up", "range", "misc"]);
    expect(data.exercises.map((e) => e.id)).toEqual(["warm-up/siren", "range/first", "range/second", "misc/lonely"]);
  });

  it("takes the category name, description and translations from category.yaml", () => {
    expect(data.categories[0]).toEqual({
      id: "warm-up",
      name: "Warm-up",
      description: "Gentle exercises.",
      translations: { name: { it: "Riscaldamento" }, description: {} },
    });
    expect(data.categories[1]?.translations).toEqual({ name: {}, description: { it: "Arpeggi e salti." } });
    expect(data.categories[2]).toEqual({ id: "misc", name: "Misc", description: "Anything else.", translations: { name: {}, description: {} } });
  });

  it("carries titles, facets, defaults, params and the raw source of an exercise", () => {
    const second = data.exercises.find((e) => e.id === "range/second");
    expect(second).toEqual({
      id: "range/second",
      category: "range",
      title: "Second",
      description: "Listed after the first",
      translations: { title: { it: "Secondo" }, description: { it: "Dopo il primo" } },
      facets: { focus: ["range", "warm-up"], technique: ["legato"], level: "beginner", voice: "any" },
      computed: { span: "fifth", length: "short", semitones: 7, lowest: 0, highest: 7, seconds: 61 },
      contour: expect.objectContaining({ total: expect.any(Number), notes: expect.any(Array), glides: [], legato: true }),
      defaults: { tempo: "90", scale: "minor" },
      params: [
        { name: "scale", kind: "options", values: ["major", "minor"] },
        { name: "reps", kind: "range", min: 1, max: 3 },
      ],
      source: readFileSync(path.join(fixture, "exercises/range/02-second.vex"), "utf8"),
    });
  });

  it("computes span and length per exercise", () => {
    const computed = Object.fromEntries(data.exercises.map((e) => [e.id, e.computed]));
    expect(computed["warm-up/siren"]).toMatchObject({ span: "octave", length: "short", semitones: 12, lowest: 0, highest: 12, seconds: 112 });
    expect(computed["misc/lonely"]).toMatchObject({ span: "third", length: "short", semitones: 0 });
  });

  it("carries the notes and glides of one repetition for every exercise, and says whether it is legato", () => {
    for (const exercise of data.exercises) {
      expect(exercise.contour.notes.length + exercise.contour.glides.length, exercise.id).toBeGreaterThan(0);
      expect(exercise.contour.total, exercise.id).toBeGreaterThan(0);
    }
    expect(data.exercises.find((e) => e.id === "warm-up/siren")?.contour).toMatchObject({ notes: [], glides: [expect.any(Object), expect.any(Object)], legato: true });
  });

  it("lists the filter vocabulary in the order of facets.yaml", () => {
    expect(data.facets.map((f) => f.id)).toEqual(["focus", "level", "technique", "voice", "length"]);
    expect(data.facets[0]?.values.map((v) => v.id)).toEqual(["warm-up", "range", "misc"]);
    expect(data.facets[4]?.values[0]).toEqual({ id: "short", labels: { en: "Under 2 min", it: "Meno di 2 min" } });
  });

  it("carries the parameter labels of params.yaml, which the page turns into the panel's labels", () => {
    expect(data.params).toEqual({
      scale: {
        label: { en: "Scale", it: "Scala" },
        values: { major: { en: "Major", it: "Maggiore" }, minor: { en: "Minor", it: "Minore" } },
      },
      reps: { label: { en: "Repeats", it: "Ripetizioni" }, values: {} },
    });
  });

  it("lists the collections by file name, with the title, description and translations of collection.yaml", () => {
    expect(data.collections.map((c) => [c.id, c.title, c.description, c.translations])).toEqual([
      [
        "morning",
        "Morning",
        "A siren, a rest and the second exercise slower.",
        { title: { it: "Mattina" }, description: { it: "Una sirena, una pausa e il secondo esercizio più lento." } },
      ],
      ["solo", "Solo", undefined, { title: {}, description: {} }],
    ]);
    expect(data.collections[1]).not.toHaveProperty("description");
  });

  it("keeps the items in order, with their settings as text and a pause as its seconds", () => {
    expect(data.collections[0]?.items).toEqual([
      { kind: "exercise", id: "warm-up/siren", seconds: 112 },
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "range/second", settings: { tempo: "60", scale: "major" }, seconds: expect.any(Number) },
      { kind: "exercise", id: "warm-up/siren", settings: { tempo: "120" }, seconds: 56 },
      // `step: +4` is read as the number 4 by YAML; the source text keeps the `+` that makes it a step
      { kind: "exercise", id: "warm-up/siren", settings: { step: "+4" }, seconds: 64 },
    ]);
  });

  it("works out the length of an item at its settings, and the total from the items", () => {
    const [morning, solo] = data.collections;
    const second = morning?.items[2];
    // the exercise runs 61 s at its own tempo of 90, so at 60 it runs half as long again, and the siren at 120 is half of 112 s
    expect(second).toMatchObject({ seconds: 92 });
    // the siren steps by +2 at 112 s, so by +4 it visits about half as many roots and is shorter
    expect(morning?.seconds).toBe(112 + 20 + 92 + 56 + 64);
    expect(morning?.exercises).toBe(4);
    expect(solo).toMatchObject({ exercises: 1, seconds: data.exercises.find((e) => e.id === "misc/lonely")?.computed.seconds });
  });

  it("lists the plans by file name, with the title, description, translations and weeks of plan.yaml", () => {
    expect(data.plans.map((p) => [p.id, p.title, p.description, p.translations, p.weeks, p.sessionsPerWeek])).toEqual([
      [
        "climb",
        "Climb",
        "A siren, a rest and the second exercise, higher each week.",
        { title: { it: "Salita" }, description: { it: "Una sirena, una pausa e il secondo esercizio, più in alto ogni settimana." } },
        4,
        3,
      ],
      ["habit", "Habit", undefined, { title: {}, description: {} }, undefined, 7],
    ]);
    expect(data.plans[1]).not.toHaveProperty("description");
    expect(data.plans[1]).not.toHaveProperty("weeks");
  });

  it("keeps the session of a plan in order, with progress as numbers and out of the settings", () => {
    expect(data.plans[0]?.session).toEqual([
      { kind: "exercise", id: "warm-up/siren", seconds: 112 },
      { kind: "pause", seconds: 20 },
      { kind: "exercise", id: "range/second", settings: { tempo: "60", scale: "major" }, progress: { end: 1, tempo: 4 }, seconds: 92 },
    ]);
    expect(data.plans[1]?.session).toEqual([
      { kind: "exercise", id: "warm-up/siren", settings: { step: "+4" }, progress: { tempo: -2 }, seconds: 64 },
    ]);
  });

  it("gives the rules as lists, whether the file wrote a rating or a list, and an empty hold when it has none", () => {
    expect(data.plans.map((p) => p.rules)).toEqual([
      { advance: ["easy", "comfortable"], hold: ["too-hard"] },
      { advance: ["comfortable"], hold: [] },
    ]);
  });

  it("leaves out a description the exercise does not have", () => {
    const first = data.exercises.find((e) => e.id === "range/first");
    expect(first).not.toHaveProperty("description");
    expect(first?.defaults).toEqual({});
  });
});

describe("vex build-data", () => {
  it("writes site/data/exercises.json and reports the counts", () => {
    const root = scratch("build-data-ok");
    const result = vex(["build-data"], root);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("wrote site/data/exercises.json: 4 exercises in 3 categories, 2 collections, 2 plans\n");
    const built = buildData(root);
    if (!built.ok) throw new Error("fixture does not build");
    expect(readFileSync(path.join(root, OUTPUT), "utf8")).toBe(serialize(built.data));
  });

  it("refuses to write when the library has a lint error", () => {
    const root = scratch("build-data-lint-error");
    writeFileSync(path.join(root, "exercises/range/03-broken.vex"), "{title: Broken}\n{focus: range}\n[I] 11\n");
    const result = vex(["build-data"], root);
    expect(result.code).toBe(1);
    expect(result.lines.filter((line) => line.includes(": error:"))).toEqual(["exercises/range/03-broken.vex:3:5: error: a degree is 1 to 10 without leading zeros"]);
    expect(() => readFileSync(path.join(root, OUTPUT))).toThrow();
  });

  it("refuses to write when a category has no category.yaml", () => {
    const root = scratch("build-data-no-category");
    rmSync(path.join(root, "exercises/misc/category.yaml"));
    const result = vex(["build-data"], root);
    expect(result.code).toBe(1);
    expect(result.lines.filter((line) => line.includes(": error:"))).toEqual([
      "exercises/misc/category.yaml:1:1: error: missing category.yaml: every folder under exercises/ needs one",
    ]);
    expect(() => readFileSync(path.join(root, OUTPUT))).toThrow();
  });

  it("rejects extra arguments", () => {
    expect(vex(["build-data", "range"], fixture).code).toBe(2);
  });
});

describe("the real library", () => {
  const build = () => {
    const result = buildData(repo);
    if (!result.ok) throw new Error(JSON.stringify(result.findings));
    return serialize(result.data);
  };

  it("builds the same bytes every time", () => {
    expect(build()).toBe(build());
  });

  it("has every collection with a title, the Italian one, and an item that is an exercise of the library", () => {
    const { collections, exercises } = JSON.parse(build()) as SiteData;
    const known = new Set(exercises.map((e) => e.id));
    expect(collections.map((c) => c.id)).toEqual(["choir-warm-up", "daily-warm-up", "range-builder"]);
    for (const collection of collections) {
      expect(collection.title, collection.id).not.toBe("");
      expect(collection.translations.title?.["it"], collection.id).toBeTruthy();
      expect(collection.translations.description?.["it"], collection.id).toBeTruthy();
      expect(collection.exercises, collection.id).toBeGreaterThan(0);
      expect(collection.seconds, collection.id).toBeGreaterThan(0);
      for (const item of collection.items) if (item.kind === "exercise") expect(known.has(item.id), `${collection.id}: ${item.id}`).toBe(true);
    }
  });

  it("has every plan with an Italian title and description, rules that do not overlap and items that are exercises of the library", () => {
    const { plans, exercises } = JSON.parse(build()) as SiteData;
    const known = new Set(exercises.map((e) => e.id));
    expect(plans.map((p) => p.id)).toEqual(["agility-starter", "daily-warm-up-habit", "range-builder"]);
    for (const plan of plans) {
      expect(plan.translations.title?.["it"], plan.id).toBeTruthy();
      expect(plan.translations.description?.["it"], plan.id).toBeTruthy();
      expect(plan.sessionsPerWeek, plan.id).toBeGreaterThanOrEqual(1);
      expect(plan.sessionsPerWeek, plan.id).toBeLessThanOrEqual(7);
      expect(plan.rules.advance.length, plan.id).toBeGreaterThan(0);
      expect(plan.rules.advance.filter((rating) => plan.rules.hold.includes(rating)), plan.id).toEqual([]);
      for (const item of plan.session) {
        expect(item.seconds, plan.id).toBeGreaterThan(0);
        if (item.kind === "exercise") expect(known.has(item.id), `${plan.id}: ${item.id}`).toBe(true);
      }
    }
    expect(plans.find((p) => p.id === "daily-warm-up-habit")).not.toHaveProperty("weeks");
    expect(plans.find((p) => p.id === "range-builder")).toMatchObject({ weeks: 6, sessionsPerWeek: 4 });
    expect(plans.find((p) => p.id === "agility-starter")?.weeks).toBe(5);
  });

  it("has every exercise under its category and a parseable id", () => {
    const { categories, exercises } = JSON.parse(build()) as SiteData;
    const known = new Set(categories.map((c) => c.id));
    expect(exercises.length).toBeGreaterThan(0);
    for (const exercise of exercises) {
      expect(known.has(exercise.category)).toBe(true);
      expect(exercise.id.startsWith(`${exercise.category}/`)).toBe(true);
      expect(exercise.source).toContain("{title:");
    }
  });
});
