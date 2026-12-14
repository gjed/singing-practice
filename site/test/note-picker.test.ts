import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatNote, parseNote } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { clampNote, noteState, stepNote, stepOf, tipOpen } from "../assets/js/note-picker";
import { NOTE_MAX, NOTE_MIN, parseNoteText } from "../assets/js/range";

describe("parseNoteText", () => {
  it("reads the notes a singer types, fixing the case and the blanks", () => {
    expect(parseNoteText("C3")).toBe(48);
    expect(parseNoteText("Bb2")).toBe(46);
    expect(parseNoteText("bb2")).toBe(46);
    expect(parseNoteText(" F#4 ")).toBe(66);
    expect(parseNoteText("c-1")).toBe(0);
  });

  it("gives nothing for text that is no note", () => {
    for (const text of ["", "H2", "C", "middle C", "C10", "C-2", "A#9"]) expect(parseNoteText(text)).toBeUndefined();
  });
});

describe("the note bounds", () => {
  it("are the first and last notes parseNote accepts", () => {
    expect(parseNote(formatNote(NOTE_MIN))).toBe(NOTE_MIN);
    expect(parseNote(formatNote(NOTE_MAX))).toBe(NOTE_MAX);
    expect(parseNote(formatNote(NOTE_MIN - 1))).toBeUndefined();
    expect(parseNote(formatNote(NOTE_MAX + 1))).toBeUndefined();
  });

  it("clamp any note into them", () => {
    expect(clampNote(-5)).toBe(NOTE_MIN);
    expect(clampNote(200)).toBe(NOTE_MAX);
    expect(clampNote(60)).toBe(60);
  });
});

describe("stepOf", () => {
  it("is a semitone for the up and down arrows and an octave for the page keys", () => {
    expect([stepOf("ArrowUp"), stepOf("ArrowDown"), stepOf("PageUp"), stepOf("PageDown")]).toEqual([1, -1, 12, -12]);
  });

  it("leaves every other key alone, so a text field keeps the left and right arrows for its caret", () => {
    for (const key of ["ArrowLeft", "ArrowRight", "Home", "End", "Enter", "a"]) expect(stepOf(key)).toBeUndefined();
  });
});

describe("stepNote", () => {
  it("moves one semitone from what is typed, crossing the octave and the sharps", () => {
    expect(stepNote("C3", 1)).toBe(49);
    expect(stepNote("B2", 1)).toBe(48);
    expect(stepNote("C3", -1)).toBe(47);
    expect(formatNote(stepNote("A#2", 1))).toBe("B2");
  });

  it("steps from a name as typed: lower case, Bb, blanks", () => {
    expect(stepNote(" bb2 ", 1)).toBe(47);
  });

  it("moves an octave by twelve", () => {
    expect(stepNote("C3", 12)).toBe(60);
    expect(stepNote("C3", -12)).toBe(36);
  });

  it("stops at the bounds", () => {
    expect(stepNote(formatNote(NOTE_MAX), 1)).toBe(NOTE_MAX);
    expect(stepNote(formatNote(NOTE_MIN), -1)).toBe(NOTE_MIN);
    expect(stepNote(formatNote(NOTE_MAX - 3), 12)).toBe(NOTE_MAX);
    expect(stepNote(formatNote(NOTE_MIN + 3), -12)).toBe(NOTE_MIN);
  });

  it("starts from middle C when the field holds no note", () => {
    expect(stepNote("", 1)).toBe(61);
    expect(stepNote("nope", -1)).toBe(59);
  });

  it("walks every semitone from the lowest note to the highest and back", () => {
    let midi = NOTE_MIN;
    for (let i = 0; i < NOTE_MAX; i++) midi = stepNote(formatNote(midi), 1);
    expect(midi).toBe(NOTE_MAX);
    for (let i = 0; i < NOTE_MAX; i++) midi = stepNote(formatNote(midi), -1);
    expect(midi).toBe(NOTE_MIN);
  });
});

describe("noteState", () => {
  it("names a typed note in the stored form, for aria-valuenow and aria-valuetext", () => {
    expect(noteState("bb2")).toEqual({ empty: false, invalid: false, midi: 46, name: "A#2" });
    expect(noteState("C3")).toEqual({ empty: false, invalid: false, midi: 48, name: "C3" });
  });

  it("tells an empty field from text that is no note", () => {
    expect(noteState("  ")).toEqual({ empty: true });
    expect(noteState(" H2 ")).toEqual({ empty: false, invalid: true, text: "H2" });
  });
});

describe("the tooltip of the keyboard instructions", () => {
  const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
  const read = (path: string): string => readFileSync(join(site, path), "utf8");

  it("opens for the focus or the pointer, and Escape closes it until the picker is left", () => {
    expect(tipOpen({ focused: false, hovered: false, dismissed: false })).toBe(false);
    expect(tipOpen({ focused: true, hovered: false, dismissed: false })).toBe(true);
    expect(tipOpen({ focused: false, hovered: true, dismissed: false })).toBe(true);
    expect(tipOpen({ focused: true, hovered: true, dismissed: true })).toBe(false);
  });

  it("is written once in the picker, and every note input is described by it", () => {
    const partial = read("layouts/_partials/note-picker.html");
    expect(partial).toContain('aria-describedby="{{ .id }}-keys"');
    expect(partial).toMatch(/<span class="note-tip" id="\{\{ \.id \}\}-keys" role="tooltip" hidden>\{\{ i18n "noteHint" \}\}<\/span>/);
    for (const page of ["layouts/page.html", "layouts/my-range.html", "layouts/_partials/editor-settings.html"]) {
      const html = read(page);
      expect(html, page).toContain('partial "note-picker.html"');
      expect(html, page).not.toContain("noteHint");
      expect(html, page).not.toContain('"hint" "');
    }
  });
});
