import type { Event } from "@singing-practice/engine";
import { t } from "./i18n";
import { readLatency, saveLatency } from "./latency";
import { startFeed } from "./mic-feed";
import type { Feed, Stopped } from "./mic-feed";
import { TOLERANCE_CENTS, centsFrom, detectPitch, follow, frequencyToMidi, tuneState } from "./pitch";
import type { Following, Tune } from "./pitch";
import { loadCheckWanted, saveCheckWanted } from "./pitch-setting";
import { remember, shouldAnnounce, targetAt, targetOf } from "./pitch-target";
import type { Announced, Sounding, Target } from "./pitch-target";
import { RecorderError, canRecord, measureLatency, newContext, openMic, stopStream } from "./recorder";
import type { Problem } from "./recorder";

/*
 * The pitch check of the player: the switch, the notice that asks for headphones, the indicator and the messages, in the
 * `[data-pitch]` section of the page. The detection is pitch.ts, the choice of the note to compare with pitch-target.ts, the
 * frames of the microphone mic-feed.ts, the choice kept in pitch-setting.ts; this ties them to the page.
 *
 * Off by default. The switch is the singer's wish for the check, kept on the device, and it never opens the microphone: with it
 * on, the player shows the headphones requirement and the privacy line with a Start the microphone button, and the browser is
 * asked for the microphone only when that button is pressed. That holds on a later visit too, when the saved choice is already
 * on: the check is shown ready, and nothing is asked until the singer presses the button. The microphone is let go (every track
 * stopped, so the browser's recording indicator goes off) when the switch is turned off, when the queue has played to its end,
 * and when the page is left or hidden for good.
 *
 * Messages, never errors: a refused microphone, none found, a browser that cannot, a stream that ends and a read that fails each
 * say what happened in the page, and the player goes on as it did. The indicator is one fixed-size row that sits under the
 * practice panel, so it moves nothing above it; it shows the distance in cents from the note, a word for the state and a needle
 * on a short scale, and it is hidden from assistive technology in favour of a polite live region that says the state when it
 * changes, no more often than every two seconds.
 */

/** The message of a way the microphone can fail to open. */
const PROBLEMS: Readonly<Partial<Record<Problem, string>>> = {
  unsupported: "pitchUnsupported",
  denied: "pitchDenied",
  missing: "pitchMissing",
};

const STATE_KEY: Readonly<Record<Tune, string>> = { "in-tune": "pitchStateInTune", sharp: "pitchStateSharp", flat: "pitchStateFlat" };
const SAY_KEY: Readonly<Record<Tune, string>> = { "in-tune": "pitchSayInTune", sharp: "pitchSaySharp", flat: "pitchSayFlat" };

/** The scale of the needle, in cents either side of the note. A voice further off pins the needle to the end and the text says how far. */
const SCALE_CENTS = 100;

interface Mic {
  stream: MediaStream;
  context: AudioContext;
  feed: Feed;
}

export interface PitchCheck {
  /** Tells the check that a note of the run is sounding, as the player's `onEvent` does. */
  heard(event: Event, tempo: number): void;
  /** Tells the check whether a run is playing. A run starting or ending forgets the notes remembered. */
  running(on: boolean): void;
  /** The queue played to its end: lets the microphone go. The check stays on and ready. */
  finish(): void;
}

const must = <T extends Element>(root: ParentNode, selector: string): T => {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`pitch check markup is missing ${selector}`);
  return found;
};

/** `+12`, `-7`, `0`: the signed whole cents, with a true minus sign. */
const signed = (cents: number): string => {
  const whole = Math.round(cents);
  return whole > 0 ? `+${whole}` : whole < 0 ? `\u2212${-whole}` : "0";
};

