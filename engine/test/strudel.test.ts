import * as core from "@strudel/core";
import { describe, expect, it } from "vitest";
import { defaultSettings, expand } from "../src/index.js";
import type { Event, Settings } from "../src/index.js";
import { buildPattern, createPlayer, toStrudelCode } from "../src/strudel.js";
import type { PlayerRuntime, StrudelCore, StrudelHap } from "../src/strudel.js";
import { exerciseOf, withHeader } from "./parse-helpers.js";
import { MAJOR_ARPEGGIO, SIREN, fakeRuntime, runOf } from "./strudel-helpers.js";

const strudel = core as unknown as StrudelCore;

const micro = (n: number) => Math.round(n * 1e6) / 1e6;

/** A hap as the tests read it: its place in the run in seconds at the tempo, and its value. */
const heard = (hap: StrudelHap, cps: number) => ({
  start: micro(Number(hap.whole!.begin) / cps),
  length: micro((Number(hap.whole!.end) - Number(hap.whole!.begin)) / cps),
  value: hap.value,
  event: hap.context["event"] as number,
  tone: hap.context["tone"] as number,
});

const sounding = (events: Event[], tempo: number) => {
  const { pattern, cps } = buildPattern(strudel, events, { ...runOf(SIREN).settings, tempo });
  return pattern
    .queryArc(0, 1)
    .map((hap) => heard(hap, cps))
    .sort((a, b) => a.start - b.start || a.event - b.event || a.tone - b.tone);
};

const PIANO = { s: "piano", release: 0.25 };
const CLICK = { s: "square", note: 84, attack: 0.001, decay: 0.03, sustain: 0, release: 0.01, gain: 0.8 };

describe("accompaniment sounds", () => {
  /** The accompaniment voices (the piano at half gain) of the first root at 60 bpm, so a beat is a second: start, length and note. */
  const accompanied = (pattern: string, accompaniment: Settings["accompaniment"]) => {
    const exercise = exerciseOf(withHeader(`${pattern}\n`));
    const settings = { ...defaultSettings(exercise), start: 48, end: 59, step: 12, direction: "up" as const, cue: false, countIn: 0, tempo: 60, accompaniment };
    return sounding(expand(exercise, settings), 60)
      .filter((voice) => (voice.value as { gain?: number }).gain === 0.5)
      .map(({ start, length, value }) => ({ start, length, note: (value as { note: number }).note }));
  };

  it("plays each tone of an arpeggiated chord from its own start to the end of the chord", () => {
    expect(accompanied("[I:2] 1:2", "arpeggio")).toEqual([
      { start: 0, length: 2, note: 48 },
      { start: 0.5, length: 1.5, note: 52 },
      { start: 1, length: 1, note: 55 },
    ]);
  });

  it("plays a drone as one low piano note held for the whole pattern, and none of the chords", () => {
    expect(accompanied("[I] 1 r:2 1", "drone")).toEqual([{ start: 0, length: 4, note: 36 }]);
    expect(accompanied("1 r:2 1", "drone")).toEqual([{ start: 0, length: 4, note: 36 }]);
    expect(accompanied("[I] 1 r:2 1", "block").map((voice) => voice.note)).toEqual([48, 52, 55]);
  });
});

