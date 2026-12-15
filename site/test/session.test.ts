import { defaultSettings, expand, parse } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { beatsAfter, beatsToSeconds, clock, endSessionHref, ladderRows, nextStart, runBeats, runSeconds, secondsLeft, sessionSegments } from "../assets/js/session";

const items = [
  { id: "a", title: "A", seconds: 60 },
  { id: "b", title: "B", seconds: 120 },
  { id: "c", title: "C", seconds: 30 },
];

describe("sessionSegments", () => {
  it("fills the items before the current one, part of it, and none after", () => {
    expect(sessionSegments(items, 1, 0.25).map(({ state, fill }) => [state, fill])).toEqual([
      ["done", 1],
      ["current", 0.25],
      ["todo", 0],
    ]);
  });

  it("sizes a segment by its seconds and keeps an empty item visible", () => {
    expect(sessionSegments([...items, { id: "d", title: "D", seconds: 0 }], 0, 0).map((s) => s.flex)).toEqual([60, 120, 30, 1]);
  });

  it("clamps the fraction", () => {
    expect(sessionSegments(items, 0, 2)[0]?.fill).toBe(1);
    expect(sessionSegments(items, 0, -1)[0]?.fill).toBe(0);
    expect(sessionSegments(items, 0, Number.NaN)[0]?.fill).toBe(0);
  });

  it("is one segment for one exercise", () => {
    expect(sessionSegments([items[0]!], 0, 0.5)).toHaveLength(1);
  });
});

describe("secondsLeft", () => {
  it("is the rest of the current item and the items after it", () => {
    expect(secondsLeft(items, 1, 0.5)).toBe(60 + 30);
    expect(secondsLeft(items, 0, 0)).toBe(210);
    expect(secondsLeft(items, 2, 1)).toBe(0);
  });
});

describe("clock", () => {
  it("writes minutes and seconds, rounding up", () => {
    expect(clock(460)).toBe("7:40");
    expect(clock(59.2)).toBe("1:00");
    expect(clock(5)).toBe("0:05");
    expect(clock(-3)).toBe("0:00");
  });
});

describe("runBeats", () => {
  const settings = (countIn: boolean) => {
    const parsed = parse("{title: T}\n{focus: range}\n{defaults: start=C3 end=E3 tempo=120}\n1 2 3 | 1:2\n");
    if (!parsed.ok) throw new Error("bad exercise");
    return expand(parsed.exercise, { ...defaultSettings(parsed.exercise), countIn: countIn ? 1 : 0, step: 2 });
  };

  it("runs to the end of the last event", () => {
    const events = settings(false);
    expect(runBeats(events)).toBe(Math.max(...events.map((e) => e.time + e.duration)));
  });

  it("counts the count-in", () => {
    expect(runBeats(settings(true))).toBeGreaterThan(runBeats(settings(false)));
  });

  it("is nothing for no events", () => {
    expect(runBeats([])).toBe(0);
  });

  it("turns beats into seconds at the tempo", () => {
    expect(beatsToSeconds(120, 120)).toBe(60);
    expect(beatsToSeconds(10, 0)).toBe(0);
  });
});

describe("runSeconds", () => {
  const cued = parse("{title: T}\n{defaults: start=C3 end=G3 tempo=100}\n{cue: [I:2]}\n1 2 3\n");
  if (!cued.ok) throw new Error("bad exercise");
  const at = (tempo: number) => expand(cued.exercise, { ...defaultSettings(cued.exercise), tempo, countIn: 1 });

  it("is the run at the tempo it was expanded at, cues and pauses included", () => {
    for (const tempo of [60, 100, 200]) expect(runSeconds(at(tempo), tempo, tempo)).toBeCloseTo(beatsToSeconds(runBeats(at(tempo)), tempo), 9);
  });

  it("follows a changed tempo with everything but the cue and the pause, which keep their seconds", () => {
    // 7 repetitions of 3 pattern beats; each has a 1.8 s cue and pause. Four count-in beats.
    for (const [expanded, tempo] of [[100, 200], [100, 50], [60, 200]] as const) {
      expect(runSeconds(at(expanded), expanded, tempo)).toBeCloseTo((4 * 60) / tempo + 7 * (1.8 + (3 * 60) / tempo), 9);
    }
  });

  it("is what expand gives at the new tempo, as a run expanded there", () => {
    for (const tempo of [60, 100, 200]) expect(runSeconds(at(100), 100, tempo)).toBeCloseTo(runSeconds(at(tempo), tempo, tempo), 9);
  });
});

