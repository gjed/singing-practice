import { expand, resolveSettings } from "@singing-practice/engine";
import type { Exercise } from "@singing-practice/engine";
import { contentOf, canonical, sameContent } from "./plan-content";
import type { Library } from "./plan-content";
import type { PlanContent, Planned, SitePlan, SitePlanItem } from "./schedule";

/*
 * The plan an instance follows, with no DOM. `resolvePlan` is the one place that says which plan an instance follows: its own copy of the content
 * (`Planned.content`, plan-content.ts) over the template's title and translations when the singer changed it, the template otherwise. Every reader
 * of the plan takes it from here: the Plan page, the calendar, the coming weeks, the chart, the Today page and the player's plan session, and so will the export of
 * the sessions. An exercise the library no longer has is dropped from a copy, and `resolvePlan` says which, for a notice. The `seconds` of an item of a copy are worked out
 * here (`itemSeconds`) from the exercise at the item's settings, as the build does for a library plan, so a changed tempo or session changes the minutes the
 * pages show. An unchanged instance gets the template as it is, so the library's `seconds` are used and nothing is parsed.
 */

/** How long an exercise lasts at `settings` over its own `{defaults}`, in whole seconds, count-in included: the build's `seconds` for a plan item (cli/build-data.ts), so a library plan's items have the same length either way. The range is the exercise's own, not the singer's, as in the build. */
export function itemSeconds(exercise: Exercise, settings: Readonly<Record<string, string>>): number {
  const resolved = resolveSettings(exercise, { item: settings });
  const beats = Math.max(0, ...expand(exercise, resolved).map((event) => event.time + event.duration));
  return Math.round((beats * 60) / resolved.tempo);
}

/** The plan an instance follows, and what the copy lost. */
export interface Resolved {
  /** The template's title and translations over the instance's content: what every reader of the plan takes. */
  plan: SitePlan;
  /** The instance has a copy of its own. */
  changed: boolean;
  /** The ids of the exercises of the copy the library no longer has, which are left out of `plan`, in the order of the session, each once. */
  dropped: string[];
}

/**
 * The plan `planned` follows, from `plans`, the library's: its own copy of the content over the template's name when the singer changed it, the
 * template when not, and `undefined` when the library has no plan of that id. The exercises of a copy are checked against `library`: one it
 * does not have is dropped, and the `seconds` of the others are worked out here. With no `library` nothing is dropped, and an item takes the
 * `seconds` the template gives that exercise (or 0).
 */
export function resolvePlan(plans: readonly SitePlan[], planned: Planned, library?: Library): Resolved | undefined {
  const template = plans.find((candidate) => candidate.id === planned.plan);
  if (template === undefined) return undefined;
  const { content } = planned;
  if (content === undefined) return { plan: template, changed: false, dropped: [] };
  const dropped: string[] = [];
  const session: SitePlanItem[] = [];
  for (const item of content.session) {
    if (item.kind === "pause") {
      session.push(item);
      continue;
    }
    const exercise = library?.exercise(item.id);
    if (library !== undefined && exercise === undefined) {
      if (!dropped.includes(item.id)) dropped.push(item.id);
      continue;
    }
    const seconds = exercise !== undefined ? itemSeconds(exercise, item.settings ?? {}) : ((template.session.find((one) => one.kind === "exercise" && one.id === item.id)?.seconds) ?? 0);
    session.push({ ...item, seconds });
  }
  const { weeks: _weeks, ...rest } = template;
  return { plan: { ...rest, ...(content.weeks === undefined ? {} : { weeks: content.weeks }), sessionsPerWeek: content.sessionsPerWeek, session, rules: { advance: [...content.rules.advance], hold: [...content.rules.hold] } }, changed: true, dropped };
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