describe("event to pattern mapping", () => {
  it("maps warm-up/02-siren at its defaults: clicks, a cue chord and two glides, in seconds", () => {
    // 60 bpm, so a beat is a second. 4 count-in clicks, then the cue chord on C3 for 1.2 s (2 beats of 0.6 s), a silent
    // pause of 0.6 s, then the pattern: the C major chord held for its 12 beats, and the two 4-beat glides C3 to C4
    // and back over it. The 4-beat rest at the end of the pattern is a gap in the glides and sounds nothing.
    const { events, settings } = runOf(SIREN);
    expect(settings.tempo).toBe(60);
    const chord = (note: number) => ({ ...PIANO, note, gain: 0.5 });
    const glide = (note: number, penv: number) => ({
      ...PIANO,
      note,
      penv,
      pattack: 4,
      psustain: 1,
      panchor: 0,
      prelease: 10,
      label: "ng",
    });
    expect(sounding(events, settings.tempo).map(({ start, length, value }) => ({ start, length, value }))).toEqual([
      { start: 0, length: 1, value: CLICK },
      { start: 1, length: 1, value: CLICK },
      { start: 2, length: 1, value: CLICK },
      { start: 3, length: 1, value: CLICK },
      { start: 4, length: 1.2, value: chord(48) },
      { start: 4, length: 1.2, value: chord(52) },
      { start: 4, length: 1.2, value: chord(55) },
      { start: 5.2, length: 0.6, value: {} },
      { start: 5.8, length: 12, value: chord(48) },
      { start: 5.8, length: 12, value: chord(52) },
      { start: 5.8, length: 12, value: chord(55) },
      { start: 5.8, length: 4, value: glide(48, 12) },
      { start: 9.8, length: 4, value: glide(60, -12) },
    ]);
  });

  it("maps range/major-arpeggio at its defaults: notes with syllables, a held chord and rest gaps", () => {
    const { events, settings } = runOf(MAJOR_ARPEGGIO);
    expect(settings).toMatchObject({ start: 48, end: 67, tempo: 100, step: 1, direction: "up-down", countIn: 1 });
    const beat = 60 / settings.tempo;
    const at = (beats: number) => micro(beats * beat);
    const voices = sounding(events, settings.tempo);
    const forEvent = (index: number) => voices.filter((v) => v.event === index);

    // 13 roots up and 12 back make 25 repetitions of 11 beats (a 2-beat cue, a 1-beat pause and 8 beats of pattern at
    // 100 bpm) after 4 clicks, and the last chord ends at 279.
    expect(micro(Math.max(...voices.map((v) => v.start + v.length)))).toBe(at(279));
    expect(voices.filter((v) => v.value["s"] === "square")).toHaveLength(4);

    // Repetition 0 on C3 starts at beat 4: the cue chord, the pause, then the pattern from beat 7.
    const first = events.flatMap((e) => (e.kind !== "click" && e.repetition === 0 ? [e] : []));
    const place = first.map((e) => [e.kind, e.time, e.duration, "midi" in e ? e.midi : undefined] as const);
    expect(place).toEqual([
      ["chord", 4, 2, [48, 52, 55]],
      ["pause", 6, 1, undefined],
      ["chord", 7, 8, [48, 52, 55]],
      ["note", 7, 1, 48],
      ["note", 8, 1, 52],
      ["note", 9, 1, 55],
      ["note", 10, 1, 52],
      ["note", 11, 2, 48],
    ]);
    const note = (index: number) => forEvent(events.indexOf(first[index]!));
    expect(note(3)).toEqual([
      { start: at(7), length: at(1), value: { ...PIANO, note: 48, label: "ah" }, event: events.indexOf(first[3]!), tone: 0 },
    ]);
    expect(note(7)[0]).toMatchObject({ start: at(11), length: at(2), value: { note: 48, label: "ah" } });
    expect(note(2).map((v) => v.value["note"])).toEqual([48, 52, 55]);
    expect(note(2).every((v) => v.length === at(8) && v.value["gain"] === 0.5)).toBe(true);
    // The pause is a voice of its own with no sound in it.
    expect(note(1)).toEqual([{ start: at(6), length: at(1), value: {}, event: events.indexOf(first[1]!), tone: 0 }]);

    // The 2-beat rest at the end of the repetition is a gap in the sung line: the next sung note is the root
    // of repetition 1, after the rest, its 2-beat cue and the pause.
    const sung = voices.filter((v) => ["note", "glide"].includes(events[v.event]!.kind));
    expect(sung[4]).toMatchObject({ start: at(11), length: at(2) });
    expect(sung[5]).toMatchObject({ start: at(18), value: { note: 49 } });
  });

  it("plays a staccato run with shorter notes at the same starts, and leaves chords and glides whole", () => {
    const source = [
      "{title: Detached}",
      "{defaults: start=C3 end=C4 tempo=60}",
      "{param: articulation = legato | staccato}",
      "[I] 1:2 3:1/2 5~8:2",
    ].join("\n");
    // 60 bpm, so a beat is a second: 4 count-in clicks, then the pattern from beat 4. The chord is held to
    // the end of the pattern, 4.5 beats, and the glide from 5 to 8 takes 2.
    const shape = (articulation: string) => {
      const { events, settings } = runOf(source, { params: { articulation } });
      return sounding(events, settings.tempo)
        .filter((v) => v.start >= 4)
        .map(({ start, length, value }) => [start, length, value["note"], value["penv"], value["release"]]);
    };
    expect(shape("legato")).toEqual([
      [4, 4.5, 48, undefined, 0.25],
      [4, 4.5, 52, undefined, 0.25],
      [4, 4.5, 55, undefined, 0.25],
      [4, 2, 48, undefined, 0.25],
      [6, 0.5, 52, undefined, 0.25],
      [6.5, 2, 55, 5, 0.25],
    ]);
    // a staccato note also gets a short release, so its tail does not fill the silence after it
    expect(shape("staccato")).toEqual([
      [4, 4.5, 48, undefined, 0.25],
      [4, 4.5, 52, undefined, 0.25],
      [4, 4.5, 55, undefined, 0.25],
      [4, 1, 48, undefined, 0.08],
      [6, 0.25, 52, undefined, 0.08],
      [6.5, 2, 55, 5, 0.25],
    ]);
    const { events, settings } = runOf(source, { params: { articulation: "staccato" } });
    expect(toStrudelCode(events, settings)).toContain("pure({ s: 'piano', note: 48, release: 0.08 }).compress(4 / 8.5, 5 / 8.5),");
  });

  it("maps every voice back to the event it came from", () => {
    const { events, settings } = runOf(MAJOR_ARPEGGIO);
    const beat = 60 / settings.tempo;
    const voices = sounding(events, settings.tempo);
    expect(voices).toHaveLength(events.reduce((n, e) => n + (e.kind === "chord" ? e.midi.length : 1), 0));
    for (const voice of voices) {
      const event = events[voice.event]!;
      expect(voice.start).toBeCloseTo(event.time * beat, 6);
      expect(voice.length).toBeCloseTo(event.duration * beat, 6);
      if (event.kind === "chord") expect(voice.value["note"]).toBe(event.midi[voice.tone]);
      else expect(voice.tone).toBe(0);
    }
  });

  it("scales every time with the tempo", () => {
    const { events } = runOf(SIREN);
    const slow = sounding(events, 30);
    const fast = sounding(events, 120);
    expect(slow.map((v) => v.start / 4)).toEqual(fast.map((v) => v.start * 1));
    const glide = (voices: typeof slow) => voices.find((v) => v.value["penv"] !== undefined);
    expect(glide(slow)).toMatchObject({ start: 11.6, length: 8, value: { pattack: 8 } });
    expect(glide(fast)).toMatchObject({ start: 2.9, length: 2, value: { pattack: 2 } });
  });

  it("gives each hap its own copy of the value", () => {
    const { events, settings } = runOf(SIREN);
    const { pattern } = buildPattern(strudel, events, settings);
    const [first] = pattern.queryArc(0, 1);
    first!.value["duration"] = 99;
    expect(pattern.queryArc(0, 1)[0]!.value["duration"]).toBeUndefined();
  });

  it("makes an empty pattern from no events and rejects a tempo that is not above 0", () => {
    const { settings } = runOf(SIREN);
    expect(buildPattern(strudel, [], settings).pattern.queryArc(0, 1)).toEqual([]);
    expect(() => buildPattern(strudel, [], { ...settings, tempo: 0 })).toThrow(RangeError);
  });
});

