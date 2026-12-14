import { describe, expect, it } from "vitest";
import { defaultSettings, expand, toMidi } from "../src/index.js";
import type { Event } from "../src/index.js";
import { exerciseOf, withHeader } from "./parse-helpers.js";

interface Message {
  tick: number;
  /** `on`, `off`, `bend`, `control`, `program`, or `meta:<type>` with the data bytes in `data`. */
  kind: string;
  channel?: number;
  data: number[];
}

interface Track {
  /** The length the chunk header declares, which must match the bytes that follow. */
  declared: number;
  actual: number;
  messages: Message[];
}

/** A small independent reader of Standard MIDI Files, enough for what the writer emits. */
function read(bytes: Uint8Array): { format: number; division: number; tracks: Track[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
  expect(text(0)).toBe("MThd");
  expect(view.getUint32(4)).toBe(6);
  const count = view.getUint16(10);
  const tracks: Track[] = [];
  let at = 14;
  for (let i = 0; i < count; i++) {
    expect(text(at)).toBe("MTrk");
    const declared = view.getUint32(at + 4);
    const end = at + 8 + declared;
    const messages: Message[] = [];
    let p = at + 8;
    let tick = 0;
    let status = 0;
    const vlq = () => {
      let n = 0;
      for (;;) {
        const b = bytes[p++]!;
        n = (n << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) return n;
      }
    };
    while (p < end) {
      tick += vlq();
      if (bytes[p]! >= 0x80) status = bytes[p++]!;
      if (status === 0xff) {
        const type = bytes[p++]!;
        const length = vlq();
        messages.push({ tick, kind: `meta:${type}`, data: [...bytes.slice(p, p + length)] });
        p += length;
        continue;
      }
      const channel = status & 0x0f;
      const kind = { 0x80: "off", 0x90: "on", 0xb0: "control", 0xc0: "program", 0xe0: "bend" }[status & 0xf0]!;
      const size = kind === "program" ? 1 : 2;
      const data = [...bytes.slice(p, p + size)];
      p += size;
      messages.push({ tick, kind, channel, data: kind === "bend" ? [(data[1]! << 7) | data[0]!] : data });
    }
    tracks.push({ declared, actual: p - (at + 8), messages });
    at = end;
  }
  expect(at).toBe(bytes.length);
  return { format: view.getUint16(8), division: view.getUint16(12), tracks };
}

const note = (time: number, duration: number, midi: number, repetition = 0): Event => ({
  kind: "note",
  time,
  duration,
  midi,
  repetition,
  root: 60,
});

const named = (tracks: Track[], name: string) =>
  tracks.find((t) => t.messages.some((m) => m.kind === "meta:3" && String.fromCharCode(...m.data) === name));

describe("toMidi", () => {
  it("writes a format 1 header with 480 ticks per beat and track lengths that match their bytes", () => {
    const file = read(toMidi([note(0, 1, 60)], { tempo: 100 }));
    expect(file.format).toBe(1);
    expect(file.division).toBe(480);
    expect(file.tracks).toHaveLength(2);
    for (const track of file.tracks) expect(track.actual).toBe(track.declared);
  });

  it("writes the title, the time signature and the tempo in the first track", () => {
    const [first] = read(toMidi([note(0, 1, 60)], { tempo: 100, meter: 3, title: "Siren" })).tracks;
    const metas = first!.messages.filter((m) => m.kind.startsWith("meta:"));
    expect(metas.map((m) => m.kind)).toEqual(["meta:3", "meta:88", "meta:81", "meta:47"]);
    expect(String.fromCharCode(...metas[0]!.data)).toBe("Siren");
    expect(metas[1]!.data).toEqual([3, 2, 24, 8]);
    // 60 000 000 / 100 bpm = 600 000 microseconds per beat = 0x09 0x27 0xC0
    expect(metas[2]!.data).toEqual([0x09, 0x27, 0xc0]);
  });

  it("writes a known note sequence with the right keys, ticks and durations", () => {
    const events = [note(0, 1, 60), note(1, 0.5, 64), note(1.5, 1 / 3, 67), note(2, 2, 72)];
    const melody = named(read(toMidi(events, { tempo: 90 })).tracks, "Melody")!;
    const played = melody.messages.filter((m) => m.kind === "on" || m.kind === "off");
    expect(played.map((m) => [m.tick, m.kind, m.channel, m.data[0]])).toEqual([
      [0, "on", 0, 60],
      [480, "off", 0, 60],
      [480, "on", 0, 64],
      [720, "off", 0, 64],
      [720, "on", 0, 67],
      [880, "off", 0, 67],
      [960, "on", 0, 72],
      [1920, "off", 0, 72],
    ]);
    expect(melody.messages.find((m) => m.kind === "program")).toMatchObject({ channel: 0, data: [0] });
  });

  it("ends a note before the same key sounds again at that tick", () => {
    const melody = named(read(toMidi([note(0, 1, 60), note(1, 1, 60)], { tempo: 100 })).tracks, "Melody")!;
    expect(melody.messages.filter((m) => m.tick === 480).map((m) => m.kind)).toEqual(["off", "on"]);
  });

  it("puts count-in clicks on the percussion channel and chords on their own channel", () => {
    const events: Event[] = [
      { kind: "click", time: 0, duration: 1 },
      { kind: "click", time: 1, duration: 1 },
      { kind: "chord", time: 2, duration: 2, midi: [48, 52, 55], repetition: 0, root: 48 },
      note(4, 1, 60),
    ];
    const { tracks } = read(toMidi(events, { tempo: 100 }));
    expect(tracks).toHaveLength(4);
    const clicks = named(tracks, "Count-in")!.messages.filter((m) => m.kind === "on");
    expect(clicks.map((m) => [m.tick, m.channel, m.data[0]])).toEqual([
      [0, 9, 37],
      [480, 9, 37],
    ]);
    const chord = named(tracks, "Chords")!.messages.filter((m) => m.kind === "on");
    expect(chord.map((m) => [m.tick, m.channel, m.data[0]])).toEqual([
      [960, 1, 48],
      [960, 1, 52],
      [960, 1, 55],
    ]);
    expect(named(tracks, "Chords")!.messages.filter((m) => m.kind === "off").every((m) => m.tick === 1920)).toBe(true);
  });

  it("writes an arpeggio as chord-channel notes that start an eighth apart and stop together, and a drone as one low note", () => {
    const exercise = exerciseOf(withHeader("[I:2] 1:2\n"));
    const settings = { ...defaultSettings(exercise), start: 48, end: 59, step: 12, direction: "up" as const, cue: false, countIn: 0 };
    const chordNotes = (accompaniment: "arpeggio" | "drone") => {
      const { tracks } = read(toMidi(expand(exercise, { ...settings, accompaniment }), { tempo: 100 }));
      return named(tracks, "Chords")!.messages.filter((m) => m.kind === "on" || m.kind === "off").map((m) => [m.kind, m.tick, m.channel, m.data[0]]);
    };
    expect(chordNotes("arpeggio")).toEqual([
      ["on", 0, 1, 48],
      ["on", 240, 1, 52],
      ["on", 480, 1, 55],
      ["off", 960, 1, 48],
      ["off", 960, 1, 52],
      ["off", 960, 1, 55],
    ]);
    expect(chordNotes("drone")).toEqual([["on", 0, 1, 36], ["off", 960, 1, 36]]);
  });

  it("writes the cue for 1.2 s and the pause before the pattern for 0.6 s under the one tempo of the file, at any tempo", () => {
    const exercise = exerciseOf(withHeader("1 3 5\n", "{cue: [I:2]}\n"));
    for (const tempo of [60, 100, 200]) {
      const settings = { ...defaultSettings(exercise), start: 48, end: 55, tempo, countIn: 0, cue: true };
      const { tracks } = read(toMidi(expand(exercise, settings), { tempo }));
      const chord = named(tracks, "Chords")!.messages;
      const cueOn = chord.find((m) => m.kind === "on")!.tick;
      const cueOff = chord.find((m) => m.kind === "off")!.tick;
      const firstNote = named(tracks, "Melody")!.messages.find((m) => m.kind === "on")!.tick;
      const seconds = (ticks: number) => (ticks / 480) * (60 / tempo);
      expect(seconds(cueOff - cueOn), `cue at ${tempo}`).toBeCloseTo(1.2, 2);
      expect(seconds(firstNote - cueOff), `pause at ${tempo}`).toBeCloseTo(0.6, 2);
      // the pause writes no message of its own
      expect(chord.filter((m) => m.kind === "on")).toHaveLength(3);
    }
  });

  it("renders a glide as a note on its start pitch with a pitch bend that sweeps to the end pitch", () => {
    const glide: Event = { kind: "glide", time: 0, duration: 2, midi: [60, 72], repetition: 0, root: 60 };
    const melody = named(read(toMidi([glide], { tempo: 100 })).tracks, "Melody")!;
    // bend range 12 semitones: RPN 0, coarse 12, fine 0, then the RPN is nulled
    const controls = melody.messages.filter((m) => m.kind === "control").map((m) => m.data);
    expect(controls).toEqual([[101, 0], [100, 0], [6, 12], [38, 0], [101, 127], [100, 127]]);

    const on = melody.messages.find((m) => m.kind === "on")!;
    expect([on.tick, on.data[0]]).toEqual([0, 60]);
    const bends = melody.messages.filter((m) => m.kind === "bend");
    const sweep = bends.slice(0, -1);
    expect(sweep.map((m) => m.data[0]!)).toEqual([...sweep.map((m) => m.data[0]!)].sort((a, b) => a - b));
    expect(sweep.at(-1)).toMatchObject({ tick: 960, data: [16383] });
    // halfway through, six of the twelve semitones: the centre plus half of the range
    expect(bends.find((m) => m.tick === 480)!.data[0]).toBe(8192 + 4096);
    // the bend is back to the centre as the note ends, after its note-off
    const end = melody.messages.filter((m) => m.tick === 960 && !m.kind.startsWith("meta:")).map((m) => m.kind);
    expect(end).toEqual(["bend", "off", "bend"]);
    expect(bends.at(-1)).toMatchObject({ tick: 960, data: [8192] });
  });

  it("lands the sweep on the end pitch when the glide is not a multiple of the bend step", () => {
    // 1/16 beat is 30 ticks: bends at 20 and at 30, the end of the note
    const glide: Event = { kind: "glide", time: 0, duration: 1 / 16, midi: [60, 62], repetition: 0, root: 60 };
    const bends = named(read(toMidi([glide], { tempo: 100 })).tracks, "Melody")!.messages.filter((m) => m.kind === "bend");
    expect(bends.map((m) => [m.tick, m.data[0]])).toEqual([[20, 8192 + Math.round((20 / 30) * 8192)], [30, 16383], [30, 8192]]);
  });

  it("bends down for a glide that falls", () => {
    const glide: Event = { kind: "glide", time: 0, duration: 1, midi: [64, 60], repetition: 0, root: 60 };
    const bends = named(read(toMidi([glide], { tempo: 100 })).tracks, "Melody")!.messages.filter((m) => m.kind === "bend");
    expect(bends.at(-2)!.data[0]).toBeLessThan(8192);
  });

  it("writes no bend range or bend for a run without glides", () => {
    const melody = named(read(toMidi([note(0, 1, 60)], { tempo: 100 })).tracks, "Melody")!;
    expect(melody.messages.some((m) => m.kind === "control" || m.kind === "bend")).toBe(false);
  });

  it("writes the same bytes twice", () => {
    const exercise = exerciseOf("{title: T}\n{cue: [I:2]}\n[I] 1 3 5 3 | 1:2 r:2\n");
    const settings = { ...defaultSettings(exercise), start: 48, end: 57 };
    const events = expand(exercise, settings);
    expect(toMidi(events, { tempo: settings.tempo })).toEqual(toMidi(events, { tempo: settings.tempo }));
  });

  it("rejects a tempo that is not above 0", () => {
    expect(() => toMidi([], { tempo: 0 })).toThrow(RangeError);
    expect(() => toMidi([], { tempo: Number.NaN })).toThrow(RangeError);
  });
});
