import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MAX_DESCRIPTION,
  MAX_MY_PLANS,
  MAX_MY_PLAN_BYTES,
  MAX_TITLE,
  MY_PLAN_PREFIX,
  isMyPlan,
  isMyPlanId,
  isMyPlans,
  loadMyPlans,
  newMyPlanId,
  nameProblems,
  problemsOfMyPlan,
  recordOf,
  saveMyPlans,
} from "../assets/js/my-plans";
import type { MyPlan } from "../assets/js/my-plans";
import { MAX_ITEMS } from "../assets/js/plan-content";
import { KEYS } from "../assets/js/store-keys";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");

function memory(entries: Record<string, string> = {}, failOn?: string) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === failOn) throw new Error("quota");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
  };
}

const CONTENT = {
  weeks: 6,
  sessionsPerWeek: 3,
  session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }, { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 } }],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
} as const;

const PLAN = { id: "my-k3j2h4g5abcde", title: "Morning", description: "Warm up, then climb.", content: CONTENT } as unknown as MyPlan;
const plan = (changes: Record<string, unknown>): unknown => ({ ...PLAN, ...changes });

describe("the id of a plan of mine", () => {
  it("is `my-` and lowercase words joined by hyphens, at most 64 characters: inside the rule an instance's plan id follows", () => {
    expect(MY_PLAN_PREFIX).toBe("my-");
    for (const id of ["my-a", "my-k3j2h4g5abcde", "my-two-words", "my-0", `my-${"a".repeat(61)}`]) expect(isMyPlanId(id), id).toBe(true);
    for (const id of ["", "my-", "my", "range-builder", "My-a", "my_a", "my-a-", "my--a", "my-A", "my-é", `my-${"a".repeat(62)}`, 3, undefined, null]) expect(isMyPlanId(id), String(id)).toBe(false);
  });

  it("is made of the time and a random part, and is none of the ids taken", () => {
    const id = newMyPlanId([], Date.UTC(2026, 11, 15), () => 0.5);
    expect(id).toMatch(/^my-[a-z0-9]+$/);
    expect(isMyPlanId(id)).toBe(true);
    const draws0 = [0.5, 0.25];
    expect(newMyPlanId([id], Date.UTC(2026, 11, 15), () => draws0.shift() as number)).not.toBe(id);
    let draws = 0;
    expect(newMyPlanId(["my-000000"], 0, () => (draws++ < 1 ? 0 : 0.5))).not.toBe("my-000000");
    expect(draws).toBe(2);
    expect(isMyPlanId(newMyPlanId([]))).toBe(true);
  });

  it("is never the id of a library plan: no plan file has the prefix, which `vex lint` refuses", () => {
    const stems = readdirSync(join(root, "plans")).map((name) => name.replace(/\.[^.]+$/, ""));
    expect(stems.length).toBeGreaterThan(0);
    for (const stem of stems) expect(isMyPlanId(stem), stem).toBe(false);
    for (const stem of stems) expect(stem.startsWith(MY_PLAN_PREFIX), stem).toBe(false);
  });
});