describe("player", () => {
  const playToEnd = async (source: string, overrides: Partial<Settings> = {}) => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(source, overrides);
    const fired: { event: Event; at: number }[] = [];
    let ended: number[] = [];
    player.onEvent((event) => fired.push({ event, at: fake.clock.now }));
    player.onEnd(() => ended.push(fake.clock.now));
    await player.play(events, settings);
    const last = Math.max(...events.map((e) => e.time + e.duration));
    fake.clock.advanceTo(last * (60 / settings.tempo) + 5);
    return { fake, player, events, settings, fired, ended, last };
  };

  it("fires onEvent once per event, in order, at the audio time of the event", async () => {
    const { fake, events, settings, fired } = await playToEnd(MAJOR_ARPEGGIO, { step: 8 });
    const beat = 60 / settings.tempo;
    expect(fired.map((f) => f.event)).toHaveLength(events.length);
    expect(fired.every((f, i) => f.event === events[i])).toBe(true);

    // The run starts a little after play, once the scheduler has looked ahead. Every event then sounds at its
    // own beat after that start, and the callback runs at that moment, not before and not later.
    const start = fired[0]!.at - events[0]!.time * beat;
    expect(start).toBeGreaterThan(0);
    for (const { event, at } of fired) expect(at).toBeCloseTo(start + event.time * beat, 6);

    // The time handed to the output is the time the callback ran at.
    const leads = fake.played.filter((p) => p.hap.context["tone"] === 0);
    // (a pause is not given to the output: nothing sounds in it)
    expect(leads.map((p) => p.time)).toEqual(fired.filter((f) => f.event.kind !== "pause").map((f) => f.at));
  });

  it("hands the output a cue of the same seconds and a pattern after the same pause at 60, 100 and 200 bpm", async () => {
    for (const tempo of [60, 100, 200]) {
      const { fake, events, fired } = await playToEnd(MAJOR_ARPEGGIO, { step: 8, tempo });
      const beat = 60 / tempo;
      // the listeners hear the pause when the cue ends, and the first note when the pause does
      const firedAt = (event: Event) => fired.find((f) => f.event === event)!.at;
      const cueEvent = events.find((e) => e.kind === "chord" && e.cue)!;
      const pauseEvent = events.find((e) => e.kind === "pause")!;
      const noteEvent = events.find((e) => e.kind === "note")!;
      expect(firedAt(pauseEvent) - firedAt(cueEvent), `pause starts at ${tempo}`).toBeCloseTo(1.2, 6);
      expect(firedAt(noteEvent) - firedAt(pauseEvent), `pattern starts at ${tempo}`).toBeCloseTo(0.6, 6);
      for (const repetition of [0, 1]) {
        const indexOf = (match: (e: Event) => boolean) => events.findIndex((e) => e.kind !== "click" && e.repetition === repetition && match(e));
        const heard = (index: number) => fake.played.find((p) => p.hap.context["event"] === index && p.hap.context["tone"] === 0)!;
        const cue = heard(indexOf((e) => e.kind === "chord" && e.cue === true));
        const note = heard(indexOf((e) => e.kind === "note"));
        expect(cue.duration, `cue at ${tempo}`).toBeCloseTo(1.2, 6);
        expect(note.time - (cue.time + cue.duration), `pause at ${tempo}`).toBeCloseTo(0.6, 6);
        // the pattern itself follows the tempo
        expect(note.duration, `note at ${tempo}`).toBeCloseTo(beat, 6);
      }
    }
  });

  it("sends every voice to the output once, ahead of the time it sounds, and never repeats the run", async () => {
    const { fake, events } = await playToEnd(SIREN);
    expect(fake.played).toHaveLength(events.reduce((n, e) => n + (e.kind === "chord" ? e.midi.length : e.kind === "pause" ? 0 : 1), 0));
    // one speed for the whole run: the player never changes it, a tempo change moves the events instead
    expect(new Set(fake.played.map((p) => p.cps)).size).toBe(1);
    // The scheduler looks ahead: each voice is handed over before it sounds, never after.
    expect(fake.played.every((p) => p.calledAt < p.time)).toBe(true);
    const before = fake.played.length;
    fake.clock.advanceTo(fake.clock.now + 600);
    expect(fake.played).toHaveLength(before);
    expect(fake.errors).toEqual([]);
  });

  it("calls onEnd once, when the last sound has finished, and stops the scheduler", async () => {
    const { fake, ended, fired, last, settings } = await playToEnd(SIREN);
    const start = fired[0]!.at;
    expect(ended).toHaveLength(1);
    expect(ended[0]).toBeCloseTo(start + last * (60 / settings.tempo), 6);
    expect(fake.clock.pending()).toBe(0);
    expect(fake.silenced).toBe(0);
  });

  it("fires nothing after stop and schedules nothing new", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(MAJOR_ARPEGGIO);
    const fired: Event[] = [];
    let ended = 0;
    player.onEvent((event) => fired.push(event));
    player.onEnd(() => ended++);
    await player.play(events, settings);

    fake.clock.advanceTo(20);
    const heardSoFar = fired.length;
    expect(heardSoFar).toBeGreaterThan(5);
    expect(heardSoFar).toBeLessThan(events.length);
    player.stop();
    expect(fake.silenced).toBe(1);
    const sent = fake.played.length;

    fake.clock.advanceTo(1000);
    expect(fired).toHaveLength(heardSoFar);
    expect(fake.played).toHaveLength(sent);
    expect(ended).toBe(0);
    expect(fake.clock.pending()).toBe(0);
  });

  it("does not start when stop runs while the sounds are still loading", async () => {
    const fake = fakeRuntime();
    const release = fake.hold();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(SIREN);
    const fired: Event[] = [];
    player.onEvent((event) => fired.push(event));
    const started = player.play(events, settings);
    player.stop();
    release();
    await started;
    fake.clock.advanceTo(100);
    expect(fired).toEqual([]);
    expect(fake.played).toEqual([]);
    expect(fake.clock.pending()).toBe(0);
  });

  it("replaces the run in progress when play is called again", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const arpeggio = runOf(MAJOR_ARPEGGIO);
    const siren = runOf(SIREN);
    const fired: Event[] = [];
    player.onEvent((event) => fired.push(event));
    await player.play(arpeggio.events, arpeggio.settings);
    fake.clock.advanceTo(10);
    const fromFirst = fired.length;
    await player.play(siren.events, siren.settings);
    fake.clock.advanceTo(1000);
    expect(fired.slice(fromFirst)).toEqual(siren.events);
    expect(fired.slice(fromFirst).every((e, i) => e === siren.events[i])).toBe(true);
  });

  it("stops calling a listener that unsubscribed, and keeps going when a listener throws", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(SIREN);
    const kept: Event[] = [];
    const dropped: Event[] = [];
    const off = player.onEvent((event) => dropped.push(event));
    player.onEvent(() => {
      throw new Error("listener failed");
    });
    player.onEvent((event) => kept.push(event));
    off();
    await player.play(events, settings);
    fake.clock.advanceTo(100);
    expect(dropped).toEqual([]);
    expect(kept).toHaveLength(events.length);
    expect(fake.errors).toHaveLength(events.length);
  });

  it("ends at once when there is nothing to play", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    let ended = 0;
    player.onEnd(() => ended++);
    await player.play([], runOf(SIREN).settings);
    expect(ended).toBe(1);
    expect(fake.clock.pending()).toBe(0);
  });
});