describe("beatsAfter", () => {
  it("counts on from the last event at the tempo", () => {
    expect(beatsAfter(4, 1000, 120, 100)).toBe(6);
    expect(beatsAfter(4, 500, 60, 100)).toBe(4.5);
  });

  it("holds at the cap, the next event's start", () => {
    expect(beatsAfter(4, 5000, 120, 6)).toBe(6);
  });

  it("never goes back", () => {
    expect(beatsAfter(4, -50, 120, 100)).toBe(4);
    expect(beatsAfter(4, 1000, 120, 2)).toBe(4);
  });
});

describe("nextStart", () => {
  const events = [
    { kind: "note", time: 0, duration: 1 },
    { kind: "note", time: 1, duration: 2 },
    { kind: "note", time: 5, duration: 1 },
  ] as never[];

  it("is the first start after the beat, or the end of the run", () => {
    expect(nextStart(events, 0, 6)).toBe(1);
    expect(nextStart(events, 1, 6)).toBe(5);
    expect(nextStart(events, 5, 6)).toBe(6);
  });
});

describe("ladderRows", () => {
  const roots = [50, 51, 52, 53, 54, 55];

  it("lists two steps above the current note to two below, highest first", () => {
    expect(ladderRows(roots, 2, 1).map((row) => row.root)).toEqual([54, 53, 52, 51, 50]);
  });

  it("leaves a note the run does not sing empty, so the current one keeps its row", () => {
    expect(ladderRows(roots, 0, 1).map((row) => row.root)).toEqual([52, 51, 50, undefined, undefined]);
    expect(ladderRows(roots, 5, 1).map((row) => row.root)).toEqual([undefined, undefined, 55, 54, 53]);
  });

  it("steps by the Step setting", () => {
    expect(ladderRows([50, 52, 54, 56, 58], 2, 2).map((row) => row.root)).toEqual([58, 56, 54, 52, 50]);
  });

  it("is highest first for a run that goes down", () => {
    expect(ladderRows([55, 54, 53, 52], 1, 1).map((row) => row.root)).toEqual([undefined, 55, 54, 53, 52]);
  });

  it("has nothing when the run has no roots", () => {
    expect(ladderRows([], 0, 1).every((row) => row.root === undefined)).toBe(true);
  });

  it("marks the notes still to be sung as upcoming: above the current one in a run that goes up", () => {
    expect(ladderRows(roots, 2, 1).map((row) => row.upcoming)).toEqual([true, true, false, false, false]);
    expect(ladderRows(roots, 5, 1).map((row) => row.upcoming)).toEqual([false, false, false, false, false]);
  });

  it("marks them below the current one in a run that goes down", () => {
    expect(ladderRows([55, 54, 53, 52], 1, 1).map((row) => row.upcoming)).toEqual([false, false, false, true, true]);
  });

  it("marks only the side the next root lies on in a run that goes up and back down", () => {
    const upDown = [50, 51, 52, 51, 50];
    expect(ladderRows(upDown, 1, 1).map((row) => [row.root, row.upcoming])).toEqual([[undefined, false], [52, true], [51, false], [50, false], [undefined, false]]);
    expect(ladderRows(upDown, 2, 1).map((row) => [row.root, row.upcoming])).toEqual([[undefined, false], [undefined, false], [52, false], [51, true], [50, true]]);
    expect(ladderRows(upDown, 4, 1).map((row) => row.upcoming)).toEqual([false, false, false, false, false]);
  });

  it("never marks an empty row", () => {
    expect(ladderRows(roots, 4, 1).map((row) => [row.root, row.upcoming])).toEqual([[undefined, false], [55, true], [54, false], [53, false], [52, false]]);
  });
});