describe("a plan of mine", () => {
  it("is valid with a title and content, with or without a description, and ongoing or not", () => {
    expect(isMyPlan(PLAN)).toBe(true);
    const { description: _description, ...bare } = PLAN;
    expect(isMyPlan(bare)).toBe(true);
    const { weeks: _weeks, ...ongoing } = CONTENT;
    expect(isMyPlan(plan({ content: ongoing }))).toBe(true);
    expect(isMyPlan(plan({ content: { ...CONTENT, session: [{ kind: "exercise", id: "a/b" }] } }))).toBe(true);
  });

  it("is refused for a bad title or description, and says which", () => {
    expect(isMyPlan(plan({ title: "" }))).toBe(false);
    expect(isMyPlan(plan({ title: "   " }))).toBe(false);
    expect(isMyPlan(plan({ title: 3 }))).toBe(false);
    expect(isMyPlan(plan({ title: "x".repeat(MAX_TITLE) }))).toBe(true);
    expect(isMyPlan(plan({ title: "x".repeat(MAX_TITLE + 1) }))).toBe(false);
    expect(isMyPlan(plan({ title: "two\nlines" }))).toBe(false);
    expect(isMyPlan(plan({ description: "" }))).toBe(false);
    expect(isMyPlan(plan({ description: "x".repeat(MAX_DESCRIPTION) }))).toBe(true);
    expect(isMyPlan(plan({ description: "x".repeat(MAX_DESCRIPTION + 1) }))).toBe(false);
    expect(isMyPlan(plan({ description: "a\u0000b" }))).toBe(false);
    expect(isMyPlan(plan({ description: undefined }))).toBe(false);
    expect(nameProblems("", "")).toEqual(["title-empty", "description-empty"]);
    expect(nameProblems("x".repeat(MAX_TITLE + 1), "x".repeat(MAX_DESCRIPTION + 1))).toEqual(["title-long", "description-long"]);
    expect(nameProblems("a\tb", "a\nb")).toEqual(["title-chars", "description-chars"]);
    expect(nameProblems("Morning", undefined)).toEqual([]);
    expect(nameProblems("Mattina", "Riscaldamento e salita.")).toEqual([]);
  });

  it("is refused for content that `problemsOf` refuses", () => {
    expect(isMyPlan(plan({ content: { ...CONTENT, weeks: 0 } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, sessionsPerWeek: 8 } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, session: [] } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "fast" } }] } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", settings: { start: "C3" } }] } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, rules: { advance: [], hold: [] } } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, rules: { advance: ["easy"], hold: ["easy"] } } }))).toBe(false);
    expect(isMyPlan(plan({ content: { ...CONTENT, session: Array.from({ length: MAX_ITEMS + 1 }, () => ({ kind: "pause", seconds: 5 })) } }))).toBe(false);
    expect(isMyPlan(plan({ content: undefined }))).toBe(false);
    expect(isMyPlan(plan({ content: { title: "x", ...CONTENT } }))).toBe(false);
  });

  it("is refused for an id that is not of its kind, which is how a plan of the library's can never be one of mine", () => {
    for (const id of ["range-builder", "daily-warm-up-habit", "p1k2j3h4g5f", "my-", "", 3]) expect(isMyPlan(plan({ id })), String(id)).toBe(false);
  });

  it("is refused for a key it does not have, or one missing", () => {
    expect(isMyPlan(plan({ translations: {} }))).toBe(false);
    expect(isMyPlan(plan({ weeks: 6 }))).toBe(false);
    const { title: _title, ...noTitle } = PLAN;
    expect(isMyPlan(noTitle)).toBe(false);
    const { id: _id, ...noId } = PLAN;
    expect(isMyPlan(noId)).toBe(false);
    for (const value of [null, undefined, "plan", 3, [], [PLAN]]) expect(isMyPlan(value)).toBe(false);
  });

  it("is refused over the size limit of one record, and the limit is a part of what the API takes", () => {
    expect(MAX_MY_PLAN_BYTES).toBeLessThan(96 * 1024);
    // Thirty items, each with sixteen settings of 24 and 32 characters: the most the format lets a plan hold, a little over what the limit takes.
    const item = { kind: "exercise", id: `${"a".repeat(38)}/${"b".repeat(38)}`, settings: Object.fromEntries(Array.from({ length: 16 }, (_, at) => [`s${at}-${"k".repeat(24)}`.slice(0, 24), "v".repeat(32)])) };
    const made = (count: number, changes: Record<string, unknown> = {}) => plan({ ...changes, content: { ...CONTENT, session: Array.from({ length: count }, () => item) } }) as MyPlan;
    const big = made(MAX_ITEMS);
    expect(JSON.stringify(big).length).toBeGreaterThan(MAX_MY_PLAN_BYTES);
    expect(isMyPlan(big)).toBe(false);
    expect(problemsOfMyPlan(big)).toContain("too-large");
    // One item fewer than the limit takes is kept.
    let count = MAX_ITEMS;
    while (JSON.stringify(made(count)).length > MAX_MY_PLAN_BYTES) count -= 1;
    expect(count).toBeGreaterThan(20);
    expect(isMyPlan(made(count))).toBe(true);
    expect(problemsOfMyPlan(made(count))).toEqual([]);
    // Multi-byte text counts in bytes, not characters.
    expect(problemsOfMyPlan(made(count, { title: "é".repeat(MAX_TITLE), description: "é".repeat(MAX_DESCRIPTION) }))).toContain("too-large");
  });

  it("is kept as a record with its keys in a fixed order and its content in canonical form", () => {
    const shuffled = { content: { rules: { hold: ["too-hard"], advance: ["comfortable", "easy"] }, session: [{ progress: { tempo: 4, end: 1 }, id: "range/major-arpeggio", kind: "exercise", settings: { tempo: "88" } }], sessionsPerWeek: 3, weeks: 6 }, title: "Morning", id: "my-a" } as unknown as MyPlan;
    const record = recordOf(shuffled);
    expect(Object.keys(record)).toEqual(["id", "title", "content"]);
    expect(Object.keys(record.content)).toEqual(["weeks", "sessionsPerWeek", "session", "rules"]);
    expect(record.content.rules.advance).toEqual(["easy", "comfortable"]);
    expect(JSON.stringify(recordOf(record))).toBe(JSON.stringify(record));
  });
});

