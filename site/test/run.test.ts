import { expand, parse, resolveSettings } from "@singing-practice/engine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@singing-practice/engine";
import { afterPass, createAddressWriter, isCueChord, markHolder, passSettings, pendingChange, statusKey, withLiveTempo } from "../assets/js/run";

const exercise = (() => {
  const result = parse("{title: T}\n{param: scale = major | minor}\n1 3 5\n");
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
})();

const settings = (panel: Record<string, string> = {}) => resolveSettings(exercise, { panel });

describe("isCueChord", () => {
  it("is the cue chord only, not a drone or a chord of the pattern that starts before the first note", () => {
    const result = parse("{title: T}\n{cue: [I]}\n{defaults: start=C3 end=C4 count-in=off accompaniment=drone}\nr:2 1\n");
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const events = expand(result.exercise, { ...resolveSettings(result.exercise), direction: "up", step: 12, end: 59 });
    const chords = events.filter((e) => e.kind === "chord");
    expect(chords.filter(isCueChord)).toHaveLength(1);
    expect(chords.filter((e) => !isCueChord(e))).toHaveLength(1);
    const drone = chords.find((e) => !isCueChord(e));
    expect(drone).toMatchObject({ midi: [36], time: 2 });
  });
});

describe("markHolder", () => {
  const note = (time: number, repetition = 0): Event => ({ kind: "note", time, duration: 0.5, midi: 60, repetition, root: 60 });
  const chord = (time: number, repetition = 0): Event => ({ kind: "chord", time, duration: 2, midi: [60, 64, 67], repetition, root: 60 });

  it("keeps a note that a body chord starts with, whichever fires first", () => {
    const first = note(4);
    expect(markHolder(first, chord(4), false)).toBe(first);
    const body = chord(4);
    const second = note(4);
    expect(markHolder(body, second, false)).toBe(second);
  });

  it("keeps a note or glide that is still sounding when a body chord starts, such as the tones of an arpeggio", () => {
    const held: Event = { kind: "note", time: 4, duration: 2, midi: 60, repetition: 0, root: 60 };
    const tone = (time: number, repetition = 0): Event => ({ kind: "chord", time, duration: 1, midi: [64], repetition, root: 60 });
    expect(markHolder(held, tone(4.5), false)).toBe(held);
    expect(markHolder(held, tone(5.5), false)).toBe(held);
    const after = tone(6);
    expect(markHolder(held, after, false)).toBe(after);
    const other = tone(4.5, 1);
    expect(markHolder(held, other, false)).toBe(other);
  });

  it("keeps a glide that a body chord starts with", () => {
    const glide: Event = { kind: "glide", time: 4, duration: 2, midi: [60, 64], repetition: 0, root: 60 };
    expect(markHolder(glide, chord(4), false)).toBe(glide);
  });

  it("gives the mark to the cue, which has its own box", () => {
    const cue = chord(0);
    expect(markHolder(note(0), cue, true)).toBe(cue);
    const first = note(4);
    expect(markHolder(cue, first, false)).toBe(first);
  });

  it("gives the mark to a later note, and to a body chord that is not together with the note", () => {
    const later = note(5);
    expect(markHolder(note(4), later, false)).toBe(later);
    const apart = chord(6);
    expect(markHolder(note(4), apart, false)).toBe(apart);
    const next = chord(4, 1);
    expect(markHolder(note(4), next, false)).toBe(next);
    const alone = chord(4);
    expect(markHolder(undefined, alone, false)).toBe(alone);
  });
});

describe("pendingChange", () => {
  it("is false with no run, and while the panel says what the run has", () => {
    expect(pendingChange(undefined, settings({ tempo: "120" }))).toBe(false);
    expect(pendingChange(settings(), settings())).toBe(false);
  });

  it("is true once any setting differs from the one the run started with", () => {
    const running = settings();
    const changes: Record<string, string>[] = [{ tempo: "120" }, { start: "C3", end: "D4" }, { step: "+2" }, { direction: "down" }, { cue: "off" }, { "count-in": "off" }, { scale: "minor" }];
    for (const change of changes) {
      expect(pendingChange(running, settings(change)), JSON.stringify(change)).toBe(true);
    }
  });

  it("clears when the change is undone", () => {
    const running = settings();
    expect(pendingChange(running, settings({ tempo: "120" }))).toBe(true);
    expect(pendingChange(running, settings({ tempo: "100" }))).toBe(false);
  });
});

