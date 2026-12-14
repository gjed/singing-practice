import { describe, expect, it } from "vitest";
import { escapeText, fold, icsOf } from "../assets/js/plan-ics";
import type { IcsOptions } from "../assets/js/plan-ics";
import { calendarOf, sessionMinutes, viewOf } from "../assets/js/plan-view";
import type { Planned, SitePlan, Weekday } from "../assets/js/schedule";

const local = (month: number, day: number, hour = 9): Date => new Date(2026, month - 1, day, hour);

const climbing: SitePlan = {
  id: "range-builder",
  title: "Costruisci l'estensione",
  translations: {},
  weeks: 3,
  sessionsPerWeek: 2,
  session: [
    { kind: "exercise", id: "warm-up/siren", seconds: 120 },
    { kind: "pause", seconds: 20 },
    { kind: "exercise", id: "range/major-arpeggio", progress: { end: 1, tempo: 4 }, seconds: 160 },
  ],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
};
const habit: SitePlan = { id: "daily-warm-up-habit", title: "Riscaldamento, ogni giorno; senza \\ fretta", translations: {}, sessionsPerWeek: 7, session: [{ kind: "exercise", id: "warm-up/siren", seconds: 300 }], rules: { advance: ["easy"], hold: [] } };
const plans = [habit, climbing];

const titles: Record<string, string> = { "warm-up/siren": "Sirena, glissando", "range/major-arpeggio": "Arpeggio maggiore" };
const options = (now: Date): IcsOptions => ({
  now,
  playUrl: "https://gjed.github.io/singing-practice/it/routines/plan/",
  nameOf: (instance) => instance.plan.title,
  titleOf: (id) => titles[id] ?? id,
  placeOf: (instance, session) => `Settimana ${session.week} · Sessione ${session.n} · ${sessionMinutes(instance.plan)} min`,
});

/** A timed instance of the climbing plan, and an untimed one of the habit with its first session moved to Wednesday. */
const timed: Planned = { id: "range-builder", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5], time: "19:30" };
const untimed: Planned = { id: "p1k2j3h4g5f", plan: "daily-warm-up-habit", start: "2026-12-07", days: [2, 4], moves: { "1": "2026-12-09" } };

const exportAt = (now: Date, planned: Planned[] = [timed, untimed]) => {
  const view = viewOf(plans, planned, [], now);
  const calendar = calendarOf(view.instances, [], now);
  return { calendar, text: icsOf(calendar, options(now)) };
};

/** The file as an independent reader sees it: the lines unfolded, then the properties of each event by name, with the parameters kept in the name. */
function read(text: string): { calendar: Record<string, string>; events: Record<string, string>[] } {
  expect(text.endsWith("\r\n")).toBe(true);
  const lines = text.slice(0, -2).split("\r\n").reduce<string[]>((all, line) => (line.startsWith(" ") ? [...all.slice(0, -1), `${all[all.length - 1]}${line.slice(1)}`] : [...all, line]), []);
  expect(lines[0]).toBe("BEGIN:VCALENDAR");
  expect(lines[lines.length - 1]).toBe("END:VCALENDAR");
  const calendar: Record<string, string> = {};
  const events: Record<string, string>[] = [];
  let event: Record<string, string> | undefined;
  for (const line of lines.slice(1, -1)) {
    if (line === "BEGIN:VEVENT") {
      expect(event).toBeUndefined();
      event = {};
    } else if (line === "END:VEVENT") {
      events.push(event as Record<string, string>);
      event = undefined;
    } else {
      const at = line.indexOf(":");
      expect(at).toBeGreaterThan(0);
      ((event ?? calendar)[line.slice(0, at)] as unknown) = line.slice(at + 1);
    }
  }
  expect(event).toBeUndefined();
  return { calendar, events };
}

const unescape = (text: string): string => text.replace(/\\([\\;,nN])/g, (_all, one: string) => (one === "n" || one === "N" ? "\n" : one));

