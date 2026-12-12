import type { Event } from "./expand.js";
import type { Settings } from "./settings.js";

/*
 * The Strudel adapter: the event list of `expand` in, sound out.
 *
 * Nothing here imports Strudel or touches a browser. The pieces of Strudel the adapter needs, and the audio
 * output, come in through a `PlayerRuntime`, so the UI never imports Strudel and Node tests can play a run
 * against a fake clock. `strudel-web.ts` builds the real runtime in the browser.
 *
 * ## Security
 *
 * Syllables come from user `.vex` text. The pattern is built only by calling Strudel's JavaScript API
 * (`pure`, `stack`, `_compress`, `Cyclist`) with plain objects as values, so a syllable is a string inside a
 * value and never reaches a parser or an evaluator. Nothing in this module builds source text and runs it:
 * no `eval`, no `new Function`, no Strudel `evaluate` or transpiler. `toStrudelCode` makes text for the user
 * to read, escapes every string in it, and is not an input to anything.
 *
 * ## Timing
 *
 * Events carry `time` and `duration` in beats at the tempo `expand` was given (see `Event`). The pattern has one
 * cycle for the whole run, so a voice at beat `t` for `d` beats is `pure(value).compress(t / total, (t + d) / total)`
 * and the scheduler's cycles per second is `tempo / 60 / total`. Seconds follow from the beats and the tempo; nothing
 * rounds a beat to a grid. The cue chord and the pause after it are in those beats too: `expand` gave them as many as
 * make their fixed seconds at that tempo.
 *
 * `Player.setTempo` changes the tempo in the middle of a run, and then the cue and the pause must keep their seconds
 * while the rest follows it. One cycles-per-second cannot do both, so the player plays the run on a cycle of a fixed
 * speed and lays the events on it: the cycle is longer than the run (room for the slowest tempo a setting allows),
 * and a tempo change lays the events the scheduler has not handed over again, with the cue and the pause at their
 * length and every other duration and gap stretched by the ratio of the tempos, and swaps the pattern. The scheduler
 * has looked at every event before its look-ahead edge, handing it over or, when it was late for its tick, skipping it.
 * The player keeps the first event after the edge where it is, which keeps every later one after the edge too. The sounds already handed
 * over keep their length; the next event starts when it was going to, and the tempo is in force from there on,
 * a glide's bend included (the trigger gives it the hap's length in seconds). The run ends when the last sound handed
 * over ends; until every sound is handed over, the end is projected from the latest one.
 *
 * ## Sync
 *
 * Highlighting follows the audio clock. Strudel's `Cyclist` scheduler calls the trigger a little ahead of
 * each hap with the AudioContext time the sound will start. The adapter hands that time to
 * `runtime.at(time, callback)`, which the browser runtime backs with a scheduled Web Audio node that ends at
 * that time. The `onEvent` callback therefore runs when the sound does, and a late timer cannot push later
 * events further and further behind: every callback is placed from the audio time of its own hap.
 */

export type SoundValue = Record<string, string | number>;

/** A Strudel `Fraction`: all the adapter needs is its number. */
interface Fraction {
  valueOf(): number;
}

export interface StrudelHap {
  whole: { begin: Fraction; end: Fraction } | undefined;
  value: SoundValue;
  context: Record<string, unknown>;
}

export interface StrudelPattern {
  withValue(func: (value: SoundValue) => SoundValue): StrudelPattern;
  setContext(context: Record<string, unknown>): StrudelPattern;
  _compress(begin: number, end: number): StrudelPattern;
  queryArc(begin: number, end: number): StrudelHap[];
}

/** What the scheduler calls for each hap; the signature of `@strudel/webaudio`'s `webaudioOutput`. */
export type Trigger = (
  hap: StrudelHap,
  deadline: number,
  duration: number,
  cps: number,
  time: number,
) => void | Promise<void>;

