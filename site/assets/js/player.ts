import { createPlayer, expand, formatNote, hasRepetition, parse, toStrudelCode } from "@singing-practice/engine";
import type { Event, GlideEvent, NoteEvent, Player, Settings, SettingsLayer } from "@singing-practice/engine";
import { eventLabel, labelModeOf, rootLabel, rootsOf, scaleOf } from "./labels";
import type { LabelMode } from "./labels";
import { t } from "./i18n";
import { isRestart, keyBelongsTo, nudge } from "./keys";
import { loopOf, planRange, savedRange, searchWith, urlLayer } from "./layers";
import type { RangeNotice } from "./layers";
import { createPanel, settingsSummary } from "./panel";
import { loadRange } from "./range";
import { afterPass, createAddressWriter, markHolder, passSettings, pendingChange, statusKey, withLiveTempo } from "./run";
import type { Phase } from "./run";
import { STAFF_LINES, ledgerSteps, placeRepetition, positionText, staffGeometry, tickStates } from "./staff";
import { screenWake } from "./wake-lock";

/*
 * The player page. The page carries the exercise's `.vex` text and the URL of the sample map; everything
 * else happens here: parse, resolve the settings the panel shows, expand, then play through the engine's
 * Strudel adapter.
 *
 * A change in the panel does not touch a run in progress: the run goes on with the settings it started with,
 * except for the tempo, which goes live through the player's `setTempo` from the next notes, without a restart.
 * The Restart button (or R) stops it and plays from the first root with the settings now in the panel; while a
 * change waits, the button is marked and the status says so (run.ts). With Loop on, the end of a pass starts the
 * next one with the settings of that moment, and only Stop (or Space) ends the run; the count-in plays on the
 * first pass only. While nothing plays, the roots, the notes and the Strudel code follow the panel at once. A
 * saved range too narrow for the exercise gives way to the exercise's own `{defaults}` range (layers.ts
 * `planRange`), and the page says so under the staff; a range set in the panel or the URL is kept as set and
 * the same place says no repetition fits. The settings come from the layers of docs/vex-format.md: `{defaults}`,
 * the saved range (localStorage), the URL query, and the panel, which writes its values back into the query with
 * `replaceState`, once the panel has been still for a moment (run.ts `createAddressWriter`). The keyboard
 * shortcuts are in keys.ts, the screen wake lock in wake-lock.ts.
 *
 * The practice view follows the run through the engine's `onEvent`: the repetition's notes on the staff
 * (staff.ts), the one sounding, the vowel or syllable sung, and one tick per repetition with a "3 / 20" position.
 * On a phone the settings are a bottom sheet that the Settings bar opens and closes; Escape closes it.
 *
 * Strudel is a separate bundle (runtime.ts) that is imported on the first click, so a page that is only read
 * never fetches it or the piano samples.
 *
 * Nothing here evaluates text. The Strudel code shown on the page is `toStrudelCode`'s output set as text.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`player markup is missing ${selector}`);
  return element;
}

function start(page: HTMLElement): void {
  const text = (name: string) => page.dataset[name] ?? "";
  const playButton = must<HTMLButtonElement>(page, "[data-play]");
  const stopButton = must<HTMLButtonElement>(page, "[data-stop]");
  const restartButton = must<HTMLButtonElement>(page, "[data-restart]");
  const modeButtons = [...page.querySelectorAll<HTMLButtonElement>("[data-label-mode]")];
  const status = must<HTMLElement>(page, "[data-status]");
  const rootsView = must<HTMLElement>(page, "[data-roots]");
  const notesView = must<HTMLElement>(page, "[data-notes]");
  const staffView = must<HTMLElement>(page, "[data-staff]");
  const progressView = must<HTMLElement>(page, "[data-progress]");
  const positionView = must<HTMLElement>(page, "[data-position]");
  const vowelViews = [...page.querySelectorAll<HTMLElement>("[data-vowel]")];
  const summaryView = must<HTMLElement>(page, "[data-summary]");
  const sheet = must<HTMLElement>(page, "[data-sheet]");
  const sheetToggle = must<HTMLButtonElement>(page, "[data-sheet-toggle]");
  const useRangeButton = must<HTMLButtonElement>(page, "[data-use-range]");
  const settingsStatus = must<HTMLElement>(page, "[data-settings-status]");
  const rangeNote = must<HTMLElement>(page, "[data-range-note]");
  const code = must<HTMLElement>(page, "[data-code]");

  const parsed = parse(page.dataset["source"] ?? "");
  if (!parsed.ok) {
    status.textContent = t("invalid");
    playButton.disabled = true;
    return;
  }
  const { exercise } = parsed;

  /** Everything one run needs, from one set of settings. */
  const planOf = (settings: Settings) => {
    const events = expand(exercise, settings);
    const scale = scaleOf(settings);
    const sung = events.filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide");
    return { settings, events, roots: rootsOf(events), scale, sung, geometry: staffGeometry(sung, scale) };
  };
  type Plan = ReturnType<typeof planOf>;

  const below = { saved: savedRange(), url: urlLayer(location.search) };
  /** The run the panel asks for: a saved range too narrow for this exercise gives way to the exercise's own. */
  const rangeOf = (layer: SettingsLayer) => planRange(exercise, { ...below, panel: layer });

  /** The notice under the staff: empty, and hidden, while the range leaves a repetition. */
  function showRangeNote(notice: RangeNotice | undefined, settings: Settings): void {
    rangeNote.hidden = notice === undefined;
    rangeNote.textContent =
      notice === undefined
        ? ""
        : t(notice.kind === "saved" ? "rangeFallback" : "rangeTooNarrow", {
            needed: notice.needed,
            available: notice.available,
            start: formatNote(settings.start),
            end: formatNote(settings.end),
          });
  }

  // `next` is what the panel says now and what the next Play runs; `shown` is what the page displays.
  let next: Plan;
  let shown: Plan;
  // The address follows the panel, so a reload or a shared link keeps the settings. No history entry. The run does
  // not depend on the address, and a burst of changes (a held key, a dragged slider) is one write.
  const address = createAddressWriter((query) =>
    history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`),
  );
  addEventListener("pagehide", address.flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") address.flush();
  });
  const panel = createPanel({
    root: must<HTMLElement>(page, "[data-settings]"),
    exercise,
    below,
    played: (layer) => rangeOf(layer).settings,
    ignoredText: t("settingIgnored"),
    onChange(_settings, layer) {
      const { settings, notice } = rangeOf(layer);
      next = planOf(settings);
      code.textContent = toStrudelCode(next.events, next.settings);
      showSummary(settings);
      showRangeNote(notice, settings);
      if (phase === "idle") idle();
      else {
        syncTempo();
        showStatus();
      }
      address.schedule(searchWith(location.search, layer));
    },
  });
  const first = rangeOf(panel.layer());
  next = shown = planOf(first.settings);
  showRangeNote(first.notice, first.settings);
  code.textContent = toStrudelCode(next.events, next.settings);

  /** The collapsed bottom sheet's one line: the range, the tempo and the direction now in the panel. */
  function showSummary(settings: Settings): void {
    const direction = page.querySelector('[data-setting="direction"] [aria-pressed="true"]')?.textContent ?? settings.direction;
    summaryView.textContent = settingsSummary(settings, t("bpm"), direction);
  }
  showSummary(next.settings);

  const chips = new Map<Event, HTMLElement>();
  let cueBox: HTMLElement | undefined;
  // The page language says how notes are named until a chip is pressed: solfège in Italian, letters in English.
  let mode: LabelMode = labelModeOf(t("defaultNoteLabels"));
  for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset["labelMode"] === mode));
  let repetition = 0;
  let current: Event | undefined;

  function renderRoots(): void {
    const slots = [
      ["previous", shown.roots[repetition - 1]],
      ["current", shown.roots[repetition]],
      ["next", shown.roots[repetition + 1]],
    ] as const;
    rootsView.replaceChildren(
      ...slots.map(([name, root]) => {
        const item = document.createElement("span");
        item.className = `root root-${name}`;
        item.textContent = root === undefined ? "" : rootLabel(root, mode, shown.scale);
        return item;
      }),
    );
  }

  const isSung = (event: Event | undefined): event is NoteEvent | GlideEvent =>
    event?.kind === "note" || event?.kind === "glide";

  /** The cue is the chord that sounds before the first note of its repetition; a chord under the notes is not. */
  const isCue = (event: Event): boolean =>
    event.kind === "chord" && event.time < (shown.geometry.starts[event.repetition] ?? 0);

  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, vars: Record<string, number> = {}) => {
    const created = document.createElement(tag);
    created.className = className;
    for (const [name, value] of Object.entries(vars)) created.style.setProperty(`--${name}`, String(value));
    return created;
  };

  function renderNotes(): void {
    chips.clear();
    const { geometry, scale } = shown;
    const root = shown.roots[repetition];
    const placed = placeRepetition(shown.sung, repetition, geometry, scale);
    const hasCue = shown.settings.cue && exercise.cue !== undefined;
    staffView.style.setProperty("--low", String(geometry.low));
    staffView.style.setProperty("--high", String(geometry.high));
    staffView.classList.toggle("has-cue", hasCue);

    const decoration: HTMLElement[] = STAFF_LINES.map((step) => element("span", "staff-line", { s: step }));
    const items = placed.map(({ event, step, toStep, left, width }) => {
      const top = Math.max(step, toStep ?? step);
      for (const ledger of new Set([...ledgerSteps(step), ...ledgerSteps(toStep ?? step)]))
        decoration.push(element("span", "ledger", { x: left, w: width, s: ledger }));
      const item = element("li", event.kind === "glide" ? "note note-glide" : "note", {
        x: left,
        w: width,
        s: top,
        n: Math.abs((toStep ?? step) - step),
      });
      item.textContent = root === undefined ? "" : eventLabel(event, root, scale, mode);
      if (event === current) item.setAttribute("aria-current", "true");
      chips.set(event, item);
      return item;
    });
    notesView.replaceChildren(...items);

    cueBox = undefined;
    if (hasCue && exercise.cue) {
      cueBox = element("div", "cue");
      cueBox.textContent = `${t("cue")} [${exercise.cue.numeral}${exercise.cue.quality}]`;
      if (current && isCue(current)) cueBox.setAttribute("aria-current", "true");
      decoration.push(cueBox);
    }
    staffView.replaceChildren(...decoration, notesView);
  }

  function renderProgress(): void {
    const total = shown.roots.length;
    progressView.replaceChildren(
      ...tickStates(total, repetition).map((state, index) => {
        const tick = element("span", "tick");
        tick.dataset["state"] = state;
        const root = shown.roots[index];
        if (root !== undefined) tick.title = rootLabel(root, mode, shown.scale);
        return tick;
      }),
    );
    positionView.textContent = total > 0 ? positionText(repetition, total) : "";
    progressView.hidden = total === 0;
    progressView.setAttribute("aria-valuemax", String(total));
    progressView.setAttribute("aria-valuenow", String(repetition + 1));
    progressView.setAttribute(
      "aria-valuetext",
      t("runPosition", { n: repetition + 1, total }),
    );
  }

  /** The syllable of the note sounding, or of the first note of the repetition while nothing sounds yet. */
  function renderVowel(): void {
    const sounding = isSung(current) ? current : shown.sung.find((event) => event.repetition === repetition);
    const syllable = sounding?.syllable;
    for (const view of vowelViews) view.textContent = syllable === undefined ? "" : `“${syllable}”`;
  }

  function show(rep: number, event?: Event): void {
    repetition = rep;
    current = event;
    renderRoots();
    renderProgress();
    renderNotes();
    renderVowel();
  }

  /** Moves the sounding mark to `event` without redrawing the repetition. */
  function sound(event: Event): void {
    event = markHolder(current, event, isCue(event));
    if (event === current) return;
    if (current) {
      chips.get(current)?.removeAttribute("aria-current");
      if (isCue(current)) cueBox?.removeAttribute("aria-current");
    }
    current = event;
    chips.get(event)?.setAttribute("aria-current", "true");
    if (isCue(event)) cueBox?.setAttribute("aria-current", "true");
    renderVowel();
  }

  // Where a run is, from Play to its end or Stop, and the settings the pass in progress was taken from.
  let phase: Phase = "idle";
  let started: Settings | undefined;

  const isRunning = () => phase !== "idle";

  /**
   * Gives the run in progress the tempo the panel has now. Only a tempo goes live: the rest of the panel stays
   * pending, and `started` takes the new tempo so that a tempo-only change is not pending. While the piano loads
   * there is nothing to change yet; `play` calls this again once the run has begun.
   */
  function syncTempo(): void {
    if (phase !== "playing" || !started || started.tempo === next.settings.tempo) return;
    started = withLiveTempo(started, next.settings);
    player?.setTempo(started.tempo);
  }

  const awake = screenWake();
  const loopNow = () => loopOf({ ...below.url, ...panel.layer() });

  /** The status line, and the mark on Restart, for the run and the panel as they are now. */
  function showStatus(): void {
    const pending = pendingChange(started, next.settings);
    restartButton.toggleAttribute("data-pending", pending);
    const key = statusKey(phase, pending, loopNow());
    const text = key === undefined ? "" : t(key);
    // The same text again would be announced again by a screen reader.
    if (status.textContent !== text) status.textContent = text;
  }

  function idle(): void {
    phase = "idle";
    started = undefined;
    awake.off();
    shown = next;
    // A disabled button gives up the focus, so it goes to the one that takes over: Space and Tab carry on from there.
    const toPlay = document.activeElement === stopButton || document.activeElement === restartButton;
    playButton.disabled = false;
    stopButton.disabled = true;
    restartButton.disabled = true;
    if (toPlay) playButton.focus();
    showStatus();
    show(0);
  }

  for (const button of modeButtons)
    button.addEventListener("click", () => {
      mode = button.dataset["labelMode"] as LabelMode;
      for (const other of modeButtons) other.setAttribute("aria-pressed", String(other === button));
      show(repetition, current);
    });

  useRangeButton.addEventListener("click", () => {
    const saved = loadRange();
    if (saved) panel.apply({ start: saved.start, end: saved.end });
    else settingsStatus.textContent = t("noSavedRange");
  });

  const setSheet = (open: boolean) => {
    sheet.toggleAttribute("data-open", open);
    sheetToggle.setAttribute("aria-expanded", String(open));
  };
  sheetToggle.addEventListener("click", () => setSheet(sheetToggle.getAttribute("aria-expanded") !== "true"));
  sheet.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !sheet.hasAttribute("data-open")) return;
    setSheet(false);
    sheetToggle.focus();
  });
  // The appearance controls live in the masthead; on a phone they move into the settings sheet. It is the one
  // element either way, so theme.ts keeps its listeners and the saved state.
  const appearance = document.querySelector<HTMLElement>("[data-appearance]");
  if (appearance?.parentElement) {
    const home = { parent: appearance.parentElement, next: appearance.nextSibling };
    const body = must<HTMLElement>(sheet, ".settings-body");
    const phone = window.matchMedia("(max-width: 600px)");
    const place = () => {
      if (phone.matches) body.insertBefore(appearance, body.querySelector(".fold"));
      else home.parent.insertBefore(appearance, home.next);
    };
    phone.addEventListener("change", place);
    place();
  }
  document.addEventListener("click", (event) => {
    if (sheet.hasAttribute("data-open") && !sheet.contains(event.target as Node | null)) setSheet(false);
  });

  let player: Player | undefined;
  // Counts plays and stops, so a play that was stopped while its sounds loaded does nothing when they arrive.
  let run = 0;

  async function ensurePlayer(): Promise<Player> {
    if (player) return player;
    const { loadStrudelRuntime } = (await import(text("runtime"))) as typeof import("./runtime");
    const runtime = await loadStrudelRuntime({ samples: text("samples") });
    const created = createPlayer(runtime);
    created.onEvent((event) => {
      if (event.kind === "click") return;
      if (event.repetition !== repetition) show(event.repetition, event);
      else sound(event);
    });
    created.onEnd(() => {
      const after = afterPass(loopNow(), hasRepetition(next.events));
      if (after === "again") {
        void play(true);
        return;
      }
      idle();
      if (after === "blocked") status.textContent = rangeNote.textContent || t("noRepetition");
    });
    player = created;
    return created;
  }

  /** Starts a run from the first root with the settings now in the panel; `again` is a pass of a loop after the first. */
  async function play(again = false): Promise<void> {
    const mine = ++run;
    if (!hasRepetition(next.events)) {
      idle();
      status.textContent = rangeNote.textContent || t("noRepetition");
      return;
    }
    const base = next.settings;
    const plan = (shown = again && base.countIn > 0 ? planOf(passSettings(base, true)) : next);
    started = base;
    phase = player ? "playing" : "loading";
    show(0);
    const toStop = document.activeElement === playButton;
    playButton.disabled = true;
    stopButton.disabled = false;
    restartButton.disabled = false;
    if (toStop) stopButton.focus();
    showStatus();
    try {
      const ready = await ensurePlayer();
      if (mine !== run) return;
      phase = "playing";
      const playing = ready.play(plan.events, plan.settings);
      syncTempo();
      showStatus();
      await playing;
      if (mine === run && isRunning()) awake.on();
    } catch (error) {
      console.error(error);
      if (mine !== run) return;
      idle();
      status.textContent = t("failed");
    }
  }

  function stop(): void {
    run++;
    player?.stop();
    idle();
  }

  /** Stops the run and plays again from the first root. The wake lock is not let go in between. */
  function restart(): void {
    if (phase === "idle") return;
    run++;
    player?.stop();
    void play();
  }

  playButton.addEventListener("click", () => void play());
  stopButton.addEventListener("click", stop);
  restartButton.addEventListener("click", restart);

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (keyBelongsTo(event.target as Element | null, event.key)) return;
    if (event.key === " ") {
      event.preventDefault();
      if (phase !== "idle") stop();
      else void play();
      return;
    }
    if (isRestart(event.key)) {
      if (phase === "idle") return;
      event.preventDefault();
      restart();
      return;
    }
    const patch = nudge(event.key, rangeOf(panel.layer()).settings);
    if (patch) {
      event.preventDefault();
      panel.apply(patch);
    }
  });

  idle();
}

const page = document.querySelector<HTMLElement>("[data-player]");
if (page) start(page);
