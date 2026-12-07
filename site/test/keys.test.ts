import { parse, resolveSettings } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { isNext, isPrevious, isRestart, keyBelongsTo, nudge, shortcutAllowed } from "../assets/js/keys";

const run = { tempo: 100, start: 48, end: 60 };

describe("nudge", () => {
  it("moves the tempo by 5 and stops at the limits", () => {
    expect(nudge("ArrowUp", run)).toEqual({ tempo: "105" });
    expect(nudge("ArrowDown", run)).toEqual({ tempo: "95" });
    expect(nudge("ArrowUp", { ...run, tempo: 298 })).toEqual({ tempo: "300" });
    expect(nudge("ArrowDown", { ...run, tempo: 22 })).toEqual({ tempo: "20" });
  });

  it("moves start and end together by a semitone", () => {
    expect(nudge("ArrowRight", run)).toEqual({ start: "C#3", end: "C#4" });
    expect(nudge("ArrowLeft", run)).toEqual({ start: "B2", end: "B3" });
  });

  it("gives values the engine takes, and leaves other keys alone", () => {
    const e = parse("{title: T}\n1 3 5\n");
    if (!e.ok) throw new Error("parse");
    const settings = resolveSettings(e.exercise);
    const patch = nudge("ArrowRight", settings);
    expect(resolveSettings(e.exercise, { panel: patch })).toMatchObject({ start: settings.start + 1, end: settings.end + 1 });
    expect(nudge("a", run)).toBeUndefined();
    expect(nudge(" ", run)).toBeUndefined();
  });
});

describe("isNext and isPrevious", () => {
  it("are N and P in either case, and clash with no other shortcut", () => {
    expect([isNext("n"), isNext("N"), isPrevious("p"), isPrevious("P")]).toEqual([true, true, true, true]);
    expect([isNext("p"), isPrevious("n"), isNext(" "), isPrevious("r"), isNext("ArrowRight")]).toEqual([false, false, false, false, false]);
    for (const key of ["n", "N", "p", "P"]) {
      expect(isRestart(key)).toBe(false);
      expect(nudge(key, run)).toBeUndefined();
    }
  });

  it("are left to a form field, so typing a note name keeps its letters", () => {
    expect(keyBelongsTo({ tagName: "INPUT" }, "n")).toBe(true);
    expect(keyBelongsTo({ tagName: "BUTTON" }, "n")).toBe(false);
  });
});

describe("isRestart", () => {
  it("is R in either case, and no other key", () => {
    expect(isRestart("r")).toBe(true);
    expect(isRestart("R")).toBe(true);
    expect(isRestart(" ")).toBe(false);
    expect(isRestart("Enter")).toBe(false);
  });

  it("is left to a form field that reads the key, and taken on a button", () => {
    expect(keyBelongsTo({ tagName: "INPUT" }, "r")).toBe(true);
    expect(keyBelongsTo({ tagName: "BUTTON" }, "r")).toBe(false);
  });
});

describe("keyBelongsTo", () => {
  it("leaves every key to form fields", () => {
    for (const tagName of ["INPUT", "select", "TEXTAREA"]) {
      expect(keyBelongsTo({ tagName }, " ")).toBe(true);
      expect(keyBelongsTo({ tagName }, "ArrowUp")).toBe(true);
    }
    expect(keyBelongsTo({ tagName: "DIV", isContentEditable: true }, "ArrowLeft")).toBe(true);
  });

  it("leaves only Space to a button, a link or a summary", () => {
    for (const tagName of ["BUTTON", "A", "SUMMARY"]) {
      expect(keyBelongsTo({ tagName }, " ")).toBe(true);
      expect(keyBelongsTo({ tagName }, "ArrowUp")).toBe(false);
    }
  });

  it("takes the keys for the page anywhere else", () => {
    expect(keyBelongsTo(null, " ")).toBe(false);
    expect(keyBelongsTo({ tagName: "BODY" }, " ")).toBe(false);
  });
});

describe("shortcutAllowed", () => {
  it("lets a plain key through while the focus is inside the player, and none while it is elsewhere", () => {
    for (const key of [" ", "r", "N", "ArrowUp"]) {
      expect(shortcutAllowed({ key }, true)).toBe(true);
      expect(shortcutAllowed({ key }, false)).toBe(false);
    }
  });

  it("leaves a key pressed with Control, Command, Alt or Shift to the browser and the screen reader", () => {
    expect(shortcutAllowed({ key: " ", shiftKey: true }, true)).toBe(false);
    expect(shortcutAllowed({ key: "b", shiftKey: true }, true)).toBe(false);
    expect(shortcutAllowed({ key: "r", ctrlKey: true }, true)).toBe(false);
    expect(shortcutAllowed({ key: "r", metaKey: true }, true)).toBe(false);
    expect(shortcutAllowed({ key: "ArrowLeft", altKey: true }, true)).toBe(false);
  });

  it("ignores the repeat of a held letter or Space, and keeps the repeat of a held arrow", () => {
    expect(shortcutAllowed({ key: " ", repeat: true }, true)).toBe(false);
    expect(shortcutAllowed({ key: "r", repeat: true }, true)).toBe(false);
    expect(shortcutAllowed({ key: "ArrowUp", repeat: true }, true)).toBe(true);
  });
});
