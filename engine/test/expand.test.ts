import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultSettings, expand, hasRepetition, resolveSettings } from "../src/index.js";
import type { Event, Settings } from "../src/index.js";
import { exerciseOf, withHeader } from "./parse-helpers.js";

/** Settings that climb, with no count-in and no cue, so a test sees the pattern only unless it asks for more. */
const run = (source: string, overrides: Partial<Settings> = {}): Event[] => {
  const exercise = exerciseOf(source);
  return expand(exercise, { ...defaultSettings(exercise), direction: "up", cue: false, countIn: 0, ...overrides });
};

const body = (pattern: string, extra = "") => withHeader(`${pattern}\n`, extra);

/** The events of the first repetition. */
const firstRepetition = (source: string, overrides: Partial<Settings> = {}): Event[] =>
  run(source, { start: 60, end: 127, ...overrides }).filter((e) => e.kind !== "click" && e.repetition === 0);

const noteNumbers = (events: Event[]) => events.flatMap((e) => (e.kind === "note" ? [e.midi] : []));

const rootsOf = (events: Event[]) => {
  const roots = new Map<number, number>();
  for (const e of events) if (e.kind === "note" && !roots.has(e.repetition)) roots.set(e.repetition, e.midi);
  return [...roots.values()];
};

describe("expand, hand-checked", () => {
  // range/major-arpeggio at C3 to A3, step +1, up, no count-in. A root's highest note is its fifth, 7 semitones
  // up, and it must not pass A3 (57), so the roots are C3 (48), C#3 (49) and D3 (50).
  // At the default 100 bpm a repetition is the 2-beat cue, the 1-beat pause and the 8-beat pattern (1 3 5 3 is 4 beats,
  // 1:2 is 2, r:2 is 2): 11 beats.
  it("plays the major arpeggio at C3 to A3, step +1, up", () => {
    const exercise = exerciseOf(
      [
        "{title: Major arpeggio}",
        "{param: scale = major | minor}",
        "{vowel: ah}",
        "{cue: [I:2]}",
        "[I] 1 3 5 3 | 1:2 r:2",
      ].join("\n"),
    );
    const settings: Settings = { ...defaultSettings(exercise), start: 48, end: 57, step: 1, direction: "up", countIn: 0 };

    const repetition = (r: number, root: number): Event[] => {
      const t = r * 11;
      const triad = [root, root + 4, root + 7];
      const note = (at: number, midi: number, duration = 1): Event => ({
        kind: "note",
        time: t + at,
        duration,
        midi,
        syllable: "ah",
        repetition: r,
        root,
      });
      return [
        { kind: "chord", time: t, duration: 2, midi: triad, repetition: r, root, cue: true },
        { kind: "pause", time: t + 2, duration: 1, repetition: r, root },
        { kind: "chord", time: t + 3, duration: 8, midi: triad, repetition: r, root },
        note(3, root),
        note(4, root + 4),
        note(5, root + 7),
        note(6, root + 4),
        note(7, root, 2),
      ];
    };
    expect(expand(exercise, settings)).toEqual([...repetition(0, 48), ...repetition(1, 49), ...repetition(2, 50)]);
  });
});

