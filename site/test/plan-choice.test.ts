import { describe, expect, it } from "vitest";
import {
  MAX_PLANNED,
  WEEK,
  afterPlanEdit,
  daysWouldFollow,
  defaultDays,
  followDays,
  isChoice,
  isPlanned,
  isPlannedList,
  isPlannedListShape,
  isPlannedShape,
  loadPlanned,
  migrateChoice,
  migratePlan,
  newPlannedId,
  planFrom,
  plannedOf,
  plannedQuery,
  savePlanned,
  withDay,
  withStart,
  withTime,
} from "../assets/js/plan-choice";
import { MAX_ITEMS } from "../assets/js/plan-content";
import { MAX_EDITS, MAX_EDITS_BYTES, MAX_MOVES, MAX_STEP, MAX_STEPS, planPlayed } from "../assets/js/schedule";
import type { PlanContent, Planned } from "../assets/js/schedule";
import { KEYS } from "../assets/js/store-keys";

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

const OLD = { plan: "range-builder", start: "2026-12-07", days: [1, 3, 5, 0] as const };
const PLANNED: Planned = { id: "range-builder", ...OLD };
const SECOND: Planned = { id: "p1k2j3h4g5f", plan: "range-builder", start: "2026-12-14", days: [2, 6] };

describe("the single choice of older versions", () => {
  it("is usable with a plan id, a start that is a day and different weekdays", () => {
    expect(isChoice(OLD)).toBe(true);
    expect(isChoice({ ...OLD, days: [] })).toBe(true);
    expect(isChoice({ ...OLD, start: "2028-02-29" })).toBe(true);
  });

  it("is not usable with a start that is not on the calendar, a weekday out of range or an id of its own", () => {
    expect(isChoice({ ...OLD, start: "2027-02-29" })).toBe(false);
    expect(isChoice({ ...OLD, start: "2026-12-7" })).toBe(false);
    expect(isChoice({ ...OLD, days: [7] })).toBe(false);
    expect(isChoice({ ...OLD, days: [1.5] })).toBe(false);
    expect(isChoice({ ...OLD, id: "x" })).toBe(false);
    expect(isChoice(null)).toBe(false);
  });

  it("is checked against the library's plans when they are given", () => {
    expect(isChoice(OLD, ["range-builder"])).toBe(true);
    expect(isChoice(OLD, ["agility-starter"])).toBe(false);
  });

  it("becomes one instance whose id is the plan's, so that the check-ins named `plan/<plan id>` count for it", () => {
    expect(migrateChoice({ ...OLD, days: [0, 3, 1, 5] })).toEqual({ id: "range-builder", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5, 0] });
  });

  it("is not migrated when the plan id is too long to be an id", () => {
    expect(migrateChoice({ ...OLD, plan: `${"a".repeat(30)}-${"b".repeat(30)}-${"c".repeat(10)}` })).toBeUndefined();
  });
});

describe("a planned instance", () => {
  it("is usable with an id, a plan id, a start that is a day and different weekdays", () => {
    expect(isPlanned(PLANNED)).toBe(true);
    expect(isPlanned({ ...PLANNED, days: [] })).toBe(true);
    expect(isPlanned(SECOND)).toBe(true);
  });

  it("has an id the API's item id rule accepts, and `plan/<id>` is a valid `played`", () => {
    for (const id of ["a", "range-builder", "p1k2j3h4g5f", "a".repeat(64)]) {
      expect(isPlannedShape({ ...PLANNED, id })).toBe(true);
    }
    for (const id of ["", "Range", "a_b", "a b", "-a", "a-", "a--b", "a/b", "a".repeat(65), 7]) {
      expect(isPlannedShape({ ...PLANNED, id })).toBe(false);
    }
  });

  it("is not usable with a start that is not on the calendar, a weekday out of range or a key it does not have", () => {
    expect(isPlanned({ ...PLANNED, start: "2027-02-29" })).toBe(false);
    expect(isPlannedShape({ ...PLANNED, start: "2027-02-29" })).toBe(true);
    expect(isPlanned({ ...PLANNED, start: "2026-12-7" })).toBe(false);
    expect(isPlanned({ ...PLANNED, days: [7] })).toBe(false);
    expect(isPlanned({ ...PLANNED, days: [1, 1] })).toBe(false);
    expect(isPlanned({ ...PLANNED, extra: 1 })).toBe(false);
    expect(isPlanned({ plan: "range-builder", start: "2026-12-07", days: [] })).toBe(false);
    expect(isPlanned(null)).toBe(false);
  });
});

