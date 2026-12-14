import { describe, expect, it } from "vitest";
import { MAX_VALUE_BYTES } from "../assets/js/sync";
import { exercisesOf } from "./library";
import { MAX_ITEMS, MAX_PAUSE, MAX_SETTINGS, MAX_SETTING_VALUE, MAX_WEEKS, canonical, isContent, libraryOf, problemsOf, sameContent } from "../assets/js/plan-content";
import type { Library, Problem } from "../assets/js/plan-content";
import { isPlanned, isPlannedList } from "../assets/js/plan-choice";
import { MAX_EDITS, MAX_EDITS_BYTES } from "../assets/js/schedule";
import type { ContentItem, PlanContent, Planned, SessionEdit } from "../assets/js/schedule";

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

const codes = (value: unknown, lib?: Library): Problem["code"][] => problemsOf(value, lib).map((problem) => problem.code);

describe("problemsOf", () => {
  it("has nothing to say of content that is valid, with and without the library", () => {
    expect(problemsOf(content())).toEqual([]);
    expect(problemsOf(content(), library)).toEqual([]);
    expect(isContent(content())).toBe(true);
    // An ongoing plan, no hold, no settings.
    expect(problemsOf({ sessionsPerWeek: 7, session: [{ kind: "exercise", id: "warm-up/siren" }], rules: { advance: ["easy"], hold: [] } }, library)).toEqual([]);
  });

  it("refuses what is not content, and a key it does not know", () => {
    for (const value of [null, [], "plan", 3, {}, { sessionsPerWeek: 2 }, { ...content(), title: "Mine" }]) expect(codes(value), JSON.stringify(value)).toEqual(["shape"]);
  });

  it("refuses weeks and sessions a week out of range, and a session that is empty or too long", () => {
    expect(codes({ ...content(), weeks: 0 })).toEqual(["weeks"]);
    expect(codes({ ...content(), weeks: 2.5 })).toEqual(["weeks"]);
    expect(codes({ ...content(), weeks: "3" })).toEqual(["weeks"]);
    expect(codes({ ...content(), weeks: MAX_WEEKS + 1 })).toEqual(["weeks"]);
    expect(codes({ ...content(), weeks: MAX_WEEKS })).toEqual([]);
    expect(codes({ ...content(), sessionsPerWeek: 0 })).toEqual(["sessions"]);
    expect(codes({ ...content(), sessionsPerWeek: 8 })).toEqual(["sessions"]);
    expect(codes({ ...content(), sessionsPerWeek: undefined })).toEqual(["sessions"]);
    expect(codes({ ...content(), session: [] })).toEqual(["session-empty"]);
    expect(codes({ ...content(), session: "warm-up/siren" })).toEqual(["shape"]);
    expect(codes({ ...content(), session: Array.from({ length: MAX_ITEMS + 1 }, () => ({ kind: "pause", seconds: 5 })) })).toEqual(["session-long"]);
    expect(codes({ ...content(), session: Array.from({ length: MAX_ITEMS }, () => ({ kind: "pause", seconds: 5 })) })).toEqual([]);
  });

  it("refuses an exercise the library does not have, only when it knows the library", () => {
    const gone = { ...content(), session: [{ kind: "exercise", id: "warm-up/gone" }] };
    expect(problemsOf(gone, library)).toEqual([{ code: "exercise-unknown", item: 1, value: "warm-up/gone" }]);
    expect(problemsOf(gone)).toEqual([]);
    expect(codes({ ...content(), session: [{ kind: "exercise", id: "Warm Up" }] })).toEqual(["exercise-id"]);
    expect(codes({ ...content(), session: [{ kind: "exercise", id: 3 }] })).toEqual(["exercise-id"]);
  });

  it("refuses a pause that is not a whole number of seconds, and an item that is neither a pause nor an exercise", () => {
    expect(problemsOf({ ...content(), session: [{ kind: "pause", seconds: 0 }] })).toEqual([{ code: "pause", item: 1, value: "0" }]);
    expect(codes({ ...content(), session: [{ kind: "pause", seconds: 1.5 }] })).toEqual(["pause"]);
    expect(codes({ ...content(), session: [{ kind: "pause", seconds: MAX_PAUSE + 1 }] })).toEqual(["pause"]);
    expect(codes({ ...content(), session: [{ kind: "pause", seconds: 20, settings: { tempo: "90" } }] })).toEqual(["item"]);
    expect(codes({ ...content(), session: [{ kind: "rest" }] })).toEqual(["item"]);
    expect(codes({ ...content(), session: ["warm-up/siren"] })).toEqual(["item"]);
  });

  it("refuses a tempo out of range and the other values a setting does not take", () => {
    const item = (settings: Record<string, string>): unknown => ({ ...content(), session: [{ kind: "exercise", id: "range/major-arpeggio", settings }] });
    expect(problemsOf(item({ tempo: "400" }), library)).toEqual([{ code: "setting-value", item: 1, key: "tempo", value: "400", detail: '"400" is not a value of tempo (an integer, 20 to 300)' }]);
    expect(codes(item({ tempo: "400" }))).toEqual(["setting-value"]);
    expect(codes(item({ tempo: "19" }))).toEqual(["setting-value"]);
    expect(codes(item({ tempo: "fast" }))).toEqual(["setting-value"]);
    expect(codes(item({ step: "2" }))).toEqual(["setting-value"]);
    expect(codes(item({ direction: "sideways" }))).toEqual(["setting-value"]);
    expect(codes(item({ "count-in": "5bar" }))).toEqual(["setting-value"]);
    expect(codes(item({ accompaniment: "strings" }))).toEqual(["setting-value"]);
    expect(codes(item({ tempo: "" }))).toEqual(["setting-value"]);
    expect(codes(item({ tempo: "9".repeat(MAX_SETTING_VALUE + 1) }))).toEqual(["setting-value"]);
    expect(codes(item({ tempo: 90 as unknown as string }))).toEqual(["setting-value"]);
    expect(codes(item({ tempo: "300", step: "+12", direction: "down-up", flip: "on", cue: "off", "count-in": "off", accompaniment: "drone" }), library)).toEqual([]);
  });

  it("refuses start, end and voice on an item: a plan runs in the singer's saved range", () => {
    for (const key of ["start", "end", "voice"]) {
      expect(problemsOf({ ...content(), session: [{ kind: "exercise", id: "warm-up/siren", settings: { [key]: "C3" } }] })).toEqual([{ code: "setting-range", item: 1, key }]);
    }
  });

  it("checks a parameter against the exercise when it has the library, and only its name and value without", () => {
    const withParam = (settings: Record<string, string>): unknown => ({ ...content(), session: [{ kind: "exercise", id: "range/major-arpeggio", settings }] });
    const exercise = library.exercise("range/major-arpeggio");
    const param = exercise?.params[0];
    expect(param).toBeDefined();
    const name = param?.name as string;
    const good = param?.kind === "options" ? (param.values[1] as string) : String(param?.max);
    expect(codes(withParam({ [name]: good }), library)).toEqual([]);
    expect(codes(withParam({ [name]: "no-such-value" }), library)).toEqual(["setting-value"]);
    expect(codes(withParam({ volume: "3" }), library)).toEqual(["setting-key"]);
    expect(codes(withParam({ volume: "3" }))).toEqual([]);
    expect(codes(withParam({ "Not A Name": "3" }))).toEqual(["setting-key"]);
    expect(codes(withParam(Object.fromEntries(Array.from({ length: MAX_SETTINGS + 1 }, (_, n) => [`p${n}`, "1"]))))).toEqual(["setting-many"]);
  });

  it("refuses a progress that is not a map of whole numbers of end and tempo", () => {
    const progress = (value: unknown): unknown => ({ ...content(), session: [{ kind: "exercise", id: "range/major-arpeggio", progress: value }] });
    expect(codes(progress({ end: 1, tempo: -4 }))).toEqual([]);
    expect(codes(progress({ tempo: 4 }))).toEqual([]);
    expect(codes(progress({}))).toEqual(["progress"]);
    expect(codes(progress({ start: 1 }))).toEqual(["progress"]);
    expect(codes(progress({ end: 1.5 }))).toEqual(["progress"]);
    expect(codes(progress({ end: "1" }))).toEqual(["progress"]);
    expect(codes(progress({ end: 25 }))).toEqual(["progress"]);
    expect(codes(progress({ tempo: 61 }))).toEqual(["progress"]);
    expect(codes(progress(4))).toEqual(["progress"]);
  });

  it("refuses rules with no advance, a rating that is unknown, twice or in both lists, and a key it does not know", () => {
    const rules = (value: unknown): unknown => ({ ...content(), rules: value });
    expect(codes(rules({ advance: [], hold: [] }))).toEqual(["advance-none"]);
    expect(problemsOf(rules({ advance: ["easy", "comfortable"], hold: ["comfortable"] }))).toEqual([{ code: "rating-both", key: "hold", value: "comfortable" }]);
    expect(problemsOf(rules({ advance: ["easy", "easy"], hold: [] }))).toEqual([{ code: "rating-twice", key: "advance", value: "easy" }]);
    expect(problemsOf(rules({ advance: ["hard"], hold: [] }))).toEqual([{ code: "rating-unknown", key: "advance", value: "hard" }]);
    expect(codes(rules({ advance: ["easy"] }))).toEqual(["shape"]);
    expect(codes(rules({ advance: "easy", hold: [] }))).toEqual(["shape"]);
    expect(codes(rules({ advance: ["easy"], hold: [], maybe: [] }))).toEqual(["shape"]);
    expect(codes(rules(null))).toEqual(["shape"]);
  });

  it("reports every problem, each with the number of its item", () => {
    const found = problemsOf({ ...content(), weeks: 0, session: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "9" } }, { kind: "pause", seconds: 0 }], rules: { advance: ["easy"], hold: ["easy"] } }, library);
    expect(found.map((problem) => [problem.code, problem.item])).toEqual([["weeks", undefined], ["setting-value", 1], ["pause", 2], ["rating-both", undefined]]);
  });

  it("holds the largest content it allows far under the API's limit of an item", () => {
    const settings = Object.fromEntries(Array.from({ length: MAX_SETTINGS }, (_, n) => [`a-${"b".repeat(20)}${String(n).padStart(2, "0")}`.slice(0, 24), "9".repeat(MAX_SETTING_VALUE)]));
    const biggest: PlanContent = {
      weeks: MAX_WEEKS,
      sessionsPerWeek: 7,
      session: Array.from({ length: MAX_ITEMS }, () => ({ kind: "exercise", id: `${"a".repeat(30)}/${"b".repeat(49)}`, settings, progress: { end: -24, tempo: -60 } })),
      rules: { advance: ["easy", "comfortable"], hold: ["a-bit-hard", "too-hard"] },
    };
    expect(problemsOf(biggest)).toEqual([]);
    const record: Planned = { id: "p".repeat(64), plan: "range-builder", start: "2026-12-07", days: [0, 1, 2, 3, 4, 5, 6], time: "19:30", moves: Object.fromEntries(Array.from({ length: 100 }, (_, n) => [String(n + 1), "2026-12-31"])), content: biggest };
    expect(isPlanned(record)).toBe(true);
    expect(JSON.stringify(record).length).toBeLessThan(MAX_VALUE_BYTES / 2);
  });

  it("holds the largest record, with the most steps and edits it allows next to the largest content and moves, under three quarters of the API's limit of an item", () => {
    const settings = Object.fromEntries(Array.from({ length: MAX_SETTINGS }, (_, n) => [`a-${"b".repeat(20)}${String(n).padStart(2, "0")}`.slice(0, 24), "9".repeat(MAX_SETTING_VALUE)]));
    const item = { kind: "exercise", id: `${"a".repeat(30)}/${"b".repeat(49)}`, settings, progress: { end: -24, tempo: -60 } } as const;
    const biggest: PlanContent = { weeks: MAX_WEEKS, sessionsPerWeek: 7, session: Array.from({ length: MAX_ITEMS }, () => item), rules: { advance: ["easy", "comfortable"], hold: ["a-bit-hard", "too-hard"] } };
    // The most edits that fit: sessions of one item each until the byte limit stops them, which is what a singer meets first.
    const edits: Record<string, SessionEdit> = {};
    for (let session = 1; session <= MAX_EDITS; session += 1) {
      const next = { ...edits, [String(session)]: { items: [item], later: true as const } };
      if (new TextEncoder().encode(JSON.stringify(next)).length > MAX_EDITS_BYTES) break;
      Object.assign(edits, next);
    }
    expect(Object.keys(edits).length).toBeGreaterThan(5);
    const record: Planned = {
      id: "p".repeat(64),
      plan: "range-builder",
      start: "2026-12-07",
      days: [0, 1, 2, 3, 4, 5, 6],
      time: "19:30",
      moves: Object.fromEntries(Array.from({ length: 100 }, (_, n) => [String(n + 1), "2026-12-31"])),
      content: biggest,
      steps: Object.fromEntries(Array.from({ length: 100 }, (_, n) => [String(n + 1), -99])),
      edits,
    };
    expect(isPlanned(record)).toBe(true);
    expect(JSON.stringify(record).length).toBeLessThan((MAX_VALUE_BYTES * 3) / 4);
  });
});

