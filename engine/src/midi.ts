import type { Event } from "./expand.js";

/*
 * The Standard MIDI File writer: the event list of `expand` in, the bytes of a `.mid` file out.
 *
 * It is a format 1 file with 480 ticks per beat. Beats of the event list map straight to ticks, and the tempo
 * and the time signature live in the first track, so a DAW shows the run on its own grid.
 *
 * Tracks, each only when the run has events for it:
 *
 * - **Tempo**, first: the exercise title, the time signature and the tempo.
 * - **Melody**, channel 1: the sung notes and glides, on the piano program like the site player.
 * - **Chords**, channel 2: the accompaniment and the cue, at a lower velocity so the melody stands out.
 * - **Count-in**, channel 10: the General MIDI percussion channel, one side stick (key 37) per click.
 *
 * ## Glides
 *
 * A glide is one note on `midi[0]` plus pitch bend messages that sweep it to `midi[1]` over the duration, the
 * same shape as the site's pitch envelope. The melody channel gets a bend range (RPN 0) wide enough for the
 * widest glide of the run, set once at tick 0. A bend message goes out every `BEND_STEP` ticks and the bend
 * returns to centre right after the note ends, so the next note is in tune. A player that ignores the bend
 * range plays the glide at its default range of 2 semitones, or as a plain note on its start pitch.
 */

const TICKS_PER_BEAT = 480;
/** A pitch bend message every this many ticks along a glide: 20 ms at 60 bpm. */
const BEND_STEP = 20;
const BEND_CENTER = 8192;
const BEND_MAX = 16383;
/** The piano program (General MIDI 1, zero-based 0), the sound of the site player. */
const PIANO = 0;
const PERCUSSION_CHANNEL = 9;
/** General MIDI percussion key 37, side stick. */
const CLICK_KEY = 37;
const NOTE_VELOCITY = 100;
const CHORD_VELOCITY = 64;
const CLICK_VELOCITY = 100;

export interface MidiOptions {
  /** Beats per minute, above 0. */
  tempo: number;
  /** Beats per bar, written as the numerator of an x/4 time signature. Defaults to 4. */
  meter?: number;
  /** The name of the first track. */
  title?: string;
}

/** A message at a tick. At the same tick `order` runs first: bends, then note-offs, bend reset, note-ons. */
interface Message {
  tick: number;
  order: number;
  bytes: number[];
}

const SETUP = -1;
const BEND = 0;
const OFF = 1;
const RESET = 2;
const ON = 3;

const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

function variableLength(n: number): number[] {
  const bytes = [n & 0x7f];
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

/** UTF-8 bytes, which is what DAWs read in a track name. */
function utf8(text: string): number[] {
  return [...text].flatMap((char) => {
    const code = char.codePointAt(0)!;
    if (code < 0x80) return [code];
    if (code < 0x800) return [0xc0 | (code >> 6), 0x80 | (code & 0x3f)];
    if (code < 0x10000) return [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)];
    return [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)];
  });
}

const meta = (type: number, data: number[]): number[] => [0xff, type, ...variableLength(data.length), ...data];

function chunk(type: string, data: number[]): number[] {
  return [...utf8(type), ...u32(data.length), ...data];
}

/** Writes messages as delta-timed track data, after the track name, and closes it with end-of-track. */
function track(name: string, messages: Message[]): number[] {
  const data = [0x00, ...meta(0x03, utf8(name))];
  const sorted = [...messages].sort((a, b) => a.tick - b.tick || a.order - b.order);
  let last = 0;
  for (const message of sorted) {
    data.push(...variableLength(message.tick - last), ...message.bytes);
    last = message.tick;
  }
  data.push(0x00, ...meta(0x2f, []));
  return chunk("MTrk", data);
}

const ticks = (beats: number): number => Math.round(beats * TICKS_PER_BEAT);

/** Start and end tick of an event. Rounding both ends keeps durations from drifting; a note is at least a tick. */
function span(event: Event): [number, number] {
  const start = ticks(event.time);
  return [start, Math.max(ticks(event.time + event.duration), start + 1)];
}

function noteOn(channel: number, key: number, velocity: number): number[] {
  return [0x90 | channel, key, velocity];
}

const noteOff = (channel: number, key: number): number[] => [0x80 | channel, key, 0];