export interface StrudelScheduler {
  /**
   * Where on the cycle the scheduler's last look-ahead ended: every hap that starts before it has been handed over, or
   * skipped when the scheduler was late for its tick. Strudel's `Cyclist` keeps it in a property of this name.
   */
  readonly lastEnd?: number;
  setCps(cps: number): void;
  setPattern(pattern: StrudelPattern, autostart?: boolean): Promise<void>;
  stop(): void;
}

export interface SchedulerOptions {
  getTime(): number;
  onTrigger: Trigger;
  setInterval?: (callback: () => void, milliseconds: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

/** The exports of `@strudel/core` that the adapter uses. */
export interface StrudelCore {
  pure(value: SoundValue): StrudelPattern;
  stack(...patterns: StrudelPattern[]): StrudelPattern;
  Cyclist: new (options: SchedulerOptions) => StrudelScheduler;
}

/** Everything the player needs from the outside world. */
export interface PlayerRuntime {
  core: StrudelCore;
  /** The audio clock in seconds, the one the times given to `at` and `output` are on. */
  now(): number;
  /** Runs `callback` when the audio clock reaches `time`, at once when it already has. */
  at(time: number, callback: () => void): void;
  /** Makes a hap audible at `time`. */
  output: Trigger;
  /** Gets every error the player cannot throw: a failed output, a listener that threw. */
  onError(error: unknown): void;
  /** Called once per `play`, before the scheduler starts: resume the audio context, load the sounds. */
  prepare?(): Promise<void>;
  /** Cuts off everything still sounding. Called by `stop`. */
  silence?(): void;
  /** The scheduler's timers. The global ones are used when this is left out. */
  timers?: Pick<SchedulerOptions, "setInterval" | "clearInterval">;
}

export interface Player {
  /**
   * Plays a run from its start, stopping the one in progress. Resolves once the scheduler is running, which
   * is after the sounds are ready. It resolves without starting anything when `stop` ran in the meantime.
   */
  play(events: readonly Event[], settings: Settings): Promise<void>;
  /** Stops now. After it returns, no `onEvent` callback runs and nothing new is scheduled. */
  stop(): void;
  /**
   * Changes the tempo of the run in progress, in beats per minute, without restarting it. Notes the scheduler
   * has already handed to the output keep their length (it looks ahead by a fraction of a second), the next event
   * starts when it was going to, and from there on the pattern follows the new tempo, a glide's pitch bend
   * included. The cue chords and the pauses after them keep their seconds, so a change never stretches or squeezes
   * one. The run still ends with its last note. It does nothing when no run is in progress, and throws a
   * `RangeError` for a tempo not above 0. A tempo below 20, the slowest a setting allows, plays as 20.
   */
  setTempo(tempo: number): void;
  /** Subscribes to the events as they sound, in order. Returns the function that unsubscribes. */
  onEvent(callback: (event: Event) => void): () => void;
  /** Subscribes to the end of a run that played to its end. `stop` does not call it. */
  onEnd(callback: () => void): () => void;
}

/** One sound of the pattern: an event gives one, or one per tone for a chord. Times are in beats. */
interface Voice {
  event: number;
  tone: number;
  begin: number;
  end: number;
  value: SoundValue;
}

export interface BuiltPattern {
  pattern: StrudelPattern;
  /** Cycles per second for the scheduler. */
  cps: number;
  /** Length of the one cycle in beats: the end of the last event. */
  cycleBeats: number;
  /** How many sounds the cycle has: one per event, one per tone for a chord, none for a rest. */
  voices: number;
}

const PIANO = "piano";
/** A built-in Strudel synth, used for the count-in click so it needs no sample file. */
const CLICK = "square";
const CLICK_NOTE = 84;
/** Seconds a piano note takes to fade after its duration, so a cut note does not click. */
const NOTE_RELEASE = 0.25;
/** The release of a staccato note: short, so the tail does not fill the silence the note was shortened for. */
const DETACHED_RELEASE = 0.08;
const CHORD_GAIN = 0.5;
const CLICK_GAIN = 0.8;
/** Seconds. The pitch release of a glide: long, so the pitch holds its end while the note fades. */
const GLIDE_PITCH_RELEASE = 10;

/**
 * The value of the voice of a pause: no sound, only a hap, so the player can tell the listeners when the pause begins
 * and a view can stop showing the cue. The player never gives it to the output.
 */
const SILENCE: SoundValue = {};

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * The pattern values of one event. A string is only ever a value in this object.
 *
 * - **Note.** The piano sound at `midi`, held for the duration plus `NOTE_RELEASE`, or `DETACHED_RELEASE` when staccato shortened it.
 * - **Chord.** One piano sound per tone, at half gain so the sung note stands out. The tones share the
 *   event's time, so they sound together.
 * - **Glide.** A pitch envelope on the sample, Strudel's `penv`: the note starts at `midi[0]` and bends by
 *   `midi[1] - midi[0]` semitones, `pattack` seconds long, which is the duration. `panchor: 0` starts the
 *   bend at the note itself and `psustain: 1` holds its end. The envelope is linear in cents, so the slide
 *   is even in pitch. `prelease` is long so the pitch does not swing back while the note fades.
 * - **Click.** The built-in `square` synth at a high note with a short decay.
 * - **Rest.** No value: a rest is the gap between two voices.
 */
function sounds(event: Event, tempo: number): SoundValue[] {
  switch (event.kind) {
    case "click":
      return [
        { s: CLICK, note: CLICK_NOTE, attack: 0.001, decay: 0.03, sustain: 0, release: 0.01, gain: CLICK_GAIN },
      ];
    case "note":
      return [
        {
          s: PIANO,
          note: event.midi,
          release: event.detached ? DETACHED_RELEASE : NOTE_RELEASE,
          ...(event.syllable === undefined ? {} : { label: event.syllable }),
        },
      ];
    case "glide": {
      const [from, to] = event.midi;
      return [
        {
          s: PIANO,
          note: from,
          release: NOTE_RELEASE,
          penv: to - from,
          pattack: round((event.duration * 60) / tempo),
          psustain: 1,
          panchor: 0,
          prelease: GLIDE_PITCH_RELEASE,
          ...(event.syllable === undefined ? {} : { label: event.syllable }),
        },
      ];
    }
    case "chord":
      return event.midi.map((note) => ({ s: PIANO, note, release: NOTE_RELEASE, gain: CHORD_GAIN }));
    case "pause":
      return [SILENCE];
  }
}

function checkTempo(tempo: number): void {
  if (!(tempo > 0)) throw new RangeError(`tempo must be above 0, got ${tempo}`);
}

/** The scheduler's cycles per second: the run is one cycle of `cycleBeats` beats (at least 1). */
const cpsOf = (tempo: number, cycleBeats: number): number => tempo / 60 / Math.max(cycleBeats, 1);

function voicesOf(events: readonly Event[], tempo: number): Voice[] {
  checkTempo(tempo);
  return events.flatMap((event, index) =>
    event.duration > 0
      ? sounds(event, tempo).map((value, tone) => ({
          event: index,
          tone,
          begin: event.time,
          end: event.time + event.duration,
          value,
        }))
      : [],
  );
}

const cycleBeatsOf = (voices: readonly Voice[]): number => voices.reduce((end, v) => Math.max(end, v.end), 0);

/** The stack of `voices` on a cycle of `cycleBeats` beats, built only by calling the API of `core`. */
function stackOf(core: StrudelCore, voices: readonly Voice[], cycleBeats: number): StrudelPattern {
  return core.stack(
    ...voices.map((voice) =>
      core
        .pure(voice.value)
        // superdough writes the hap duration into the value it plays, so each hap gets its own copy
        .withValue((value) => ({ ...value }))
        .setContext({ event: voice.event, tone: voice.tone })
        ._compress(voice.begin / cycleBeats, voice.end / cycleBeats),
    ),
  );
}

/**
 * The Strudel pattern of a run, built only by calling the API of `core`. Each voice is tagged in its hap
 * context with the index of its event (`event`) and the tone of the chord it belongs to (`tone`), so the
 * player can report an event from the hap that sounds it.
 */
export function buildPattern(core: StrudelCore, events: readonly Event[], settings: Settings): BuiltPattern {
  const voices = voicesOf(events, settings.tempo);
  const cycleBeats = cycleBeatsOf(voices);
  return { pattern: stackOf(core, voices, cycleBeats), cps: cpsOf(settings.tempo, cycleBeats), cycleBeats, voices: voices.length };
}

/**
 * Characters that stay out of a displayed string whatever they are, written as `\uXXXX`: both quotes, the
 * backslash, the characters that open a template, a placeholder, a tag or an entity, control characters, line
 * separators and lone surrogates.
 */
const ESCAPED =
  /[\\'"`$<>&\u0000-\u001f\u007f-\u009f\u2028\u2029]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/**
 * A single-quoted JavaScript string literal for `text`, safe to show and to paste anywhere. It is single
 * quoted because the Strudel REPL turns every double-quoted string into mini-notation. Nothing in `text` can
 * end the literal or start code: every character that could is written as `\uXXXX`, which the literal reads
 * back as the same character.
 */
export function stringLiteral(text: string): string {
  const escaped = text.replace(ESCAPED, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `'${escaped}'`;
}

function literal(value: string | number): string {
  if (typeof value === "string") return stringLiteral(value);
  if (!Number.isFinite(value)) throw new RangeError(`cannot show ${value}`);
  return String(round(value));
}

/**
 * The Strudel code of a run, for the user to read and to copy into the Strudel REPL. It is the pattern that
 * `buildPattern` makes, written out: one `pure({...}).compress(begin / total, end / total)` per sound.
 *
 * **Display only.** Nothing parses or runs this text, here or in the player. Every string in it is escaped
 * by `stringLiteral`, so a syllable cannot break out of its literal, and it is the only user text in it.
 * It leaves out the hap context and the copy of the value, which the player adds for its own bookkeeping.
 */
export function toStrudelCode(events: readonly Event[], settings: Settings): string {
  const voices = voicesOf(events, settings.tempo);
  const total = cycleBeatsOf(voices);
  const lines = [
    "// Display only: the player builds this pattern through Strudel's API and never runs this text.",
    `// One cycle is the whole run, ${round(total)} beats, so cycles per second is bpm / 60 / beats.`,
  ];
  if (voices.length === 0) return [...lines, "silence", ""].join("\n");
  const at = (beat: number) => `${round(beat)} / ${round(total)}`;
  const items = voices
    .filter((voice) => voice.value !== SILENCE)
    .map((voice) => {
      const fields = Object.entries(voice.value).map(([key, value]) => `${key}: ${literal(value)}`);
      return `  pure({ ${fields.join(", ")} }).compress(${at(voice.begin)}, ${at(voice.end)}),`;
    });
  return [...lines, `setcps(${round(settings.tempo)} / 60 / ${round(total)})`, "stack(", ...items, ")", ""].join("\n");
}

/** Where an event is on the cycle of a run: its start and length in beats at the tempo the run began at. */
interface Placed {
  time: number;
  duration: number;
}

interface Run {
  scheduler?: StrudelScheduler;
  /** The events as `expand` made them, which listeners get, and where each is on the cycle now. */
  list: readonly Event[];
  placed: Placed[];
  /** The tempo the run began at, which sets the beat of the cycle, and the tempo `placed` follows now. */
  began: number;
  tempo: number;
  /** The slowest tempo the events can be laid out for, which the cycle has room for. */
  slowest: number;
  /** Length of the cycle in beats: more than the run, so that a slower tempo still fits. */
  cycleBeats: number;
  /** Where the run ends on the cycle, in beats: the end of the last event. */
  endBeat: number;
  /** The latest start, in beats on the cycle, of a sound the scheduler has handed over. */
  reached: number;
  /** How many sounds the run has, and how many the scheduler has handed over so far. */
  voices: number;
  handedOver: number;
  /** Audio time the last sound handed over stops. It is the end of the run once every sound is handed over. */
  soundsEnd: number;
  /** Audio time the run ends: projected from the latest hap until every sound is handed over, then exact. */
  endsAt?: number;
}

/**
 * The slowest tempo a setting can have (`tempo` in docs/vex-format.md). A run starting faster has a cycle with room
 * to be stretched to it by `setTempo`, and a tempo below it plays at it.
 */
const SLOWEST_TEMPO = 20;

/** Beats closer than this are the same beat, and audio times closer than this the same moment: rounding in the scheduler's arithmetic. */
const SAME_BEAT = 1e-6;
const SAME_MOMENT = 1e-6;

/** The cue chord and the pause are the events that last a fixed time in seconds, whatever the tempo. */
const lastsSeconds = (event: Event): boolean => event.kind === "pause" || (event.kind === "chord" && event.cue === true);

/** The events of `run` as `expand` made them, moved to where `placed` has them. */
const laidOut = (run: Run): Event[] => run.list.map((event, index) => ({ ...event, ...run.placed[index]! }) as Event);

const patternOfRun = (core: StrudelCore, run: Run): StrudelPattern =>
  stackOf(core, voicesOf(laidOut(run), run.began), run.cycleBeats);

/**
 * Lays the events the scheduler has not handed over again for `tempo`. The first of them stays where it is, since
 * everything the scheduler is about to look at is after it; from there each gap and duration is stretched by
 * the ratio of the old tempo to the new one, except the cue and the pause, which keep their length in seconds.
 * The ones the scheduler has looked at, handed over or skipped as late, are left as they are, and so are the ones that
 * start before `edge`, the beat its look-ahead has reached. With nothing looked at yet, the whole run is laid out from
 * the start.
 */
function relay(run: Run, tempo: number, edge: number): void {
  const ratio = run.tempo / tempo;
  run.tempo = tempo;
  if (ratio === 1) return;
  const passed = Math.max(run.reached, edge);
  const ahead = run.placed
    .map((_, index) => index)
    .filter((index) => run.placed[index]!.time > passed + SAME_BEAT)
    .sort((a, b) => run.placed[a]!.time - run.placed[b]!.time || a - b);
  const first = ahead[0];
  if (first === undefined) return;
  const anchor = passed === Number.NEGATIVE_INFINITY ? 0 : run.placed[first]!.time;
  // beats of the cue and the pause before the event, which the ratio does not touch
  let fixed = 0;
  for (const index of ahead) {
    const was = run.placed[index]!;
    const seconds = lastsSeconds(run.list[index]!);
    run.placed[index] = {
      time: anchor + fixed + (was.time - anchor - fixed) * ratio,
      duration: seconds ? was.duration : was.duration * ratio,
    };
    if (seconds) fixed += was.duration;
  }
  run.endBeat = run.placed.reduce((end, p) => Math.max(end, p.time + p.duration), 0);
}

export function createPlayer(runtime: PlayerRuntime): Player {
  const eventListeners = new Set<(event: Event) => void>();
  const endListeners = new Set<() => void>();
  let current: Run | undefined;

  const notify = <A extends unknown[]>(listeners: ReadonlySet<(...args: A) => void>, ...args: A) => {
    for (const listener of [...listeners]) {
      try {
        listener(...args);
      } catch (error) {
        runtime.onError(error);
      }
    }
  };

  const stop = () => {
    const run = current;
    current = undefined;
    if (!run) return;
    run.scheduler?.stop();
    runtime.silence?.();
  };

  const play = async (events: readonly Event[], settings: Settings): Promise<void> => {
    stop();
    const list = [...events];
    const voices = voicesOf(list, settings.tempo);
    if (!list.some((event) => event.duration > 0)) {
      notify(endListeners);
      return;
    }

    const endBeat = cycleBeatsOf(voices);
    const slowest = Math.min(settings.tempo, SLOWEST_TEMPO);
    const run: Run = {
      list,
      placed: list.map(({ time, duration }) => ({ time, duration })),
      began: settings.tempo,
      tempo: settings.tempo,
      slowest,
      // room for the run at the slowest tempo, and a beat over for the rounding of the last end
      cycleBeats: Math.max(endBeat, 1) * (settings.tempo / slowest) + 1,
      endBeat,
      reached: Number.NEGATIVE_INFINITY,
      voices: voices.length,
      handedOver: 0,
      soundsEnd: 0,
    };
    current = run;

    const finish = () => {
      if (current !== run) return;
      current = undefined;
      run.scheduler?.stop();
      notify(endListeners);
    };

    const trigger: Trigger = (hap, deadline, duration, hapCps, time) => {
      if (current !== run) return;
      const begin = hap.whole?.begin.valueOf();
      // the pattern repeats every cycle, a run does not
      if (begin === undefined || begin >= 1) return;
      // A sound is timed at the tempo of the moment it is handed over, so a tempo change moves the sounds after
      // it and leaves the ones before. The run ends when the last of them does, which is known once all are here.
      // Until then the end is projected from this hap at the tempo in force and moves with it. The scheduler drops
      // the haps of a tick it runs late for, so a count that never completes must not leave the run open.
      run.soundsEnd = Math.max(run.soundsEnd, time + duration);
      run.handedOver++;
      run.reached = Math.max(run.reached, begin * run.cycleBeats);
      const endsAt =
        run.handedOver >= run.voices
          ? run.soundsEnd
          : Math.max(time + (run.endBeat / run.cycleBeats - begin) / hapCps, run.soundsEnd);
      if (run.endsAt === undefined || Math.abs(endsAt - run.endsAt) > SAME_MOMENT) {
        run.endsAt = endsAt;
        runtime.at(endsAt, () => {
          if (run.endsAt === endsAt) finish();
        });
      }
      // A glide's bend spans its note: the pattern holds it for the tempo the run began at, the hap for the tempo now.
      if (typeof hap.value["pattack"] === "number") hap.value["pattack"] = round(duration);
      const event = list[hap.context["event"] as number];
      if (event?.kind !== "pause") {
        try {
          const out = runtime.output(hap, deadline, duration, hapCps, time);
          if (out instanceof Promise) out.catch(runtime.onError);
        } catch (error) {
          runtime.onError(error);
        }
      }
      if (hap.context["tone"] !== 0) return;
      if (event === undefined) return;
      runtime.at(time, () => {
        if (current === run) notify(eventListeners, event);
      });
    };

    try {
      await runtime.prepare?.();
      if (current !== run) return;
      const scheduler = new runtime.core.Cyclist({
        getTime: () => runtime.now(),
        onTrigger: trigger,
        ...runtime.timers,
      });
      run.scheduler = scheduler;
      scheduler.setCps(cpsOf(run.began, run.cycleBeats));
      await scheduler.setPattern(patternOfRun(runtime.core, run), true);
    } catch (error) {
      if (current === run) current = undefined;
      throw error;
    }
  };

  return {
    play,
    stop,
    setTempo(tempo) {
      checkTempo(tempo);
      const run = current;
      if (!run) return;
      // the scheduler skips the haps of a tick it is late for, so what it has handed over is not all it has passed
      const looked = run.scheduler?.lastEnd;
      relay(run, Math.max(tempo, run.slowest), typeof looked === "number" && looked > 0 ? looked * run.cycleBeats : Number.NEGATIVE_INFINITY);
      // the pattern is swapped in place, so the scheduler goes on from where it is
      void run.scheduler?.setPattern(patternOfRun(runtime.core, run)).catch(runtime.onError);
    },
    onEvent(callback) {
      eventListeners.add(callback);
      return () => void eventListeners.delete(callback);
    },
    onEnd(callback) {
      endListeners.add(callback);
      return () => void endListeners.delete(callback);
    },
  };
}
