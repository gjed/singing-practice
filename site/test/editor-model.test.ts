import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, print } from "@singing-practice/engine";
import type { Exercise, PatternItem } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import {
  MAX_STEP,
  MIN_STEP,
  chordValue,
  layoutOf,
  neededUnit,
  offsetOf,
  placeNote,
  removeNote,
  reparse,
  resizeNote,
  rowLabel,
  rowRange,
  segmentsOf,
  setAlter,
  setChord,
  setGlide,
  setNoteStep,
  setSyllable,
  spokenRow,
  toggleBar,
  withCue,
  withSegment,
} from "../assets/js/editor-model";
import type { Layout, Segment } from "../assets/js/editor-model";

const exerciseOf = (source: string): Exercise => {
  const result = parse(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
};

const itemsOf = (body: string): PatternItem[] => exerciseOf(`{title: T}\n${body}\n`).pattern;
const textOf = (items: PatternItem[] | undefined): string => {
  if (!items) return "(refused)";
  return print({ ...exerciseOf("{title: T}\n1\n"), pattern: items }).split("\n\n")[1]?.trim() ?? "";
};

/** What the grid draws, without positions in the source: what must survive a trip through text. */
function summary(layout: Layout) {
  return {
    notes: layout.notes.map((n) => [n.at, n.length, n.step, n.toStep, n.item.pitch.alter, n.item.syllable]),
    rests: layout.rests.map((r) => [r.at, r.length]),
    chords: layout.chords.map((c) => [c.at, c.item.kind === "chord" ? chordValue(c.item) : "off"]),
    bars: layout.bars.map((b) => b.at),
    stacked: layout.stacked,
  };
}

const gridOf = (exercise: Exercise) =>
  segmentsOf(exercise).map((segment) =>
    segment.kind === "grid" ? summary(layoutOf(segment.items)) : { locked: print({ ...exercise, pattern: [segment.item] }).split("\n\n")[1] },
  );

describe("segmentsOf", () => {
  it("is one grid for a pattern without conditionals", () => {
    const segments = segmentsOf(exerciseOf("{title: T}\n1 3 5\n"));
    expect(segments.map((s) => s.kind)).toEqual(["grid"]);
  });

  it("locks an {if} block and keeps a grid on each side", () => {
    const source = "{title: T}\n{param: speed = 1..3}\n[I] 1 2 {if speed=3} 3 4 {else} 5 {end} 6 7\n";
    const segments = segmentsOf(exerciseOf(source));
    expect(segments.map((s) => s.kind)).toEqual(["grid", "locked", "grid"]);
    const locked = segments[1] as Extract<Segment, { kind: "locked" }>;
    expect(locked.index).toBe(3);
  });
});

describe("layoutOf", () => {
  it("places notes, rests, chords and bars in quarter beats", () => {
    const layout = layoutOf(itemsOf("[I] 1:1/2 8:1/2 5 | [V7] 3:2 r:2"));
    expect(summary(layout)).toEqual({
      notes: [
        [0, 2, 0, undefined, 0, undefined],
        [2, 2, 7, undefined, 0, undefined],
        [4, 4, 4, undefined, 0, undefined],
        [8, 8, 2, undefined, 0, undefined],
      ],
      rests: [[16, 8]],
      chords: [
        [0, "I"],
        [8, "V7"],
      ],
      bars: [8],
      stacked: false,
    });
    expect(layout.length).toBe(24);
    expect(neededUnit(layout)).toBe(2);
  });

  it("reads rows from the octave marks and the glide", () => {
    const layout = layoutOf(itemsOf("5, 1' 1~b3' 10"));
    expect(layout.notes.map((n) => [n.step, n.toStep])).toEqual([[-3, undefined], [7, undefined], [0, 9], [9, undefined]]);
    expect([layout.low, layout.high]).toEqual([-3, 9]);
  });

  it("says when two chords start together", () => {
    expect(layoutOf(itemsOf("[I] [V] 1")).stacked).toBe(true);
    expect(layoutOf(itemsOf("[I] 1 [V] 2")).stacked).toBe(false);
  });
});

describe("changes to the pattern", () => {
  it("places a note in a rest and cuts the rest around it", () => {
    expect(textOf(placeNote(itemsOf("1 r:4 3"), 8, 4, 4))).toBe("1 r 5 r:2 3");
    expect(textOf(placeNote(itemsOf("1 r:4 3"), 4, 2, 8))).toBe("1 3:2 r:2 3");
  });

  it("places a note after the end, padding the gap with a rest", () => {
    expect(textOf(placeNote(itemsOf("1 2"), 16, 0, 4))).toBe("1 2 r:2 1");
    expect(textOf(placeNote(itemsOf("1 2"), 8, 6, 2))).toBe("1 2 7:1/2");
  });

  it("does not place a note on top of another", () => {
    expect(placeNote(itemsOf("1 2 3"), 4, 5, 4)).toBeUndefined();
  });

  it("puts a new note after the chords that sit at its time", () => {
    expect(textOf(placeNote(itemsOf("1 [V] r:2"), 4, 4, 4))).toBe("1 [V] 5 r");
  });

  it("moves a note to another row and keeps its accidental", () => {
    expect(textOf(setNoteStep(itemsOf("1 b3 5"), 1, 5))).toBe("1 b6 5");
    expect(textOf(setNoteStep(itemsOf("1 b3 5"), 1, -1))).toBe("1 b7, 5");
  });

  it("sets the accidental, the glide and the syllable", () => {
    expect(textOf(setAlter(itemsOf("1 3"), 1, 1))).toBe("1 #3");
    expect(textOf(setGlide(itemsOf("1:2 3"), 0, 7))).toBe("1~8:2 3");
    expect(textOf(setGlide(itemsOf("1~5/ma:2"), 0, undefined))).toBe("1/ma:2");
    expect(textOf(setSyllable(itemsOf("1 3"), 0, "ma"))).toBe("1/ma 3");
    expect(textOf(setSyllable(itemsOf("1/ma 3"), 0, ""))).toBe("1 3");
  });

  it("removes a note by leaving a rest of its length", () => {
    expect(textOf(removeNote(itemsOf("1 3:2 5"), 1))).toBe("1 r:2 5");
    expect(textOf(removeNote(itemsOf("1 r 3 r"), 2))).toBe("1 r:3");
  });

  it("shortens a note into a rest and lengthens it into the rest after it", () => {
    expect(textOf(resizeNote(itemsOf("1:2 3"), 0, -4))).toBe("1 r 3");
    expect(textOf(resizeNote(itemsOf("1 r:2 3"), 0, 4))).toBe("1:2 r 3");
    expect(textOf(resizeNote(itemsOf("1 r 3"), 0, 4))).toBe("1:2 3");
    expect(textOf(resizeNote(itemsOf("1 2"), 1, 2))).toBe("1 2:3/2");
  });

  it("refuses to lengthen a note into another note, and to shrink it away", () => {
    expect(resizeNote(itemsOf("1 3"), 0, 4)).toBeUndefined();
    expect(resizeNote(itemsOf("1 r:1/2"), 0, 4)).toBeUndefined();
    expect(resizeNote(itemsOf("1"), 0, -4)).toBeUndefined();
  });

  it("puts a bar line between notes, inside a rest, and takes it away again", () => {
    expect(textOf(toggleBar(itemsOf("1 2 3 4"), 8))).toBe("1 2 | 3 4");
    expect(textOf(toggleBar(itemsOf("1 r:4"), 8))).toBe("1 r | r:3");
    expect(textOf(toggleBar(itemsOf("1 2 | 3 4"), 8))).toBe("1 2 3 4");
    expect(textOf(toggleBar(itemsOf("1 r:4 | 3"), 8))).toBe("1 r | r:3 | 3");
    expect(toggleBar(itemsOf("1:2 3"), 4)).toBeUndefined();
    expect(toggleBar(itemsOf("1 3"), 0)).toBeUndefined();
  });

  it("sets, replaces and removes a chord at a time, keeping a hold", () => {
    expect(textOf(setChord(itemsOf("1 2 3"), 4, "V7"))).toBe("1 [V7] 2 3");
    expect(textOf(setChord(itemsOf("[I:2] 1 2"), 0, "ii"))).toBe("[ii:2] 1 2");
    expect(textOf(setChord(itemsOf("1 [V] 2"), 4, undefined))).toBe("1 2");
    expect(textOf(setChord(itemsOf("1 2"), 4, "off"))).toBe("1 [-] 2");
    expect(textOf(setChord(itemsOf("1 r:4"), 8, "IV"))).toBe("1 r [IV] r:3");
    expect(setChord(itemsOf("1:2 2"), 4, "V")).toBeUndefined();
    expect(setChord(itemsOf("1 2"), 8, "V")).toBeUndefined();
  });

  it("sets the cue and takes it away", () => {
    const exercise = exerciseOf("{title: T}\n1\n");
    expect(print(withCue(exercise, "V7", 8))).toContain("{cue: [V7:2]}");
    expect(print(withCue(exercise, "I"))).toContain("{cue: [I]}");
    expect(print(withCue(withCue(exercise, "I"), undefined))).not.toContain("cue");
  });
});

describe("a change the format refuses", () => {
  it("shows up when the exercise is parsed again: a bar that does not fit the meter", () => {
    const exercise = exerciseOf("{title: T}\n{meter: 4}\n1 2 3 4 | 5 6 7 8\n");
    const [segment] = segmentsOf(exercise) as [Extract<Segment, { kind: "grid" }>];
    const longer = placeNote(segment.items, 32, 0, 4);
    expect(longer).toBeDefined();
    const result = reparse(withSegment(exercise, segment, longer as PatternItem[]));
    expect(result.ok).toBe(false);
    expect(result.errors.map((e) => e.code)).toContain("bar-length");
  });
});

// ---------------------------------------------------------------------------------------------------
// Grid -> text -> grid
// ---------------------------------------------------------------------------------------------------

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const vexFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return vexFiles(path);
    return entry.name.endsWith(".vex") ? [path] : [];
  });

