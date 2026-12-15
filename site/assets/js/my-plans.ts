import { announceChange } from "./changed";
import { canonical, isContent } from "./plan-content";
import type { PlanContent } from "./schedule";
import { KEYS } from "./store-keys";

/*
 * The plans a singer wrote, with no DOM: kept in localStorage under KEYS.myPlans as one JSON list,
 * `[{"id":"my-k3j2h4g5abcde","title":"Morning","content":{"sessionsPerWeek":3,"session":[...],"rules":{...}}}]`, in the order they were made. A plan of the
 * singer's is what a library plan is without the files: a title (and a description), and the content of a plan (plan-content.ts: the weeks or
 * none for an ongoing plan, the sessions a week, the session and the rules), so the same validator (`isContent`, with no library: the store never
 * knows it) and the same canonical form apply. It has no translations: it is named as the singer wrote it. The Plan page plans one as it plans a library plan, as an instance
 * (plan-choice.ts) whose `plan` is the id of the plan, and plan-resolve.ts finds the plan an instance follows among the library's and these.
 *
 * The ids. A library plan's id is the stem of its file, kebab-case, and an instance holds a plan id under the same rule, which an older version of the site
 * reads and loosens for nothing. So the ids of the singer's plans are inside that rule and apart from the library's by a prefix: they all start with
 * `my-` (`MY_PLAN_PREFIX`), a prefix `vex lint` refuses for a library plan (cli/lint.ts), so one can never be the other. An id is `my-` and a base 36
 * number made of the time and a random part (`newMyPlanId`), at most 64 characters, which is the API's item id (sync.ts): one item for each plan, as for
 * a saved exercise.
 *
 * A plan has a limit of count (MAX_MY_PLANS) and of size (MAX_MY_PLAN_BYTES of JSON, a part of the 96 KiB the API takes for an item, and more than the longest
 * content the plan format allows for a sensible plan): the store refuses a list that is over either, the sync does not load a plan that is, and the page says so
 * when the singer saves one. A title is 1 to 80 characters and a description, when there is one, 1 to 500, with no control character in either: the page trims what is typed.
 *
 * `isMyPlans` is the validator of the store (storage.ts) and of the reader: a value that is not a list of this shape is not usable. A reader treats it as no
 * plan, and a restore refuses a file that holds one.
 */

/** What every id of a singer's plan starts with. */
export const MY_PLAN_PREFIX = "my-";
/** The most plans a singer writes: the list is one value of localStorage and each plan is one item of the account. */
export const MAX_MY_PLANS = 30;
/** The longest title and description, in characters. */
export const MAX_TITLE = 80;
export const MAX_DESCRIPTION = 500;
/** The most JSON one plan takes. */
export const MAX_MY_PLAN_BYTES = 32 * 1024;
/** The longest id: the API's item id. */
const MAX_ID = 64;

/** A plan of the singer's own: the name and the content. */
export interface MyPlan {
  id: string;
  title: string;
  /** Left out when there is none. */
  description?: string;
  content: PlanContent;
}

const ID = /^my-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONTROL = /\p{Cc}/u;
const encoder = new TextEncoder();

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `id` is one of the ids a singer's plan has: `my-`, then lowercase words joined by hyphens, at most 64 characters. A library plan's is never. */
export const isMyPlanId = (id: unknown): id is string => typeof id === "string" && id.length <= MAX_ID && ID.test(id);

/** What is wrong with a plan of the singer's besides its content, which is plan-content.ts's. */
export type MyPlanProblem = "title-empty" | "title-long" | "title-chars" | "description-empty" | "description-long" | "description-chars" | "too-large";