describe("a planned instance with a time of day and moved sessions", () => {
  const TIMED: Planned = { ...PLANNED, time: "19:30", moves: { "5": "2026-12-20", "6": "2026-12-22" } };

  it("is usable with either or both, and with neither it is the four keys it always was", () => {
    expect(isPlanned(TIMED)).toBe(true);
    expect(isPlanned({ ...PLANNED, time: "00:00" })).toBe(true);
    expect(isPlanned({ ...PLANNED, time: "23:59" })).toBe(true);
    expect(isPlanned({ ...PLANNED, moves: { "1": "2026-12-08" } })).toBe(true);
    expect(isPlanned({ ...PLANNED, moves: {} })).toBe(true);
    expect(Object.keys(PLANNED)).toEqual(["id", "plan", "start", "days"]);
  });

  it("is not usable with a time that is not HH:MM on 24 hours", () => {
    for (const time of ["24:00", "7:30", "19:60", "19.30", "19:30:00", "", "noon", 1930, null]) expect(isPlannedShape({ ...PLANNED, time })).toBe(false);
  });

  it("is not usable with a move that is not a session number with a day, or with too many", () => {
    for (const moves of [{ "0": "2026-12-20" }, { "05": "2026-12-20" }, { "10000": "2026-12-20" }, { five: "2026-12-20" }, { "5": "2026-12-2" }, { "5": 20261220 }, ["2026-12-20"], "2026-12-20", null]) {
      expect(isPlannedShape({ ...PLANNED, moves })).toBe(false);
    }
    const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), "2026-12-20"]));
    expect(isPlanned({ ...PLANNED, moves: many(MAX_MOVES) })).toBe(true);
    expect(isPlannedShape({ ...PLANNED, moves: many(MAX_MOVES + 1) })).toBe(false);
  });

  it("is well formed, for a restore, when only a moved day is not a day of the calendar", () => {
    const stale = { ...PLANNED, moves: { "5": "2027-02-29" } };
    expect(isPlanned(stale)).toBe(false);
    expect(isPlannedShape(stale)).toBe(true);
    expect(isPlannedListShape([stale])).toBe(true);
    expect(isPlannedList([stale])).toBe(false);
  });

  it("is stored with its time and its moves, and without them when it has none", () => {
    const storage = memory();
    expect(savePlanned([TIMED, SECOND, { ...PLANNED, id: "p3", moves: {} }], storage)).toBe(true);
    expect(JSON.parse(storage.map.get(KEYS.planned) as string)).toEqual([TIMED, SECOND, { ...PLANNED, id: "p3" }]);
    expect(loadPlanned(storage)[0]).toEqual(TIMED);
    expect(Object.keys(JSON.parse(storage.map.get(KEYS.planned) as string)[1])).toEqual(["id", "plan", "start", "days"]);
  });

  it("is set a time, and loses it again with none", () => {
    expect(withTime(PLANNED, "07:05")).toEqual({ ...PLANNED, time: "07:05" });
    expect(withTime({ ...PLANNED, time: "07:05" }, "18:00").time).toBe("18:00");
    expect(withTime({ ...PLANNED, time: "07:05" }, undefined)).toEqual(PLANNED);
    expect(Object.keys(withTime({ ...PLANNED, time: "07:05" }, ""))).toEqual(["id", "plan", "start", "days"]);
    expect(withTime(PLANNED, "7:5")).toEqual(PLANNED);
    expect(withTime(TIMED, undefined).moves).toEqual(TIMED.moves);
  });
});

