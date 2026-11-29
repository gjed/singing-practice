import * as core from "@strudel/core";
import { defaultSettings, expand, parse } from "../src/index.js";
import type { Event, Settings } from "../src/index.js";
import type { PlayerRuntime, StrudelHap, Trigger } from "../src/strudel.js";

/**
 * Copies of the two exercise files the adapter tests run at their defaults. They are inline so a change to
 * the library under `exercises/` does not move the expected numbers.
 */
export const MAJOR_ARPEGGIO = [
  "{title: Major arpeggio}",
  "{defaults: start=C3 end=G4 tempo=100 step=+1 direction=up-down}",
  "{param: scale = major | minor}",
  "{vowel: ah}",
  "{cue: [I:2]}",
  "[I] 1 3 5 3 | 1:2 r:2",
].join("\n");

export const SIREN = [
  "{title: Siren}",
  "{defaults: start=C3 end=C4 tempo=60 step=+2}",
  "{vowel: ng}",
  "{cue: [I:2]}",
  "[I] 1~8:4 8~1:4 | r:4",
].join("\n");

export function runOf(source: string, overrides: Partial<Settings> = {}): { events: Event[]; settings: Settings } {
  const result = parse(source);
  if (!result.ok) throw new Error(`does not parse: ${JSON.stringify(result.errors)}`);
  const settings = { ...defaultSettings(result.exercise), ...overrides };
  return { events: expand(result.exercise, settings), settings };
}

/** A hand-driven audio clock with timers, so a test plays minutes of music in no time and sees exact times. */
export class FakeClock {
  now = 0;
  private seq = 0;
  private timers: { id: number; at: number; every?: number; run: () => void }[] = [];

  setInterval = (run: () => void, milliseconds: number): unknown => {
    const id = ++this.seq;
    this.timers.push({ id, at: this.now + milliseconds / 1000, every: milliseconds / 1000, run });
    return id;
  };

  clearInterval = (id: unknown): void => {
    this.timers = this.timers.filter((t) => t.id !== id);
  };

  at = (time: number, run: () => void): void => {
    this.timers.push({ id: ++this.seq, at: time, run });
  };

  /** Runs every timer due up to `time`, earliest first, with `now` set to the moment each one is due. */
  advanceTo(time: number): void {
    for (;;) {
      const due = this.timers.filter((t) => t.at <= time).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      this.now = due.at;
      if (due.every === undefined) this.timers = this.timers.filter((t) => t !== due);
      else due.at += due.every;
      due.run();
    }
    this.now = time;
  }

  pending(): number {
    return this.timers.length;
  }
}

export interface Played {
  hap: StrudelHap;
  time: number;
  /** The audio clock when the output was called. */
  calledAt: number;
  duration: number;
  cps: number;
}

export interface FakeRuntime {
  runtime: PlayerRuntime;
  clock: FakeClock;
  /** Every hap given to the output, in call order. */
  played: Played[];
  errors: unknown[];
  silenced: number;
  prepared: number;
  /** Stops `prepare` from resolving until the returned function is called. */
  hold(): () => void;
}

export function fakeRuntime(coreApi: PlayerRuntime["core"] = core as unknown as PlayerRuntime["core"]): FakeRuntime {
  const clock = new FakeClock();
  let release: (() => void) | undefined;
  let gate: Promise<void> | undefined;
  const fake: FakeRuntime = {
    clock,
    played: [],
    errors: [],
    silenced: 0,
    prepared: 0,
    hold() {
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return () => release?.();
    },
    runtime: undefined as unknown as PlayerRuntime,
  };
  const output: Trigger = (hap, _deadline, duration, cps, time) => {
    fake.played.push({ hap, time, calledAt: clock.now, duration, cps });
  };
  fake.runtime = {
    core: coreApi,
    now: () => clock.now,
    at: (time, callback) => clock.at(time, callback),
    output,
    onError: (error) => fake.errors.push(error),
    async prepare() {
      fake.prepared++;
      await gate;
    },
    silence: () => {
      fake.silenced++;
    },
    timers: { setInterval: clock.setInterval, clearInterval: clock.clearInterval },
  };
  return fake;
}
