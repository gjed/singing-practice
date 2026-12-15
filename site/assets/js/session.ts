import type { Event } from "@singing-practice/engine";

/*
 * The parts of the session player that need no DOM: the strip's segments and the time left, the starting-note
 * ladder, and where End session goes. The player (player.ts) wires them to the page.
 *
 * A session is a list of items and the strip has one segment per item. An exercise page holds one exercise, so the
 * list has one item; a routine page (queue.ts) fills it with the exercises and pauses of its collection.
 */

export interface SessionItem {
  id: string;
  title: string;
  /** How long the item takes at the tempo now in force. */
  seconds: number;
}

export type SegmentState = "done" | "current" | "todo";

export interface Segment {
  id: string;
  title: string;
  /** The segment's share of the strip's width. */
  flex: number;
  state: SegmentState;
  /** How much of the segment is sung, 0 to 1. */
  fill: number;
}

const unit = (n: number): number => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

/** The strip: the items before `current` are full, `current` is `fraction` full, the ones after are empty. */
export function sessionSegments(items: readonly SessionItem[], current: number, fraction: number): Segment[] {
  return items.map((item, index) => ({
    id: item.id,
    title: item.title,
    flex: Math.max(item.seconds, 1),
    state: index < current ? "done" : index === current ? "current" : "todo",
    fill: index < current ? 1 : index === current ? unit(fraction) : 0,
  }));
}

/** The beats a run lasts: up to the end of its last event, count-in included. */
export function runBeats(events: readonly Event[]): number {
  return events.reduce((end, event) => Math.max(end, event.time + event.duration), 0);
}

export const beatsToSeconds = (beats: number, tempo: number): number => (tempo > 0 ? (beats * 60) / tempo : 0);

/**
 * The seconds a run lasts at `tempo` when `events` came from `expand` at `expanded`. A run lasts `runBeats` at the tempo
 * it was expanded at; at another tempo (a live change) every beat follows it but the cue and the pause after it, which keep
 * the seconds they have at `expanded`.
 */
export function runSeconds(events: readonly Event[], expanded: number, tempo: number): number {
  const fixed = events.reduce((sum, e) => (e.kind === "pause" || (e.kind === "chord" && e.cue) ? sum + e.duration : sum), 0);
  return beatsToSeconds(fixed, expanded) + beatsToSeconds(runBeats(events) - fixed, tempo);
}

/** The seconds still to sing: the rest of the current item and every item after it. */
export function secondsLeft(items: readonly SessionItem[], current: number, fraction: number): number {
  return items.reduce((sum, item, index) => {
    if (index < current) return sum;
    return sum + (index === current ? item.seconds * (1 - unit(fraction)) : item.seconds);
  }, 0);
}

/** `7:40`: whole seconds rounded up, so a run never reads 0:00 while it still sounds. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The beats sung `elapsedMs` after an event that fired at `beat`, at `tempo` beats a minute, never past `cap`. */
export const beatsAfter = (beat: number, elapsedMs: number, tempo: number, cap: number): number =>
  Math.min(Math.max(cap, beat), beat + (Math.max(elapsedMs, 0) / 1000) * (tempo / 60));

/** The start of the first event after `beat`, or `end` (the run's length) when none follows. */
export const nextStart = (events: readonly Event[], beat: number, end: number): number =>
  events.reduce((next, event) => (event.time > beat && event.time < next ? event.time : next), end);

/** One row of the ladder: the starting note `offset` steps above the current one, `undefined` when the run has none. `upcoming` is a note still to be sung. */
export interface LadderRow {
  offset: number;
  root: number | undefined;
  upcoming: boolean;
}

/**
 * The starting notes around the current one, highest first: `span` steps above it to `span` below. A step is the
 * Step setting, because that is the distance between the roots of a run. A note the run does not sing, past its first
 * or last root, is left empty, so the current note keeps its place in the middle. The ones the run has yet to sing, on the
 * side its next root lies (above the current note in a run going up, below it in one going down), are `upcoming`, which the ladder labels "Next".
 */
export function ladderRows(roots: readonly number[], repetition: number, step: number, span = 2): LadderRow[] {
  const current = roots[repetition];
  // Which way the next root lies from this one, so a run that goes up and back down marks only the side it is heading to.
  const ahead = Math.sign((roots[repetition + 1] ?? current ?? 0) - (current ?? 0));
  return Array.from({ length: 2 * span + 1 }, (_, index) => {
    const offset = span - index;
    const wanted = current === undefined ? undefined : current + offset * step;
    const root = wanted !== undefined && roots.includes(wanted) ? wanted : undefined;
    return { offset, root, upcoming: root !== undefined && ahead !== 0 && Math.sign(offset) === ahead && roots.slice(repetition + 1).includes(root) };
  });
}

/**
 * The sessionStorage key the library writes its address under, so End session can bring the filters back. It is
 * not a saved setting, lives for the tab only, and so is no key of the backup (storage.ts).
 */
export const LIBRARY_KEY = "singing-practice:library-address";

const withoutSlash = (path: string): string => path.replace(/\/+$/, "");

/**
 * Where End session goes: the page the visitor came from when that is Today, `home`, and otherwise `fallback`, the library (or the
 * Plan page, for the session of a plan), as the visitor left it when they came from it. The referrer carries the library's query
 * (its tab) but never a hash, so the filters come from `remembered`, the address the library last wrote, and are used only when that
 * address is the very page the visitor came from. Anything else is the plain `fallback`.
 */
export function endSessionHref(fallback: string, referrer: string, remembered: string | null, origin: string, home?: string): string {
  const parse = (address: string, page: string): URL | undefined => {
    try {
      const url = new URL(address, origin);
      return url.origin === origin && withoutSlash(url.pathname) === withoutSlash(page) ? url : undefined;
    } catch {
      return undefined;
    }
  };
  if (home !== undefined && referrer !== "" && parse(referrer, home)) return home;
  const came = referrer === "" ? undefined : parse(referrer, fallback);
  if (!came) return fallback;
  const last = remembered === null ? undefined : parse(remembered, fallback);
  return `${fallback}${came.search}${last && last.search === came.search ? last.hash : ""}`;
}

/** Keeps the library's address for the session while the visitor leaves it for an exercise. */
export function rememberLibrary(): void {
  addEventListener("pagehide", () => {
    try {
      sessionStorage.setItem(LIBRARY_KEY, `${location.pathname}${location.search}${location.hash}`);
    } catch {
      // Storage can be off; End session then returns to the library without its filters.
    }
  });
}

/** The address `rememberLibrary` kept, or `null`. */
export function rememberedLibrary(): string | null {
  try {
    return sessionStorage.getItem(LIBRARY_KEY);
  } catch {
    return null;
  }
}