describe("the list of instances", () => {
  it("holds instances with different ids, two of them from the same plan, overlapping on the same days", () => {
    expect(isPlannedList([PLANNED, SECOND])).toBe(true);
    expect(isPlannedList([PLANNED, { ...SECOND, days: PLANNED.days }])).toBe(true);
    expect(isPlannedList([])).toBe(true);
  });

  it("refuses two instances with the same id, a list that is not a list, and one with too many", () => {
    expect(isPlannedList([PLANNED, { ...SECOND, id: PLANNED.id }])).toBe(false);
    expect(isPlannedList(PLANNED)).toBe(false);
    expect(isPlannedList([PLANNED, "x"])).toBe(false);
    const many = Array.from({ length: MAX_PLANNED + 1 }, (_, index) => ({ ...SECOND, id: `p${index}` }));
    expect(isPlannedList(many)).toBe(false);
    expect(isPlannedList(many.slice(0, MAX_PLANNED))).toBe(true);
  });

  it("is well formed, for a restore, when only a start is not a day of the calendar", () => {
    const stale = [PLANNED, { ...SECOND, start: "2027-02-29" }];
    expect(isPlannedList(stale)).toBe(false);
    expect(isPlannedListShape(stale)).toBe(true);
    expect(isPlannedListShape([{ ...SECOND, id: "No" }])).toBe(false);
  });
});