describe("a planned instance with content", () => {
  const instance: Planned = { id: "p1", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5] };

  it("is a valid record, and one with content that is invalid is not", () => {
    expect(isPlanned({ ...instance, content: content() })).toBe(true);
    expect(isPlannedList([{ ...instance, content: content() }, { ...instance, id: "p2", time: "07:05", moves: { "3": "2026-12-20" }, content: content() }])).toBe(true);
    expect(isPlanned({ ...instance, content: { ...content(), weeks: 0 } })).toBe(false);
    expect(isPlanned({ ...instance, content: { ...content(), rules: { advance: ["easy"], hold: ["easy"] } } })).toBe(false);
    expect(isPlanned({ ...instance, content: { ...content(), session: [{ kind: "exercise", id: "warm-up/siren", settings: { end: "C5" } }] } })).toBe(false);
    expect(isPlanned({ ...instance, content: null })).toBe(false);
    expect(isPlanned({ ...instance, content: [] })).toBe(false);
  });
});

describe("canonical and sameContent", () => {
  it("say two pieces of content that mean the same are the same, whatever the order of keys, settings and ratings", () => {
    const shuffled: PlanContent = {
      rules: { hold: ["too-hard"], advance: ["comfortable", "easy"] },
      session: [
        { kind: "exercise", id: "warm-up/siren", settings: {} },
        { kind: "pause", seconds: 20 },
        { kind: "exercise", progress: { tempo: 4, end: 1 }, settings: { step: "+2", tempo: "88" }, id: "range/major-arpeggio" },
      ],
      sessionsPerWeek: 2,
      weeks: 3,
    };
    expect(sameContent(shuffled, content())).toBe(true);
    expect(JSON.stringify(canonical(shuffled))).toBe(JSON.stringify(content()));
  });

  it("tell the changes apart: length, sessions, an item, a setting, the order, progress, the rules", () => {
    const changed: PlanContent[] = [
      { ...content(), weeks: 4 },
      (({ weeks: _weeks, ...rest }) => rest)(content()),
      { ...content(), sessionsPerWeek: 3 },
      { ...content(), session: content().session.slice(1) },
      { ...content(), session: [...content().session].reverse() },
      { ...content(), session: [{ kind: "exercise", id: "warm-up/lip-trill" }, ...content().session.slice(1)] },
      { ...content(), session: [content().session[0], { kind: "pause", seconds: 30 }, content().session[2]] as ContentItem[] },
      { ...content(), session: [content().session[0], content().session[1], { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "90", step: "+2" }, progress: { end: 1, tempo: 4 } }] as ContentItem[] },
      { ...content(), session: [content().session[0], content().session[1], { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88", step: "+2" }, progress: { end: 2, tempo: 4 } }] as ContentItem[] },
      { ...content(), rules: { advance: ["easy"], hold: ["too-hard"] } },
      { ...content(), rules: { advance: ["easy", "comfortable"], hold: [] } },
    ];
    for (const other of changed) expect(sameContent(other, content()), JSON.stringify(other)).toBe(false);
  });
});