const bend = (channel: number, value: number): number[] => [0xe0 | channel, value & 0x7f, (value >> 7) & 0x7f];

const control = (channel: number, controller: number, value: number): number[] => [0xb0 | channel, controller, value];

/**
 * Renders an event list as a Standard MIDI File. Events that last no time are written as one tick, so nothing
 * a run contains is lost. The result depends only on the arguments, so two calls give the same bytes.
 */
export function toMidi(events: readonly Event[], options: MidiOptions): Uint8Array {
  const { tempo, meter = 4, title = "" } = options;
  if (!(tempo > 0)) throw new RangeError(`tempo must be above 0, got ${tempo}`);
  const microseconds = Math.round(60_000_000 / tempo);
  if (microseconds > 0xffffff) throw new RangeError(`tempo ${tempo} is too slow for a MIDI file`);

  const melody: Message[] = [];
  const chords: Message[] = [];
  const clicks: Message[] = [];
  const widest = events.reduce((w, e) => (e.kind === "glide" ? Math.max(w, Math.abs(e.midi[1] - e.midi[0])) : w), 0);
  // The bend range in semitones: the widest glide, rounded up. It is 0 when the run has no glide.
  const bendSemitones = Math.ceil(widest);

  for (const event of events) {
    const [start, end] = span(event);
    switch (event.kind) {
      case "click":
        clicks.push({ tick: start, order: ON, bytes: noteOn(PERCUSSION_CHANNEL, CLICK_KEY, CLICK_VELOCITY) });
        clicks.push({ tick: end, order: OFF, bytes: noteOff(PERCUSSION_CHANNEL, CLICK_KEY) });
        break;
      case "note":
        melody.push({ tick: start, order: ON, bytes: noteOn(0, event.midi, NOTE_VELOCITY) });
        melody.push({ tick: end, order: OFF, bytes: noteOff(0, event.midi) });
        break;
      case "glide": {
        const [from, to] = event.midi;
        melody.push({ tick: start, order: ON, bytes: noteOn(0, from, NOTE_VELOCITY) });
        for (let tick = start + BEND_STEP; tick < end + BEND_STEP; tick += BEND_STEP) {
          // the last step lands on `end`, so the sweep always arrives at the end pitch
          const at = Math.min(tick, end);
          const progress = (at - start) / (end - start);
          const value = Math.round(BEND_CENTER + (((to - from) * progress) / bendSemitones) * BEND_CENTER);
          melody.push({ tick: at, order: BEND, bytes: bend(0, Math.min(Math.max(value, 0), BEND_MAX)) });
        }
        melody.push({ tick: end, order: OFF, bytes: noteOff(0, from) });
        melody.push({ tick: end, order: RESET, bytes: bend(0, BEND_CENTER) });
        break;
      }
      case "chord":
        for (const key of event.midi) {
          chords.push({ tick: start, order: ON, bytes: noteOn(1, key, CHORD_VELOCITY) });
          chords.push({ tick: end, order: OFF, bytes: noteOff(1, key) });
        }
        break;
    }
  }

  const setup = (...bytes: number[][]): Message[] => bytes.map((b) => ({ tick: 0, order: SETUP, bytes: b }));
  const program = (channel: number): number[] => [0xc0 | channel, PIANO];
  // Registered parameter 0 is the pitch bend range: coarse value in semitones, fine value in cents.
  const bendRange: number[][] = [[101, 0], [100, 0], [6, bendSemitones], [38, 0], [101, 127], [100, 127]].map(
    ([controller, value]) => control(0, controller!, value!),
  );

  const tracks = [
    track(title, setup(meta(0x58, [meter, 2, 24, 8]), meta(0x51, [(microseconds >> 16) & 0xff, (microseconds >> 8) & 0xff, microseconds & 0xff]))),
  ];
  if (melody.length > 0) tracks.push(track("Melody", [...setup(program(0), ...(bendSemitones > 0 ? bendRange : [])), ...melody]));
  if (chords.length > 0) tracks.push(track("Chords", [...setup(program(1)), ...chords]));
  if (clicks.length > 0) tracks.push(track("Count-in", clicks));

  const header = chunk("MThd", [...u16(1), ...u16(tracks.length), ...u16(TICKS_PER_BEAT)]);
  return Uint8Array.from([...header, ...tracks.flat()]);
}
