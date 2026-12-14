import { plannedQuery } from "./plan-choice";
import { itemsMinutes } from "./plan-view";
import type { Calendar, CalendarInstance } from "./plan-view";
import { addDays } from "./schedule";
import type { ComingSession } from "./schedule";

/*
 * The planned sessions as an iCalendar file (RFC 5545), with no DOM, no storage and no clock of its own: from the calendar of the Plan page
 * (plan-view.ts `calendarOf`) and "now" it writes one VEVENT for every session still to come of every planned instance, as far as the
 * projection reaches (schedule.ts `project`, `HORIZON_DAYS`), on the day the calendar shows, so a moved session is on its moved day. The Plan
 * page offers the file as a download (plan-calendar.ts); the tests are in `site/test/plan-ics.test.ts`.
 *
 * - The time of day. An instance with a time (`Planned.time`) gets timed events, an instance without one all-day events. The times are floating
 *   (`DTSTART:20261214T193000`, no `Z`, no `TZID`): the site's days and times are the singer's own wall clock and carry no zone, so the file
 *   says no more than the site knows. A calendar anchors a floating time to its own time zone, which is the singer's, and a 19:30 session is
 *   still at 19:30 after the clock changes. A zone would pin the instant to the zone of the device that exported, and would need a VTIMEZONE
 *   with the clock's rules, which cannot be written without a time zone database.
 * - The length. A timed event lasts `itemsMinutes` of the session's own items (the plan's, or the singer's edit of that session; at least a minute); it may end on the next day. An all-day
 *   event is the one day.
 * - The UID is `<instance id>-<session>@<host of the site>`, from the number of the session in the instance (`ComingSession.session`, which is
 *   what `Planned.moves` is keyed by), so the same session has the same UID in every export, whatever day it falls on, and in either language.
 *   `SEQUENCE` is the minute of the export, which grows with every export, so that a calendar that updates an event only for a higher sequence
 *   number takes the new date.
 * - The title is the plan's name as the page writes it; the description says where the session is in the plan, lists its exercises as the
 *   instance has them at that session (its edit of the session, when it has one) and at its level, and ends with the link to the session's player page, which `URL` carries as well (some
 *   calendars show only one of them). Everything the page language says comes in through `IcsOptions`.
 * - The form. Lines end in CRLF and are folded at 75 octets, never inside a UTF-8 character; the commas, semicolons, backslashes and newlines
 *   of a text are escaped.
 * With nothing to come the file would hold no event, which RFC 5545 does not allow, so `icsOf` returns `undefined` and the page offers no export.
 */

export interface IcsOptions {
  now: Date;
  /** The absolute address of the player's page for the session of an instance, without its query: the site's base address in the page language. */
  playUrl: string;
  /** The title of an event: the name of the instance's plan. */
  nameOf: (instance: CalendarInstance) => string;
  /** The title of an exercise in the page language. */
  titleOf: (id: string) => string;
  /** The line that says where the session is in the plan, the first of the description. */
  placeOf: (instance: CalendarInstance, session: ComingSession) => string;
}

/** The name of the downloaded file: the same every time, for every plan and in every language, so that a calendar app sees one file. */
export const ICS_FILE = "singing-practice-plans.ics";

const CRLF = "\r\n";
const encoder = new TextEncoder();

/** `value` as an iCalendar text: the backslash, semicolon, comma and the line ends are escaped. */
export const escapeText = (value: string): string => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");

/** `line` as the lines of at most 75 octets (the line end not counted) that RFC 5545 allows, the continuations led by a space, split between characters and never inside one. */
export function fold(line: string): string[] {
  const lines: string[] = [];
  let current = "";
  let size = 0;
  let limit = 75;
  for (const character of line) {
    const octets = encoder.encode(character).length;
    if (size + octets > limit) {
      lines.push(current);
      current = " ";
      size = 1;
      limit = 75;
    }
    current += character;
    size += octets;
  }
  lines.push(current);
  return lines;
}

const compactDay = (day: string): string => day.replaceAll("-", "");
const pad = (value: number): string => String(value).padStart(2, "0");

/** `YYYYMMDDTHHMMSSZ`, the UTC time of `date`. */
const utc = (date: Date): string => date.toISOString().replace(/[-:]|\.\d{3}/g, "");

/** The start and the end of a session on `day`: all-day when `time` is not an `HH:MM`, otherwise `minutes` long from it, counted on the clock face so that a change of clock is no part of it. */
function when(day: string, time: string | undefined, minutes: number): string[] {
  const match = time === undefined ? null : /^(\d{2}):(\d{2})$/.exec(time);
  if (match === null) return [`DTSTART;VALUE=DATE:${compactDay(day)}`, `DTEND;VALUE=DATE:${compactDay(addDays(day, 1))}`];
  const from = Number(match[1]) * 60 + Number(match[2]);
  const to = from + minutes;
  const clock = (total: number): string => `${pad(Math.floor(total / 60) % 24)}${pad(total % 60)}00`;
  return [`DTSTART:${compactDay(day)}T${clock(from)}`, `DTEND:${compactDay(addDays(day, Math.floor(to / 1440)))}T${clock(to % 1440)}`];
}

/** The iCalendar file of the sessions still to come of the instances of `calendar`, or `undefined` when there are none. */
export function icsOf(calendar: Calendar, options: IcsOptions): string | undefined {
  const host = new URL(options.playUrl).hostname;
  const stamp = utc(options.now);
  const sequence = Math.floor(options.now.getTime() / 60000);
  const lines: string[] = [];
  let events = 0;

  for (const instance of calendar.instances) {
    for (const session of instance.projection.coming) {
      const minutes = itemsMinutes(session.items);
      const url = `${options.playUrl}${plannedQuery(instance.id)}`;
      const exercises = session.items.flatMap((item) => (item.kind === "exercise" ? [`- ${options.titleOf(item.id)}`] : []));
      const description = [options.placeOf(instance, session), ...exercises, url].join("\n");
      events += 1;
      lines.push(
        "BEGIN:VEVENT",
        `UID:${instance.id}-${session.session}@${host}`,
        `DTSTAMP:${stamp}`,
        `SEQUENCE:${sequence}`,
        ...when(session.day, instance.planned.time, minutes),
        `SUMMARY:${escapeText(options.nameOf(instance))}`,
        `DESCRIPTION:${escapeText(description)}`,
        `URL:${url}`,
        "END:VEVENT",
      );
    }
  }
  if (events === 0) return undefined;

  const head = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//gjed//Singing practice//EN", "CALSCALE:GREGORIAN"];
  return [...head, ...lines, "END:VCALENDAR"].flatMap(fold).join(CRLF) + CRLF;
}