describe("player: tempo during a run", () => {
  const beatsOf = (events: Event[]) => Math.max(...events.map((e) => e.time + e.duration));

  /**
   * Plays `source` at its tempo until `changeAt` seconds, switches to `tempo`, and plays on to the end. The scheduler
   * ticks ten times a second until the run ends, so the cost of a test is the length of its run: a few repetitions
   * (`overrides`) keep it short, and the clock stops a margin after the slowest the run can end.
   */
  const retimed = async (source: string, changeAt: number, tempo: number, overrides: Partial<Settings> = {}) => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(source, overrides);
    const fired: { event: Event; at: number }[] = [];
    const ended: number[] = [];
    player.onEvent((event) => fired.push({ event, at: fake.clock.now }));
    player.onEnd(() => ended.push(fake.clock.now));
    await player.play(events, settings);
    fake.clock.advanceTo(changeAt);
    player.setTempo(tempo);
    fake.clock.advanceTo(changeAt + beatsOf(events) * (60 / Math.min(settings.tempo, tempo)) + 5);
    return { fake, events, settings, fired, ended };
  };

  type Fired = { event: Event; at: number }[];
  const lastsSeconds = (e: Event) => e.kind === "pause" || (e.kind === "chord" && e.cue === true);

  /**
   * The seconds from beat `from` to beat `to` of a run begun at `was` bpm whose tempo changed to `now` before `from`: the
   * cue and the pause in between keep the seconds they have at `was`, and every other beat follows `now`.
   */
  const secondsOver = (events: Event[], from: number, to: number, was: number, now: number) => {
    const fixed = events
      .filter((e) => lastsSeconds(e) && e.time >= from - 1e-9 && e.time + e.duration <= to + 1e-9)
      .reduce((sum, e) => sum + e.duration, 0);
    return (fixed * 60) / was + ((to - from - fixed) * 60) / now;
  };

  /**
   * Where the run turned from the old tempo to the new one: the last event on the line of the old tempo (`origin` plus
   * its beats at `was`), after which every event is off it. That event is the first the scheduler had not handed over
   * when the tempo changed, and it keeps its start.
   */
  const turnOf = (fired: Fired, was: number) => {
    const origin = fired[0]!.at - (fired[0]!.event.time * 60) / was;
    const off = fired.findIndex((f) => Math.abs(f.at - (origin + (f.event.time * 60) / was)) > 1e-6);
    expect(off, "the tempo never took effect").toBeGreaterThan(0);
    return { origin, anchor: fired[off - 1]! };
  };

  /** Checks every event against the old line up to the turn, and the new one after it. Returns the turn. */
  const followsTempo = (fired: Fired, events: Event[], was: number, now: number, changeAt: number) => {
    const turn = turnOf(fired, was);
    const { anchor } = turn;
    // The turn is the next event the scheduler had not looked at: after the change, within its look-ahead and one gap.
    expect(anchor.at - changeAt).toBeGreaterThan(0);
    expect(anchor.at - changeAt).toBeLessThanOrEqual(0.3 + (2 * 60) / was);
    for (const { event, at } of fired) {
      const expected =
        event.time <= anchor.event.time
          ? turn.origin + (event.time * 60) / was
          : anchor.at + secondsOver(events, anchor.event.time, event.time, was, now);
      expect(at, `${event.kind} at beat ${event.time}`).toBeCloseTo(expected, 6);
    }
    return turn;
  };

  const sounded = (fake: { played: { time: number; duration: number }[] }) =>
    Math.max(...fake.played.map((p) => p.time + p.duration));

  it("speeds up the pattern from the next notes, without restarting the run", async () => {
    const { fake, events, settings, fired, ended } = await retimed(MAJOR_ARPEGGIO, 6, 200, { step: 4 });

    // Every event sounds once and in order: the run went on from where it was.
    expect(fired.map((f) => f.event)).toEqual(events);

    const { anchor } = followsTempo(fired, events, settings.tempo, 200, 6);
    expect(fired.filter((f) => f.event.time > anchor.event.time).length).toBeGreaterThan(30);

    expect(ended).toHaveLength(1);
    expect(ended[0]).toBeCloseTo(sounded(fake), 6);
    expect(ended[0]).toBeCloseTo(anchor.at + secondsOver(events, anchor.event.time, beatsOf(events), settings.tempo, 200), 6);
  });

  it("slows down the pattern from the next notes, and the run still ends with its last note", async () => {
    const { fake, events, settings, fired, ended } = await retimed(MAJOR_ARPEGGIO, 6, 50, { step: 8 });
    const { anchor } = followsTempo(fired, events, settings.tempo, 50, 6);

    expect(ended).toHaveLength(1);
    expect(ended[0]).toBeCloseTo(sounded(fake), 6);
    expect(ended[0]).toBeCloseTo(anchor.at + secondsOver(events, anchor.event.time, beatsOf(events), settings.tempo, 50), 6);
    expect(fake.clock.pending()).toBe(0);
    expect(fake.errors).toEqual([]);
  });

  it("leaves the cues and the pauses after the change at their seconds, whatever the new tempo", async () => {
    for (const tempo of [50, 200, 300]) {
      const { fake, events } = await retimed(MAJOR_ARPEGGIO, 6, tempo, { step: 4 });
      // Repetitions 2 to 6 start well after the change.
      for (let repetition = 2; repetition <= 6; repetition++) {
        const at = (match: (e: Event) => boolean) => events.findIndex((e) => e.kind !== "click" && e.repetition === repetition && match(e));
        const heard = (index: number) => fake.played.find((p) => p.hap.context["event"] === index && p.hap.context["tone"] === 0)!;
        const cue = heard(at((e) => e.kind === "chord" && e.cue === true));
        const note = heard(at((e) => e.kind === "note"));
        expect(cue.duration, `cue ${repetition} at ${tempo}`).toBeCloseTo(1.2, 6);
        expect(note.time - (cue.time + cue.duration), `pause ${repetition} at ${tempo}`).toBeCloseTo(0.6, 6);
        // while the notes follow the tempo
        expect(note.duration, `note ${repetition} at ${tempo}`).toBeCloseTo(60 / tempo, 6);
      }
    }
  });

  it("keeps the pause as it was when the tempo changes during the cue, and times the pattern after it at the new tempo", async () => {
    // At 60 bpm the cue sounds from 4.11 s to 5.31 s and the pause lasts until 5.91 s; at 4.5 s the pause is not handed over yet.
    const { fake, events } = await retimed(SIREN, 4.5, 200);
    const heard = (match: (e: Event) => boolean) => fake.played.filter((p) => match(events[p.hap.context["event"] as number]!));
    const [cue] = heard((e) => e.kind === "chord" && e.cue === true);
    const glides = heard((e) => e.kind === "glide");
    expect(cue!.duration).toBeCloseTo(1.2, 6);
    // the first glide starts 0.6 s after the cue ends, and each lasts its 4 beats at 200 bpm
    expect(glides[0]!.time - (cue!.time + cue!.duration)).toBeCloseTo(0.6, 6);
    expect(glides[0]!.duration).toBeCloseTo(1.2, 6);
    expect(glides[1]!.time - glides[0]!.time).toBeCloseTo(1.2, 6);
  });

  it("fits the run at the slowest tempo a setting has, and plays a tempo below it at that one", async () => {
    for (const tempo of [20, 5]) {
      const { fake, events, fired, ended } = await retimed(SIREN, 0.3, tempo);
      expect(fired.map((f) => f.event), String(tempo)).toEqual(events);
      expect(ended, String(tempo)).toHaveLength(1);
      const glides = fake.played.filter((p) => p.hap.value["penv"] !== undefined);
      expect(glides).toHaveLength(2);
      for (const glide of glides) expect(glide.duration, String(tempo)).toBeCloseTo(12, 6);
      const cue = fake.played.find((p) => p.hap.value["gain"] === 0.5)!;
      expect(cue.duration, String(tempo)).toBeCloseTo(1.2, 6);
    }
  });

  it("ends once however often the tempo changes", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(SIREN);
    const fired: Event[] = [];
    let ended = 0;
    player.onEvent((event) => fired.push(event));
    player.onEnd(() => ended++);
    await player.play(events, settings);
    for (let time = 1; time < 40; time += 0.7) {
      fake.clock.advanceTo(time);
      player.setTempo(30 + ((time * 37) % 200));
    }
    fake.clock.advanceTo(1000);
    expect(fired).toEqual(events);
    expect(ended).toBe(1);
    expect(fake.clock.pending()).toBe(0);
  });

  it("ends after the sounds already scheduled, whatever the new tempo", async () => {
    // At 6.5 s the first glide and the body chord are scheduled at 60 bpm, the second glide is not.
    for (const tempo of [300, 30]) {
      const { fake, events, ended } = await retimed(SIREN, 6.5, tempo);
      expect(ended, String(tempo)).toHaveLength(1);
      expect(ended[0], String(tempo)).toBeCloseTo(sounded(fake), 6);
      const chord = fake.played.find((p) => p.hap.value["gain"] === 0.5 && p.duration > 10)!;
      expect(ended[0]!, String(tempo)).toBeGreaterThanOrEqual(chord.time + chord.duration - 1e-6);
      expect(chord.duration).toBeCloseTo(12, 6);
      expect(events).toHaveLength(9);
    }
  });

  it("still ends when the scheduler drops the haps of a tick it ran late for", async () => {
    const fake = fakeRuntime();
    let lag = 0;
    fake.runtime.now = () => fake.clock.now + lag;
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(SIREN);
    const fired: Event[] = [];
    let ended = 0;
    player.onEvent((event) => fired.push(event));
    player.onEnd(() => ended++);
    await player.play(events, settings);
    fake.clock.advanceTo(2);
    // The clock callback runs 3 s behind, as in a throttled tab: Strudel skips the ticks it is late for.
    lag = 3;
    fake.clock.advanceTo(2.5);
    lag = 0;
    fake.clock.advanceTo(1000);
    expect(fired.length).toBeLessThan(events.length);
    expect(fake.played.length).toBeLessThan(events.reduce((n, e) => n + (e.kind === "chord" ? e.midi.length : e.kind === "pause" ? 0 : 1), 0));
    expect(ended).toBe(1);
    expect(fake.clock.pending()).toBe(0);
  });

  it("does not drop events when the tempo changes after the scheduler skipped a late tick", async () => {
    const { events, settings } = runOf(SIREN);
    const heard = async (lateBy: number, tempo?: number) => {
      const fake = fakeRuntime();
      let lag = 0;
      fake.runtime.now = () => fake.clock.now + lag;
      const player = createPlayer(fake.runtime);
      const fired: number[] = [];
      player.onEvent((event) => fired.push(events.indexOf(event)));
      await player.play(events, settings);
      fake.clock.advanceTo(1);
      // the clock callback runs behind, as in a throttled tab: Strudel skips the ticks it is late for
      lag = lateBy;
      fake.clock.advanceTo(1.5);
      lag = 0;
      fake.clock.advanceTo(1.6);
      if (tempo !== undefined) player.setTempo(tempo);
      fake.clock.advanceTo(1000);
      return fired;
    };
    for (const lateBy of [1, 3]) {
      const without = await heard(lateBy);
      expect(without.length, `late by ${lateBy}`).toBeLessThan(events.length);
      // The events the scheduler skipped stay lost, but none that is ahead of it is lost with them, however the tempo moves.
      for (const tempo of [300, 20]) expect(await heard(lateBy, tempo), `late by ${lateBy}, ${tempo} bpm`).toEqual(without);
    }
  });

  it("keeps the end of the last note when the tempo changes while it sounds", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(SIREN);
    const fired: number[] = [];
    const ended: number[] = [];
    player.onEvent(() => fired.push(fake.clock.now));
    player.onEnd(() => ended.push(fake.clock.now));
    await player.play(events, settings);
    const beat = 60 / settings.tempo;
    const lastStart = Math.max(...events.filter((e) => e.duration > 0).map((e) => e.time));
    fake.clock.advanceTo(0.5);
    const start = fired[0]! - events[0]!.time * beat;

    // The last note was scheduled with the old tempo, so it ends when it was going to.
    fake.clock.advanceTo(start + (lastStart + 1) * beat);
    player.setTempo(300);
    fake.clock.advanceTo(1000);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toBeCloseTo(start + beatsOf(events) * beat, 6);
  });

  it("gives a glide that starts after the change a bend as long as its note", async () => {
    const { fake, settings } = await retimed(SIREN, 6.5, 120);
    const glides = fake.played.filter((p) => p.hap.value["penv"] !== undefined);
    expect(glides).toHaveLength(2);
    for (const { hap, duration } of glides) expect(hap.value["pattack"]).toBeCloseTo(duration, 6);
    // The first glide was handed over before the change, and keeps the length it was scheduled with.
    const [first, second] = glides;
    expect(first!.duration).toBeCloseTo((4 * 60) / settings.tempo, 6);
    expect(first!.hap.value["pattack"]).toBeCloseTo((4 * 60) / settings.tempo, 6);
    expect(second!.duration).toBeCloseTo((4 * 60) / 120, 6);
    expect(second!.hap.value["pattack"]).toBeCloseTo((4 * 60) / 120, 6);
  });

  it("starts at the new tempo when it changes while the sounds are still loading", async () => {
    const fake = fakeRuntime();
    const release = fake.hold();
    const player = createPlayer(fake.runtime);
    const { events, settings } = runOf(SIREN);
    const fired: number[] = [];
    player.onEvent(() => fired.push(fake.clock.now));
    const started = player.play(events, settings);
    player.setTempo(120);
    release();
    await started;
    fake.clock.advanceTo(1000);
    expect(fired).toHaveLength(events.length);
    // The whole run follows the new tempo, but for the cue and the pause: clicks half a second apart, the cue for 1.2 s,
    // the pause for 0.6 s and each glide for its 4 beats at 120 bpm.
    const clicks = fake.played.filter((p) => p.hap.value["s"] === "square");
    expect(clicks.map((p, i) => micro(p.time - clicks[0]!.time - i * 0.5))).toEqual([0, 0, 0, 0]);
    const cue = fake.played.find((p) => p.hap.value["gain"] === 0.5)!;
    const [first, second] = fake.played.filter((p) => p.hap.value["penv"] !== undefined);
    expect(cue.duration).toBeCloseTo(1.2, 6);
    expect(first!.time - (cue.time + cue.duration)).toBeCloseTo(0.6, 6);
    expect(first!.duration).toBeCloseTo(2, 6);
    expect(second!.time - first!.time).toBeCloseTo(2, 6);
  });

  it("does nothing with no run, after stop, and after the end, and rejects a tempo that is not above 0", async () => {
    const fake = fakeRuntime();
    const player = createPlayer(fake.runtime);
    player.setTempo(120);
    const { events, settings } = runOf(SIREN);
    await player.play(events, settings);
    expect(() => player.setTempo(0)).toThrow(RangeError);
    expect(() => player.setTempo(Number.NaN)).toThrow(RangeError);
    player.stop();
    const sent = fake.played.length;
    player.setTempo(120);
    fake.clock.advanceTo(1000);
    expect(fake.played).toHaveLength(sent);
    expect(fake.clock.pending()).toBe(0);
  });
});

