import { describe, expect, it } from "vitest";
import type { Event } from "@singing-practice/engine";
import { ANNOUNCE_MS, KEEP_MS, remember, shouldAnnounce, targetAt, targetOf } from "../assets/js/pitch-target";
import type { Sounding, Target } from "../assets/js/pitch-target";

const SCORE: [number, Target, number][] = [
  [1000, 60, 1000],
  [2000, 62, 1000],
  [3000, 64, 1000],
  [4000, "glide", 1000],
  [5500, 65, 1000],
];

/** What the player has remembered when the clock reads `now` (only the notes that have started), as it works live, and what a voice heard then is compared with. */
const heard = (now: number, latency: number): Target => {
  let history: Sounding[] = [];
  for (const [at, target, length] of SCORE) if (at <= now) history = remember(history, at, target, length);
  return targetAt(history, now, latency);
};

describe("the note a voice is compared with", () => {
  it("is the one sounding now when the device has no latency", () => {
    expect(heard(1500, 0)).toBe(60);
    expect(heard(2500, 0)).toBe(62);
    expect(heard(3999, 0)).toBe(64);
  });

  it("is the note that was sounding one latency earlier, not the one sounding now", () => {
    // 250 ms round trip: a voice heard 200 ms into D4 is still the answer to C4.
    expect(heard(2200, 0.25)).toBe(60);
    expect(heard(2249, 0.25)).toBe(60);
    // And it is D4 once the voice is a full round trip into the note.
    expect(heard(2250, 0.25)).toBe(62);
    expect(heard(2999, 0.25)).toBe(62);
    expect(heard(3250, 0.25)).toBe(64);
  });

  it("follows a larger latency back across several notes", () => {
    expect(heard(3500, 1.6)).toBe(60);
    expect(heard(3500, 0.9)).toBe(62);
  });

  it("is nothing before the first note, even one latency after it started", () => {
    expect(heard(500, 0)).toBeUndefined();
    expect(heard(1100, 0.25)).toBeUndefined();
    expect(heard(1250, 0.25)).toBe(60);
    expect(targetAt([], 1000, 0.1)).toBeUndefined();
  });

  it("is a glide's own word, since a glide has no single note", () => {
    expect(heard(4500, 0)).toBe("glide");
    expect(heard(4500, 0.25)).toBe("glide");
    expect(heard(5200, 0.25)).toBe("glide");
  });

  it("is nothing in a rest, after the note's written length, and again when the next note has started", () => {
    expect(heard(5200, 0)).toBeUndefined();
    expect(heard(5499, 0)).toBeUndefined();
    expect(heard(5500, 0)).toBe(65);
    expect(heard(6500, 0)).toBeUndefined();
    // With a latency the rest is also late.
    expect(heard(5600, 0.25)).toBeUndefined();
    expect(heard(5750, 0.25)).toBe(65);
    expect(heard(6600, 0.25)).toBe(65);
    expect(heard(6750, 0.25)).toBeUndefined();
  });

  it("does not treat a negative latency as a look into the future", () => {
    expect(heard(1500, -5)).toBe(60);
  });

  it("hands over from one note to the next with no gap in between", () => {
    expect(heard(2000, 0)).toBe(62);
    expect(heard(1999.9, 0)).toBe(60);
  });

  it("replaces an end that is still to come when a note starts early, as a live tempo change makes it", () => {
    let history = remember([], 1000, 60, 1000);
    history = remember(history, 1600, 62, 1000);
    expect(targetAt(history, 1700, 0)).toBe(62);
    expect(targetAt(history, 2100, 0)).toBe(62);
    expect(targetAt(history, 2700, 0)).toBeUndefined();
  });

  it("forgets what is older than a device can be late, keeping what was sounding then", () => {
    let history: Sounding[] = [];
    for (let note = 0; note < 40; note++) history = remember(history, note * 1000, 60 + (note % 12), 1000);
    expect(history.length).toBeLessThan(16);
    const now = 39_500;
    expect(targetAt(history, now, 1)).toBe(60 + (38 % 12));
    expect(targetAt(history, now, 0)).toBe(60 + (39 % 12));
    // The oldest kept entry is still the one sounding at the edge.
    expect(targetAt(history, now, KEEP_MS / 1000 - 0.5)).toBeDefined();
  });
});

describe("what an event sets the target to", () => {
  const note: Event = { kind: "note", time: 4, duration: 2, midi: 64, repetition: 0, root: 60 };
  const glide: Event = { kind: "glide", time: 6, duration: 1, midi: [60, 67], repetition: 0, root: 60 };
  const chord: Event = { kind: "chord", time: 4, duration: 2, midi: [60, 64, 67], repetition: 0, root: 60 };
  const click: Event = { kind: "click", time: 0, duration: 1 };

  it("is the note's pitch for its written length at the tempo", () => {
    expect(targetOf(note, 120)).toEqual({ target: 64, lengthMs: 1000 });
    expect(targetOf(note, 60)).toEqual({ target: 64, lengthMs: 2000 });
  });

  it("is a glide for a glide", () => {
    expect(targetOf(glide, 60)).toEqual({ target: "glide", lengthMs: 1000 });
  });

  it("is nothing for a chord or a click, which are not sung and must not replace a note that starts with them", () => {
    expect(targetOf(chord, 100)).toBeUndefined();
    expect(targetOf(click, 100)).toBeUndefined();
  });
});

describe("the live region", () => {
  it("speaks the first state", () => {
    expect(shouldAnnounce(undefined, "sharp", 1000)).toBe(true);
  });

  it("does not repeat a state it said", () => {
    expect(shouldAnnounce({ state: "sharp", at: 1000 }, "sharp", 1000 + ANNOUNCE_MS * 10)).toBe(false);
  });

  it("does not chatter: a new state waits for the gap since the last one", () => {
    const last = { state: "in-tune" as const, at: 1000 };
    expect(shouldAnnounce(last, "flat", 1000 + ANNOUNCE_MS - 1)).toBe(false);
    expect(shouldAnnounce(last, "flat", 1000 + ANNOUNCE_MS)).toBe(true);
  });
});
