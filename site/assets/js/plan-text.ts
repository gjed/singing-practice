import type { ActivePlan } from "./plan-view";
import { parseDay } from "./schedule";
import type { Offsets, ScheduledItem, SitePlan } from "./schedule";

/*
 * The words of a plan, with no DOM: how the Plan page (plan-page.ts) and the Today page (today-page.ts) say how long a plan is,
 * what a week adds to an exercise, which day a session is on and where today stands. They share one set of strings and one
 * wording, so the two pages never disagree. The strings come from a translator (i18n.ts `translator`), the days and the time of day are
 * formatted with `Intl` in the page language (the time as the singer's own clock writes it, 24 or 12 hours), and `now` is only read for the
 * year, so a day of another year is written with its year.
 */

/** What i18n.ts `t` is: the string of a key with its `{placeholders}` filled in. */
export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** `+2` for 2, `-1` for -1 and `0` for 0. */
export const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

/** `from` to `to` as `format` writes a range, with the day numbers as they are (some locales pad them: `01–08`). */
export const rangeOf = (format: Intl.DateTimeFormat, from: Date, to: Date): string =>
  format
    .formatRangeToParts(from, to)
    .map((part) => (part.type === "day" ? String(Number(part.value)) : part.value))
    .join("");

export function planWords(t: Translate, lang?: string, now: () => Date = () => new Date()) {
  const short = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" });
  const withYear = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" });
  const long = new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long" });

  const clock = new Intl.DateTimeFormat(lang, { hour: "numeric", minute: "2-digit" });

  const rangeShort = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" });
  const rangeYear = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" });

  /** The days from `first` to `last` as a range, `21–27 December`, with the year when it is not this year's; one day when they are the same. */
  const rangeText = (first: string, last: string): string => {
    const from = parseDay(first);
    const to = parseDay(last);
    if (from === undefined || to === undefined) return first === last ? first : `${first} – ${last}`;
    const year = now().getFullYear();
    const format = from.getFullYear() !== year || to.getFullYear() !== year ? rangeYear : rangeShort;
    return first === last ? format.format(from) : rangeOf(format, from, to);
  };

  /** A day as the singer reads it: `16 November`, with the year when it is not this year's, or `Monday 16 November` with `weekday`. A text that is no day comes back as it is. */
  const dayText = (day: string, weekday = false): string => {
    const date = parseDay(day);
    if (date === undefined) return day;
    if (weekday) return long.format(date);
    return date.getFullYear() !== now().getFullYear() ? withYear.format(date) : short.format(date);
  };

  /** A time of day, `HH:MM` as an instance keeps it, as the page language writes a time: `7:30 PM` or `19:30`. A text that is no time comes back as it is. */
  const timeText = (time: string): string => {
    const match = /^(\d{2}):(\d{2})$/.exec(time);
    return match === null ? time : clock.format(new Date(2000, 0, 1, Number(match[1]), Number(match[2])));
  };

  const weeksText = (plan: Pick<SitePlan, "weeks">): string =>
    plan.weeks === undefined ? t("planOngoing") : t(plan.weeks === 1 ? "planWeeksOne" : "planWeeksMany", { n: plan.weeks });
  const sessionsText = (n: number): string => t(n === 1 ? "planSessionsOne" : "planSessionsMany", { n });
  /** `6 weeks · 4 sessions a week`. */
  const factsText = (plan: Pick<SitePlan, "weeks" | "sessionsPerWeek">): string => t("planFacts", { length: weeksText(plan), sessions: sessionsText(plan.sessionsPerWeek) });

  /** What a level adds to an exercise: `+2 semitones, +8 bpm`, or nothing for the plan as written. */
  function climbText(offsets: Offsets): string {
    const parts: string[] = [];
    if (offsets.end !== 0) parts.push(t(Math.abs(offsets.end) === 1 ? "planSemitoneOne" : "planSemitoneMany", { n: signed(offsets.end) }));
    if (offsets.tempo !== 0) parts.push(t("planBpm", { n: signed(offsets.tempo) }));
    return parts.join(", ");
  }

  const DIRECTIONS: Readonly<Record<string, string>> = { up: "directionUp", down: "directionDown", "up-down": "directionUpDown", "down-up": "directionDownUp" };

  /**
   * The settings of a coming exercise at its level, as a singer reads them: the top note, as what the level adds to it because the
   * range is the singer's own, the tempo, as the number when the plan sets one and as what the level adds when it does not, and the
   * direction when the plan sets one. Nothing for a setting the plan leaves to the exercise and the level does not move.
   */
  function settingsText(item: Extract<ScheduledItem, { kind: "exercise" }>): string[] {
    const parts: string[] = [];
    if (item.offsets.end !== 0) parts.push(t("planCalTopNote", { change: climbText({ end: item.offsets.end, tempo: 0 }) }));
    const tempo = Number(item.settings["tempo"]);
    if (item.settings["tempo"] !== undefined && Number.isFinite(tempo)) parts.push(t("planCalTempo", { n: tempo + item.offsets.tempo }));
    else if (item.offsets.tempo !== 0) parts.push(t("planCalTempoMore", { change: t("planBpm", { n: signed(item.offsets.tempo) }) }));
    const direction = item.settings["direction"];
    if (direction !== undefined) parts.push(t("planCalDirection", { direction: DIRECTIONS[direction] === undefined ? direction : t(DIRECTIONS[direction] as string).toLowerCase() }));
    return parts;
  }

  /** When the next session is, for the one that stands for it: `Today`, or the day of the next practice day. */
  function whenText(view: ActivePlan): string {
    if (view.status === "due") return t("planToday");
    return view.schedule.next === null ? "" : dayText(view.schedule.next, true);
  }

  /** `Planned for 7:30 PM.` when the instance has a time of day, for the end of a sentence about the session; nothing without one. */
  const atText = (view: ActivePlan): string => (view.planned.time === undefined ? "" : ` ${t("planStatusAt", { time: timeText(view.planned.time) })}`);

  /** The sentence that says where today stands in the plan. */
  function statusText(view: ActivePlan): string {
    switch (view.status) {
      case "finished":
        return t("planStatusFinished", { plan: view.plan.title });
      case "not-started":
        return t("planStatusNotStarted", { date: dayText(view.planned.start) });
      case "due":
        return `${t("planStatusDue")}${atText(view)}`;
      case "rest":
        // A practice day with no session: the session was moved or skipped to another day.
        return t(view.schedule.practiceDay ? "planStatusRestMoved" : "planStatusRest");
      default:
        return view.schedule.next === null ? t("planStatusDoneNoNext") : `${t("planStatusDone", { day: dayText(view.schedule.next, true) })}${atText(view)}`;
    }
  }

  return { dayText, timeText, rangeText, weeksText, sessionsText, factsText, climbText, settingsText, whenText, statusText };
}