/** What is wrong with a title and a description as the singer wrote them, in the order the fields are. `description` is `undefined` when there is none. */
export function nameProblems(title: unknown, description?: unknown): MyPlanProblem[] {
  const out: MyPlanProblem[] = [];
  if (typeof title !== "string" || title.trim() === "") out.push("title-empty");
  else if (title.length > MAX_TITLE) out.push("title-long");
  else if (CONTROL.test(title)) out.push("title-chars");
  if (description !== undefined) {
    if (typeof description !== "string" || description.trim() === "") out.push("description-empty");
    else if (description.length > MAX_DESCRIPTION) out.push("description-long");
    else if (CONTROL.test(description)) out.push("description-chars");
  }
  return out;
}

/** The record of a plan as it is stored: its keys in a fixed order and its content in canonical form, so two plans that say the same are the same text. */
export const recordOf = (plan: MyPlan): MyPlan => ({
  id: plan.id,
  title: plan.title,
  ...(plan.description === undefined ? {} : { description: plan.description }),
  content: canonical(plan.content),
});

/** What is wrong with a plan beyond what the content's own check says: the name, and the size of the record. */
export function problemsOfMyPlan(plan: MyPlan): MyPlanProblem[] {
  const problems = nameProblems(plan.title, plan.description);
  if (encoder.encode(JSON.stringify(recordOf(plan))).length > MAX_MY_PLAN_BYTES) problems.push("too-large");
  return problems;
}

/** Whether `value` has the shape of a plan of the singer's: an id of its kind, a name, content the store can hold, and a record within the size limit. */
export function isMyPlan(value: unknown): value is MyPlan {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  if (keys.length < 3 || keys.length > 4 || !keys.every((key) => ["id", "title", "description", "content"].includes(key))) return false;
  if (!("title" in value) || !("content" in value) || !isMyPlanId(value["id"])) return false;
  const { title, content } = value;
  const description = "description" in value ? value["description"] : undefined;
  if ("description" in value && description === undefined) return false;
  return nameProblems(title, description).length === 0 && isContent(content) && encoder.encode(JSON.stringify(value)).length <= MAX_MY_PLAN_BYTES;
}

/** Whether `value` is a list the store can hold: at most MAX_MY_PLANS plans of the shape above, with different ids. The empty list is one. */
export const isMyPlans = (value: unknown): value is MyPlan[] =>
  Array.isArray(value) && value.length <= MAX_MY_PLANS && value.every(isMyPlan) && new Set(value.map((plan: MyPlan) => plan.id)).size === value.length;

/**
 * A new id for a plan, one that is none of `taken`: `my-` and a base 36 number made of the time and a random part, lowercase and digits, so that it is
 * inside the rule an instance's `plan` follows. `taken` holds the ids of the singer's plans.
 */
export function newMyPlanId(taken: Iterable<string>, now: number = Date.now(), random: () => number = Math.random): string {
  const used = new Set(taken);
  let id: string;
  do id = `${MY_PLAN_PREFIX}${now.toString(36)}${Math.floor(random() * 36 ** 5).toString(36).padStart(5, "0")}`;
  while (used.has(id));
  return id;
}

/** The stored plans, in the order they were made; none when nothing usable is stored or the storage cannot be read. */
export function loadMyPlans(storage?: Pick<Storage, "getItem">): MyPlan[] {
  try {
    const raw = (storage ?? localStorage).getItem(KEYS.myPlans);
    const value: unknown = raw === null ? undefined : JSON.parse(raw);
    return isMyPlans(value) ? value : [];
  } catch {
    return [];
  }
}

/** Stores `list`, or removes the key for the empty list. False when it is not usable or the browser refused it, and nothing is written then. */
export function saveMyPlans(list: readonly MyPlan[], storage?: Pick<Storage, "setItem" | "removeItem">): boolean {
  if (!isMyPlans(list)) return false;
  try {
    const target = storage ?? localStorage;
    if (list.length === 0) target.removeItem(KEYS.myPlans);
    else target.setItem(KEYS.myPlans, JSON.stringify(list.map(recordOf)));
    announceChange();
    return true;
  } catch {
    return false;
  }
}