describe("expand, roots", () => {
  const pattern = body("1 5");

  it("steps from start to end in every direction, without repeating the turning root", () => {
    const at = (direction: Settings["direction"]) => rootsOf(run(pattern, { start: 48, end: 62, step: 2, direction }));
    // 1 5 tops out 7 semitones above its root, so with end = 62 the roots stop at 54 (56 + 7 passes 62).
    expect(at("up")).toEqual([48, 50, 52, 54]);
    expect(at("down")).toEqual([54, 52, 50, 48]);
    expect(at("up-down")).toEqual([48, 50, 52, 54, 52, 50, 48]);
    expect(at("down-up")).toEqual([54, 52, 50, 48, 50, 52, 54]);
  });

  it("runs up and then down, without repeating the top root, when nothing sets the direction", () => {
    const exercise = exerciseOf(body("1 5"));
    const roots = rootsOf(expand(exercise, { ...defaultSettings(exercise), start: 48, end: 62, step: 2, cue: false, countIn: 0 }));
    expect(roots).toEqual([48, 50, 52, 54, 52, 50, 48]);
  });

  it("runs a single root once in every direction", () => {
    for (const direction of ["up", "down", "up-down", "down-up"] as const) {
      expect(rootsOf(run(pattern, { start: 48, end: 55, direction }))).toEqual([48]);
    }
  });

  it("anchors the grid at start, so down is up reversed", () => {
    expect(rootsOf(run(pattern, { start: 48, end: 62, step: 3, direction: "down" }))).toEqual([54, 51, 48]);
  });

  it("drops a root whose highest sung note would pass end", () => {
    expect(rootsOf(run(body("1 3 5"), { start: 48, end: 57, step: 1 }))).toEqual([48, 49, 50]);
  });

  it("counts both ends of a glide and no accompaniment chord for the highest sung note", () => {
    const glides = run(body("1~8"), { start: 48, end: 61 });
    expect(glides.map((e) => (e.kind === "glide" ? e.midi : null))).toEqual([
      [48, 60],
      [49, 61],
    ]);
    // [V7] reaches 17 semitones above the root, but nobody sings it.
    expect(rootsOf(run(body("[V7] 1"), { start: 48, end: 50 }))).toEqual([48, 49, 50]);
  });

  it("does not drop a root for notes below start, nor run a pattern of rests", () => {
    expect(noteNumbers(run(body("1 5,"), { start: 48, end: 50 }))).toEqual([48, 43, 49, 44, 50, 45]);
    expect(run(body("r:2"), { start: 48, end: 50 })).toEqual([]);
  });

  it("gives nothing when no root fits and when start is above end", () => {
    expect(run(body("1 8"), { start: 48, end: 55 })).toEqual([]);
    expect(run(body("1"), { start: 50, end: 48 })).toEqual([]);
  });

  it("drops roots that would put any pitch, accompaniment included, outside MIDI 0 to 127", () => {
    // 1 5, 8 has a note 5 semitones below the root: the lowest root is 5.
    expect(rootsOf(run(body("1 5, 8"), { start: 0, end: 127 })).slice(0, 2)).toEqual([5, 6]);
    // [V7] has a note 17 semitones above the root: the highest root is 110.
    expect(rootsOf(run(body("[V7] 1"), { start: 105, end: 127 }))).toEqual([105, 106, 107, 108, 109, 110]);
  });

  it("rejects a step below 1 instead of looping forever", () => {
    expect(() => run(pattern, { step: 0 })).toThrow(RangeError);
  });
});