describe("planning", () => {
  it("starts an instance on the day given, with days spread through the week for the sessions a week", () => {
    expect(planFrom({ id: "range-builder", sessionsPerWeek: 4 }, "2026-12-07", "p1")).toEqual({ id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5, 0] });
    expect(planFrom({ id: "daily-warm-up-habit", sessionsPerWeek: 7 }, "2026-12-07", "p2").days).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("gives every sessions-a-week count of the library days of its own, as many as it asks, all different", () => {
    for (let n = 1; n <= 7; n += 1) {
      const days = defaultDays(n);
      expect(days).toHaveLength(n);
      expect(new Set(days).size).toBe(n);
    }
  });

  it("makes a new id that is none of those taken, whatever the clock and the dice say", () => {
    const first = newPlannedId([], 1_800_000_000_000, () => 0.5);
    expect(first).toMatch(/^p[0-9a-z]+$/);
    expect(isPlannedShape({ ...PLANNED, id: first })).toBe(true);
    const dice = [0.5, 0.25];
    expect(newPlannedId([first], 1_800_000_000_000, () => dice.shift() ?? 0.75)).not.toBe(first);
    expect(newPlannedId(["range-builder", first])).not.toBe("range-builder");
  });

  it("turns a weekday on or off and keeps the days in the order of the week, Monday first", () => {
    expect(withDay(PLANNED, 2, true).days).toEqual([1, 2, 3, 5, 0]);
    expect(withDay(PLANNED, 0, false).days).toEqual([1, 3, 5]);
    expect(withDay(PLANNED, 1, true).days).toEqual([1, 3, 5, 0]);
    expect([...WEEK]).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("moves the start of one instance and leaves its id", () => {
    expect(withStart(SECOND, "2026-12-21")).toEqual({ ...SECOND, start: "2026-12-21" });
  });

  it("drops the moves of an instance whose start changes, keeps its time, and is the same instance when the start is the same", () => {
    const moved: Planned = { ...SECOND, time: "19:30", moves: { "6": "2026-12-26" } };
    expect(withStart(moved, "2026-12-21")).toEqual({ ...SECOND, time: "19:30", start: "2026-12-21" });
    expect(Object.keys(withStart(moved, "2026-12-21"))).not.toContain("moves");
    expect(withStart(moved, moved.start)).toBe(moved);
  });
});

describe("the stored instances", () => {
  it("are read back as saved, in the order they were planned", () => {
    const storage = memory();
    expect(savePlanned([PLANNED, SECOND], storage)).toBe(true);
    expect(loadPlanned(storage)).toEqual([PLANNED, SECOND]);
    expect(JSON.parse(storage.map.get(KEYS.planned) as string)).toEqual([PLANNED, SECOND]);
  });

  it("are stored with their days in the order of the week", () => {
    const storage = memory();
    savePlanned([{ ...PLANNED, days: [0, 5, 1] }], storage);
    expect(loadPlanned(storage)[0]?.days).toEqual([1, 5, 0]);
  });

  it("are none when nothing usable is stored", () => {
    expect(loadPlanned(memory())).toEqual([]);
    expect(loadPlanned(memory({ [KEYS.planned]: "{ nope" }))).toEqual([]);
    expect(loadPlanned(memory({ [KEYS.planned]: JSON.stringify([{ ...PLANNED, start: "2026-13-01" }]) }))).toEqual([]);
    expect(loadPlanned({ getItem: () => { throw new Error("denied"); }, setItem: () => {}, removeItem: () => {} })).toEqual([]);
  });

  it("write nothing for a list that is not usable or that the browser refuses, and nothing is left for the empty list", () => {
    const storage = memory();
    expect(savePlanned([{ ...PLANNED, start: "soon" }], storage)).toBe(false);
    expect(savePlanned([PLANNED, PLANNED], storage)).toBe(false);
    expect(storage.map.size).toBe(0);
    expect(savePlanned([PLANNED], memory({}, KEYS.planned))).toBe(false);
    savePlanned([PLANNED], storage);
    expect(savePlanned([], storage)).toBe(true);
    expect(storage.map.has(KEYS.planned)).toBe(false);
  });
});

describe("the migration of the single plan of older versions", () => {
  it("makes the stored choice the one instance, with the plan's id, start and days, and removes the old key", () => {
    const storage = memory({ [KEYS.plan]: JSON.stringify(OLD) });
    expect(loadPlanned(storage)).toEqual([PLANNED]);
    expect(storage.map.has(KEYS.plan)).toBe(false);
    expect(JSON.parse(storage.map.get(KEYS.planned) as string)).toEqual([PLANNED]);
  });

  it("happens on the first read and is done: the second finds the instance and no old key", () => {
    const storage = memory({ [KEYS.plan]: JSON.stringify(OLD) });
    expect(migratePlan(storage)).toBe(true);
    expect(migratePlan(storage)).toBe(false);
    expect(loadPlanned(storage)).toEqual([PLANNED]);
  });

  it("adds the instance after the ones the list holds, and leaves a list that has one of that id as it is", () => {
    const storage = memory({ [KEYS.plan]: JSON.stringify(OLD), [KEYS.planned]: JSON.stringify([SECOND]) });
    expect(loadPlanned(storage)).toEqual([SECOND, PLANNED]);
    const kept = memory({ [KEYS.plan]: JSON.stringify(OLD), [KEYS.planned]: JSON.stringify([{ ...PLANNED, start: "2026-12-21" }]) });
    expect(loadPlanned(kept)).toEqual([{ ...PLANNED, start: "2026-12-21" }]);
    expect(kept.map.has(KEYS.plan)).toBe(false);
  });

  it("drops a choice that is not usable, with its key, and keeps the list", () => {
    for (const raw of ["{ nope", JSON.stringify({ ...OLD, start: "2026-13-01" }), JSON.stringify({ plan: 3 }), "[]"]) {
      const storage = memory({ [KEYS.plan]: raw, [KEYS.planned]: JSON.stringify([SECOND]) });
      expect(loadPlanned(storage)).toEqual([SECOND]);
      expect(storage.map.has(KEYS.plan)).toBe(false);
    }
  });

  it("leaves the old key when the list is stored but cannot be read, and when the browser refuses the write, so the next read tries again", () => {
    const unreadable = memory({ [KEYS.plan]: JSON.stringify(OLD), [KEYS.planned]: "{ nope" });
    expect(migratePlan(unreadable)).toBe(false);
    expect(unreadable.map.get(KEYS.plan)).toBe(JSON.stringify(OLD));
    expect(unreadable.map.get(KEYS.planned)).toBe("{ nope");
    const refusing = memory({ [KEYS.plan]: JSON.stringify(OLD) }, KEYS.planned);
    expect(migratePlan(refusing)).toBe(false);
    expect(refusing.map.get(KEYS.plan)).toBe(JSON.stringify(OLD));
  });
});

describe("the instance a link names", () => {
  const list = [PLANNED, SECOND];

  it("is the one whose id the link holds", () => {
    expect(plannedOf(plannedQuery(SECOND.id), list)).toEqual(SECOND);
    expect(plannedOf(plannedQuery("range-builder"), list)).toEqual(PLANNED);
    expect(plannedOf(plannedQuery("nope"), list)).toBeUndefined();
  });

  it("is the one instance there is when the link names none, as the links of older versions do, and none when there are several", () => {
    expect(plannedOf("", [SECOND])).toEqual(SECOND);
    expect(plannedOf("", list)).toBeUndefined();
    expect(plannedOf("", [])).toBeUndefined();
  });
});

describe("a planned instance with the plan the singer changed", () => {
  const CONTENT: PlanContent = {
    weeks: 3,
    sessionsPerWeek: 2,
    session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }],
    rules: { advance: ["easy"], hold: ["too-hard"] },
  };
  const CHANGED: Planned = { ...PLANNED, time: "19:30", moves: { "5": "2026-12-20" }, content: CONTENT };

  it("is an instance with up to seven keys, the content being one", () => {
    expect(isPlannedShape(CHANGED)).toBe(true);
    expect(isPlanned({ ...PLANNED, content: CONTENT })).toBe(true);
    expect(isPlannedList([CHANGED, SECOND])).toBe(true);
    expect(Object.keys(CHANGED)).toHaveLength(7);
    expect(isPlannedShape({ ...CHANGED, extra: 1 })).toBe(false);
  });

  it("is refused when its content is not valid, in the shape check as well as the full one", () => {
    for (const content of [null, [], "plan", { ...CONTENT, weeks: 0 }, { ...CONTENT, session: [] }, { ...CONTENT, rules: { advance: [], hold: [] } }]) {
      expect(isPlannedShape({ ...PLANNED, content }), JSON.stringify(content)).toBe(false);
      expect(isPlannedListShape([{ ...PLANNED, content }])).toBe(false);
      expect(isPlannedList([{ ...PLANNED, content }])).toBe(false);
    }
  });

  it("is stored with its content, as the canonical text, and without the key when it has none", () => {
    const storage = memory();
    const loose: Planned = { ...PLANNED, content: { ...CONTENT, rules: { hold: ["too-hard"], advance: ["easy"] } } };
    expect(savePlanned([loose, SECOND], storage)).toBe(true);
    const stored = JSON.parse(storage.map.get(KEYS.planned) as string);
    expect(stored[0].content).toEqual(CONTENT);
    expect(Object.keys(stored[1])).toEqual(["id", "plan", "start", "days"]);
    expect(loadPlanned(storage)[0]).toEqual({ ...PLANNED, content: CONTENT });
  });

  it("is not stored when its content is not valid, and nothing is written", () => {
    const storage = memory();
    expect(savePlanned([{ ...PLANNED, content: { ...CONTENT, weeks: 0 } }], storage)).toBe(false);
    expect(storage.map.size).toBe(0);
  });

  it("is read as no instances when the storage holds content that is not valid", () => {
    const storage = memory({ [KEYS.planned]: JSON.stringify([{ ...PLANNED, content: { ...CONTENT, weeks: 0 } }]) });
    expect(loadPlanned(storage)).toEqual([]);
  });

  it("keeps its content when the days, the time or the start change", () => {
    expect(withDay(CHANGED, 2, true).content).toEqual(CONTENT);
    expect(withTime(CHANGED, undefined).content).toEqual(CONTENT);
    expect(withStart(CHANGED, "2026-12-21").content).toEqual(CONTENT);
  });
});

describe("a planned instance with level steps and edited sessions", () => {
  const SIREN = { kind: "exercise", id: "warm-up/siren" } as const;
  const ADJUSTED: Planned = { ...PLANNED, steps: { "4": -1, "9": 2 }, edits: { "4": { items: [SIREN, { kind: "pause", seconds: 20 }] }, "6": { items: [SIREN], later: true } } };

  it("is an instance with up to nine keys, the steps and the edits being two", () => {
    const all: Planned = { ...ADJUSTED, time: "19:30", moves: { "5": "2026-12-20" }, content: { weeks: 3, sessionsPerWeek: 2, session: [SIREN], rules: { advance: ["easy"], hold: [] } } };
    expect(Object.keys(all)).toHaveLength(9);
    expect(isPlannedShape(ADJUSTED)).toBe(true);
    expect(isPlanned(all)).toBe(true);
    expect(isPlannedList([ADJUSTED, SECOND])).toBe(true);
    expect(isPlannedShape({ ...all, extra: 1 })).toBe(false);
    expect(isPlannedShape({ ...PLANNED, steps: {} })).toBe(true);
    expect(isPlannedShape({ ...PLANNED, edits: {} })).toBe(true);
  });

  it("refuses steps that are not whole numbers other than 0, within the limit, of session numbers 1 to 9999", () => {
    const many = (count: number): Record<string, number> => Object.fromEntries(Array.from({ length: count }, (_, n) => [String(n + 1), 1]));
    expect(isPlanned({ ...PLANNED, steps: many(MAX_STEPS) })).toBe(true);
    expect(isPlannedShape({ ...PLANNED, steps: many(MAX_STEPS + 1) })).toBe(false);
    expect(isPlannedShape({ ...PLANNED, steps: { "4": MAX_STEP } })).toBe(true);
    expect(isPlannedShape({ ...PLANNED, steps: { "4": -MAX_STEP } })).toBe(true);
    for (const steps of [{ "4": 0 }, { "4": MAX_STEP + 1 }, { "4": 1.5 }, { "4": "1" }, { "4": null }, { "0": 1 }, { "05": 1 }, { "10000": 1 }, { four: 1 }, [1], 1, null]) {
      expect(isPlannedShape({ ...PLANNED, steps }), JSON.stringify(steps)).toBe(false);
    }
  });

  it("refuses edits with items a session may not have, a key it does not know, a `later` that is not true, or more than the limits", () => {
    const edit = (items: unknown, more: object = {}): unknown => ({ "4": { items, ...more } });
    expect(isPlanned({ ...PLANNED, edits: edit([SIREN]) })).toBe(true);
    expect(isPlanned({ ...PLANNED, edits: edit([SIREN], { later: true }) })).toBe(true);
    const bad: unknown[] = [
      edit([]),
      edit("siren"),
      edit([{ kind: "exercise", id: "siren" }]),
      edit([{ kind: "exercise", id: "warm-up/siren", settings: { start: "C3" } }]),
      edit([{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "400" } }]),
      edit([{ kind: "pause", seconds: 0 }]),
      edit(Array.from({ length: MAX_ITEMS + 1 }, () => SIREN)),
      edit([SIREN], { later: false }),
      edit([SIREN], { from: 4 }),
      { "0": { items: [SIREN] } },
      { "4": [SIREN] },
      { "4": null },
      [{ items: [SIREN] }],
    ];
    for (const edits of bad) expect(isPlannedShape({ ...PLANNED, edits }), JSON.stringify(edits)).toBe(false);
    const sessions = (count: number): Record<string, unknown> => Object.fromEntries(Array.from({ length: count }, (_, n) => [String(n + 1), { items: [SIREN] }]));
    expect(isPlanned({ ...PLANNED, edits: sessions(MAX_EDITS) })).toBe(true);
    expect(isPlannedShape({ ...PLANNED, edits: sessions(MAX_EDITS + 1) })).toBe(false);
  });

  it("refuses edits that take more than MAX_EDITS_BYTES of JSON", () => {
    const settings = Object.fromEntries(Array.from({ length: 16 }, (_, n) => [`s${String(n).padStart(2, "0")}`, "9".repeat(32)]));
    const heavy = { kind: "exercise", id: "warm-up/siren", settings };
    const fits = Object.fromEntries(Array.from({ length: 3 }, (_, n) => [String(n + 1), { items: Array.from({ length: 8 }, () => heavy) }]));
    expect(new TextEncoder().encode(JSON.stringify(fits)).length).toBeGreaterThan(MAX_EDITS_BYTES / 2);
    expect(new TextEncoder().encode(JSON.stringify(fits)).length).toBeLessThanOrEqual(MAX_EDITS_BYTES);
    expect(isPlannedShape({ ...PLANNED, edits: fits })).toBe(true);
    const over = Object.fromEntries(Array.from({ length: 8 }, (_, n) => [String(n + 1), { items: Array.from({ length: 8 }, () => heavy) }]));
    expect(isPlannedShape({ ...PLANNED, edits: over })).toBe(false);
  });

  it("is stored with its steps and its edits as the canonical text, and without the keys when it has none", () => {
    const storage = memory();
    const loose: Planned = { ...PLANNED, steps: { "4": -1 }, edits: { "6": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "80", direction: "up" } }], later: true } } };
    expect(savePlanned([loose, SECOND, { ...PLANNED, id: "p3", steps: {}, edits: {} }], storage)).toBe(true);
    const stored = JSON.parse(storage.map.get(KEYS.planned) as string);
    expect(stored[0].steps).toEqual({ "4": -1 });
    expect(Object.keys(stored[0].edits["6"].items[0].settings)).toEqual(["direction", "tempo"]);
    expect(Object.keys(stored[1])).toEqual(["id", "plan", "start", "days"]);
    expect(Object.keys(stored[2])).toEqual(["id", "plan", "start", "days"]);
    expect(loadPlanned(storage)[0]).toMatchObject({ steps: { "4": -1 } });
  });

  it("is not stored when its steps or its edits are not valid, and nothing is written", () => {
    const storage = memory();
    expect(savePlanned([{ ...PLANNED, steps: { "4": 0 } }], storage)).toBe(false);
    expect(savePlanned([{ ...PLANNED, edits: { "4": { items: [] } } }], storage)).toBe(false);
    expect(storage.map.size).toBe(0);
  });

  it("is read as no instances when the storage holds steps or edits that are not valid", () => {
    expect(loadPlanned(memory({ [KEYS.planned]: JSON.stringify([{ ...PLANNED, steps: { "4": 0 } }]) }))).toEqual([]);
    expect(loadPlanned(memory({ [KEYS.planned]: JSON.stringify([{ ...PLANNED, edits: { "4": { items: [] } } }]) }))).toEqual([]);
  });

  it("keeps its steps and edits when the days or the time change, and drops them with the moves when the start changes", () => {
    expect(withDay(ADJUSTED, 2, true).steps).toEqual(ADJUSTED.steps);
    expect(withTime(ADJUSTED, "19:30").edits).toEqual(ADJUSTED.edits);
    const moved = withStart({ ...ADJUSTED, moves: { "6": "2026-12-26" } }, "2026-12-21");
    expect(moved).toEqual({ ...PLANNED, start: "2026-12-21" });
    expect(Object.keys(moved)).toEqual(["id", "plan", "start", "days"]);
    expect(withStart(ADJUSTED, ADJUSTED.start)).toBe(ADJUSTED);
  });
});

