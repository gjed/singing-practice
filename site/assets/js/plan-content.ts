import { parse, settingProblem } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { RATINGS } from "./checkin";
import type { Rating } from "./checkin";
import type { ContentItem, PlanContent, SitePlan } from "./schedule";

/*
 * The content of a plan a singer changed, with no DOM: what `Planned.content` holds and the rules it is checked by. It is shaped as the
 * content of a plan (docs/plan-format.md): `weeks` (absent for an ongoing plan), `sessionsPerWeek`, the `session` as a list of exercise
 * items and pauses, and `rules.advance` and `rules.hold` (both lists, empty or not), so that a plan of the singer's own can be kept in the same shape and
 * checked by the same code.
 *
 * `problemsOf` is the validator. It applies what `vex lint` applies to a plan file (cli/lint.ts) to a value of this shape, and the two are
 * written apart because the lint works on YAML nodes to say where a mistake is; what they share is `settingProblem` of the engine, which
 * says whether a value is one a setting or a parameter takes, and the lists and limits below, which a test holds to the library's plans
 * and to the lint's verdict on the same content (site/test/plan-content-lint.test.ts). Without a `library` it checks what needs no library: the
 * shape, the limits, the ratings, the settings every exercise has, and that a parameter has a name and a value. That is what the store
 * (storage.ts) and the sync (sync.ts) check, which never know the library: an exercise a newer library has, or an older one has since lost, is not a
 * reason to refuse content that came from another device. With a `library` it also refuses an exercise the library does not have and a setting
 * or a parameter the exercise does not take. The page saves with the library.
 *
 * Which plan an instance follows, its own copy or the template, is `resolvePlan`'s (plan-resolve.ts).
 */

/** The most weeks a plan has. `vex lint` takes any positive number, and the library's plans are far below this. */
export const MAX_WEEKS = 520;
/** The most items in a session, pauses included. */
export const MAX_ITEMS = 30;
/** The longest pause, in seconds. */
export const MAX_PAUSE = 3600;
/** The most settings one item carries: the seven every exercise has and the parameters it declares. */
export const MAX_SETTINGS = 16;
/** The longest value of a setting, as text. */
export const MAX_SETTING_VALUE = 32;
/** The biggest `progress.end` and `progress.tempo` of one level, in semitones and bpm, up or down. */
export const MAX_PROGRESS_END = 24;
export const MAX_PROGRESS_TEMPO = 60;

/** The settings of the Settings table of docs/vex-format.md that a plan item may set: all but the range, which is the singer's saved one. */
export const ITEM_SETTINGS = ["tempo", "step", "direction", "flip", "cue", "count-in", "accompaniment"] as const;
/** The settings a plan item may not set: a plan runs in the singer's own saved range. */
export const RANGE_SETTINGS = ["start", "end", "voice"] as const;

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ID = 80;
const KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const MAX_KEY = 24;

/** The exercises of the library, by id: what the checks that need it and the length of an item are worked out from. */
export interface Library {
  /** The parsed exercise of `id`, or `undefined` when the library has none. */
  exercise(id: string): Exercise | undefined;
  /** Whether the library has an exercise `id`, which needs no parsing. Left out: `exercise(id) !== undefined`. */
  has?(id: string): boolean;
}

/** The library of the exercises a page carries as `.vex` text, by id; each is parsed when it is first asked for. One that does not parse is not in the library. */
export function libraryOf(sources: Readonly<Record<string, string>>): Library {
  const parsed = new Map<string, Exercise | undefined>();
  return {
    has: (id) => Object.hasOwn(sources, id),
    exercise(id) {
      if (!Object.hasOwn(sources, id)) return undefined;
      if (!parsed.has(id)) {
        const result = parse(sources[id] as string);
        parsed.set(id, result.ok ? result.exercise : undefined);
      }
      return parsed.get(id);
    },
  };
}

/**
 * What is wrong with a piece of content. `code` says what; `item` is the number of the item in the session, from 1, when it is about
 * one; `key` and `value` name the setting or rating; `detail` is the engine's own English wording for a value a setting does not take.
 */
