import { createPlayer, expand, formatNote, hasRepetition, parse, toStrudelCode } from "@singing-practice/engine";
import type { Event, Exercise, GlideEvent, NoteEvent, Player, Settings, SettingsLayer } from "@singing-practice/engine";
import { eventLabel, rootLabel, rootsOf, scaleOf, startLabelMode } from "./labels";
import type { LabelMode } from "./labels";
import { addCheckin, beginSung, checkin, hear, migrateCheckins, readCheckins, withTempo } from "./checkin";
import type { Rating, Sung } from "./checkin";
import { t } from "./i18n";
import { loadFavourites } from "./favourites";
import { isNext, isPrevious, isRestart, keyBelongsTo, nudge, shortcutAllowed } from "./keys";
import { loopOf, planRange, SAVED_RANGE_KEY, savedRange, searchWith, urlLayer } from "./layers";
import { startPitchCheck } from "./pitch-panel";
import { loadPlanned, plannedOf } from "./plan-choice";
import { ownOf, resolvePlan } from "./plan-resolve";
import { planSession } from "./plan-session";
import type { RangeNotice } from "./layers";
import { createPanel, settingsSummary } from "./panel";
import { loadRange } from "./range";
import type { SitePlan } from "./schedule";
import { loadRoutines, playedOf, routineOf, routineQuery } from "./routines";
import { afterPass, createAddressWriter, isCueChord, markHolder, passSettings, pendingChange, statusKey, withLiveTempo } from "./run";
import type { Phase } from "./run";
import { guideHeights, patternGeometry, placeRepetition, positionText, tickStates } from "./pattern";
import { guideLine, makeCueBox, noteItem, showProgress } from "./pattern-view";
import { contourOf, contourText } from "./contour-words";
import { beatsAfter, clock, endSessionHref, ladderRows, nextStart, rememberedLibrary, runBeats, runSeconds, secondsLeft, sessionSegments } from "./session";
import type { SessionItem } from "./session";
import { startAddToRoutine } from "./add-to-routine";
import { exerciseAt, favouritesQueue, following, itemLayers, neighbour, position, queueSeconds, routineQueue, settingsAway } from "./queue";
import type { ExerciseItem, PauseItem, QueueItem } from "./queue";
import { shareLink, withRange } from "./share";
import { mountShareMenu } from "./share-menu";
import { startStars, syncStars } from "./star";
import { issueLink } from "./submit";
import { screenWake } from "./wake-lock";

/*
 * The player page. The page carries a queue of items and the `.vex` text of the exercises in it (a JSON data island,
 * `[data-queue]`) and the URL of the sample map; everything else happens here: parse, resolve the settings the panel
 * shows, expand, then play through the engine's Strudel adapter. An exercise page is a queue of one exercise; a routine
 * page is the items of a library collection; the Favourites routine is the starred exercises, and a singer's own routine
 * (`routines/mine/?mine=<id>`) the items of that routine, both read from the device when the page opens (queue.ts,
 * routines.ts). The session of a planned instance (`routines/plan/?planned=<instance id>`) is the items of the instance's library
 * plan that the scheduler says are next, with the level's offsets applied on the saved range (plan-session.ts); the page carries the
 * library's plans and the script reads the instances from the device and the check-ins from IndexedDB before it starts, and its
 * check-in says `plan/<instance id>`, so it counts for that instance and no other. With no `?planned=` the singer's one instance is played.
 * Only `.vex` is ever read, and only through the parser.
 *
 * A change in the panel does not touch a run in progress: the run goes on with the settings it started with,
 * except for the tempo, which goes live through the player's `setTempo` from the next notes, without a restart.
 * The Restart button (or R) stops it and plays from the first root with the settings now in the panel; while a
 * change waits, the button is marked and the status says so (run.ts). With Loop on, the end of a pass starts the
 * next one with the settings of that moment, and only Stop (or Space) ends the run; the count-in plays on the
 * first pass only. While nothing plays, the roots, the notes and the Strudel code follow the panel at once. A
 * saved range too narrow for the exercise gives way to the exercise's own `{defaults}` range (layers.ts
 * `planRange`), and the page says so under the pattern; a range set in the panel or the URL is kept as set and
 * the same place says no repetition fits. The settings come from the layers of docs/vex-format.md: `{defaults}`,
 * the saved range (localStorage), the settings the collection gives the item, the URL query, and the panel, which
 * writes its values back into the query with `replaceState`, once the panel has been still for a moment (run.ts
 * `createAddressWriter`). The keyboard shortcuts are in keys.ts, the screen wake lock in wake-lock.ts.
 *
 * The queue. The end of an exercise goes on to the next item, which starts with its own count-in; a pause is a timed
 * rest with a segment of its own. Next and previous (buttons, N and P) move to the next and previous exercise and
 * skip pauses; a rest that plays can be skipped with Next. Loop repeats the exercise being sung, so it holds the
 * queue until Next or Stop, and a pause plays once. Restart starts the current item again, not the queue. The panel
 * layer is the singer's and lasts for the whole session: a change made in one exercise holds for the ones after it,
 * over what the collection gave them, and the address carries it. During a pause the panel shows the exercise that
 * follows, so it can be set before it starts. An exercise whose range leaves no repetition holds the queue, with the
 * reason shown, like a run that cannot start; Next goes past it. After the last item the strip is full, and Play
 * starts the queue again from the first. An item change is announced once in a polite live region.
 *
 * The page is the session player's focus layout: a top bar with End session and the session strip (session.ts),
 * the practice panel, and the settings. The strip has one segment for each item of the session, one for an exercise
 * page, and its progress and time left follow the run: the beats up to the event sounding, over the beats of the
 * whole run, at the tempo in force (a live tempo change moves the time left at once), and over the whole queue: the
 * items before the current one are full, the ones after it are as long as their settings make them. The beats sung
 * are the last event's start plus the time since it fired, held back at the next event's start, so the time left
 * ticks through held notes and rests, and the page redraws the strip ten times a second while a run plays. A run
 * that played to its end leaves the strip full, at 0:00, until the next Play or change to the panel.
 *
 * The practice view follows the run through the engine's `onEvent`: the repetition's notes by pitch
 * (pattern.ts), the one sounding, the vowel or syllable sung, the starting-note ladder, and one tick per
 * repetition with a "3 / 20" position. The ladder is drawn for the eyes only; one polite live region says the
 * starting note and the run, and says nothing while no run plays, so editing the range never speaks.
 * On a phone the settings are a bottom sheet that the Settings bar opens and closes; Escape closes it.
 *
 * The check-in. When the queue plays to its end, and something was sung in it, the page asks "How did it feel?" with
 * Easy, Comfortable, A bit hard and Too hard (checkin.ts, with the record and the store). It is laid over the practice
 * panel, which keeps its size, so the Play bar does not move; focus goes to the question, Escape or Skip dismisses
 * it and stores nothing, and an answer is stored with the session and said in the polite live region. Only a queue that
 * played to its end asks: Stop, Loop, an End session pressed on the way out and a range that leaves no repetition do not,
 * and neither does a session in which no note sounded. Pressing Play, Next or Previous while it is open dismisses it.
 *
 * The pitch check. A switch at the foot of the practice panel turns on a check of the voice by microphone (pitch-panel.ts); the
 * player only tells it which note sounds (`heard`), whether a run plays (`running`) and when the queue has played to its end
 * (`finish`, which lets the microphone go). The microphone is never asked for here or by the switch, only by its own Start button.
 *
 * Strudel is a separate bundle (runtime.ts) that is imported on the first click, so a page that is only read
 * never fetches it or the piano samples.
 *
 * Nothing here evaluates text. The Strudel code shown on the page is `toStrudelCode`'s output set as text.
 */