describe("the list of my plans", () => {
  const list = [PLAN, { id: "my-2", title: "Evening", content: CONTENT } as unknown as MyPlan];

  it("holds plans with different ids, at most MAX_MY_PLANS, and is valid empty", () => {
    expect(isMyPlans([])).toBe(true);
    expect(isMyPlans(list)).toBe(true);
    expect(isMyPlans([PLAN, PLAN])).toBe(false);
    expect(isMyPlans([PLAN, plan({ title: "" })])).toBe(false);
    expect(isMyPlans(PLAN)).toBe(false);
    expect(isMyPlans(null)).toBe(false);
    const many = Array.from({ length: MAX_MY_PLANS }, (_, at) => ({ ...PLAN, id: `my-${at}` }));
    expect(isMyPlans(many)).toBe(true);
    expect(isMyPlans([...many, { ...PLAN, id: "my-over" }])).toBe(false);
  });

  it("is saved, loaded back as the same plans, and removed when empty", () => {
    const storage = memory();
    expect(loadMyPlans(storage)).toEqual([]);
    expect(saveMyPlans(list, storage)).toBe(true);
    expect(JSON.parse(storage.map.get(KEYS.myPlans) as string)).toEqual(list.map(recordOf));
    expect(loadMyPlans(storage)).toEqual(list.map(recordOf));
    expect(saveMyPlans([], storage)).toBe(true);
    expect(storage.map.has(KEYS.myPlans)).toBe(false);
  });

  it("is not saved when it is not valid or the browser refuses it, and nothing is written", () => {
    const storage = memory({ [KEYS.myPlans]: JSON.stringify([PLAN]) });
    expect(saveMyPlans([PLAN, PLAN], storage)).toBe(false);
    expect(saveMyPlans([plan({ id: "range-builder" }) as MyPlan], storage)).toBe(false);
    expect(JSON.parse(storage.map.get(KEYS.myPlans) as string)).toEqual([PLAN]);
    const full = memory({}, KEYS.myPlans);
    expect(saveMyPlans(list, full)).toBe(false);
  });

  it("is read as none when what is stored is not JSON or not valid", () => {
    expect(loadMyPlans(memory({ [KEYS.myPlans]: "{ nope" }))).toEqual([]);
    expect(loadMyPlans(memory({ [KEYS.myPlans]: JSON.stringify([{ ...PLAN, title: "" }]) }))).toEqual([]);
    expect(loadMyPlans(memory({ [KEYS.myPlans]: JSON.stringify({ not: "a list" }) }))).toEqual([]);
    expect(loadMyPlans({ getItem: () => { throw new Error("denied"); } })).toEqual([]);
  });
});
