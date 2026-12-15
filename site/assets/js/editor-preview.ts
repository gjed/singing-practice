import { createPlayer, expand, hasRepetition } from "@singing-practice/engine";
import type { Event, Exercise, GlideEvent, NoteEvent, Player, Settings, SettingsLayer } from "@singing-practice/engine";
import { t } from "./i18n";
import { eventLabel, rootLabel, rootsOf, scaleOf, startLabelMode } from "./labels";
import { savedRange } from "./layers";
import { createPanel } from "./panel";
import { isCueChord } from "./run";
import { withRange } from "./share";
import type { Panel } from "./panel";
import { guideHeights, patternGeometry, placeRepetition, positionText } from "./pattern";
import { guideLine, makeCueBox, noteItem, showProgress } from "./pattern-view";
import { contourOf, contourText } from "./contour-words";

/*
 * The editor's live preview: the pattern of the exercise as it stands, the settings that run it and Play. It is
 * the player page's pipeline over an exercise that changes: `expand` with the settings the panel gives, the pattern
 * from pattern.ts, sound from the engine's Strudel adapter. Strudel is a separate bundle that loads on the first
 * Play, so the page does not fetch it or the piano samples until then.
 *
 * `show` takes the exercise to preview, or nothing while the text has errors. It stops a run in progress and
 * rebuilds the settings panel, which makes its `{param}` controls from the exercise. The values the singer set
 * stay: they go to the new panel as a layer below it, so a tempo or a range survives an edit.
 *
 * Nothing here evaluates text. The exercise is parsed data and the adapter builds its pattern by calling Strudel's
 * API with plain values.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`editor markup is missing ${selector}`);
  return element;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, vars: Record<string, number> = {}) => {
  const created = document.createElement(tag);
  created.className = className;
  for (const [name, value] of Object.entries(vars)) created.style.setProperty(`--${name}`, String(value));
  return created;
};

export interface Preview {
  /** The exercise to show and play, or `undefined` when there is none to preview. */
  show(exercise: Exercise | undefined): void;
  /** The settings a share link carries: what the singer set, and both ends of the played range when either was set. Nothing from My range or `{defaults}` otherwise. */
  layer(): SettingsLayer;
  /** Takes the settings of a share link, for the next exercise `show` gets. They replace the ones the singer set. */
  configure(layer: SettingsLayer): void;
  /** The root of the first repetition and the scale the preview plays now, which is what the grid's rows are named from; `undefined` when nothing plays. */
  tonic(): Tonic | undefined;
}

export interface Tonic {
  root: number;
  scale: readonly number[];
}