describe("expand, time and count-in", () => {
  const clicks = (source: string, countIn: number) =>
    run(source, { start: 48, end: 48, countIn })
      .filter((e) => e.kind === "click")
      .map((e) => e.time);

  it("emits one click per beat, a bar being the meter or four beats", () => {
    expect(clicks(body("1"), 1)).toEqual([0, 1, 2, 3]);
    expect(clicks(body("1 r r | r r r", "{meter: 3}\n"), 2)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(clicks(body("1"), 0)).toEqual([]);
  });

  it("starts the first repetition after the count-in and the next when the pattern ends, rests included", () => {
    const events = run(body("1 r:3", "{cue: [I:2]}\n"), { start: 48, end: 49, countIn: 1, cue: true });
    expect(events.filter((e) => e.kind !== "click").map((e) => [e.kind, e.time, e.duration])).toEqual([
      ["chord", 4, 2],
      ["pause", 6, 1],
      ["note", 7, 1],
      ["chord", 11, 2],
      ["pause", 13, 1],
      ["note", 14, 1],
    ]);
  });

  it("plays the cue for one beat when it has no duration, and not without the setting or the directive", () => {
    const cue = "{cue: [V]}\n";
    expect(run(body("1", cue), { start: 48, end: 48, cue: true })[0]).toEqual({
      kind: "chord",
      time: 0,
      duration: 1,
      midi: [55, 59, 62],
      repetition: 0,
      root: 48,
      cue: true,
    });
    expect(run(body("1", cue), { start: 48, end: 48 }).map((e) => e.kind)).toEqual(["note"]);
    expect(run(body("1"), { start: 48, end: 48, cue: true }).map((e) => e.kind)).toEqual(["note"]);
  });
});

describe("expand, the cue and the pause", () => {
  const source = body("1 3 5 3 | 1:2 r:2", "{cue: [I:2]}\n");
  const TEMPOS = [60, 100, 200];

  const cueOf = (events: Event[], repetition = 0) =>
    events.find((e): e is Extract<Event, { kind: "chord" }> => e.kind === "chord" && e.cue === true && e.repetition === repetition)!;
  const pauseOf = (events: Event[], repetition = 0) =>
    events.find((e): e is Extract<Event, { kind: "pause" }> => e.kind === "pause" && e.repetition === repetition)!;
  const firstNote = (events: Event[], repetition = 0) =>
    events.find((e) => e.kind === "note" && e.repetition === repetition)!;
  const seconds = (beats: number, tempo: number) => (beats * 60) / tempo;

  it("sounds the cue for 1.2 s and waits 0.6 s before the pattern at any tempo", () => {
    for (const tempo of TEMPOS) {
      const events = run(source, { start: 48, end: 56, countIn: 1, cue: true, tempo });
      for (const repetition of [0, 1]) {
        const cue = cueOf(events, repetition);
        const pause = pauseOf(events, repetition);
        const note = firstNote(events, repetition);
        expect(seconds(cue.duration, tempo), `cue at ${tempo}`).toBeCloseTo(1.2, 9);
        expect(seconds(pause.duration, tempo), `pause at ${tempo}`).toBeCloseTo(0.6, 9);
        expect(pause.time).toBeCloseTo(cue.time + cue.duration, 9);
        expect(note.time).toBeCloseTo(pause.time + pause.duration, 9);
      }
    }
  });

  it("reads the written duration as beats of 0.6 s, and one beat when there is none", () => {
    const cueSeconds = (cue: string, tempo: number) =>
      seconds(cueOf(run(body("1", `{cue: ${cue}}\n`), { start: 48, end: 48, cue: true, tempo })).duration, tempo);
    for (const tempo of TEMPOS) {
      expect(cueSeconds("[I:1]", tempo)).toBeCloseTo(0.6, 9);
      expect(cueSeconds("[I:2]", tempo)).toBeCloseTo(1.2, 9);
      expect(cueSeconds("[i:2]", tempo)).toBeCloseTo(1.2, 9);
      expect(cueSeconds("[V]", tempo)).toBeCloseTo(0.6, 9);
      expect(cueSeconds("[I:1/2]", tempo)).toBeCloseTo(0.3, 9);
    }
  });

  it("leaves the count-in and the pattern as written in beats, so they follow the tempo", () => {
    for (const tempo of TEMPOS) {
      const events = run(source, { start: 48, end: 55, countIn: 1, cue: true, tempo });
      expect(events.filter((e) => e.kind === "click").map((e) => [e.time, e.duration])).toEqual([[0, 1], [1, 1], [2, 1], [3, 1]]);
      const note = firstNote(events);
      const notes = events.filter((e) => e.kind === "note").map((e) => [Math.round((e.time - note.time) * 1e9) / 1e9, e.duration]);
      expect(notes).toEqual([[0, 1], [1, 1], [2, 1], [3, 1], [4, 2]]);
    }
  });

  it("differs from the same run with no cue only by the cue, the pause and the beats they take, at 100 bpm and at any other", () => {
    const settings = { start: 48, end: 57, step: 1, countIn: 1 };
    for (const tempo of TEMPOS) {
      const plain = run(source, { ...settings, cue: false, tempo });
      const withCue = run(source, { ...settings, cue: true, tempo });
      const shift = cueOf(withCue).duration + pauseOf(withCue).duration;
      const rest = withCue.filter((e) => e.kind !== "pause" && !(e.kind === "chord" && e.cue));
      expect(rest.length).toBe(plain.length);
      rest.forEach((event, index) => {
        const was = plain[index]!;
        const moved = was.kind === "click" ? 0 : shift * (was.repetition + 1);
        expect({ ...event, time: 0 }, `${tempo} bpm, event ${index}`).toEqual({ ...was, time: 0 });
        expect(event.time).toBeCloseTo(was.time + moved, 9);
      });
    }
    // At 100 bpm the shift is whole beats: a 2-beat cue and a 1-beat pause.
    const at100 = run(source, { ...settings, cue: true, tempo: 100 });
    expect(firstNote(at100, 0).time).toBe(7);
    expect(firstNote(at100, 1).time).toBe(7 + 8 + 3);
  });

  it("has no pause and the same events with the cue off, or with no cue in the exercise", () => {
    for (const tempo of TEMPOS) {
      const settings = { start: 48, end: 57, countIn: 1, tempo };
      const off = run(source, { ...settings, cue: false });
      expect(off.some((e) => e.kind === "pause" || (e.kind === "chord" && e.cue))).toBe(false);
      const none = body("1 3 5 3 | 1:2 r:2");
      expect(run(none, { ...settings, cue: true })).toEqual(run(none, { ...settings, cue: false }));
    }
  });

  it("needs a tempo above 0 only when a cue plays", () => {
    expect(() => run(source, { start: 48, end: 48, cue: true, tempo: 0 })).toThrow(RangeError);
    expect(() => run(source, { start: 48, end: 48, cue: false, tempo: 0 })).not.toThrow();
  });
});

describe("expand, pitches", () => {
  it("resolves degrees, octaves and accidentals", () => {
    expect(noteNumbers(firstRepetition(body("1 2 3 4 5 6 7 8 9 10")))).toEqual([60, 62, 64, 65, 67, 69, 71, 72, 74, 76]);
    expect(noteNumbers(firstRepetition(body("5, 5' 1'' 3,,,")))).toEqual([55, 79, 84, 28]);
    expect(noteNumbers(firstRepetition(body("b3 #4 b1")))).toEqual([63, 66, 59]);
  });

  it("applies the accidental after the scale, so b3 in minor is below the minor third", () => {
    const scale = "{param: scale = major | minor | harmonic-minor | dorian}\n";
    const at = (name: string) =>
      noteNumbers(firstRepetition(body("1 2 3 4 5 6 7 b3", scale), { params: { scale: name } }));
    expect(at("major")).toEqual([60, 62, 64, 65, 67, 69, 71, 63]);
    expect(at("minor")).toEqual([60, 62, 63, 65, 67, 68, 70, 62]);
    expect(at("harmonic-minor")).toEqual([60, 62, 63, 65, 67, 68, 71, 62]);
    expect(at("dorian")).toEqual([60, 62, 63, 65, 67, 69, 70, 62]);
  });

  it("uses the first listed scale when the settings do not name one", () => {
    const source = body("3", "{param: scale = minor | major}\n");
    expect(noteNumbers(firstRepetition(source, { params: {} }))).toEqual([63]);
  });
});

describe("expand, glides, syllables and rests", () => {
  it("gives a glide both pitches, its syllable and its duration", () => {
    expect(firstRepetition(body("1~5/ng:3"))).toEqual([
      { kind: "glide", time: 0, duration: 3, midi: [60, 67], syllable: "ng", repetition: 0, root: 60 },
    ]);
  });

  it("sings the syllable of a note, else the vowel, else nothing", () => {
    const sung = (events: Event[]) => events.map((e) => (e.kind === "note" ? e.syllable : "-"));
    expect(sung(firstRepetition(body("1/ma 2 3", "{vowel: ah}\n")))).toEqual(["ma", "ah", "ah"]);
    expect(firstRepetition(body("1"))[0]).not.toHaveProperty("syllable");
  });

  it("takes the vowel from the vowel parameter", () => {
    const source = body("1", "{param: vowel = ee | oh}\n");
    expect(firstRepetition(source)[0]).toMatchObject({ syllable: "ee" });
    expect(firstRepetition(source, { params: { vowel: "oh" } })[0]).toMatchObject({ syllable: "oh" });
  });

  describe("the articulation parameter", () => {
    const extra = "{param: articulation = legato | staccato}\n";
    const pattern = "[I] 1:2 3:1/2 4:1/4 5~8:2 r:1/2 1";
    const sounding = (articulation?: string) =>
      firstRepetition(body(pattern, extra), articulation ? { params: { articulation } } : {}).map((e) => [
        e.kind,
        e.time,
        e.duration,
      ]);

    it("leaves the pattern as written for legato, which is also the default", () => {
      expect(sounding("legato")).toEqual(sounding());
      expect(sounding()).toEqual([
        ["chord", 0, 6.25],
        ["note", 0, 2],
        ["note", 2, 0.5],
        ["note", 2.5, 0.25],
        ["glide", 2.75, 2],
        ["note", 5.25, 1],
      ]);
    });

    it("sounds a staccato note for half its duration, at least a quarter beat, and never past its written one", () => {
      expect(sounding("staccato").filter(([kind]) => kind === "note")).toEqual([
        ["note", 0, 1],
        ["note", 2, 0.25],
        ["note", 2.5, 0.25],
        ["note", 5.25, 0.5],
      ]);
      expect(firstRepetition(body("1:1/4 2:1/4", extra), { params: { articulation: "staccato" } }).map((e) => e.duration)).toEqual([
        0.25, 0.25,
      ]);
    });

    it("keeps every start, and does not shorten a glide, a chord or the cue", () => {
      const legato = sounding("legato");
      const staccato = sounding("staccato");
      expect(staccato.map(([, time]) => time)).toEqual(legato.map(([, time]) => time));
      expect(staccato.filter(([kind]) => kind !== "note")).toEqual(legato.filter(([kind]) => kind !== "note"));
      const withCue = body(pattern, `${extra}{cue: [I:2]}\n`);
      const cue = (articulation: string) =>
        run(withCue, { start: 60, end: 127, cue: true, params: { articulation } }).filter((e) => e.kind === "chord" && e.time === 0);
      expect(cue("staccato")).toEqual(cue("legato"));
      expect(cue("staccato")[0]).toMatchObject({ duration: 2 });
    });

    it("marks only the shortened notes as detached", () => {
      const detached = (articulation: string) =>
        firstRepetition(body(pattern, extra), { params: { articulation } }).map((e) => (e.kind === "note" ? e.detached === true : null));
      expect(detached("staccato")).toEqual([null, true, true, true, null, true]);
      expect(detached("legato")).toEqual([null, false, false, false, null, false]);
    });

    it("takes the value from {defaults}", () => {
      const source = body(pattern, `${extra}{defaults: articulation=staccato}\n`);
      expect(firstRepetition(source)[1]).toMatchObject({ kind: "note", duration: 1 });
    });
  });

  it("with `written`, keeps the written durations and the branches of the staccato default", () => {
    const source = body("{if articulation=staccato} 1:1/2 {else} 5:2 {end}", "{param: articulation = staccato | legato}\n");
    const exercise = exerciseOf(source);
    const settings = { ...defaultSettings(exercise), cue: false, countIn: 0, start: 60, end: 127 };
    const first = (events: Event[]) => events.find((e) => e.kind === "note");
    expect(first(expand(exercise, settings))).toMatchObject({ midi: 60, duration: 0.25, detached: true });
    expect(first(expand(exercise, settings, { written: true }))).toMatchObject({ midi: 60, duration: 0.5 });
    expect(first(expand(exercise, settings, { written: true }))).not.toHaveProperty("detached");
  });

  it("advances time by rests and by fractional durations", () => {
    expect(firstRepetition(body("1:1/2 r:1/4 2:3/2 r 3")).map((e) => e.time)).toEqual([0, 0.75, 3.25]);
  });
});

describe("expand, chords in the pattern", () => {
  const chords = (pattern: string) =>
    firstRepetition(body(pattern)).flatMap((e) => (e.kind === "chord" ? [[e.time, e.duration, e.midi.length]] : []));

  it("holds a chord until the next chord, [-], its own cap or the end of the pattern", () => {
    expect(chords("[I] 1 2 [V] 3 4 [-] 5")).toEqual([
      [0, 2, 3],
      [2, 2, 3],
    ]);
    expect(chords("[I:1] 1 2 3")).toEqual([[0, 1, 3]]);
    expect(chords("[I:9] 1 2 3")).toEqual([[0, 3, 3]]);
    expect(chords("1 2 [V7] 3 r")).toEqual([[2, 2, 4]]);
  });

  it("gives no event to a chord cut off where it starts, nor to one at the very end", () => {
    expect(chords("[I] [V] 1")).toEqual([[0, 1, 3]]);
    expect(chords("1 [V]")).toEqual([]);
  });

  it("voices root-position block chords on the root of the numeral in the current scale", () => {
    const voiced = (numeral: string, scale = "major") =>
      firstRepetition(body(`[${numeral}] 1`, "{param: scale = major | minor}\n"), { params: { scale } }).flatMap((e) =>
        e.kind === "chord" ? [e.midi] : [],
      )[0];
    expect(voiced("I")).toEqual([60, 64, 67]);
    expect(voiced("ii")).toEqual([62, 65, 69]);
    expect(voiced("V7")).toEqual([67, 71, 74, 77]);
    expect(voiced("ii7")).toEqual([62, 65, 69, 72]);
    expect(voiced("Imaj7")).toEqual([60, 64, 67, 71]);
    expect(voiced("viidim")).toEqual([71, 74, 77]);
    expect(voiced("III", "minor")).toEqual([63, 67, 70]);
  });
});

describe("expand, conditionals", () => {
  const extra = "{param: speed = 1..3}\n";
  const notesAt = (pattern: string, speed?: string) =>
    noteNumbers(firstRepetition(body(pattern, extra), { params: speed === undefined ? {} : { speed } }));
  const pick = "{if speed=3} 1 2 {else} 5 {end}";

  it("plays the branch the parameter picks, and the else branch for any other value", () => {
    expect(notesAt(pick, "3")).toEqual([60, 62]);
    expect(notesAt(pick, "1")).toEqual([67]);
    expect(notesAt(pick, "2")).toEqual([67]);
  });

  it("plays nothing for a block with no else that does not match", () => {
    expect(notesAt("1 {if speed=3} 2 {end} 3", "1")).toEqual([60, 64]);
  });

  it("uses the parameter's default when the settings leave it out", () => {
    expect(notesAt(pick)).toEqual([67]);
  });

  it("lets a chord run across a branch boundary as if the pattern were flat", () => {
    const events = firstRepetition(body("{if speed=3} [I] 1 {else} 5 {end} 2", extra), { params: { speed: "3" } });
    expect(events.filter((e) => e.kind === "chord").map((e) => e.duration)).toEqual([2]);
  });
});

describe("expand, the root of each repetition", () => {
  const rootsByKind = (events: Event[]) =>
    events.map((e) => (e.kind === "click" ? { kind: e.kind } : { kind: e.kind, repetition: e.repetition, root: e.root }));

  it("puts the root on every sung and cue event, and none on a click", () => {
    const events = run(body("1 5", "{cue: [I]}\n"), { start: 48, end: 60, step: 3, cue: true, countIn: 1, direction: "up" });
    for (const e of events) expect("root" in e).toBe(e.kind !== "click");
    expect(rootsByKind(events).filter((e) => e.kind === "click")).toHaveLength(4);
  });

  it("gives the same root to the cue and the pattern of a repetition, in the order the roots are sung", () => {
    const events = run(body("1 5", "{cue: [I]}\n"), { start: 48, end: 61, step: 3, cue: true, countIn: 0, direction: "down-up" });
    const pairs = new Map<number, Set<number>>();
    for (const e of events) {
      if (e.kind === "click") continue;
      pairs.set(e.repetition, (pairs.get(e.repetition) ?? new Set()).add(e.root));
    }
    expect([...pairs].map(([r, roots]) => [r, [...roots]])).toEqual([
      [0, [54]],
      [1, [51]],
      [2, [48]],
      [3, [51]],
      [4, [54]],
    ]);
  });
});

describe("hasRepetition", () => {
  const library = (id: string) =>
    exerciseOf(readFileSync(fileURLToPath(new URL(`../../exercises/${id}.vex`, import.meta.url)), "utf8"));
  const withSavedRange = (id: string, start: string, end: string) => {
    const exercise = library(id);
    return expand(exercise, resolveSettings(exercise, { saved: { start, end } }));
  };

  it("is true for the nine-note scale and the Rossini run at their own defaults", () => {
    for (const id of ["agility/02-nine-note-scale", "agility/03-rossini-run"]) {
      const exercise = library(id);
      expect(hasRepetition(expand(exercise, defaultSettings(exercise)))).toBe(true);
    }
  });

  it("is false when a saved range is narrower than a pattern that rises above the octave, though the count-in stays", () => {
    for (const id of ["agility/02-nine-note-scale", "agility/03-rossini-run"]) {
      const events = withSavedRange(id, "C3", "C4");
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => e.kind === "click")).toBe(true);
      expect(hasRepetition(events)).toBe(false);
    }
  });

  it("is true for a pattern that fits the same saved range, and for the span that just fits", () => {
    expect(hasRepetition(withSavedRange("agility/01-five-note-scale", "C3", "C4"))).toBe(true);
    // degree 9 is 14 semitones up, so C3 to D4 is the narrowest range the nine-note scale fits
    expect(hasRepetition(withSavedRange("agility/02-nine-note-scale", "C3", "D4"))).toBe(true);
    expect(hasRepetition(withSavedRange("agility/02-nine-note-scale", "C3", "C#4"))).toBe(false);
  });

  it("is false for no events and for a count-in alone, true once a note or a chord is there", () => {
    expect(hasRepetition([])).toBe(false);
    expect(hasRepetition([{ kind: "click", time: 0, duration: 1 }])).toBe(false);
    expect(hasRepetition(run(body("1 5"), { start: 48, end: 60 }))).toBe(true);
  });
});