describe("grid -> text -> grid", () => {
  const files = [join(root, "exercises"), join(root, "engine/test/expand-fixtures")].flatMap(vexFiles).sort();

  it.each(files.map((file) => [relative(root, file), file] as const))("%s draws the same grid after a trip through text", (_name, file) => {
    const result = parse(readFileSync(file, "utf8"));
    if (!result.ok) return;
    const again = reparse(result.exercise);
    expect(again.ok).toBe(true);
    if (again.ok) expect(gridOf(again.exercise)).toEqual(gridOf(result.exercise));
  });

  it.each(files.map((file) => [relative(root, file), file] as const))("%s keeps an edit made in the grid", (_name, file) => {
    const result = parse(readFileSync(file, "utf8"));
    if (!result.ok) return;
    const exercise = result.exercise;
    const segment = segmentsOf(exercise).find((s): s is Extract<Segment, { kind: "grid" }> => s.kind === "grid");
    if (!segment) return;
    const total = layoutOf(segment.items).length;
    // Add one note after the end of the first grid, the edit a singer makes most often.
    const edited = placeNote(segment.items, total + 4, 2, 4);
    expect(edited).toBeDefined();
    const changed = withSegment(exercise, segment, edited as PatternItem[]);
    const text = print(changed);
    const back = reparse(changed);
    // A {meter} may refuse a bar that no longer adds up: then the editor keeps the old exercise, so there is no grid to compare.
    if (!back.ok) {
      expect(exercise.meter).toBeDefined();
      return;
    }
    expect(gridOf(back.exercise)).toEqual(gridOf(changed));
    expect(print(back.exercise)).toBe(text);
  });
});