/** `onTonic` is called when the root or the scale the preview plays changes, for a view that names notes from them. */
export function createPreview(page: HTMLElement, onTonic?: () => void): Preview {
  const playButton = must<HTMLButtonElement>(page, "[data-play]");
  const stopButton = must<HTMLButtonElement>(page, "[data-stop]");
  const status = must<HTMLElement>(page, "[data-status]");
  const staffView = must<HTMLElement>(page, "[data-staff]");
  const notesView = must<HTMLElement>(page, "[data-notes]");
  const positionView = must<HTMLElement>(page, "[data-position]");
  const note = must<HTMLElement>(page, "[data-preview-note]");
  const host = must<HTMLElement>(page, "[data-settings-host]");
  const template = must<HTMLTemplateElement>(page, "[data-settings-template]");

  const mode = startLabelMode(t("defaultNoteLabels"));

  let exercise: Exercise | undefined;
  let panel: Panel | undefined;
  // What the singer set in earlier panels: the layer under the one that is on the page now.
  let carried: SettingsLayer = {};

  const planOf = (ex: Exercise, settings: Settings) => {
    const events = expand(ex, settings);
    const scale = scaleOf(settings);
    const sung = events.filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide");
    // As written, for the words that say how the view is sung (contour-words.ts).
    const written = expand(ex, settings, { written: true }).filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide");
    return { exercise: ex, settings, events, roots: rootsOf(events), scale, sung, written, geometry: patternGeometry(sung) };
  };
  type Plan = ReturnType<typeof planOf>;

  // `next` is what the panel says now and what Play runs; `shown` is what the pattern displays.
  let next: Plan | undefined;
  let shown: Plan | undefined;
  const tonicOf = (): Tonic | undefined => {
    const root = next?.roots[0];
    return next === undefined || root === undefined ? undefined : { root, scale: next.scale };
  };
  let tonicKey = "";
  const tonicChanged = (): void => {
    const now = tonicOf();
    const key = now === undefined ? "" : `${now.root}:${now.scale.join(",")}`;
    if (key === tonicKey) return;
    tonicKey = key;
    onTonic?.();
  };
  let playing = false;
  let repetition = 0;
  let current: Event | undefined;
  const chips = new Map<Event, HTMLElement>();
  let cueBox: HTMLElement | undefined;

  const isCue = isCueChord;

  function renderPattern(): void {
    chips.clear();
    // The box is made again for each repetition: the focus a keyboard user has put on it goes to the new one.
    const cueHadFocus = cueBox !== undefined && document.activeElement === cueBox;
    cueBox = undefined;
    const plan = shown;
    if (!plan || plan.sung.length === 0) {
      staffView.replaceChildren(notesView);
      notesView.replaceChildren();
      notesView.setAttribute("aria-label", t("notes"));
      staffView.classList.remove("has-cue");
      return;
    }
    const { geometry, scale } = plan;
    const root = plan.roots[repetition];
    const placed = placeRepetition(plan.sung, repetition, geometry);
    const hasCue = plan.settings.cue && plan.exercise.cue !== undefined;
    staffView.classList.toggle("has-cue", hasCue);

    const decoration: HTMLElement[] = guideHeights(geometry).map(guideLine);
    const items = placed.map((note) => {
      const item = noteItem(note, root === undefined ? "" : eventLabel(note.event, root, scale, mode), (from, to) => t("glideNote", { from, to }));
      if (note.event === current) item.setAttribute("aria-current", "true");
      chips.set(note.event, item);
      return item;
    });
    notesView.replaceChildren(...items);
    const sungNow = plan.written.filter((event) => event.repetition === repetition);
    notesView.setAttribute("aria-label", sungNow.length === 0 ? t("notes") : `${t("notes")}: ${contourText(contourOf(sungNow, plan.exercise.facets.technique, plan.settings.params["articulation"]), t)}`);
    showProgress(chips, current);

    if (hasCue && plan.exercise.cue) {
      cueBox = makeCueBox(t("cue"), `${plan.exercise.cue.numeral}${plan.exercise.cue.quality}`);
      if (current && isCue(current)) cueBox.setAttribute("aria-current", "true");
      decoration.push(cueBox);
    }
    staffView.replaceChildren(...decoration, notesView);
    if (cueHadFocus) cueBox?.focus({ preventScroll: true });
  }

  function renderPosition(): void {
    const total = shown?.roots.length ?? 0;
    const root = shown?.roots[repetition];
    positionView.textContent = total > 0 && root !== undefined ? `${rootLabel(root, mode, shown?.scale)} · ${positionText(repetition, total)}` : "";
  }

  function showRepetition(rep: number, event?: Event): void {
    repetition = rep;
    current = event;
    renderPattern();
    renderPosition();
  }

  /** Moves the sounding mark to `event` without redrawing the repetition. */
  function sound(event: Event): void {
    if (current) {
      chips.get(current)?.removeAttribute("aria-current");
      if (isCue(current)) cueBox?.removeAttribute("aria-current");
    }
    current = event;
    chips.get(event)?.setAttribute("aria-current", "true");
    showProgress(chips, current);
    if (isCue(event)) cueBox?.setAttribute("aria-current", "true");
  }

  /** Nothing plays: the buttons and the pattern show the exercise the panel describes. */
  function idle(): void {
    playing = false;
    shown = next;
    const playable = next !== undefined && hasRepetition(next.events);
    const toPlay = document.activeElement === stopButton;
    playButton.disabled = !playable;
    stopButton.disabled = true;
    if (toPlay && playable) playButton.focus();
    status.textContent = "";
    note.textContent = exercise === undefined ? t("previewOff") : playable ? "" : t("noRepetition");
    showRepetition(0);
  }

  let player: Player | undefined;
  // Counts plays and stops, so a play that was stopped while its sounds loaded does nothing when they arrive.
  let run = 0;

  async function ensurePlayer(): Promise<Player> {
    if (player) return player;
    const { loadStrudelRuntime } = (await import(page.dataset["runtime"] ?? "")) as typeof import("./runtime");
    const runtime = await loadStrudelRuntime({ samples: page.dataset["samples"] ?? "" });
    const created = createPlayer(runtime);
    created.onEvent((event) => {
      if (event.kind === "click") return;
      if (event.repetition !== repetition) showRepetition(event.repetition, event);
      else sound(event);
    });
    created.onEnd(idle);
    player = created;
    return created;
  }

  async function play(): Promise<void> {
    if (!next) return;
    const mine = ++run;
    playing = true;
    const plan = (shown = next);
    showRepetition(0);
    const toStop = document.activeElement === playButton;
    playButton.disabled = true;
    stopButton.disabled = false;
    if (toStop) stopButton.focus();
    status.textContent = t("loading");
    try {
      const ready = await ensurePlayer();
      if (mine !== run) return;
      status.textContent = t("playing");
      await ready.play(plan.events, plan.settings);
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

  playButton.addEventListener("click", () => void play());
  stopButton.addEventListener("click", stop);

  return {
    layer: () => withRange({ ...carried, ...panel?.layer() }, next?.settings),
    configure(layer) {
      carried = { ...layer };
      panel = undefined;
    },
    show(ex) {
      run++;
      player?.stop();
      exercise = ex;
      if (!ex) {
        // The settings stay on the page, for the exercise that last parsed; they just do not run anything.
        next = undefined;
        tonicChanged();
        idle();
        return;
      }
      if (panel) carried = { ...carried, ...panel.layer() };
      host.replaceChildren(template.content.cloneNode(true));
      panel = createPanel({
        root: must<HTMLElement>(host, "[data-settings]"),
        exercise: ex,
        below: { saved: savedRange(), url: carried },
        ignoredText: t("settingIgnored"),
        onChange(settings) {
          if (exercise !== ex) return;
          next = planOf(ex, settings);
          tonicChanged();
          if (!playing) idle();
        },
      });
      next = planOf(ex, panel.settings());
      tonicChanged();
      idle();
    },
    tonic: tonicOf,
  };
}