describe("expand: flip", () => {
  const flipped = (pattern: string, overrides: Partial<Settings> = {}) =>
    firstRepetition(body(pattern), { flip: true, ...overrides });
  const plain = (pattern: string, overrides: Partial<Settings> = {}) => firstRepetition(body(pattern), overrides);

  it("plays 1-2-1 as 2-1-2 from the same root, and the run is as long", () => {
    expect(noteNumbers(flipped("1 2 1"))).toEqual([62, 60, 62]);
    const settings = { start: 60, end: 64, step: 2, direction: "up" as const };
    const on = run(body("1 2 1"), { ...settings, flip: true });
    const off = run(body("1 2 1"), { ...settings, flip: false });
    expect(noteNumbers(on)).toEqual([62, 60, 62, 64, 62, 64]);
    expect(noteNumbers(off)).toEqual([60, 62, 60, 62, 64, 62]);
    const end = (events: Event[]) => Math.max(...events.map((e) => e.time + e.duration));
    expect(end(on)).toBe(end(off));
  });

  it.each([
    ["1 3 5 3 1", "5 3 1 3 5"],
    ["1 2 3 4 5", "5 4 3 2 1"],
    ["1 5 8", "8 4 1"],
    ["3 1 5", "3 5 1"],
  ])("flips %s to %s, the notes of that pattern from the same root", (pattern, expected) => {
    expect(noteNumbers(flipped(pattern))).toEqual(noteNumbers(plain(expected)));
  });

  it("gives the same shape whatever the scale, so the flip stays in the key", () => {
    for (const scale of ["major", "minor", "harmonic-minor", "dorian"]) {
      const params = { scale };
      expect(noteNumbers(flipped("1 3 5 3 1", { params }))).toEqual(noteNumbers(plain("5 3 1 3 5", { params })));
    }
    expect(noteNumbers(flipped("1 3 5", { params: { scale: "minor" } }))).toEqual([67, 63, 60]);
  });

  it("leaves a pattern on one pitch as it is", () => {
    expect(flipped("1 1 1")).toEqual(plain("1 1 1"));
  });

  it("changes nothing with flip off, and not the cue or the chords of the pattern with it on", () => {
    expect(run(body("1 3 5"), { flip: false })).toEqual(run(body("1 3 5")));
    const chords = (events: Event[]) => events.filter((e) => e.kind === "chord");
    const source = body("[I] 1 [V7] 3 5", "{cue: [I]}\n");
    expect(chords(run(source, { cue: true, flip: true }))).toEqual(chords(run(source, { cue: true })));
  });

  it("keeps rests and syllables where they are and flips only the pitches", () => {
    const events = flipped("1/ma r:1/2 3/me:1/2 5/ng:2");
    expect(events).toEqual([
      { kind: "note", time: 0, duration: 1, midi: 67, syllable: "ma", repetition: 0, root: 60 },
      { kind: "note", time: 1.5, duration: 0.5, midi: 64, syllable: "me", repetition: 0, root: 60 },
      { kind: "note", time: 2, duration: 2, midi: 60, syllable: "ng", repetition: 0, root: 60 },
    ]);
  });

  it("flips both ends of a glide", () => {
    const glides = flipped("1~5:2 3").filter((e) => e.kind === "glide");
    expect(glides.map((g) => g.midi)).toEqual([[67, 60]]);
  });

  it("keeps an accidental on the note it is written on", () => {
    expect(noteNumbers(flipped("1 b3 5"))).toEqual(noteNumbers(plain("5 b3 1")));
    expect(noteNumbers(flipped("1 2 #4 5"))).toEqual(noteNumbers(plain("5 4 #2 1")));
    expect(noteNumbers(flipped("1 b3 #4 5", { params: { scale: "minor" } }))).toEqual(
      noteNumbers(plain("5 b3 #2 1", { params: { scale: "minor" } })),
    );
  });

  it("mirrors by degree across octave marks and degrees above 7", () => {
    expect(noteNumbers(flipped("1 3 5'"))).toEqual(noteNumbers(plain("5' 3' 1")));
    expect(noteNumbers(flipped("1 3 5 8"))).toEqual(noteNumbers(plain("8 6 4 1")));
  });

  it("checks end against the flipped pitches", () => {
    const settings = { start: 60, end: 72, step: 1 };
    const sung = run(body("1 3 5"), { ...settings, flip: true }).flatMap((e) => (e.kind === "note" ? [e.midi] : []));
    expect(sung.length).toBeGreaterThan(0);
    expect(Math.max(...sung)).toBeLessThanOrEqual(72);
  });

  it("keeps a pattern chord's harmony, so a chord reaching below the root drops the same roots as without flip", () => {
    const settings = { start: 0, end: 14, step: 1 };
    const roots = (flip: boolean) => [...new Set(run(body("[V] 1 3"), { ...settings, flip }).flatMap((e) => (e.kind === "note" ? [e.root] : [])))];
    expect(roots(true)).toEqual(roots(false));
  });
});