/** What the page carries about an exercise of its queue, in the page language. */
interface ExerciseEntry {
  title: string;
  description: string;
  /** `Warm-up · Beginner`. */
  label: string;
  category: string;
  source: string;
}

interface QueueData {
  /** The items to play; the Favourites page and the page of a singer's own routine have none, and their queue is read from the device. */
  items: QueueItem[];
  /** The exercises the items name, or every exercise of the library on those two pages. */
  exercises: Record<string, ExerciseEntry>;
  favourites: boolean;
  /** What a check-in says was played: the exercise id, the routine id, or `favourites`; `mine` on the page of a singer's own routine, which the script names `mine/<id>`. */
  played: string;
  /** The page of a singer's own routine, `routines/mine/?mine=<id>`. */
  mine: boolean;
  /** The page of the session of the plan the singer follows, `routines/plan/`; it has no items either. */
  plan?: boolean;
  /** The library's plans, with their titles in the page language, for the plan page; the singer's own are read from the device. */
  plans?: SitePlan[];
}

/** Why the plan page has no session to play. */
type PlanEmpty = "none" | "history" | "finished";

/** What the plan page found when it opened: the session, or why there is none. */
type PlanLoad = { items: QueueItem[]; played: string; title: string } | { empty: PlanEmpty };

/**
 * The session of the plan the singer chose, read from the device: the choice from localStorage, the check-ins from IndexedDB, the
 * saved range from localStorage. A browser that cannot read the check-ins has no way to tell which session is next, so it
 * gets no session rather than the first one again.
 */
async function loadPlan(page: HTMLElement): Promise<PlanLoad> {
  const data = JSON.parse(must<HTMLElement>(page, "[data-queue]").textContent ?? "{}") as QueueData;
  // The instances that have a plan to follow, the library's or the singer's; the page's `?planned=` says which one is played.
  const plans = data.plans ?? [];
  const own = ownOf(t("planGoneTitle"));
  const known = loadPlanned().filter((one) => resolvePlan(plans, one, undefined, own) !== undefined);
  const planned = plannedOf(location.search, known);
  if (planned === undefined) return { empty: "none" };
  let checkins: Awaited<ReturnType<typeof readCheckins>>;
  try {
    checkins = await readCheckins();
  } catch {
    return { empty: "history" };
  }
  const exercises = new Map<string, Exercise>();
  for (const [id, entry] of Object.entries(data.exercises)) {
    const result = parse(entry.source);
    if (result.ok) exercises.set(id, result.exercise);
  }
  // The plan the instance follows: its own copy when the singer changed it, without the exercises the library no longer has.
  const resolved = resolvePlan(plans, planned, { exercise: (id) => exercises.get(id) }, own);
  if (resolved === undefined) return { empty: "none" };
  const plan = resolved.plan;
  const session = planSession(plan, planned, checkins, new Date(), exercises, savedRange());
  return session.schedule.finished ? { empty: "finished" } : { items: session.items, played: session.played, title: plan.title };
}

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`player markup is missing ${selector}`);
  return element;
}