describe("the events", () => {
  const now = local(12, 7);
  const { calendar, text } = exportAt(now);
  const { events } = read(text as string);

  it("has one event for each coming session of both instances, as far as the projection reaches", () => {
    const coming = calendar.instances.flatMap((instance) => instance.projection.coming.map((session) => `${instance.id}-${session.session}`));
    expect(coming.length).toBeGreaterThan(6);
    expect(events.map((event) => (event["UID"] as string).split("@")[0])).toEqual(coming);
    const horizon = (calendar.instances[0] as (typeof calendar.instances)[number]).projection.horizon.replaceAll("-", "");
    for (const event of events) expect(((event["DTSTART"] ?? event["DTSTART;VALUE=DATE"]) as string).slice(0, 8) <= horizon).toBe(true);
  });

  it("puts each session on the day the calendar shows, a moved one on its moved day", () => {
    const days = (id: string): string[] => events.filter((event) => (event["UID"] as string).startsWith(`${id}-`)).map((event) => ((event["DTSTART"] ?? event["DTSTART;VALUE=DATE"]) as string).slice(0, 8));
    for (const instance of calendar.instances) expect(days(instance.id)).toEqual(instance.projection.coming.map((session) => session.day.replaceAll("-", "")));
    expect(days("p1k2j3h4g5f").slice(0, 2)).toEqual(["20261209", "20261210"]);
    expect(days("range-builder").slice(0, 3)).toEqual(["20261207", "20261209", "20261211"]);
  });

  it("gives an instance with a time events at that time, as long as its session, and an instance without one all-day events", () => {
    const first = events.find((event) => event["UID"] === "range-builder-1@gjed.github.io") as Record<string, string>;
    expect(sessionMinutes(climbing)).toBe(5);
    expect(first["DTSTART"]).toBe("20261207T193000");
    expect(first["DTEND"]).toBe("20261207T193500");
    const allDay = events.find((event) => event["UID"] === "p1k2j3h4g5f-1@gjed.github.io") as Record<string, string>;
    expect(allDay["DTSTART;VALUE=DATE"]).toBe("20261209");
    expect(allDay["DTEND;VALUE=DATE"]).toBe("20261210");
    expect(allDay["DTSTART"]).toBeUndefined();
  });

  it("ends a session that crosses midnight on the next day", () => {
    const late: Planned = { ...timed, time: "23:58" };
    const text = exportAt(now, [late]).text as string;
    expect(read(text).events[0]).toMatchObject({ DTSTART: "20261207T235800", DTEND: "20261208T000300" });
  });

  it("names the plan in the page language, and describes the session with its exercises and the link to its player page", () => {
    const first = events.find((event) => event["UID"] === "range-builder-1@gjed.github.io") as Record<string, string>;
    expect(unescape(first["SUMMARY"] as string)).toBe("Costruisci l'estensione");
    expect(unescape(first["DESCRIPTION"] as string).split("\n")).toEqual([
      "Settimana 1 · Sessione 1 · 5 min",
      "- Sirena, glissando",
      "- Arpeggio maggiore",
      "https://gjed.github.io/singing-practice/it/routines/plan/?planned=range-builder",
    ]);
    expect(first["URL"]).toBe("https://gjed.github.io/singing-practice/it/routines/plan/?planned=range-builder");
    const other = events.find((event) => event["UID"] === "p1k2j3h4g5f-2@gjed.github.io") as Record<string, string>;
    expect(unescape(other["SUMMARY"] as string)).toBe("Riscaldamento, ogni giorno; senza \\ fretta");
  });
});

describe("a session the singer edited or stepped", () => {
  const now = local(12, 7);
  const titleOf = (planned: Planned): string[] => {
    const text = exportAt(now, [planned]).text as string;
    return read(text).events.map((event) => unescape(event["DESCRIPTION"] as string));
  };
  const edited: Planned = { ...timed, edits: { "2": { items: [{ kind: "exercise", id: "range/major-arpeggio", progress: { end: 1 } }, { kind: "pause", seconds: 20 }] } }, steps: { "3": -1 } };

  it("lists the exercises of the edited session and not those of the plan, the sessions around it as the plan has them", () => {
    const [first, second, third] = titleOf(edited);
    expect(first?.split("\n")).toEqual(expect.arrayContaining(["- Sirena, glissando", "- Arpeggio maggiore"]));
    expect(second?.split("\n").filter((line) => line.startsWith("- "))).toEqual(["- Arpeggio maggiore"]);
    expect(third?.split("\n").filter((line) => line.startsWith("- "))).toEqual(["- Sirena, glissando", "- Arpeggio maggiore"]);
  });

  it("gives the event the length of the edited session, and says the level the steps make", () => {
    const events = read(exportAt(now, [edited]).text as string).events;
    expect(events[0]).toMatchObject({ DTSTART: "20261207T193000", DTEND: "20261207T193500" });
    // 160 s of the arpeggio and 20 s of rest are 3 minutes.
    expect(events[1]).toMatchObject({ DTSTART: "20261209T193000", DTEND: "20261209T193300" });
    // Session 3 is the first of week 2, at level 1, which the step of -1 brings back to 0.
    expect(unescape(events[2]?.["DESCRIPTION"] as string).split("\n")[0]).toContain("Sessione 1");
  });

  it("keeps the UID and the edit of a session that falls on a later day after a missed one", () => {
    const late = read(exportAt(local(12, 8, 9), [edited]).text as string).events;
    expect(late[1]?.["UID"]).toBe("range-builder-2@gjed.github.io");
    expect(late[1]?.["DTSTART"]).toBe("20261211T193000");
    expect(unescape(late[1]?.["DESCRIPTION"] as string).split("\n").filter((line) => line.startsWith("- "))).toEqual(["- Arpeggio maggiore"]);
  });
});