describe("expand: accompaniment", () => {
  type Tones = { time: number; duration: number; midi: number[] };
  const chords = (events: Event[]): Tones[] =>
    events.flatMap((e) => (e.kind === "chord" && !e.cue ? [{ time: e.time, duration: e.duration, midi: e.midi }] : []));
  const as = (accompaniment: Settings["accompaniment"], source: string, overrides: Partial<Settings> = {}) =>
    run(source, { start: 48, end: 59, step: 12, accompaniment, ...overrides });

  it("plays block chords as written unless asked otherwise", () => {
    const source = body("[I] 1 3 [V7] 5 [-] 1", "{cue: [I:2]}\n");
    const settings = { start: 48, end: 59, step: 12, cue: true, countIn: 1 };
    expect(as("block", source, settings)).toEqual(run(source, settings));
    expect(chords(as("block", source))).toEqual([
      { time: 0, duration: 2, midi: [48, 52, 55] },
      { time: 2, duration: 1, midi: [55, 59, 62, 65] },
    ]);
  });

  describe("arpeggio", () => {
    it("breaks a chord from its lowest tone, an eighth note apart, each held until the chord ends", () => {
      expect(chords(as("arpeggio", body("[I:2] 1:2")))).toEqual([
        { time: 0, duration: 2, midi: [48] },
        { time: 0.5, duration: 1.5, midi: [52] },
        { time: 1, duration: 1, midi: [55] },
      ]);
    });

    it("holds a chord that another chord, [-] or the end of the pattern cuts off until then", () => {
      expect(chords(as("arpeggio", body("[I] 1:2 [-] 1:2 [IV] 4:2")))).toEqual([
        { time: 0, duration: 2, midi: [48] },
        { time: 0.5, duration: 1.5, midi: [52] },
        { time: 1, duration: 1, midi: [55] },
        { time: 4, duration: 2, midi: [53] },
        { time: 4.5, duration: 1.5, midi: [57] },
        { time: 5, duration: 1, midi: [60] },
      ]);
    });

    it("spreads the tones over a chord too short for them at an eighth apart, so every tone sounds", () => {
      // times are rounded to a billionth of a beat, as the cue and the pause are
      expect(chords(as("arpeggio", body("[I] 1 [-] 3")))).toEqual([
        { time: 0, duration: 1, midi: [48] },
        { time: 0.333333333, duration: 0.666666667, midi: [52] },
        { time: 0.666666667, duration: 0.333333333, midi: [55] },
      ]);
      expect(chords(as("arpeggio", body("[V7] 1 [-]"))).map((c) => c.time)).toEqual([0, 0.25, 0.5, 0.75]);
    });

    it("starts each tone from the chord's own start, in every repetition", () => {
      const second = as("arpeggio", body("1 [I:2] 3 5"), { end: 56, step: 1 }).filter((e) => e.kind !== "click" && e.repetition === 1);
      expect(chords(second).map((c) => [c.time, c.midi[0]])).toEqual([[4, 49], [4.5, 53], [5, 56]]);
    });

    it("plays every tone as an event of the same repetition and root, one pitch each", () => {
      const events = as("arpeggio", body("[I] 1:2")).filter((e) => e.kind === "chord");
      expect(events.every((e) => e.kind === "chord" && e.midi.length === 1 && e.repetition === 0 && e.root === 48)).toBe(true);
    });

    it("keeps the cue a block chord", () => {
      const events = as("arpeggio", body("[I] 1:2", "{cue: [V7:2]}\n"), { cue: true });
      expect(events.filter((e) => e.kind === "chord" && e.cue)).toEqual([
        { kind: "chord", time: 0, duration: 2, midi: [55, 59, 62, 65], repetition: 0, root: 48, cue: true },
      ]);
    });

    it("sings the same notes and drops the same roots as block", () => {
      const source = body("[V7] 1 3 5");
      const settings = { start: 105, end: 127, step: 1 };
      expect(noteNumbers(as("arpeggio", source, settings))).toEqual(noteNumbers(as("block", source, settings)));
      expect(rootsOf(as("arpeggio", source, settings))).toEqual(rootsOf(as("block", source, settings)));
    });

    it("leaves an exercise with no chords as it is", () => {
      expect(as("arpeggio", body("1 3 5"), { end: 52 })).toEqual(as("block", body("1 3 5"), { end: 52 }));
    });
  });

  describe("drone", () => {
    it("holds the tonic an octave below the root for the whole pattern, instead of the chords", () => {
      expect(chords(as("drone", body("[I] 1 3 [V7] 5 [-] 1:2")))).toEqual([{ time: 0, duration: 5, midi: [36] }]);
    });

    it("works on an exercise with no chords, and sounds under rests and glides too", () => {
      const events = as("drone", body("1 r:2 1~5"));
      expect(chords(events)).toEqual([{ time: 0, duration: 4, midi: [36] }]);
      expect(events.map((e) => e.kind)).toEqual(["chord", "note", "glide"]);
    });

    it("gives each repetition its own tonic, the one of its root", () => {
      const events = as("drone", body("1 3"), { end: 54, step: 2 });
      expect(events.flatMap((e) => (e.kind === "chord" ? [[e.repetition, e.time, e.midi[0]]] : []))).toEqual([[0, 0, 36], [1, 2, 38]]);
    });

    it("starts with the pattern, after the cue and the pause", () => {
      const events = as("drone", body("1 3", "{cue: [I:2]}\n"), { cue: true, tempo: 100 });
      expect(events.filter((e) => e.kind === "chord" && e.cue).length).toBe(1);
      expect(chords(events)).toEqual([{ time: 3, duration: 2, midi: [36] }]);
    });

    it("does not count toward end, so the roots are the ones of block with no chords", () => {
      const source = body("1 3 5");
      expect(rootsOf(as("drone", source, { end: 57, step: 1 }))).toEqual([48, 49, 50]);
      expect(rootsOf(as("drone", body("[V7] 1"), { end: 50, step: 1 }))).toEqual([48, 49, 50]);
    });

    it("drops a root whose drone would fall under MIDI 0, and keeps the ones from 12 up", () => {
      const source = body("1 5");
      const range = { start: 0, end: 19, step: 1 };
      expect(rootsOf(as("block", source, range)).slice(0, 2)).toEqual([0, 1]);
      expect(rootsOf(as("drone", source, range))).toEqual([12]);
      expect(as("drone", source, range).find((e) => e.kind === "chord")).toMatchObject({ midi: [0], root: 12 });
    });

    it("lets a chord that reaches high stay out of the range check", () => {
      const range = { start: 120, end: 127, step: 1 };
      expect(rootsOf(as("drone", body("[V7] 1"), range))).toEqual([120, 121, 122, 123, 124, 125, 126, 127]);
      expect(rootsOf(as("block", body("[V7] 1"), range))).toEqual([]);
    });
  });
});