function start(page: HTMLElement, planned?: PlanLoad): void {
  const text = (name: string) => page.dataset[name] ?? "";
  const playButton = must<HTMLButtonElement>(page, "[data-play]");
  const stopButton = must<HTMLButtonElement>(page, "[data-stop]");
  const restartButton = must<HTMLButtonElement>(page, "[data-restart]");
  const previousButton = must<HTMLButtonElement>(page, "[data-previous]");
  const nextButton = must<HTMLButtonElement>(page, "[data-next]");
  const modeButtons = [...page.querySelectorAll<HTMLButtonElement>("[data-label-mode]")];
  const status = must<HTMLElement>(page, "[data-status]");
  const queueStatus = must<HTMLElement>(page, "[data-queue-status]");
  const ladderView = must<HTMLElement>(page, "[data-ladder]");
  const ladderStatus = must<HTMLElement>(page, "[data-ladder-status]");
  const endLink = must<HTMLAnchorElement>(page, "[data-end-session]");
  const stripView = must<HTMLElement>(page, "[data-strip]");
  const stripCount = must<HTMLElement>(page, "[data-strip-count]");
  const timeLeftView = must<HTMLElement>(page, "[data-time-left]");
  const sessionTitle = must<HTMLElement>(page, "[data-session-title]");
  const starButton = must<HTMLElement>(page, "[data-star]");
  const practiceView = must<HTMLElement>(page, "[data-practice]");
  const headLabel = must<HTMLElement>(page, "[data-head-label]");
  const headDescription = must<HTMLElement>(page, "[data-head-description]");
  const restView = must<HTMLElement>(page, "[data-rest]");
  const restTime = must<HTMLElement>(page, "[data-rest-time]");
  const restNext = must<HTMLElement>(page, "[data-rest-next]");
  // Only the Favourites page and the page of a singer's own routine have one.
  const emptyView = page.querySelector<HTMLElement>("[data-queue-empty]");
  const dock = must<HTMLElement>(page, "[data-dock]");
  const notesView = must<HTMLElement>(page, "[data-notes]");
  const staffView = must<HTMLElement>(page, "[data-staff]");
  const progressView = must<HTMLElement>(page, "[data-progress]");
  const positionView = must<HTMLElement>(page, "[data-position]");
  const vowelViews = [...page.querySelectorAll<HTMLElement>("[data-vowel]")];
  const summaryView = must<HTMLElement>(page, "[data-summary]");
  const sheet = must<HTMLElement>(page, "[data-sheet]");
  const sheetToggle = must<HTMLButtonElement>(page, "[data-sheet-toggle]");
  const useRangeButton = must<HTMLButtonElement>(page, "[data-use-range]");
  const useRangeHint = must<HTMLElement>(page, "[data-use-range-hint]");
  const rangeNote = must<HTMLElement>(page, "[data-range-note]");
  const code = must<HTMLElement>(page, "[data-code]");
  const checkinPanel = must<HTMLElement>(page, "[data-checkin-panel]");
  const checkinQuestion = must<HTMLElement>(page, "[data-checkin-question]");
  const checkinSkip = must<HTMLButtonElement>(page, "[data-checkin-skip]");
  const ratingButtons = [...checkinPanel.querySelectorAll<HTMLButtonElement>("[data-rating]")];
  // The check of the pitch by microphone: off until the singer turns it on, and the microphone is asked for only when they press its Start button.
  const pitchSection = must<HTMLElement>(page, "[data-pitch]");

  endLink.href = endSessionHref(endLink.getAttribute("href") ?? "", document.referrer, rememberedLibrary(), location.origin, endLink.dataset["home"]);

  // The queue: the page's items, or on the Favourites page the starred exercises the library has, in starred order, or on a
  // singer's own routine page the items of the routine `?mine=` names, without the exercises the library no longer has. An
  // exercise that does not parse is left out (the build only ships ones that do).
  const data = JSON.parse(must<HTMLElement>(page, "[data-queue]").textContent ?? "{}") as QueueData;
  const exercises = new Map<string, Exercise>();
  const known = new Set(Object.keys(data.exercises));
  const own = data.mine ? routineOf(location.search, loadRoutines()) : undefined;
  // What a check-in names as played: on a singer's own routine, `mine/<its id>`, so it is never taken for a library routine.
  const session = planned !== undefined && "items" in planned ? planned : undefined;
  const played = session?.played ?? (own ? playedOf(own.id) : data.played);
  const queue = session
    ? session.items
    : data.favourites
      ? favouritesQueue(loadFavourites(), known)
      : data.mine
        ? routineQueue(own?.items ?? [], known)
        : data.items;
  const items = queue.filter((item) => {
    if (item.kind === "pause") return true;
    const result = parse(data.exercises[item.id]?.source ?? "");
    if (result.ok) exercises.set(item.id, result.exercise);
    return result.ok;
  });
  if (exerciseAt(items, 0) === undefined) {
    if (emptyView) {
      // Nothing starred, or no routine to play: the page says so, with the way on.
      for (const view of [practiceView, dock, stripView, timeLeftView, starButton]) view.hidden = true;
      emptyView.hidden = false;
      if (data.plan) {
        const text = must<HTMLElement>(emptyView, "[data-empty-text]");
        const link = must<HTMLAnchorElement>(emptyView, "[data-empty-link]");
        const reason = planned !== undefined && "empty" in planned ? planned.empty : undefined;
        text.textContent = t(reason === undefined ? "planNothingToPlay" : `planEmpty-${reason}`);
        link.textContent = t("planOpen");
      } else if (data.mine) {
        const text = must<HTMLElement>(emptyView, "[data-empty-text]");
        const link = must<HTMLAnchorElement>(emptyView, "[data-empty-link]");
        text.textContent = own ? t("routineNothingToPlay") : t("routineNotFound");
        link.textContent = own ? t("routineEdit") : t("tab-routines");
        link.href = own ? `${emptyView.dataset["edit"] ?? ""}${routineQuery(own.id)}` : (emptyView.dataset["library"] ?? "");
      }
    } else {
      status.textContent = t("invalid");
      playButton.disabled = true;
    }
    return;
  }
  if (session) document.title = `${session.title} · ${document.title.split(" · ").pop() ?? ""}`;
  if (own) {
    document.title = `${own.title} · ${document.title.split(" · ").pop() ?? ""}`;
    const edit = page.querySelector<HTMLElement>("[data-edit-routine]");
    const link = edit?.querySelector<HTMLAnchorElement>("a");
    if (edit && link) {
      link.href = `${link.getAttribute("href") ?? ""}${routineQuery(own.id)}`;
      edit.hidden = false;
    }
  }
  const several = items.filter((item) => item.kind === "exercise").length > 1;
  previousButton.hidden = nextButton.hidden = !several;

  // The page's own layers; the collection's item layer and the panel's come with the item and the singer.
  const pageLayers = { saved: savedRange(), url: urlLayer(location.search) };
  let index = 0;
  // The exercise item the panel is for: the current item, or the exercise after a pause.
  let queued = items[exerciseAt(items, 0) ?? 0] as ExerciseItem;
  let exercise = exercises.get(queued.id) as Exercise;
  // The seconds of each item for the strip, worked out again after a change to the panel; the ones before the current
  // item keep the length they had when they were left.
  let lengths: number[] = items.map(() => 0);
  let lengthsStale = true;

  function pointAt(at: number): void {
    index = at;
    queued = items[exerciseAt(items, at) ?? 0] as ExerciseItem;
    exercise = exercises.get(queued.id) as Exercise;
    lengthsStale = true;
  }

  /** Everything one run needs, from one set of settings. */
  const planOf = (settings: Settings) => {
    const events = expand(exercise, settings);
    const scale = scaleOf(settings);
    const sung = events.filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide");
    // As written, for the words that say how the view is sung (contour-words.ts): the staccato cut would hide a note's length.
    const written = expand(exercise, settings, { written: true }).filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide");
    return { settings, events, roots: rootsOf(events), scale, sung, written, geometry: patternGeometry(sung), beats: runBeats(events) };
  };
  type Plan = ReturnType<typeof planOf>;

  const belowOf = (item: ExerciseItem) => ({ ...pageLayers, item: item.settings });
  /** The run the panel asks for: a saved range too narrow for this exercise gives way to the exercise's own. */
  const rangeOf = (layer: SettingsLayer) => planRange(exercise, itemLayers(queued, pageLayers, layer));

  /** The notice under the pattern: empty, and hidden, while the range leaves a repetition. */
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
    below: belowOf(queued),
    played: (layer) => rangeOf(layer).settings,
    ignoredText: t("settingIgnored"),
    onChange(_settings, layer) {
      const { settings, notice } = rangeOf(layer);
      next = planOf(settings);
      lengthsStale = true;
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

  /** The collapsed bottom sheet's one line: the range, the tempo and the direction now in the panel. */
  function showSummary(settings: Settings): void {
    const direction = page.querySelector('[data-setting="direction"] [aria-pressed="true"]')?.textContent ?? settings.direction;
    summaryView.textContent = settingsSummary(settings, t("bpm"), direction);
  }

  const chips = new Map<Event, HTMLElement>();
  let cueBox: HTMLElement | undefined;
  // Notes are named as the settings page says. With nothing saved the page language does: solfège in Italian, letters in English. A chip changes it for this page only.
  let mode: LabelMode = startLabelMode(t("defaultNoteLabels"));
  for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset["labelMode"] === mode));
  let repetition = 0;
  let current: Event | undefined;

  /** The starting notes around the current one, highest first, and the live region's text for the current one. */
  function renderLadder(): void {
    const rows = ladderRows(shown.roots, repetition, shown.settings.step);
    ladderView.replaceChildren(
      ...rows.map(({ offset, root, upcoming }) => {
        const size = offset === 0 ? "current" : Math.abs(offset) === 1 ? "near" : "far";
        const item = document.createElement("li");
        item.className = `ladder-row ladder-${size}`;
        if (root === undefined) item.classList.add("ladder-empty");
        else item.textContent = rootLabel(root, mode, shown.scale);
        if (upcoming) {
          const tag = document.createElement("span");
          tag.className = "ladder-next";
          tag.textContent = t("ladderNext");
          item.append(tag);
        }
        if (offset === 0 && root !== undefined) item.setAttribute("aria-current", "step");
        return item;
      }),
    );
    const root = shown.roots[repetition];
    // A rest has no starting note to say; the panel behind it is the next exercise's.
    const text = root === undefined || isResting() ? "" : t("ladderStatus", { note: rootLabel(root, mode, shown.scale), n: repetition + 1, total: shown.roots.length });
    // Live only while a run plays, and a text that did not change is not written: neither speaks twice.
    ladderStatus.setAttribute("aria-live", phase === "idle" ? "off" : "polite");
    if (ladderStatus.textContent !== text) ladderStatus.textContent = text;
  }

  // The last event that fired: its start in beats and when it fired. Between events the beats sung go on at the tempo
  // in force, held back at the next event's start, so the strip and the time left tick through held notes and rests.
  let anchor: { beat: number; at: number | undefined } = { beat: 0, at: undefined };
  let ticker: ReturnType<typeof setInterval> | undefined;
  // A pause is a timer, not a run: when it began, and the timeout that ends it.
  let restStart: number | undefined;
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  // The queue played to its end leaves the strip full, at 0:00, until the next Play or change, instead of springing back.
  let finished = false;

  const isResting = (): boolean => items[index]?.kind === "pause";

  /** The beats of the run sung now. */
  function elapsedNow(): number {
    if (phase !== "playing" || !started || anchor.at === undefined) return anchor.beat;
    return beatsAfter(anchor.beat, performance.now() - anchor.at, started.tempo, nextStart(shown.events, anchor.beat, shown.beats));
  }

  /** How much of the current item is done, 0 to 1: the beats sung of an exercise, the time gone of a pause. */
  function fractionNow(): number {
    if (finished) return 1;
    const item = items[index];
    if (item?.kind === "pause") return phase === "playing" && restStart !== undefined ? (performance.now() - restStart) / (item.seconds * 1000) : 0;
    return shown.beats > 0 ? elapsedNow() / shown.beats : 0;
  }

  /** The items of the session. The current one is as long as the run now shown at the tempo now in force; the others as the panel and their settings make them. */
  function sessionItems(): SessionItem[] {
    if (lengthsStale) {
      const fresh = queueSeconds(items, exercises, pageLayers, panel.layer());
      lengths = fresh.map((seconds, at) => (at < index ? (lengths[at] ?? seconds) : seconds));
      lengthsStale = false;
    }
    return items.map((item, at) => ({
      id: item.kind === "pause" ? "pause" : item.id,
      title: item.kind === "pause" ? t("rest") : (data.exercises[item.id]?.title ?? item.id),
      seconds: at === index ? currentSeconds() : (lengths[at] ?? 0),
    }));
  }

  /** The seconds the current item takes. */
  function currentSeconds(): number {
    const item = items[index];
    return item?.kind === "pause" ? item.seconds : runSeconds(shown.events, shown.settings.tempo, (started ?? shown.settings).tempo);
  }

  function renderStrip(): void {
    const session = sessionItems();
    const fraction = fractionNow();
    const segments = sessionSegments(session, index, fraction);
    stripView.replaceChildren(
      ...segments.map((segment) => {
        const item = element("span", "segment", { flex: segment.flex });
        item.dataset["state"] = segment.state;
        const fill = element("span", "fill", { fill: segment.fill });
        item.append(fill);
        return item;
      }),
    );
    const left = t("timeLeft", { time: clock(secondsLeft(session, index, fraction)) });
    if (timeLeftView.textContent !== left) timeLeftView.textContent = left;
    const item = items[index];
    if (item?.kind === "pause") {
      const remaining = clock(item.seconds * (1 - Math.min(1, fraction)));
      if (restTime.textContent !== remaining) restTime.textContent = remaining;
    }
    stripView.setAttribute("aria-valuenow", String(Math.round(Math.min(1, fraction) * 100)));
    const where = item?.kind === "pause" ? t("rest") : t("runPosition", { n: repetition + 1, total: shown.roots.length });
    stripView.setAttribute("aria-valuetext", `${where} · ${left}`);
  }

  const isSung = (event: Event | undefined): event is NoteEvent | GlideEvent =>
    event?.kind === "note" || event?.kind === "glide";

  /** The cue is the chord the engine marks `cue`; a chord, an arpeggio tone or a drone under the notes is not, wherever it starts. */
  const isCue = isCueChord;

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
    const placed = placeRepetition(shown.sung, repetition, geometry);
    const hasCue = shown.settings.cue && exercise.cue !== undefined;
    staffView.classList.toggle("has-cue", hasCue);

    const decoration: HTMLElement[] = guideHeights(geometry).map(guideLine);
    const items = placed.map((note) => {
      const item = noteItem(note, root === undefined ? "" : eventLabel(note.event, root, scale, mode), (from, to) => t("glideNote", { from, to }));
      if (note.event === current) item.setAttribute("aria-current", "true");
      chips.set(note.event, item);
      return item;
    });
    notesView.replaceChildren(...items);
    // The list is the picture in words: how it is sung and the shape of the melody, as the tile of the library says it.
    const sungNow = shown.written.filter((event) => event.repetition === repetition);
    notesView.setAttribute("aria-label", sungNow.length === 0 ? t("notes") : `${t("notes")}: ${contourText(contourOf(sungNow, exercise.facets.technique, shown.settings.params["articulation"]), t)}`);
    showProgress(chips, current);

    // The box is made again for each repetition: the focus a keyboard user has put on it goes to the new one.
    const cueHadFocus = cueBox !== undefined && document.activeElement === cueBox;
    cueBox = undefined;
    if (hasCue && exercise.cue) {
      cueBox = makeCueBox(t("cue"), `${exercise.cue.numeral}${exercise.cue.quality}`);
      if (current && isCue(current)) cueBox.setAttribute("aria-current", "true");
      decoration.push(cueBox);
    }
    staffView.replaceChildren(...decoration, notesView);
    if (cueHadFocus) cueBox?.focus({ preventScroll: true });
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
    renderLadder();
    renderProgress();
    renderNotes();
    renderVowel();
    renderStrip();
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
    showProgress(chips, current);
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
    anchor = { beat: elapsedNow(), at: performance.now() };
    started = withLiveTempo(started, next.settings);
    const tally = sung.get(index);
    if (tally) sung.set(index, withTempo(tally, started.tempo));
    player?.setTempo(started.tempo);
    renderStrip();
  }

  // What each exercise item of the session has sung so far, by position in the queue, for the check-in.
  const sung = new Map<number, Sung>();
  // How long the queue has been sung, for the check-in: the time of the runs that have ended, and when the first note of the run in progress sounded.
  let sungMs = 0;
  let runStart: number | undefined;
  // The session that has ended and is being asked about: when it ended, what was sung and for how long.
  let asked: { at: Date; sung: Sung[]; seconds: number } | undefined;

  const awake = screenWake();
  const pitch = startPitchCheck(pitchSection);
  const loopNow = () => loopOf({ ...pageLayers.url, ...panel.layer() });

  /** The status line, and the mark on Restart, for the run and the panel as they are now. */
  function showStatus(): void {
    const pending = pendingChange(started, next.settings);
    restartButton.toggleAttribute("data-pending", pending);
    const key = statusKey(phase, pending, loopNow());
    const text = key === undefined ? "" : t(key);
    // The same text again would be announced again by a screen reader.
    if (status.textContent !== text) status.textContent = text;
  }

  function idle(completed = false): void {
    finished = completed;
    phase = "idle";
    started = undefined;
    anchor = { beat: 0, at: undefined };
    clearInterval(ticker);
    ticker = undefined;
    clearRest();
    awake.off();
    pitch.running(false);
    if (runStart !== undefined) {
      sungMs += performance.now() - runStart;
      runStart = undefined;
    }
    shown = next;
    // A disabled button gives up the focus, so it goes to the one that takes over: Space and Tab carry on from there.
    const toPlay = document.activeElement === stopButton || document.activeElement === restartButton;
    playButton.disabled = false;
    stopButton.disabled = true;
    restartButton.disabled = true;
    if (toPlay) playButton.focus();
    showStatus();
    show(0);
    updateNav();
    if (completed) {
      pitch.finish();
      askCheckin();
    }
  }

  /** Asks how the session felt, if the queue that has just played to its end sang anything. The tally starts again either way. */
  function askCheckin(): void {
    const session = { at: new Date(), sung: [...sung].sort(([a], [b]) => a - b).map(([, tally]) => tally), seconds: sungMs / 1000 };
    sung.clear();
    sungMs = 0;
    if (checkin(played, "easy", session.sung, session.at) === undefined) return;
    asked = session;
    practiceView.setAttribute("data-asking", "");
    checkinPanel.hidden = false;
    checkinQuestion.focus();
  }

  /** Closes the question without storing anything. Focus that was in it goes to Play, which the next run takes on to Stop. */
  function closeCheckin(): void {
    if (asked === undefined) return;
    asked = undefined;
    const inside = checkinPanel.contains(document.activeElement);
    checkinPanel.hidden = true;
    practiceView.removeAttribute("data-asking");
    if (inside) playButton.focus();
  }

  /**
   * Stores the answer with the session and says so once it is stored. A browser that will not store it is not told to the
   * singer. The question closes at once, so a second click on a rating finds nothing to answer.
   */
  async function answer(rating: Rating, label: string): Promise<void> {
    const record = asked ? checkin(played, rating, asked.sung, asked.at, asked.seconds) : undefined;
    closeCheckin();
    const stored = record !== undefined && (await addCheckin(record));
    if (stored) queueStatus.replaceChildren(t("checkinSaved", { answer: label }));
  }

  /** Previous and Next are enabled where there is an exercise to go to; a button that is left disabled passes the focus on. */
  function updateNav(): void {
    const toNav = document.activeElement === previousButton || document.activeElement === nextButton;
    previousButton.disabled = neighbour(items, index, -1) === undefined;
    nextButton.disabled = neighbour(items, index, 1) === undefined;
    if (toNav && (document.activeElement as HTMLButtonElement).disabled) (phase === "idle" ? playButton : stopButton).focus();
  }

  /** The title, the description, the category's colours, the star and the rest card for the current item. */
  function showHeader(): void {
    const item = items[index] as QueueItem;
    const resting = item.kind === "pause";
    practiceView.toggleAttribute("data-resting", resting);
    restView.hidden = !resting;
    if (item.kind === "pause") {
      sessionTitle.textContent = t("rest");
      restTime.textContent = clock(item.seconds);
      const upcoming = neighbour(items, index, 1);
      const title = upcoming === undefined ? undefined : data.exercises[(items[upcoming] as ExerciseItem).id]?.title;
      restNext.textContent = title === undefined ? "" : t("restNext", { title });
    } else {
      const entry = data.exercises[item.id] as ExerciseEntry;
      sessionTitle.textContent = entry.title;
      headLabel.textContent = entry.label;
      headDescription.textContent = entry.description;
      headDescription.hidden = entry.description === "";
      for (const name of ["strip", "tint", "stroke"]) page.style.setProperty(`--${name}`, `var(--${name}-${entry.category})`);
      starButton.dataset["id"] = item.id;
    }
    syncStars();
    starButton.hidden = resting;
    const where = position(items, index);
    stripCount.textContent = where && where.total > 1 ? `· ${t("exerciseOf", where)}` : "";
  }

  /** Binds the panel and the plans to the current item: the exercise's own `{param}` controls, its layers, its range. */
  function bindItem(): void {
    panel.bind(exercise, belowOf(queued));
    const { settings, notice } = rangeOf(panel.layer());
    next = shown = planOf(settings);
    code.textContent = toStrudelCode(next.events, next.settings);
    showSummary(settings);
    showRangeNote(notice, settings);
    showHeader();
    updateNav();
  }

  /** Says the item the queue has moved to, once, in the polite live region. */
  function announce(): void {
    const item = items[index] as QueueItem;
    const where = position(items, index);
    queueStatus.textContent =
      item.kind === "pause"
        ? t("queueRest", { seconds: item.seconds })
        : t("queueNow", { ...where, title: data.exercises[item.id]?.title ?? item.id });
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
  });
  // With no range saved the button is off and its hint, a link to the My range page (the page has no navigation), says why.
  const showUseRange = (): void => {
    const saved = loadRange() !== undefined;
    useRangeButton.disabled = !saved;
    useRangeHint.hidden = saved;
    // A hidden hint is still read as the description of what names it, so the button points at it only while it shows.
    if (saved) useRangeButton.removeAttribute("aria-describedby");
    else useRangeButton.setAttribute("aria-describedby", useRangeHint.id);
  };
  showUseRange();
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === SAVED_RANGE_KEY) showUseRange();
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
      anchor = { beat: event.time, at: performance.now() };
      pitch.heard(event, (started ?? shown.settings).tempo);
      if ((event.kind === "note" || event.kind === "glide") && runStart === undefined) runStart = performance.now();
      const tally = sung.get(index);
      if (tally) sung.set(index, hear(tally, event));
      if (event.kind === "click") {
        renderStrip();
        return;
      }
      if (event.repetition !== repetition) show(event.repetition, event);
      else {
        sound(event);
        renderStrip();
      }
    });
    created.onEnd(() => {
      const after = afterPass(loopNow(), hasRepetition(next.events));
      if (after === "again") {
        void play(true);
        return;
      }
      if (after === "blocked") {
        idle();
        status.textContent = rangeNote.textContent || t("noRepetition");
        return;
      }
      advance();
    });
    player = created;
    return created;
  }

  /** Starts a run from the first root with the settings now in the panel; `again` is a pass of a loop after the first. */
  async function play(again = false): Promise<void> {
    const mine = ++run;
    closeCheckin();
    if (!hasRepetition(next.events)) {
      idle();
      status.textContent = rangeNote.textContent || t("noRepetition");
      return;
    }
    const base = next.settings;
    const plan = (shown = again && base.countIn > 0 ? planOf(passSettings(base, true)) : next);
    started = base;
    sung.set(index, beginSung(sung.get(index), queued.id, base));
    phase = player ? "playing" : "loading";
    anchor = { beat: 0, at: undefined };
    finished = false;
    pitch.running(true);
    ticker ??= setInterval(renderStrip, 100);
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

  /** Runs the current item: an exercise from its first root, with its count-in, or a pause as a rest. */
  function startItem(): void {
    if (isResting()) rest();
    else void play();
  }

  /** Plays a pause: a timer with a segment of its own that goes on to the next item when it runs out. */
  function rest(): void {
    const mine = ++run;
    closeCheckin();
    const item = items[index] as PauseItem;
    phase = "playing";
    started = undefined;
    anchor = { beat: 0, at: undefined };
    finished = false;
    clearRest();
    pitch.running(true);
    restStart = performance.now();
    restTimer = setTimeout(() => {
      if (mine === run) advance();
    }, item.seconds * 1000);
    ticker ??= setInterval(renderStrip, 100);
    const toStop = document.activeElement === playButton;
    playButton.disabled = true;
    stopButton.disabled = false;
    restartButton.disabled = false;
    if (toStop) stopButton.focus();
    awake.on();
    showStatus();
    show(0);
    updateNav();
  }

  function clearRest(): void {
    clearTimeout(restTimer);
    restTimer = undefined;
    restStart = undefined;
  }

  /** Moves to item `to`. A run in progress goes on there, with the count-in of the exercise or as the rest; otherwise the item is only shown. */
  function go(to: number): void {
    const running = phase !== "idle";
    run++;
    closeCheckin();
    player?.stop();
    clearRest();
    // The item left keeps the length it had, so its segment does not move under the singer.
    lengths[index] = currentSeconds();
    pointAt(to);
    bindItem();
    announce();
    if (running) startItem();
    else idle();
  }

  /** What follows an item that played to its end: the next item, pauses included, or the end of the queue. */
  function advance(): void {
    const to = following(items, index);
    if (to === undefined) idle(true);
    else go(to);
  }

  /** Next (`step` 1) or Previous (-1): the neighbouring exercise, if there is one. Returns whether it moved. */
  function step(by: 1 | -1): boolean {
    const to = neighbour(items, index, by);
    if (to === undefined) return false;
    go(to);
    return true;
  }

  /** Play from a stopped queue: from the item shown, or from the first once the queue has played to its end. */
  function begin(): void {
    if (finished && index !== 0) {
      pointAt(0);
      bindItem();
      announce();
    }
    startItem();
  }

  /** Stops the item and plays it again from its start. The wake lock is not let go in between. */
  function restart(): void {
    if (phase === "idle") return;
    run++;
    player?.stop();
    clearRest();
    startItem();
  }

  playButton.addEventListener("click", begin);
  stopButton.addEventListener("click", stop);
  restartButton.addEventListener("click", restart);
  previousButton.addEventListener("click", () => step(-1));
  nextButton.addEventListener("click", () => step(1));

  for (const button of ratingButtons) button.addEventListener("click", () => void answer(button.dataset["rating"] as Rating, button.textContent ?? ""));
  // History kept by an older version moves to IndexedDB on the first page that opens it.
  void migrateCheckins();
  checkinSkip.addEventListener("click", closeCheckin);

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && asked !== undefined) {
      event.preventDefault();
      closeCheckin();
      return;
    }
    if (!shortcutAllowed(event, event.target instanceof Node && page.contains(event.target))) return;
    if (keyBelongsTo(event.target as Element | null, event.key)) return;
    if (event.key === " ") {
      event.preventDefault();
      if (phase !== "idle") stop();
      else begin();
      return;
    }
    if (isRestart(event.key)) {
      if (phase === "idle") return;
      event.preventDefault();
      restart();
      return;
    }
    if (isNext(event.key) || isPrevious(event.key)) {
      if (step(isNext(event.key) ? 1 : -1)) event.preventDefault();
      return;
    }
    const patch = nudge(event.key, rangeOf(panel.layer()).settings);
    if (patch) {
      event.preventDefault();
      panel.apply(patch);
    }
  });

  // Only an exercise page has the Add to routine control. It saves the settings the panel holds away from what the exercise
  // plays with when only the saved range is set: the same run, minus the singer's panel and the URL.
  const adder = page.querySelector<HTMLElement>("[data-add-routine]");
  if (adder) {
    startAddToRoutine(adder, {
      id: queued.id,
      title: () => data.exercises[queued.id]?.title ?? queued.id,
      settings: () => settingsAway(exercise, panel.settings(), planRange(exercise, { saved: pageLayers.saved }).settings),
      announce(message) {
        queueStatus.textContent = message;
      },
    });
  }

  // Only an exercise page has the Share menu. Copy link is a link to the Exercise editor with this exercise and the settings in the panel, as the
  // editor makes one; Suggest opens the fix form for it, a library exercise. There is no Publish: the exercise is the library's already.
  const sharer = page.querySelector<HTMLElement>("[data-share-menu]");
  if (sharer) {
    const source = data.exercises[queued.id]?.source ?? "";
    mountShareMenu(sharer, "player", {
      t,
      link: () => shareLink(`${location.origin}${sharer.dataset["editor"] ?? ""}`, source, withRange(panel.layer(), rangeOf(panel.layer()).settings)),
      issue: () => issueLink(source, queued.id, data.exercises[queued.id]?.title ?? queued.id),
    });
  }

  startStars();
  bindItem();
  idle();
}

const page = document.querySelector<HTMLElement>("[data-player]");
if (page) {
  if (page.hasAttribute("data-plan")) void loadPlan(page).then((planned) => start(page, planned));
  else start(page);
}