export interface Problem {
  code:
    | "shape"
    | "weeks"
    | "sessions"
    | "session-empty"
    | "session-long"
    | "item"
    | "pause"
    | "exercise-id"
    | "exercise-unknown"
    | "setting-range"
    | "setting-key"
    | "setting-value"
    | "setting-many"
    | "progress"
    | "advance-none"
    | "rating-unknown"
    | "rating-twice"
    | "rating-both";
  item?: number;
  key?: string;
  value?: string;
  detail?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isWhole = (value: unknown, min: number, max: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key));

function itemProblems(item: unknown, number: number, library: Library | undefined, out: Problem[]): void {
  if (!isObject(item)) {
    out.push({ code: "item", item: number });
    return;
  }
  if (item["kind"] === "pause") {
    if (!hasOnly(item, ["kind", "seconds"])) out.push({ code: "item", item: number });
    else if (!isWhole(item["seconds"], 1, MAX_PAUSE)) out.push({ code: "pause", item: number, value: String(item["seconds"]) });
    return;
  }
  if (item["kind"] !== "exercise" || !hasOnly(item, ["kind", "id", "settings", "progress"])) {
    out.push({ code: "item", item: number });
    return;
  }
  const id = item["id"];
  if (typeof id !== "string" || id.length > MAX_ID || !ID.test(id)) {
    out.push({ code: "exercise-id", item: number, value: String(id) });
    return;
  }
  const known = library === undefined ? undefined : (library.has?.(id) ?? library.exercise(id) !== undefined);
  if (known === false) {
    out.push({ code: "exercise-unknown", item: number, value: id });
    return;
  }
  const exercise = library?.exercise(id);

  if ("settings" in item) {
    const settings = item["settings"];
    if (!isObject(settings)) out.push({ code: "item", item: number });
    else if (Object.keys(settings).length > MAX_SETTINGS) out.push({ code: "setting-many", item: number });
    else {
      for (const [key, value] of Object.entries(settings)) {
        if ((RANGE_SETTINGS as readonly string[]).includes(key)) out.push({ code: "setting-range", item: number, key });
        else if (key.length > MAX_KEY || !KEY.test(key)) out.push({ code: "setting-key", item: number, key });
        else if (typeof value !== "string" || value === "" || value.length > MAX_SETTING_VALUE) out.push({ code: "setting-value", item: number, key, value: String(value) });
        else {
          const builtIn = (ITEM_SETTINGS as readonly string[]).includes(key);
          // The engine reads the exercise only for a parameter, so a setting every exercise has is checked without one.
          const problem = exercise !== undefined ? settingProblem(exercise, key, value) : builtIn ? settingProblem({ params: [] } as unknown as Exercise, key, value) : undefined;
          if (problem !== undefined) out.push({ code: exercise !== undefined && !builtIn && /^unknown setting/.test(problem) ? "setting-key" : "setting-value", item: number, key, value, detail: problem });
        }
      }
    }
  }
  if ("progress" in item) {
    const progress = item["progress"];
    const ok =
      isObject(progress) &&
      Object.keys(progress).length > 0 &&
      hasOnly(progress, ["end", "tempo"]) &&
      (!("end" in progress) || isWhole(progress["end"], -MAX_PROGRESS_END, MAX_PROGRESS_END)) &&
      (!("tempo" in progress) || isWhole(progress["tempo"], -MAX_PROGRESS_TEMPO, MAX_PROGRESS_TEMPO));
    if (!ok) out.push({ code: "progress", item: number });
  }
}

function rulesProblems(rules: unknown, out: Problem[]): void {
  if (!isObject(rules) || !hasOnly(rules, ["advance", "hold"]) || !Array.isArray(rules["advance"]) || !Array.isArray(rules["hold"])) {
    out.push({ code: "shape", key: "rules" });
    return;
  }
  const seen = new Map<string, string>();
  for (const name of ["advance", "hold"] as const) {
    for (const rating of rules[name] as unknown[]) {
      if (typeof rating !== "string" || !(RATINGS as readonly string[]).includes(rating)) out.push({ code: "rating-unknown", key: name, value: String(rating) });
      else if (seen.get(rating) === name) out.push({ code: "rating-twice", key: name, value: rating });
      else if (seen.has(rating)) out.push({ code: "rating-both", key: name, value: rating });
      else seen.set(rating, name);
    }
  }
  if ((rules["advance"] as unknown[]).length === 0) out.push({ code: "advance-none" });
}