/** Wires the `[data-pitch]` section `root`. */
export function startPitchCheck(root: HTMLElement): PitchCheck {
  const switchButton = must<HTMLButtonElement>(root, "[data-pitch-switch]");
  const onOff = must<HTMLElement>(root, "[data-pitch-onoff]");
  const reading = must<HTMLElement>(root, "[data-pitch-reading]");
  const needle = must<HTMLElement>(root, "[data-pitch-needle]");
  const text = must<HTMLElement>(root, "[data-pitch-text]");
  const notice = must<HTMLElement>(root, "[data-pitch-notice]");
  const startButton = must<HTMLButtonElement>(root, "[data-pitch-start]");
  const message = must<HTMLElement>(root, "[data-pitch-message]");
  const live = must<HTMLElement>(root, "[data-pitch-live]");

  // A browser that cannot open a microphone here says so when the check is turned on, and has no Start button to press.
  const supported = canRecord();
  let wanted = loadCheckWanted();
  let mic: Mic | undefined;
  let starting = false;
  // Counts starts and stops, so a microphone that arrives after the switch was turned off is let go at once.
  let attempt = 0;
  let playing = false;
  let latency = 0;
  let history: Sounding[] = [];
  let following: Following = {};
  let lastTarget: Target;
  let announced: Announced | undefined;
  let shownText = "";
  let shownState = "";
  let shownPosition = -1;

  function say(key: string | undefined): void {
    message.textContent = key === undefined ? "" : t(key);
  }

  /** What the indicator reads: a text, the state for the page's styling, and where the needle stands (0 to 1) or nothing. */
  function paint(content: string, state: string, position?: number): void {
    if (content !== shownText) text.textContent = shownText = content;
    if (state !== shownState) reading.dataset["state"] = shownState = state;
    const place = position === undefined ? -1 : Math.round(position * 200) / 200;
    if (place !== shownPosition) {
      shownPosition = place;
      if (place < 0) needle.style.removeProperty("--pos");
      else needle.style.setProperty("--pos", String(place));
    }
  }

  /** The row for the check as it is: off, ready, waiting for the microphone or listening, and what the indicator says when nothing is sung. */
  function render(): void {
    const on = wanted;
    switchButton.setAttribute("aria-checked", String(on));
    onOff.textContent = t(on ? "pitchOn" : "pitchOff");
    root.toggleAttribute("data-on", on);
    notice.hidden = !on;
    const hadFocus = document.activeElement === startButton;
    startButton.hidden = mic !== undefined || !supported;
    // Not `disabled`: a disabled button gives up the focus before the code below can pass it on.
    startButton.setAttribute("aria-disabled", String(starting));
    startButton.textContent = t(starting ? "pitchStarting" : "pitchStart");
    // A button that goes away takes the focus with it: it goes to the switch, which is what the singer pressed first.
    if (hadFocus && startButton.hidden) switchButton.focus();
    if (!on || mic === undefined) paint("", "off");
    else if (!playing) paint(t("pitchIdle"), "idle");
    else paint("\u2014", "none");
  }

  function releaseMic(): void {
    attempt++;
    starting = false;
    const open = mic;
    mic = undefined;
    following = {};
    lastTarget = undefined;
    if (open) {
      open.feed.stop();
      stopStream(open.stream);
      void open.context.close().catch(() => undefined);
    }
  }

  function stopped(reason: Stopped): void {
    releaseMic();
    say(reason === "ended" ? "pitchEnded" : "pitchReadFailed");
    render();
  }

  /** One frame of the microphone, at `at` ms on the clock of `performance.now()`. */
  function frame(samples: Float32Array, sampleRate: number, at: number): void {
    const target = targetAt(history, at, latency);
    if (target !== lastTarget) {
      following = {};
      lastTarget = target;
    }
    let cents: number | undefined;
    if (typeof target === "number") {
      const pitch = detectPitch(samples, sampleRate);
      if (pitch) cents = centsFrom(frequencyToMidi(pitch.frequency), target);
    }
    following = follow(following, at, cents);
    if (!playing) {
      paint(t("pitchIdle"), "idle");
      return;
    }
    if (following.cents === undefined) {
      paint(target === "glide" ? t("pitchGlide") : target === undefined ? "\u2014" : t("pitchSing"), target === undefined ? "none" : "quiet");
      return;
    }
    // The state is worked out from the whole cents shown, so a number the page calls in tune is never labelled sharp or flat.
    const whole = Math.round(following.cents);
    const state = tuneState(whole, TOLERANCE_CENTS);
    paint(t("pitchShow", { cents: signed(following.cents), state: t(STATE_KEY[state]) }), state, (Math.max(-SCALE_CENTS, Math.min(SCALE_CENTS, following.cents)) + SCALE_CENTS) / (2 * SCALE_CENTS));
    if (shouldAnnounce(announced, state, at)) {
      announced = { state, at };
      live.textContent = t(SAY_KEY[state], { cents: Math.abs(whole) });
    }
  }

  /** Asks for the microphone, which the singer's press of Start allows, measures the device's latency the first time and starts reading. */
  async function start(): Promise<void> {
    if (mic !== undefined || starting || !wanted) return;
    starting = true;
    const mine = ++attempt;
    say(undefined);
    render();
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    try {
      stream = await openMic();
      if (mine !== attempt) {
        stopStream(stream);
        return;
      }
      context = newContext();
      await context.resume();
      const kept = readLatency();
      if (kept) latency = kept.seconds;
      else {
        // The first time on this device: measured with the microphone open, as the Studio does, and kept for both. A device that reports
        // nothing measures 0 and keeps 0: the note sounding now is then the one compared with.
        try {
          latency = await measureLatency(context, stream);
          saveLatency(latency, new Date());
        } catch {
          latency = 0;
        }
      }
      if (mine !== attempt) {
        stopStream(stream);
        void context.close().catch(() => undefined);
        return;
      }
      history = [];
      following = {};
      lastTarget = undefined;
      announced = undefined;
      mic = { stream, context, feed: startFeed(stream, context, frame, stopped) };
      starting = false;
      live.textContent = t("pitchMicOn");
    } catch (error) {
      stopStream(stream);
      void context?.close().catch(() => undefined);
      if (mine !== attempt) return;
      starting = false;
      say(error instanceof RecorderError ? (PROBLEMS[error.reason] ?? "pitchFailed") : "pitchFailed");
    }
    render();
  }

  function turn(on: boolean): void {
    wanted = on;
    saveCheckWanted(on);
    if (!on) releaseMic();
    say(on && !supported ? "pitchUnsupported" : undefined);
    render();
  }

  switchButton.addEventListener("click", () => turn(!wanted));
  startButton.addEventListener("click", () => void start());
  // The microphone is let go when the page is left, even to the back-forward cache, where a page that kept it would keep the browser's recording indicator on.
  addEventListener("pagehide", () => releaseMic());
  addEventListener("pageshow", (event) => {
    if (event.persisted) render();
  });

  root.hidden = false;
  if (wanted && !supported) say("pitchUnsupported");
  render();

  return {
    heard(event, tempo) {
      const entry = mic === undefined ? undefined : targetOf(event, tempo);
      if (entry) history = remember(history, performance.now(), entry.target, entry.lengthMs);
    },
    running(on) {
      playing = on;
      history = [];
      following = {};
      lastTarget = undefined;
      announced = undefined;
      render();
    },
    finish() {
      if (mic === undefined && !starting) return;
      releaseMic();
      render();
    },
  };
}