describe("withLiveTempo", () => {
  it("takes the tempo of the panel and leaves the rest of the run as it started", () => {
    const running = settings();
    const live = withLiveTempo(running, settings({ tempo: "120" }));
    expect(live).toEqual({ ...running, tempo: 120 });
    expect(running.tempo).toBe(100);
  });

  it("returns the run itself when the tempo is the same", () => {
    const running = settings();
    expect(withLiveTempo(running, settings({ tempo: "100", direction: "down" }))).toBe(running);
  });

  it("leaves a tempo-only change not pending, and any other change pending", () => {
    const running = settings();
    const pendingAfter = (change: Record<string, string>) => {
      const next = settings(change);
      return pendingChange(withLiveTempo(running, next), next);
    };
    expect(pendingAfter({ tempo: "120" })).toBe(false);
    expect(pendingAfter({ tempo: "60" })).toBe(false);
    const others: Record<string, string>[] = [{ start: "C3", end: "D4" }, { step: "+2" }, { direction: "down" }, { cue: "off" }, { "count-in": "off" }, { scale: "minor" }];
    for (const change of others) {
      expect(pendingAfter(change), JSON.stringify(change)).toBe(true);
      expect(pendingAfter({ ...change, tempo: "120" }), JSON.stringify(change)).toBe(true);
    }
  });

  it("clears the pending change once only the tempo is left to differ, and sets it again when the tempo goes back", () => {
    let running = settings();
    const move = (change: Record<string, string>) => {
      const next = settings(change);
      running = withLiveTempo(running, next);
      return pendingChange(running, next);
    };
    expect(move({ tempo: "120", direction: "down" })).toBe(true);
    expect(running.tempo).toBe(120);
    expect(move({ tempo: "90" })).toBe(false);
    expect(running.tempo).toBe(90);
    expect(move({ tempo: "100", direction: "down" })).toBe(true);
  });
});

describe("statusKey", () => {
  it("shows nothing while idle, the load, then Playing", () => {
    expect(statusKey("idle", false, false)).toBeUndefined();
    expect(statusKey("idle", true, true)).toBeUndefined();
    expect(statusKey("loading", false, false)).toBe("loading");
    expect(statusKey("playing", false, false)).toBe("playing");
  });

  it("says a change is waiting, and that a loop takes it on the next pass", () => {
    expect(statusKey("playing", true, false)).toBe("pendingChange");
    expect(statusKey("playing", true, true)).toBe("pendingChangeLoop");
    expect(statusKey("loading", true, false)).toBe("loading");
  });
});

describe("afterPass", () => {
  it("ends the run when Loop is off, whatever the settings", () => {
    expect(afterPass(false, true)).toBe("end");
    expect(afterPass(false, false)).toBe("end");
  });

  it("starts the next pass when Loop is on and a repetition fits", () => {
    expect(afterPass(true, true)).toBe("again");
  });

  it("stops with a reason when Loop is on but a change left nothing to play", () => {
    expect(afterPass(true, false)).toBe("blocked");
  });
});

describe("passSettings", () => {
  it("keeps the count-in on the first pass and drops it from the passes that follow", () => {
    const base = settings({ "count-in": "2bar" });
    expect(passSettings(base, false)).toBe(base);
    expect(passSettings(base, true)).toEqual({ ...base, countIn: 0 });
    expect(base.countIn).toBe(2);
  });
});

describe("createAddressWriter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes once, with the last value, after the changes stop", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    for (let tempo = 100; tempo < 160; tempo += 5) {
      address.schedule(`tempo=${tempo}`);
      vi.advanceTimersByTime(33);
    }
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("tempo=155");
  });

  it("keeps a held key under the limit: 10 seconds of repeats at 30 a second are a handful of writes at most", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    for (let i = 0; i < 300; i++) {
      address.schedule(`start=${i}`);
      vi.advanceTimersByTime(33);
    }
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenLastCalledWith("start=299");
  });

  it("writes each change that is followed by a pause", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    address.schedule("a=1");
    vi.advanceTimersByTime(300);
    address.schedule("a=2");
    vi.advanceTimersByTime(300);
    expect(write.mock.calls).toEqual([["a=1"], ["a=2"]]);
  });

  it("flush writes a waiting value now, once, and does nothing when none waits", () => {
    const write = vi.fn();
    const address = createAddressWriter(write, 250);
    address.flush();
    expect(write).not.toHaveBeenCalled();
    address.schedule("a=1");
    address.flush();
    expect(write).toHaveBeenCalledWith("a=1");
    vi.advanceTimersByTime(1000);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("survives a write that throws and writes the next change", () => {
    const write = vi.fn().mockImplementationOnce(() => {
      throw new Error("SecurityError");
    });
    const address = createAddressWriter(write, 250);
    address.schedule("a=1");
    vi.advanceTimersByTime(250);
    address.schedule("a=2");
    vi.advanceTimersByTime(250);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith("a=2");
  });
});