/** What is wrong with `value` as the content of a plan: nothing for `[]`. `library`: see the top of this file. */
export function problemsOf(value: unknown, library?: Library): Problem[] {
  if (!isObject(value) || !hasOnly(value, ["weeks", "sessionsPerWeek", "session", "rules"]) || ["sessionsPerWeek", "session", "rules"].some((key) => !(key in value))) return [{ code: "shape" }];
  const out: Problem[] = [];
  if ("weeks" in value && !isWhole(value["weeks"], 1, MAX_WEEKS)) out.push({ code: "weeks", value: String(value["weeks"]) });
  if (!isWhole(value["sessionsPerWeek"], 1, 7)) out.push({ code: "sessions", value: String(value["sessionsPerWeek"]) });
  const session = value["session"];
  if (!Array.isArray(session)) out.push({ code: "shape", key: "session" });
  else if (session.length === 0) out.push({ code: "session-empty" });
  else if (session.length > MAX_ITEMS) out.push({ code: "session-long" });
  else session.forEach((item, index) => itemProblems(item, index + 1, library, out));
  rulesProblems(value["rules"], out);
  return out;
}

/** What is wrong with `items` as the session of one edit (`Planned.edits`): the item rules of a plan's session, and nothing about the rest of a plan. `item` counts from 1 in the list. */
export const sessionProblemsOf = (items: unknown, library?: Library): Problem[] => problemsOf({ sessionsPerWeek: 1, session: items, rules: { advance: ["easy"], hold: [] } }, library);

/** Whether `value` is content the store can hold: `problemsOf` with no library has nothing to say. */
export const isContent = (value: unknown): value is PlanContent => problemsOf(value).length === 0;

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `content` as it is stored: keys in a fixed order, the ratings in the order of `RATINGS`, an item's settings by name, and nothing for what is
 * empty (no `settings` with none, no `weeks` for an ongoing plan), so that two pieces of content that say the same are the same text.
 */
export function canonical(content: PlanContent): PlanContent {
  const order = (list: readonly Rating[]): Rating[] => RATINGS.filter((rating) => list.includes(rating));
  const session = content.session.map((item): ContentItem => {
    if (item.kind === "pause") return { kind: "pause", seconds: item.seconds };
    const names = Object.keys(item.settings ?? {}).sort(byName);
    const progress = item.progress === undefined ? undefined : { ...(item.progress.end === undefined ? {} : { end: item.progress.end }), ...(item.progress.tempo === undefined ? {} : { tempo: item.progress.tempo }) };
    return {
      kind: "exercise",
      id: item.id,
      ...(names.length === 0 ? {} : { settings: Object.fromEntries(names.map((name) => [name, (item.settings as Record<string, string>)[name] as string])) }),
      ...(progress === undefined || Object.keys(progress).length === 0 ? {} : { progress }),
    };
  });
  return {
    ...(content.weeks === undefined ? {} : { weeks: content.weeks }),
    sessionsPerWeek: content.sessionsPerWeek,
    session,
    rules: { advance: order(content.rules.advance), hold: order(content.rules.hold) },
  };
}

/** `items` as an edit stores them: each item as `canonical` writes it. */
export const canonicalSession = (items: readonly ContentItem[]): ContentItem[] => canonical({ sessionsPerWeek: 1, session: [...items], rules: { advance: [], hold: [] } }).session;

/** The content of `plan`, as a singer's copy would hold it: what the library's plan says, with no `seconds`. */
export const contentOf = (plan: Pick<SitePlan, "weeks" | "sessionsPerWeek" | "session" | "rules">): PlanContent =>
  canonical({
    ...(plan.weeks === undefined ? {} : { weeks: plan.weeks }),
    sessionsPerWeek: plan.sessionsPerWeek,
    session: plan.session.map((item): ContentItem =>
      item.kind === "pause"
        ? { kind: "pause", seconds: item.seconds }
        : { kind: "exercise", id: item.id, ...(item.settings === undefined ? {} : { settings: item.settings }), ...(item.progress === undefined ? {} : { progress: item.progress }) },
    ),
    rules: { advance: [...plan.rules.advance], hold: [...plan.rules.hold] },
  });

/** Whether two pieces of content say the same. */
export const sameContent = (a: PlanContent, b: PlanContent): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