describe("the UIDs", () => {
  const uids = (text: string | undefined): string[] => read(text as string).events.map((event) => event["UID"] as string);

  it("are the same in two exports of the same sessions, whenever and in whichever language they are made", () => {
    const first = exportAt(local(12, 7, 9)).text;
    const second = exportAt(local(12, 7, 20)).text;
    expect(uids(first)).toEqual(uids(second));
    expect(first).not.toEqual(second);
  });

  it("differ between sessions and between instances, also of the same plan", () => {
    const twin: Planned = { ...timed, id: "p9z8y7x6w5v" };
    const all = uids(exportAt(local(12, 7), [timed, twin, untimed]).text);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain("range-builder-1@gjed.github.io");
    expect(all).toContain("p9z8y7x6w5v-1@gjed.github.io");
  });

  it("keep the session's UID when it falls on a later day after a missed one, and the sequence goes up", () => {
    const before = read(exportAt(local(12, 7, 9)).text as string).events.find((event) => event["UID"] === "range-builder-1@gjed.github.io") as Record<string, string>;
    const after = read(exportAt(local(12, 8, 9)).text as string).events.find((event) => event["UID"] === "range-builder-1@gjed.github.io") as Record<string, string>;
    expect(before["DTSTART"]).toBe("20261207T193000");
    expect(after["DTSTART"]).toBe("20261209T193000");
    expect(Number(after["SEQUENCE"])).toBeGreaterThan(Number(before["SEQUENCE"]));
  });
});

describe("the form of the file", () => {
  const now = new Date(Date.UTC(2026, 11, 7, 8, 30, 15));
  const text = exportAt(now).text as string;

  it("ends every line in CRLF, with no bare line feed or carriage return", () => {
    expect(text.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  });

  it("has VERSION, PRODID and a DTSTAMP in UTC on every event", () => {
    const { calendar, events } = read(text);
    expect(calendar["VERSION"]).toBe("2.0");
    expect(calendar["PRODID"]).toMatch(/^-\/\/.+\/\/.+\/\/EN$/);
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(event["DTSTAMP"]).toBe("20261207T083015Z");
      expect(event["UID"]).toMatch(/^[a-z0-9-]+-\d+@gjed\.github\.io$/);
      expect(event["DTSTART"] ?? event["DTSTART;VALUE=DATE"]).toBeDefined();
      expect(event["DTEND"] ?? event["DTEND;VALUE=DATE"]).toBeDefined();
    }
  });

  it("folds no line past 75 octets, and a folded text reads back whole", () => {
    const encoder = new TextEncoder();
    for (const line of text.split("\r\n")) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    expect(text.split("\r\n").some((line) => line.startsWith(" "))).toBe(true);
    const description = read(text).events[0]?.["DESCRIPTION"] as string;
    expect(unescape(description)).toContain("- Sirena, glissando\n- Arpeggio maggiore\nhttps://");
  });

  it("escapes the backslash, semicolon, comma and newline of a text", () => {
    expect(escapeText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
    const { events } = read(text);
    expect(events.find((event) => (event["UID"] as string).startsWith("p1k2j3h4g5f"))?.["SUMMARY"]).toBe("Riscaldamento\\, ogni giorno\\; senza \\\\ fretta");
    expect(events[0]?.["DESCRIPTION"]).toContain("\\n- Sirena\\, glissando");
  });
});

describe("fold", () => {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const encoder = new TextEncoder();

  it("leaves a short line alone", () => {
    expect(fold("SUMMARY:short")).toEqual(["SUMMARY:short"]);
    expect(fold("x".repeat(75))).toEqual(["x".repeat(75)]);
  });

  it("splits a long line at 75 octets, the continuations led by a space", () => {
    const parts = fold(`X:${"a".repeat(200)}`);
    expect(parts.map((part) => part.length)).toEqual([75, 75, 54]);
    expect(parts.slice(1).every((part) => part.startsWith(" "))).toBe(true);
    expect(parts.map((part, index) => (index === 0 ? part : part.slice(1))).join("")).toBe(`X:${"a".repeat(200)}`);
  });

  it("never splits a UTF-8 character: two-, three- and four-octet ones", () => {
    for (const character of ["è", "€", "𝄞"]) {
      const line = `DESCRIPTION:${character.repeat(60)}`;
      const parts = fold(line);
      expect(parts.length).toBeGreaterThan(1);
      for (const part of parts) {
        expect(encoder.encode(part).length).toBeLessThanOrEqual(75);
        expect(() => decoder.decode(encoder.encode(part))).not.toThrow();
      }
      expect(parts.map((part, index) => (index === 0 ? part : part.slice(1))).join("")).toBe(line);
    }
  });
});

describe("nothing to export", () => {
  it("returns no file for no instance", () => {
    expect(icsOf(calendarOf([], [], local(12, 7)), options(local(12, 7)))).toBeUndefined();
  });

  it("returns no file for an instance with no coming session: no practice day", () => {
    expect(exportAt(local(12, 7), [{ ...timed, days: [] }]).text).toBeUndefined();
  });
});