describe("the practice days when the sessions a week change", () => {
  const four: Planned = { ...PLANNED, days: [1, 3, 5, 0] };

  it("follow the days suggested for the new number when they were still the ones suggested for the old", () => {
    expect(followDays(four, 4, 2).days).toEqual(defaultDays(2));
    expect(followDays(four, 4, 7).days).toEqual(defaultDays(7));
    expect(followDays({ ...four, days: [0, 5, 3, 1] }, 4, 2).days).toEqual(defaultDays(2));
  });

  it("stay as the singer set them, and when the number is the same", () => {
    expect(followDays({ ...four, days: [1, 3, 5] }, 4, 2)).toEqual({ ...four, days: [1, 3, 5] });
    expect(followDays({ ...four, days: [] }, 4, 2).days).toEqual([]);
    expect(followDays(four, 4, 4)).toBe(four);
  });

  it("keep everything else of the instance", () => {
    const changed = followDays({ ...four, time: "19:30", moves: { "5": "2026-12-20" } }, 4, 3);
    expect(changed).toEqual({ ...four, days: [1, 3, 5], time: "19:30", moves: { "5": "2026-12-20" } });
  });
});

describe("the instances that follow a plan of the singer's after an edit to it", () => {
  const SIREN = { kind: "exercise", id: "warm-up/siren" } as const;
  const RULES = { advance: ["easy", "comfortable"], hold: ["too-hard"] } as PlanContent["rules"];
  const edited = (sessionsPerWeek: number, weeks = 2): { id: string; content: PlanContent } => ({ id: "my-abc", content: { weeks, sessionsPerWeek, session: [SIREN], rules: RULES } });
  const base: Planned = { id: "p1", plan: "my-abc", start: "2026-12-07", days: [1, 3, 5] };
  const copy: Planned = { ...base, id: "p2", days: [1, 3, 5], content: { weeks: 2, sessionsPerWeek: 3, session: [SIREN], rules: RULES } };
  const picked: Planned = { ...base, id: "p3", days: [2, 4, 6] };
  const other: Planned = { ...base, id: "p4", plan: "my-other" };
  const all = [base, copy, picked, other];

  it("moves the days an instance has by suggestion with the option on, and only those", () => {
    const [a, b, c, d] = afterPlanEdit(all, edited(5), 3, true, []);
    expect(a?.days).toEqual(defaultDays(5));
    expect(b).toBe(copy);
    expect(c).toBe(picked);
    expect(d).toBe(other);
    expect(a).toEqual({ ...base, days: defaultDays(5) });
  });

  it("leaves every instance's days as they are with the option off", () => {
    const next = afterPlanEdit(all, edited(5), 3, false, []);
    expect(next.map((one) => one.days)).toEqual(all.map((one) => one.days));
    expect(next).toEqual(all);
  });

  it("never moves days the singer picked, a copy of the plan of its own or an instance of another plan, even with moves that no longer fit", () => {
    const moves = { "6": "2026-12-30" };
    const held = [{ ...picked, moves }, { ...copy, moves }, { ...other, moves }];
    const next = afterPlanEdit(held, edited(1, 1), 3, true, []);
    expect(next[0]).toEqual(picked);
    expect(next[1]).toBe(held[1]);
    expect(next[2]).toBe(held[2]);
  });

  it("leaves the days alone when the sessions a week stay the same", () => {
    expect(afterPlanEdit([base], edited(3), 3, true, [])).toEqual([base]);
    expect(daysWouldFollow(all, "my-abc", 3, 3)).toBe(false);
  });

  it("says whether an edit would move the days of an instance: one that follows the plan and has the suggested days", () => {
    expect(daysWouldFollow(all, "my-abc", 3, 5)).toBe(true);
    expect(daysWouldFollow([copy, picked, other], "my-abc", 3, 5)).toBe(false);
    expect(daysWouldFollow([base], "my-other", 3, 5)).toBe(false);
    expect(daysWouldFollow([], "my-abc", 3, 5)).toBe(false);
    expect(daysWouldFollow([{ ...base, days: [1, 3, 5, 0] }], "my-abc", 3, 5)).toBe(false);
  });

  it("drops the moves and level steps of sessions the plan no longer has from every instance that follows it, with the option on or off", () => {
    const worn: Planned = { ...base, moves: { "2": "2026-12-10", "6": "2026-12-30" }, steps: { "2": 1, "6": -1 } };
    const mine = { ...worn, id: "p5", days: [2, 4, 6] as Planned["days"] };
    for (const moveDays of [true, false]) {
      const [a, b, c] = afterPlanEdit([worn, mine, { ...copy, moves: worn.moves, steps: worn.steps }], edited(5, 1), 3, moveDays, []);
      expect(a?.moves).toEqual({ "2": "2026-12-10" });
      expect(a?.steps).toEqual({ "2": 1 });
      expect(b?.moves).toEqual({ "2": "2026-12-10" });
      expect(b?.steps).toEqual({ "2": 1 });
      expect(b?.days).toEqual([2, 4, 6]);
      expect(a?.days).toEqual(moveDays ? defaultDays(5) : [1, 3, 5]);
      expect(c?.moves).toEqual(worn.moves);
      expect(c?.steps).toEqual(worn.steps);
    }
  });

  it("drops the moves of sessions already sung and keeps those still to come", () => {
    const sung = { at: new Date(2026, 11, 7, 18).toISOString(), played: planPlayed("p1"), rating: "comfortable" as const, items: [] };
    const [a] = afterPlanEdit([{ ...base, moves: { "1": "2026-12-08", "3": "2026-12-12" }, steps: { "1": 1 } }], edited(3), 3, true, [sung]);
    expect(a?.moves).toEqual({ "3": "2026-12-12" });
    expect(a?.steps).toEqual({ "2": 1 });
  });

  it("returns the same instances when there is nothing to change", () => {
    const next = afterPlanEdit(all, edited(3), 3, false, []);
    next.forEach((one, at) => expect(one).toBe(all[at]));
  });
});
