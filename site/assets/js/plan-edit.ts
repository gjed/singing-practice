import type { Exercise } from "@singing-practice/engine";
import { RATINGS } from "./checkin";
import type { Rating } from "./checkin";
import { ITEM_SETTINGS, MAX_ITEMS, MAX_PAUSE, MAX_PROGRESS_END, MAX_PROGRESS_TEMPO, MAX_WEEKS } from "./plan-content";
import type { Problem } from "./plan-content";
import type { Translate } from "./plan-text";
import type { PlanContent } from "./schedule";

/*
 * The form that changes the content of a planned plan (plan-editor.ts draws it), with no DOM: the text of the fields as the singer typed it (`RawForm`), the
 * content they make (`candidateOf`, which keeps what was typed so that a mistake is reported, not corrected: a tempo of "fast" is a tempo the validator
 * refuses, plan-content.ts `problemsOf`), the form of a piece of content (`formOf`), what each setting takes (`settingHint`) and the words of a problem
 * (`problemText`), in the page language. A rating in the form has one role, so the form itself can say no rating is in both lists; a plan that
 * arrives from a backup or another device can, and the validator refuses it.
 */

/** What a rating does: moves the plan on (`rules.advance`), keeps the level (`rules.hold`), or neither. */
export type Role = "advance" | "hold" | "neither";

export type RawItem =
  | { kind: "exercise"; id: string; settings: { key: string; value: string }[]; end: string; tempo: string }
  | { kind: "pause"; seconds: string };

/** The fields of the form, as text. */
export interface RawForm {
  weeks: string;
  ongoing: boolean;
  sessionsPerWeek: string;
  items: RawItem[];
  rules: Record<Rating, Role>;
}

/** The form of `content`: its weeks (or ongoing), sessions a week, items and the role of each rating. */
export function formOf(content: PlanContent): RawForm {
  return {
    weeks: content.weeks === undefined ? "" : String(content.weeks),
    ongoing: content.weeks === undefined,
    sessionsPerWeek: String(content.sessionsPerWeek),
    items: content.session.map((item): RawItem =>
      item.kind === "pause"
        ? { kind: "pause", seconds: String(item.seconds) }
        : {
            kind: "exercise",
            id: item.id,
            settings: Object.entries(item.settings ?? {}).map(([key, value]) => ({ key, value })),
            end: item.progress?.end === undefined ? "" : String(item.progress.end),
            tempo: item.progress?.tempo === undefined ? "" : String(item.progress.tempo),
          },
    ),
    rules: Object.fromEntries(RATINGS.map((rating) => [rating, content.rules.advance.includes(rating) ? "advance" : content.rules.hold.includes(rating) ? "hold" : "neither"])) as Record<Rating, Role>,
  };
}

/** A whole number written in a field, or `NaN` for anything else, an empty field included: `problemsOf` refuses a `NaN`. */
const numberOf = (text: string): number => (/^[+-]?\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

/**
 * What the form says, as content to check: each field as typed, so that what is wrong is what is reported. A progress field left empty is no progress
 * of that kind, and a setting with no name is no setting.
 */
export function candidateOf(form: RawForm): unknown {
  return {
    ...(form.ongoing ? {} : { weeks: numberOf(form.weeks) }),
    sessionsPerWeek: numberOf(form.sessionsPerWeek),
    session: form.items.map((item) => {
      if (item.kind === "pause") return { kind: "pause", seconds: numberOf(item.seconds) };
      const settings = Object.fromEntries(item.settings.filter((setting) => setting.key !== "").map((setting) => [setting.key, setting.value.trim()]));
      const progress = {
        ...(item.end.trim() === "" ? {} : { end: numberOf(item.end) }),
        ...(item.tempo.trim() === "" ? {} : { tempo: numberOf(item.tempo) }),
      };
      return { kind: "exercise", id: item.id, ...(Object.keys(settings).length === 0 ? {} : { settings }), ...(Object.keys(progress).length === 0 ? {} : { progress }) };
    }),
    rules: {
      advance: RATINGS.filter((rating) => form.rules[rating] === "advance"),
      hold: RATINGS.filter((rating) => form.rules[rating] === "hold"),
    },
  };
}

/** The settings an exercise item may be given: those every exercise has but the range, and the parameters the exercise declares. */
export const settingsOf = (exercise: Exercise | undefined): string[] => [...ITEM_SETTINGS, ...(exercise?.params.map((param) => param.name) ?? [])];

const HINTS: Readonly<Record<string, string>> = {
  tempo: "planEditHintTempo",
  step: "planEditHintStep",
  direction: "planEditHintDirection",
  flip: "planEditHintOnOff",
  cue: "planEditHintOnOff",
  "count-in": "planEditHintCountIn",
  accompaniment: "planEditHintAccompaniment",
};

/** What a setting takes, in a few words: the range of a tempo, the values of a parameter. Nothing for a name the exercise does not have. */
export function settingHint(exercise: Exercise | undefined, key: string, t: Translate): string {
  const fixed = HINTS[key];
  if (fixed !== undefined) return t(fixed);
  const param = exercise?.params.find((one) => one.name === key);
  if (param === undefined) return "";
  return param.kind === "options" ? t("planEditHintOptions", { values: param.values.join(", ") }) : t("planEditHintRange", { min: param.min, max: param.max });
}

/** The key of the string that says what a problem is. */
const PROBLEMS: Readonly<Record<Problem["code"], string>> = {
  shape: "planProblemShape",
  weeks: "planProblemWeeks",
  sessions: "planProblemSessions",
  "session-empty": "planProblemSessionEmpty",
  "session-long": "planProblemSessionLong",
  item: "planProblemItem",
  pause: "planProblemPause",
  "exercise-id": "planProblemExercise",
  "exercise-unknown": "planProblemExercise",
  "setting-range": "planProblemSettingRange",
  "setting-key": "planProblemSettingKey",
  "setting-value": "planProblemSettingValue",
  "setting-many": "planProblemSettingMany",
  progress: "planProblemProgress",
  "advance-none": "planProblemAdvanceNone",
  "rating-unknown": "planProblemShape",
  "rating-twice": "planProblemShape",
  "rating-both": "planProblemRatingBoth",
};

/**
 * A problem in the words of the page. `subject` says which item it is about, as the page names it (`2 (Siren)`); `hint` says what a setting takes, which
 * is added to a value that is refused; `rating` names a rating in the page language.
 */
export function problemText(t: Translate, problem: Problem, subject: (item: number) => string, hint: (item: number, key: string) => string, rating: (name: string) => string = (name) => name): string {
  const item = problem.item === undefined ? "" : subject(problem.item);
  const text = t(PROBLEMS[problem.code], {
    item,
    key: problem.key ?? "",
    value: problem.value ?? "",
    rating: rating(problem.value ?? ""),
    maxWeeks: MAX_WEEKS,
    maxItems: MAX_ITEMS,
    maxPause: MAX_PAUSE,
    maxEnd: MAX_PROGRESS_END,
    maxTempo: MAX_PROGRESS_TEMPO,
  });
  const more = problem.code === "setting-value" && problem.item !== undefined && problem.key !== undefined ? hint(problem.item, problem.key) : "";
  return more === "" ? text : `${text} ${more}`;
}
