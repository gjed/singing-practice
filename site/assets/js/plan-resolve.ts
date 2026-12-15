import { expand, resolveSettings } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { isMyPlanId, loadMyPlans } from "./my-plans";
import type { MyPlan } from "./my-plans";
import { contentOf, canonical, sameContent } from "./plan-content";
import type { Library } from "./plan-content";
import type { ContentItem, EditedSession, PlanContent, Planned, SitePlan, SitePlanItem } from "./schedule";

/*
 * The plan an instance follows, with no DOM. `resolvePlan` is the one place that says which plan an instance follows: its own copy of the content
 * (`Planned.content`, plan-content.ts) over the template's title and translations when the singer changed it, the template otherwise. The template is a plan
 * of the library's or one the singer wrote (my-plans.ts): the library's are looked up first, and the ids of the two never meet (my-plans.ts), so which it is does not depend on the
 * order. Every reader of the plan takes it from here: the Plan page, the calendar, the coming weeks, the chart, the Today page, the player's plan session and the export of
 * the sessions, which reads the plan the calendar carries.
 *
 * A plan of the singer's that was deleted leaves its instances as they are. The page keeps the content of the plan in each of them as its own copy when it deletes the plan
 * (`keepContent`), and an instance with a copy and the id of a plan of the singer's that is not there resolves as `gone`: it follows its copy, under the title the caller
 * gives for it (`Own.gone`), which is no plan to put it back to. One with no copy cannot be played, and resolves to nothing: the Plan page lists it so that it can be stopped
 * (plan-view.ts), the other readers leave it out, as they do an instance of a library plan the library no longer has. An exercise the library no longer has is dropped from a copy or an edit of a session, and `resolvePlan` says which, for a notice. The `seconds` of an item of a copy are worked out
 * here (`itemSeconds`) from the exercise at the item's settings, as the build does for a library plan, so a changed tempo or session changes the minutes the
 * pages show. An unchanged instance gets the template as it is, so the library's `seconds` are used and nothing is parsed.
 */

/** How long an exercise lasts at `settings` over its own `{defaults}`, in whole seconds, count-in included: the build's `seconds` for a plan item (cli/build-data.ts), so a library plan's items have the same length either way. The range is the exercise's own, not the singer's, as in the build. */
export function itemSeconds(exercise: Exercise, settings: Readonly<Record<string, string>>): number {
  const resolved = resolveSettings(exercise, { item: settings });
  const beats = Math.max(0, ...expand(exercise, resolved).map((event) => event.time + event.duration));
  return Math.round((beats * 60) / resolved.tempo);
}

/** The plans of the singer's own, which an instance may follow, and what an instance of one that was deleted is called. */
export interface Own {
  plans: readonly MyPlan[];
  /** The title of a plan that is gone, in the page language. */
  gone: string;
}

/** The singer's plans as stored on this device, with `gone` as the title of an instance whose plan was deleted: what every page that reads plans passes to `resolvePlan` and `viewOf`. */
export const ownOf = (gone: string): Own => ({ plans: loadMyPlans(), gone });

/** The plan an instance follows, and what the copy lost. */
export interface Resolved {
  /** The template's title and translations over the instance's content: what every reader of the plan takes. */
  plan: SitePlan;
  /** The instance has a copy of its own. */
  changed: boolean;
  /** Set only when the plan it was made from, one of the singer's, was deleted: the instance follows its own copy and has nothing to be put back to. */
  gone?: true;
  /** The ids of the exercises of the copy the library no longer has, which are left out of `plan`, in the order of the session, each once. */
  dropped: string[];
}

/** `items` with the `seconds` of each worked out from its exercise in `library`, `fallback` giving the length a plan's own item has when there is no library; an exercise the library lacks is left out, once, into `dropped`. */
function withSeconds(items: readonly ContentItem[], library: Library | undefined, fallback: readonly SitePlanItem[], dropped: string[]): SitePlanItem[] {
  const out: SitePlanItem[] = [];
  for (const item of items) {
    if (item.kind === "pause") {
      out.push(item);
      continue;
    }
    const exercise = library?.exercise(item.id);
    if (library !== undefined && exercise === undefined) {
      if (!dropped.includes(item.id)) dropped.push(item.id);
      continue;
    }
    const seconds = exercise !== undefined ? itemSeconds(exercise, item.settings ?? {}) : ((fallback.find((one) => one.kind === "exercise" && one.id === item.id)?.seconds) ?? 0);
    out.push({ ...item, seconds });
  }
  return out;
}

/** A plan of the singer's as a plan of the library has it: its content, with the `seconds` of the items worked out here, and no translations. */
function planOf(mine: Pick<MyPlan, "id" | "title" | "description" | "content">, library: Library | undefined, dropped: string[]): SitePlan {
  const { content } = mine;
  return {
    id: mine.id,
    title: mine.title,
    ...(mine.description === undefined ? {} : { description: mine.description }),
    translations: {},
    ...(content.weeks === undefined ? {} : { weeks: content.weeks }),
    sessionsPerWeek: content.sessionsPerWeek,
    session: withSeconds(content.session, library, [], dropped),
    rules: { advance: [...content.rules.advance], hold: [...content.rules.hold] },
  };
}