describe("security: syllables are data", () => {
  const nasty = [
    'say "hi"',
    "back`tick`",
    "${globalThis.pwned = 1}",
    '");alert(1);//',
    "\\\"); alert(1); //",
    "line\nbreak\u2028sep",
    "</script><img onerror=alert(1)>",
    "bd*8 [a b] <c d>",
  ];
  const noteWith = (syllable: string, index: number): Event => ({
    kind: "note",
    time: index,
    duration: 1,
    midi: 60 + index,
    syllable,
    repetition: 0,
    root: 60,
  });
  const events = nasty.map(noteWith);
  const { settings } = runOf(SIREN);
  const globals = globalThis as unknown as Record<string, unknown>;

  it("reaches Strudel as a string value and is never evaluated", async () => {
    const calls: unknown[] = [];
    globals["alert"] = (...args: unknown[]) => calls.push(args);
    globals["pwned"] = undefined;
    try {
      const fake = fakeRuntime();
      const player = createPlayer(fake.runtime);
      await player.play(events, settings);
      fake.clock.advanceTo(100);

      expect(fake.played.map((p) => p.hap.value["label"])).toEqual(nasty);
      for (const { hap } of fake.played) {
        expect(Object.keys(hap.value).sort()).toEqual(["label", "note", "release", "s"]);
        expect(typeof hap.value["label"]).toBe("string");
      }
      expect(calls).toEqual([]);
      expect(globals["pwned"]).toBeUndefined();
    } finally {
      delete globals["alert"];
      delete globals["pwned"];
    }
  });

  it("only calls the pattern API of Strudel", async () => {
    const used = new Set<string>();
    const watched = new Proxy(core, {
      get(target, name, receiver) {
        used.add(String(name));
        return Reflect.get(target, name, receiver);
      },
    }) as unknown as PlayerRuntime["core"];
    const fake = fakeRuntime(watched);
    const player = createPlayer(fake.runtime);
    await player.play(events, settings);
    fake.clock.advanceTo(100);
    expect([...used].sort()).toEqual(["Cyclist", "pure", "stack"]);
  });

  it("is escaped in the displayed code, which keeps every syllable inside its own string", () => {
    const code = toStrudelCode(events, settings);
    expect(code).not.toMatch(/[`<>&\u2028\u2029]/);
    expect(code).not.toContain("${");
    // Strings are the only place user text can be, and they are single-quoted: the Strudel REPL turns
    // every double-quoted string into mini-notation. Take them out and what is left is the fixed code.
    const literals = [...code.matchAll(/label: ('(?:[^'\\]|\\.)*')/g)].map((m) => JSON.parse(`"${m[1]!.slice(1, -1)}"`) as string);
    expect(literals).toEqual(nasty);
    const fixed = code.split("\n").filter((line) => !line.startsWith("//"));
    const rest = fixed.join("\n").replace(/'(?:[^'\\]|\\.)*'/g, "''");
    expect(rest).not.toMatch(/alert|pwned|script|onerror/);
    expect(rest).not.toContain('"');
    const lines = rest.split("\n").filter((line) => line.startsWith("  pure("));
    expect(lines).toHaveLength(nasty.length);
    for (const line of lines) {
      expect(line).toMatch(/^ {2}pure\(\{ s: '', note: \d+, release: 0\.25, label: '' \}\)\.compress\([\d./ ]+, [\d./ ]+\),$/);
    }
  });

  it("has no path from text to evaluation in the adapter", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (name: string) =>
      readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
    for (const name of ["strudel.ts", "strudel-web.ts"]) {
      expect(read(name), name).not.toMatch(/\beval\s*\(|new\s+Function|\bevaluate\b|transpil|@strudel\/(mini|transpiler)|setStringParser/);
    }
    // The core of the engine never loads Strudel up front: only the browser runtime does, behind import().
    expect(read("strudel.ts")).not.toMatch(/from\s+["']@strudel/);
    expect(read("index.ts")).not.toMatch(/from\s+["']@strudel/);
    expect(read("strudel-web.ts")).not.toMatch(/^import .* from\s+["']@strudel/m);
  });
});

describe("toStrudelCode", () => {
  it("writes the pattern of warm-up/02-siren as readable code", () => {
    const { events, settings } = runOf(SIREN);
    const click = "{ s: 'square', note: 84, attack: 0.001, decay: 0.03, sustain: 0, release: 0.01, gain: 0.8 }";
    const chord = (note: number) => `{ s: 'piano', note: ${note}, release: 0.25, gain: 0.5 }`;
    const glide = (note: number, penv: number) =>
      `{ s: 'piano', note: ${note}, release: 0.25, penv: ${penv}, pattack: 4, psustain: 1, panchor: 0, prelease: 10, label: 'ng' }`;
    const line = (value: string, from: number, to: number) => `  pure(${value}).compress(${from} / 17.8, ${to} / 17.8),`;
    expect(toStrudelCode(events, settings).split("\n")).toEqual([
      "// Display only: the player builds this pattern through Strudel's API and never runs this text.",
      "// One cycle is the whole run, 17.8 beats, so cycles per second is bpm / 60 / beats.",
      "setcps(60 / 60 / 17.8)",
      "stack(",
      ...[0, 1, 2, 3].map((beat) => line(click, beat, beat + 1)),
      ...[48, 52, 55].map((note) => line(chord(note), 4, 5.2)),
      ...[48, 52, 55].map((note) => line(chord(note), 5.8, 17.8)),
      line(glide(48, 12), 5.8, 9.8),
      line(glide(60, -12), 9.8, 13.8),
      ")",
      "",
    ]);
  });

  it("shows silence for no events", () => {
    expect(toStrudelCode([], runOf(SIREN).settings)).toContain("\nsilence\n");
  });
});
