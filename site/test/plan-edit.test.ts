import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RATINGS } from "../assets/js/checkin";
import { canonical, libraryOf, problemsOf } from "../assets/js/plan-content";
import type { Problem } from "../assets/js/plan-content";
import { candidateOf, formOf, problemText, settingHint, settingsOf } from "../assets/js/plan-edit";
import type { RawForm } from "../assets/js/plan-edit";
import type { PlanContent } from "../assets/js/schedule";
import { exercisesOf } from "./library";

const site = join(import.meta.dirname, "..");

/** The strings of a language, as the page's translator reads them. */
const strings = (language: string): Record<string, string> =>
  Object.fromEntries([...readFileSync(join(site, `i18n/${language}.toml`), "utf8").matchAll(/^\[([\w-]+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, (match[2] as string).replace(/\\"/g, '"')]));
const translator =
  (table: Record<string, string>) =>
  (key: string, values: Readonly<Record<string, string | number>> = {}): string =>
    (table[key] ?? `?${key}`).replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));

const library = libraryOf(exercisesOf());
const content = (): PlanContent => ({
  weeks: 3,
  sessionsPerWeek: 2,
  session: [
    { kind: "exercise", id: "warm-up/siren" },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88", step: "+2" }, progress: { end: 1, tempo: 4 } },
  ],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
});

describe("the form", () => {
  it("is made from content, and makes the same content back", () => {
    const form = formOf(content());
    expect(form).toEqual({
      weeks: "3",
      ongoing: false,
      sessionsPerWeek: "2",
      items: [
        { kind: "exercise", id: "warm-up/siren", settings: [], end: "", tempo: "" },
        { kind: "pause", seconds: "20" },
        { kind: "exercise", id: "range/major-arpeggio", settings: [{ key: "tempo", value: "88" }, { key: "step", value: "+2" }], end: "1", tempo: "4" },
      ],
      rules: { easy: "advance", comfortable: "advance", "a-bit-hard": "neither", "too-hard": "hold" },
    });
    expect(canonical(candidateOf(form) as PlanContent)).toEqual(canonical(content()));
    expect(problemsOf(candidateOf(form), library)).toEqual([]);
  });

  it("has an ongoing plan with no weeks, and no weeks written when it is ongoing", () => {
    const { weeks: _weeks, ...ongoing } = content();
    const form = formOf(ongoing);
    expect(form).toMatchObject({ weeks: "", ongoing: true });
    expect(candidateOf(form)).not.toHaveProperty("weeks");
    expect(candidateOf({ ...form, weeks: "9" })).not.toHaveProperty("weeks");
  });

  it("keeps what was typed so that a mistake is reported and not corrected", () => {
    const form: RawForm = { ...formOf(content()), weeks: "two", sessionsPerWeek: "", items: [{ kind: "pause", seconds: "1.5" }, { kind: "exercise", id: "warm-up/siren", settings: [{ key: "tempo", value: " fast " }], end: "up", tempo: "" }] };
    expect(problemsOf(candidateOf(form), library).map((problem) => [problem.code, problem.item])).toEqual([["weeks", undefined], ["sessions", undefined], ["pause", 1], ["setting-value", 2], ["progress", 2]]);
  });

  it("leaves out a setting with no name and a progress field left empty, and takes a signed number", () => {
    const form: RawForm = { ...formOf(content()), items: [{ kind: "exercise", id: "warm-up/siren", settings: [{ key: "", value: "x" }], end: "-2", tempo: "" }] };
    expect(candidateOf(form)).toMatchObject({ session: [{ kind: "exercise", id: "warm-up/siren", progress: { end: -2 } }] });
    expect((candidateOf(form) as { session: object[] }).session[0]).not.toHaveProperty("settings");
    expect(candidateOf({ ...form, items: [{ kind: "exercise", id: "warm-up/siren", settings: [], end: "+3", tempo: "" }] })).toMatchObject({ session: [{ progress: { end: 3 } }] });
  });

  it("gives each rating one role, so the lists cannot overlap, and needs one that moves the plan on", () => {
    const form = formOf(content());
    for (const rating of RATINGS) form.rules[rating] = "hold";
    expect(problemsOf(candidateOf(form), library).map((problem) => problem.code)).toEqual(["advance-none"]);
    form.rules.easy = "advance";
    expect(candidateOf(form)).toMatchObject({ rules: { advance: ["easy"], hold: ["comfortable", "a-bit-hard", "too-hard"] } });
    expect(problemsOf(candidateOf(form), library)).toEqual([]);
  });

  it("lists the settings an item may be given: the ones every exercise has but the range, and the exercise's own", () => {
    expect(settingsOf(undefined)).toEqual(["tempo", "step", "direction", "flip", "cue", "count-in", "accompaniment"]);
    const withParams = settingsOf(library.exercise("range/major-arpeggio"));
    expect(withParams.slice(0, 7)).toEqual(settingsOf(undefined));
    expect(withParams.length).toBeGreaterThan(7);
    expect(withParams).not.toContain("start");
  });
});

describe.each(["en", "it"])("the words of a problem in %s", (language) => {
  const t = translator(strings(language));
  const subject = (item: number): string => `${item} (Siren)`;
  const hint = (_item: number, key: string): string => settingHint(library.exercise("range/major-arpeggio"), key, t);
  const text = (problem: Problem): string => problemText(t, problem, subject, hint, (name) => name);

  it("says what is wrong and which item it is about, for every problem the validator makes", () => {
    const cases: Problem[] = [
      { code: "weeks", value: "0" },
      { code: "sessions", value: "9" },
      { code: "session-empty" },
      { code: "session-long" },
      { code: "item", item: 2 },
      { code: "pause", item: 2, value: "0" },
      { code: "exercise-unknown", item: 2, value: "warm-up/gone" },
      { code: "exercise-id", item: 2, value: "x" },
      { code: "setting-range", item: 2, key: "start" },
      { code: "setting-key", item: 2, key: "volume" },
      { code: "setting-value", item: 2, key: "tempo", value: "400" },
      { code: "setting-many", item: 2 },
      { code: "progress", item: 2 },
      { code: "advance-none" },
      { code: "rating-both", key: "hold", value: "easy" },
      { code: "shape" },
    ];
    for (const problem of cases) {
      const message = text(problem);
      expect(message, problem.code).not.toMatch(/\?plan|\{\w+\}/);
      if (problem.item !== undefined) expect(message, problem.code).toContain("2 (Siren)");
      if (problem.value !== undefined && problem.code !== "pause" && problem.code !== "weeks" && problem.code !== "sessions") expect(message, problem.code).toContain(problem.value);
    }
  });

  it("adds what a setting takes to a value that is refused", () => {
    expect(text({ code: "setting-value", item: 3, key: "tempo", value: "fast" })).toContain(hint(3, "tempo"));
    expect(hint(3, "tempo")).toMatch(/20/);
    expect(hint(3, "tempo")).toMatch(/300/);
    expect(text({ code: "setting-key", item: 3, key: "volume" })).not.toContain(hint(3, "tempo"));
  });

  it("names the numbers of the limits", () => {
    expect(text({ code: "weeks", value: "0" })).toContain("520");
    expect(text({ code: "session-long" })).toContain("30");
    expect(text({ code: "pause", item: 1, value: "0" })).toContain("3600");
  });
});

describe("what a setting takes", () => {
  const t = translator(strings("en"));
  const arpeggio = library.exercise("range/major-arpeggio");

  it("says the range of a tempo and the values of a setting that has a few", () => {
    expect(settingHint(arpeggio, "tempo", t)).toBe("A whole number, 20 to 300.");
    expect(settingHint(arpeggio, "direction", t)).toContain("up-down");
    expect(settingHint(arpeggio, "flip", t)).toBe("on or off.");
  });

  it("says the values of a parameter the exercise declares, and nothing for a name it does not have", () => {
    const param = arpeggio?.params[0];
    expect(param).toBeDefined();
    const hint = settingHint(arpeggio, param?.name as string, t);
    expect(hint).toMatch(param?.kind === "options" ? new RegExp(`One of: ${(param.values as string[]).join(", ")}`) : /A whole number, \d+ to \d+\./);
    expect(settingHint(arpeggio, "volume", t)).toBe("");
    expect(settingHint(undefined, "volume", t)).toBe("");
  });
});