/**
 * The plan `planned` follows, from `plans`, the library's, and `own`, the singer's: its own copy of the content over the template's name when the singer changed it, the
 * template when not, and `undefined` when neither has a plan of that id (and for an instance of a deleted plan of the singer's that has no copy, above). The exercises of a
 * copy, and of a plan of the singer's, are checked against `library`: one it does not have is dropped, and the `seconds` of the others are worked out here, and so are those of the
 * items of a session the singer edited on its own (`Planned.edits`, which `SitePlan.edits` carries to the scheduler: an exercise the library lacks is left out of it too, and an edit
 * with nothing left is no edit). With no `library` nothing is dropped, and an item takes the `seconds` the template gives that exercise (or 0).
 */
export function resolvePlan(plans: readonly SitePlan[], planned: Planned, library?: Library, own?: Own): Resolved | undefined {
  const located = locate(plans, planned, library, own);
  if (located === undefined) return undefined;
  const { template, templateDropped, gone } = located;
  const { content } = planned;
  const dropped: string[] = [];
  const itemsOf = (items: readonly ContentItem[]): SitePlanItem[] => withSeconds(items, library, template.session, dropped);
  const session = content === undefined ? undefined : itemsOf(content.session);
  // The sessions the singer changed on their own: an edit that loses every item to the library is left out, so its sessions play the plan's.
  const edits: Record<string, EditedSession> = {};
  for (const [key, edit] of Object.entries(planned.edits ?? {})) {
    const items = itemsOf(edit.items);
    if (items.length > 0) edits[key] = { items, later: edit.later === true };
  }
  const adjusted = Object.keys(edits).length === 0 ? {} : { edits };
  if (content === undefined) {
    dropped.unshift(...templateDropped.filter((id) => !dropped.includes(id)));
    return { plan: Object.keys(adjusted).length === 0 ? template : { ...template, ...adjusted }, changed: false, dropped };
  }
  const { weeks: _weeks, ...rest } = template;
  return {
    plan: { ...rest, ...(content.weeks === undefined ? {} : { weeks: content.weeks }), sessionsPerWeek: content.sessionsPerWeek, session: session as SitePlanItem[], rules: { advance: [...content.rules.advance], hold: [...content.rules.hold] }, ...adjusted },
    changed: true,
    ...(gone ? { gone: true as const } : {}),
    dropped,
  };
}

/** The plan `planned` was made from, which `resolvePlan` follows when the singer changed nothing: the library's, the singer's, or for an instance of a deleted plan one made of the instance's own copy; `undefined` when `resolvePlan` has none. */
export const templateOf = (plans: readonly SitePlan[], planned: Planned, library?: Library, own?: Own): SitePlan | undefined => locate(plans, planned, library, own)?.template;

/** Where `planned`'s plan is: among the library's `plans` (first), among the singer's, or for an instance of a deleted plan of the singer's, its own copy. The one lookup `resolvePlan` and `templateOf` share. */
function locate(plans: readonly SitePlan[], planned: Planned, library: Library | undefined, own: Own | undefined): { template: SitePlan; templateDropped: string[]; gone: boolean } | undefined {
  const templateDropped: string[] = [];
  const found = plans.find((candidate) => candidate.id === planned.plan);
  if (found !== undefined) return { template: found, templateDropped, gone: false };
  const mine = own?.plans.find((candidate) => candidate.id === planned.plan);
  if (mine !== undefined) return { template: planOf(mine, library, templateDropped), templateDropped, gone: false };
  if (planned.content === undefined || !isMyPlanId(planned.plan)) return undefined;
  return { template: planOf({ id: planned.plan, title: own?.gone ?? "", content: planned.content }, library, templateDropped), templateDropped, gone: true };
}

/**
 * `planned` following `content`, as its own copy: or, when `content` says what `template` says, no copy, so that an instance put back to
 * the library's plan is the record it was before and follows the template again.
 */
export function withContent(planned: Planned, content: PlanContent, template: Parameters<typeof contentOf>[0]): Planned {
  const { content: _before, ...rest } = planned;
  return sameContent(content, contentOf(template)) ? rest : { ...rest, content: canonical(content) };
}

/** `planned` with no copy of its own: it follows the template. */
export function withoutContent(planned: Planned): Planned {
  const { content: _before, ...rest } = planned;
  return rest;
}

/** `planned` with `content` as its own copy, whatever the plan says: for an instance of a plan that is gone, which has nothing to be put back to and so must always keep its copy. */
export const keepContent = (planned: Planned, content: PlanContent): Planned => ({ ...withoutContent(planned), content: canonical(content) });