describe("offsetOf and rowLabel", () => {
  it("finds the place of an error in the text", () => {
    expect(offsetOf("ab\ncde\nf", 1, 1)).toBe(0);
    expect(offsetOf("ab\ncde\nf", 2, 3)).toBe(5);
    expect(offsetOf("ab\ncde\nf", 3, 2)).toBe(8);
    expect(offsetOf("ab\n", 9, 9)).toBe(3);
  });

  it("names a row like the pattern writes its degree", () => {
    expect([-3, 0, 6, 7, 9, 10, 14].map(rowLabel)).toEqual(["5,", "1", "7", "8", "10", "4'", "1''"]);
  });
});

describe("spokenRow", () => {
  const say = (key: "rowLower" | "rowHigher", values: { degree: number; octave: number }) => `${values.degree} ${key} ${values.octave}`;

  it("gives the rows the label cannot tell apart aloud different names, and leaves the others as they are", () => {
    expect([-3, -1, 0, 6, 10, 14].map((step) => spokenRow(step, say))).toEqual(["5 rowLower 1", "7 rowLower 1", "1", "7", "4 rowHigher 1", "1 rowHigher 2"]);
    const names = Array.from({ length: 20 }, (_, i) => spokenRow(i - 6, say));
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("rowRange", () => {
  it("adds one empty row above and one below what is in use", () => {
    expect(rowRange(layoutOf(itemsOf("1 3 5")))).toEqual({ low: -1, high: 8 });
    expect(rowRange(layoutOf(itemsOf("5, 10")))).toEqual({ low: -4, high: 10 });
  });

  it("stops at the first and last row a note can take", () => {
    expect(rowRange({ low: MIN_STEP, high: MAX_STEP })).toEqual({ low: MIN_STEP, high: MAX_STEP });
  });

  it("lets a note on every degree of the nine-note scale be placed from the grid alone", () => {
    const source = parse(readFileSync(join(root, "exercises/agility/02-nine-note-scale.vex"), "utf8"));
    if (!source.ok) throw new Error("the nine-note scale does not parse");
    const wanted = layoutOf(source.exercise.pattern).notes;
    expect(Math.max(...wanted.map((n) => n.step))).toBe(8);
    // Start from a rest as long as the scale and press one cell for each note, always on a row the grid shows.
    let items = itemsOf(`r:${layoutOf(source.exercise.pattern).length / 4}`);
    for (const note of wanted) {
      const rows = rowRange(layoutOf(items));
      expect(note.step).toBeGreaterThanOrEqual(rows.low);
      expect(note.step).toBeLessThanOrEqual(rows.high);
      const placed = placeNote(items, note.at, note.step, note.length);
      expect(placed).toBeDefined();
      items = placed as PatternItem[];
    }
    expect(layoutOf(items).notes.map((n) => [n.at, n.length, n.step])).toEqual(wanted.map((n) => [n.at, n.length, n.step]));
  });

  it("reaches degree 10 one row at a time", () => {
    let items = itemsOf("1 2 3 4 5 6 7 8");
    for (const degree of [9, 10]) {
      const step = degree - 1;
      expect(step).toBeLessThanOrEqual(rowRange(layoutOf(items)).high);
      items = placeNote(items, (degree - 1) * 4, step, 4) as PatternItem[];
    }
    expect(textOf(items)).toBe("1 2 3 4 5 6 7 8 9 10");
  });
});