describe("endSessionHref", () => {
  const origin = "https://example.org";
  const library = "/singing-practice/en/";

  it("is the plain library without a referrer", () => {
    expect(endSessionHref(library, "", null, origin)).toBe(library);
    expect(endSessionHref(library, "", "/singing-practice/en/#focus=range", origin)).toBe(library);
  });

  it("is the plain library when the visitor came from somewhere else", () => {
    expect(endSessionHref(library, "https://example.org/singing-practice/en/editor/", "/singing-practice/en/#focus=range", origin)).toBe(library);
    expect(endSessionHref(library, "https://elsewhere.org/singing-practice/en/", "/singing-practice/en/#focus=range", origin)).toBe(library);
  });

  it("keeps the query of the library the visitor came from", () => {
    expect(endSessionHref(library, "https://example.org/singing-practice/en/?tab=favourites", null, origin)).toBe(`${library}?tab=favourites`);
  });

  it("brings back the filters the library last wrote for that same address", () => {
    expect(endSessionHref(library, "https://example.org/singing-practice/en/?tab=favourites", "/singing-practice/en/?tab=favourites#focus=range&level=beginner", origin)).toBe(
      `${library}?tab=favourites#focus=range&level=beginner`,
    );
    expect(endSessionHref(library, "https://example.org/singing-practice/en/", "/singing-practice/en/#focus=range", origin)).toBe(`${library}#focus=range`);
  });

  it("leaves out a remembered hash that belongs to another address", () => {
    expect(endSessionHref(library, "https://example.org/singing-practice/en/", "/singing-practice/en/?tab=mine#focus=range", origin)).toBe(library);
    expect(endSessionHref(library, "https://example.org/singing-practice/en/", "/singing-practice/it/#focus=range", origin)).toBe(library);
  });

  it("ignores text that is not an address", () => {
    expect(endSessionHref(library, "not a url", "http://[", origin)).toBe(library);
  });

  describe("from Today", () => {
    const home = "/singing-practice/en/";
    const libraryPage = "/singing-practice/en/library/";
    const plan = "/singing-practice/en/plan/";

    it("returns to Today when the visitor came from it", () => {
      expect(endSessionHref(libraryPage, "https://example.org/singing-practice/en/", null, origin, home)).toBe(home);
      expect(endSessionHref(plan, "https://example.org/singing-practice/en/", null, origin, home)).toBe(home);
    });

    it("returns to Today at the root of the default language", () => {
      expect(endSessionHref("/singing-practice/library/", "https://example.org/singing-practice/", null, origin, "/singing-practice/")).toBe("/singing-practice/");
    });

    it("still returns to the library, with its tab and filters, when the visitor came from it", () => {
      expect(endSessionHref(libraryPage, "https://example.org/singing-practice/en/library/?tab=favourites", "/singing-practice/en/library/?tab=favourites#focus=range", origin, home)).toBe(
        `${libraryPage}?tab=favourites#focus=range`,
      );
    });

    it("returns to the Plan page when the visitor came from it, and to the fallback from anywhere else", () => {
      expect(endSessionHref(plan, "https://example.org/singing-practice/en/plan/", null, origin, home)).toBe(plan);
      expect(endSessionHref(libraryPage, "https://example.org/singing-practice/en/progress/", null, origin, home)).toBe(libraryPage);
      expect(endSessionHref(libraryPage, "", null, origin, home)).toBe(libraryPage);
    });

    it("does not take another site's home page for Today", () => {
      expect(endSessionHref(libraryPage, "https://elsewhere.org/singing-practice/en/", null, origin, home)).toBe(libraryPage);
    });
  });
});
