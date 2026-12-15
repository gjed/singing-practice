import { compareTogether, sideForKey } from "./compare";
import type { Comparison, Side, Voice } from "./compare";
import { encodeCopy } from "./encode";
import { clampLevel, guideBuffer } from "./guide";
import type { Guide } from "./guide";
import { t } from "./i18n";
import { MAX_COPY_SECONDS, MODEL_CACHE, copiesOf, copyPassesQuota, copyRecord, offersCopy, spaceNeeded, tooLong } from "./karaoke";
import { readLatency, saveLatency } from "./latency";
import { RecorderError, canPlay, canRecord, decode, measureLatency, newContext, openMic, playTogether, record, stopStream } from "./recorder";
import type { Playback, Problem, Recording } from "./recorder";
import { STAGE_KEYS, study as studyOf } from "./study";
import { STAGES, addTake, countByTrack, deleteTake, deleteTakesOf, exportName, isStage, listTakes, loadTake, newTake, nextName, renameTake, setSection, setStage } from "./take";
import type { Stage, TakeInfo } from "./take";
import { MAX_TRANSPOSE, ShiftCancelled, createShifter, transposeText, wavOf } from "./transpose";
import type { Engine, Render } from "./transpose";
import { QUOTA_WARNING, addTrack, deleteTrack, editTrack, estimateStorage, formatDuration, formatSize, isAudioType, isKind, listTracks, loadAudio, newTrack, passesThreshold, readDuration, trackLabel } from "./track";
import type { FileTags, TrackInfo } from "./track";
import { SAMPLE_RATE, VocalError, decode44, failureCode, failureMessage, providersFor, startRemoval, wavOf as wavOfChannels } from "./vocal-removal";
import type { GpuFacts, Handlers, Removal } from "./vocal-removal";

/*
 * The Studio page (studio/): the backing tracks (track.ts) and the takes sung over them (take.ts) on the device, read when the page
 * opens and again after every change, so the lists are what is stored and nothing is kept twice. A track is added from a file
 * picked with the Upload button, played with the browser's own audio controls (a track the browser cannot play was refused at
 * upload), and renamed, given an artist, an album or a key, or deleted from the details beside the player. Wherever the page names a
 * track in a list or a heading it writes `trackLabel` (track.ts), the artist before the title; the album only shows in the details.
 * A file's title, artist and album tags (tag-reader.ts) are read when it is picked, by a bundle the page imports the first time and
 * only then, and become the track's title, artist and album; a file with no tags, or a bundle that does not load, gives the file's
 * name as the title and no artist or album, and the upload goes on. The singer changes any of them from the details afterwards. Before an upload or a take that would take the
 * site past QUOTA_WARNING of what the browser allows, the singer is asked; the first upload also asks the browser to keep the
 * site's data (`navigator.storage.persist`). A browser without IndexedDB gets a message and nothing else; one without the Storage
 * API only loses the figures and the warning.
 *
 * Recording (recorder.ts): the Record button of the selected track opens the microphone (never before it is pressed), measures the
 * latency of the device once (latency.ts) and records while the track plays; the same button stops, as does the end of the track.
 * The take is named, stored with the latency shift it was recorded with and listed under its track, newest first, where it can be
 * played over the track, renamed, exported as an audio file and deleted. While a take is being made the rest of the page that could
 * change the track is disabled. A take whose track was deleted (the singer chose to keep the takes) is listed apart and plays alone.
 * Compare (compare.ts): a track with two or more takes offers "Compare takes", which picks two of them as A and B and plays both
 * over the track from one clock reading with only one audible. The A and B buttons, and the A and B keys, switch which, and the
 * take that becomes audible carries on from the moment of the track the other had reached. Stopping, choosing another track,
 * recording, playing a take or the player, leaving the page and deleting one of the two all end both.
 * Song study (study.ts): a track is a song base unless its details say it is an instrumental, which only changes the wording. Every take
 * has a stage (take.ts, STAGES), `learning` when it is recorded, that the singer changes from a select in its row, and an optional
 * section label set from a prompt. "Redo" records a new take over the same track with the section of the take it was pressed on, and
 * keeps the old take: the timeline under the takes (their stages by date, oldest first) and the count and recorded time of each stage
 * are made of the takes that exist, so deleting one removes it from them.
 * Key shift (transpose.ts): the Record section moves the selected track up or down by whole semitones, from − and +. The shifted copy is
 * rendered once, by a bundle imported (from `data-transpose`) the first time the shift is changed and never before, with progress and a
 * Cancel button, and kept: the player, Record, playing a take and the comparison all use it, so nothing is shifted live and `shift`,
 * `playTogether` and `compareTogether` are as they were. A take records the shift it was sung at and plays over the track at that
 * shift, whatever the control says; two takes are compared only at the same shift. Choosing a track starts at 0 again.
 * Karaoke copy (karaoke.ts, vocal-removal.ts): a song that is not itself a copy offers "Make a karaoke copy" in the Record section, but only where
 * the browser has a real WebGPU adapter (otherwise the section says why). Pressing it checks the length and the space, decodes the track and
 * starts the worker at `data-vocal-worker`, which loads nothing before that; the progress, then Cancel, which keeps nothing. The result is
 * stored as a track of its own, linked to its source, and selected. While it runs the rest of the page is locked, as it is for a take.
 * Guide vocal (guide.ts): a karaoke copy whose song is still stored offers a "Guide vocal" slider, 0 to 100%, which mixes the song back in over
 * the copy as `g · song + (1 − g) · copy`. It is heard in the page's player (a WAV of the mix put in it, as the key shift does), in a take
 * played back and in a comparison, and never in a recording: a take is sung over the copy alone. The song is decoded the first time the
 * slider leaves 0 and let go when it goes back to 0, another track is chosen, the key is shifted or the page is left. It works at key shift 0 only.
 * Nothing here throws into the page: what the browser refuses is said in words. The page opens on a take given in the address as
 * `?take=<id>` (the Progress page's Recordings card links so).
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`studio page markup is missing ${selector}`);
  return element;
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

const hasIndexedDB = (): boolean => {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
};

const stageText = (stage: Stage): string => t(STAGE_KEYS[stage]);

const countText = (count: number): string => t(count === 0 ? "studioTakeCountNone" : count === 1 ? "studioTakeCountOne" : "studioTakeCountMany", { n: count });

/** The shifter failed, as opposed to being cancelled: the engine did not load, or the track was too much for the device. */
class ShiftFailed extends Error {}

/** The singer pressed Cancel on a karaoke copy: not a failure, and nothing is kept. */
class CopyCancelled extends Error {}

/** The track of a karaoke copy could not be read or decoded again: not the worker's failure, and trying again will not help. */
class CopyUnreadable extends Error {}

/** How long after the last move of the guide slider the page waits before it mixes the player's audio, in milliseconds, so a drag is one mix and not twenty. */
const GUIDE_DELAY = 300;

/** How long after the last press of − or + the page waits before it renders, in milliseconds, so a shift of four semitones is one render and not four. */
const SHIFT_DELAY = 600;

/** Where a render was asked for: from the control (only Cancel stops it) or by playing, which Stop ends too. */
type RenderOrigin = "control" | "player";

const PROBLEM_TEXT: Record<Problem, string> = {
  unsupported: "studioMicUnsupported",
  denied: "studioMicDenied",
  missing: "studioMicMissing",
  failed: "studioMicFailed",
  recorder: "studioRecorderFailed",
  backing: "studioBackingFailed",
  unplayable: "studioTakeUnplayable",
};
const problemText = (error: unknown): string => (error instanceof ShiftFailed ? t("studioShiftFailed") : t(PROBLEM_TEXT[error instanceof RecorderError ? error.reason : "recorder"]));

/** What a shift means, in words: `+2 semitones, a whole tone higher`. */
function shiftWords(semitones: number): string {
  if (semitones === 0) return t("studioShiftNone");
  const size = Math.abs(semitones);
  return t(`studioShift${semitones > 0 ? "Up" : "Down"}${size === 1 ? "One" : size === 2 ? "Tone" : "Many"}`, { shift: transposeText(semitones), n: size });
}

const newestFirst = (a: TakeInfo, b: TakeInfo): number => Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || b.id - a.id;

/** How long the tags of a file may take to read before the track is added without them, in milliseconds. */
const TAGS_TIMEOUT = 5000;

type Phase = "idle" | "preparing" | "recording" | "saving" | "copying";

/** A karaoke copy that is being made: of which track, whether the singer has pressed Cancel, and the removal once its worker is started. */
interface Copying {
  id: number;
  cancelled: boolean;
  removal?: Removal;
  /** Stops the encoding of the copy, while there is one. */
  encoding?: AbortController;
}

/**
 * A button that is busy is marked `aria-disabled`, not `disabled`: a disabled button that has the focus gives it up to the page,
 * and a keyboard singer who started a take with Space could not stop it with Space. The click handlers ignore a busy button.
 */
const setBusy = (button: HTMLElement, busy: boolean): void => {
  if (busy) button.setAttribute("aria-disabled", "true");
  else button.removeAttribute("aria-disabled");
};
const isBusy = (button: HTMLElement): boolean => button.getAttribute("aria-disabled") === "true";

function start(page: HTMLElement): void {
  const upload = must<HTMLButtonElement>(page, "[data-upload]");
  const uploadSlot = must<HTMLElement>(page, "[data-upload-slot]");
  const uploadEmpty = must<HTMLElement>(page, "[data-upload-empty]");
  const fileInput = must<HTMLInputElement>(page, "[data-file]");
  const status = must<HTMLElement>(page, "[data-status]");
  const unsupported = must<HTMLElement>(page, "[data-unsupported]");
  const columns = must<HTMLElement>(page, "[data-columns]");
  const storage = must<HTMLElement>(page, "[data-storage]");
  const list = must<HTMLElement>(page, "[data-tracks]");
  const empty = must<HTMLElement>(page, "[data-empty]");
  const detail = must<HTMLElement>(page, "[data-detail]");
  const detailTitle = must<HTMLElement>(page, "[data-detail-title]");
  const detailMeta = must<HTMLElement>(page, "[data-detail-meta]");
  const audio = must<HTMLAudioElement>(page, "[data-audio]");
  const form = must<HTMLFormElement>(page, "[data-form]");
  const titleInput = must<HTMLInputElement>(page, "[data-title]");
  const artistInput = must<HTMLInputElement>(page, "[data-artist]");
  const albumInput = must<HTMLInputElement>(page, "[data-album]");
  const keyInput = must<HTMLInputElement>(page, "[data-key]");
  const kindInput = must<HTMLSelectElement>(page, "[data-kind]");
  const formStatus = must<HTMLElement>(page, "[data-form-status]");
  const deleteButton = must<HTMLButtonElement>(page, "[data-delete]");
  const spaceTracks = must<HTMLElement>(page, "[data-space-tracks]");
  const spaceQuota = must<HTMLElement>(page, "[data-space-quota]");
  const persistLine = must<HTMLElement>(page, "[data-persist]");
  const spaceTakes = must<HTMLElement>(page, "[data-space-takes]");
  const recordButton = must<HTMLButtonElement>(page, "[data-record]");
  const recordLabel = must<HTMLElement>(page, "[data-record-label]");
  const recState = must<HTMLElement>(page, "[data-rec-state]");
  const recTime = must<HTMLElement>(page, "[data-rec-time]");
  const recMessage = must<HTMLElement>(page, "[data-rec-message]");
  const recLive = must<HTMLElement>(page, "[data-rec-live]");
  const volumeInput = must<HTMLInputElement>(page, "[data-volume]");
  const shiftDown = must<HTMLButtonElement>(page, "[data-shift-down]");
  const shiftUp = must<HTMLButtonElement>(page, "[data-shift-up]");
  const shiftValue = must<HTMLElement>(page, "[data-shift-value]");
  const shiftText = must<HTMLElement>(page, "[data-shift-text]");
  const shiftRender = must<HTMLElement>(page, "[data-shift-render]");
  const shiftLabel = must<HTMLElement>(page, "[data-shift-label]");
  const shiftProgress = must<HTMLProgressElement>(page, "[data-shift-progress]");
  const shiftCancel = must<HTMLButtonElement>(page, "[data-shift-cancel]");
  const shiftLive = must<HTMLElement>(page, "[data-shift-live]");
  const shiftMessage = must<HTMLElement>(page, "[data-shift-message]");
  const karaoke = must<HTMLElement>(page, "[data-karaoke]");
  const karaokeWhy = must<HTMLElement>(page, "[data-karaoke-why]");
  const karaokeMake = must<HTMLButtonElement>(page, "[data-karaoke-make]");
  const karaokeRender = must<HTMLElement>(page, "[data-karaoke-render]");
  const karaokeLabel = must<HTMLElement>(page, "[data-karaoke-label]");
  const karaokeProgress = must<HTMLProgressElement>(page, "[data-karaoke-progress]");
  const karaokeCancel = must<HTMLButtonElement>(page, "[data-karaoke-cancel]");
  const karaokeLive = must<HTMLElement>(page, "[data-karaoke-live]");
  const karaokeNote = must<HTMLElement>(page, "[data-karaoke-note]");
  const karaokeMessage = must<HTMLElement>(page, "[data-karaoke-message]");
  const guide = must<HTMLElement>(page, "[data-guide]");
  const guideInput = must<HTMLInputElement>(page, "[data-guide-level]");
  const guideValue = must<HTMLElement>(page, "[data-guide-value]");
  const guideShifted = must<HTMLElement>(page, "[data-guide-shifted]");
  const guideLive = must<HTMLElement>(page, "[data-guide-live]");
  const guideMessage = must<HTMLElement>(page, "[data-guide-message]");
  const latencyLine = must<HTMLElement>(page, "[data-latency]");
  const measureButton = must<HTMLButtonElement>(page, "[data-measure]");
  const takesTitle = must<HTMLElement>(page, "[data-takes-title]");
  const takeList = must<HTMLElement>(page, "[data-take-list]");
  const takesEmpty = must<HTMLElement>(page, "[data-takes-empty]");
  const takeLive = must<HTMLElement>(page, "[data-take-live]");
  const studyBlock = must<HTMLElement>(page, "[data-study]");
  const studyTitle = must<HTMLElement>(page, "[data-study-title]");
  const studyStages = must<HTMLElement>(page, "[data-study-stages]");
  const studyTimeline = must<HTMLElement>(page, "[data-study-timeline]");
  const orphans = must<HTMLElement>(page, "[data-orphans]");
  const orphanList = must<HTMLElement>(page, "[data-orphan-list]");
  const compareToggle = must<HTMLButtonElement>(page, "[data-compare-toggle]");
  const comparePanel = must<HTMLElement>(page, "[data-compare]");
  const comparePicks: Record<Side, HTMLSelectElement> = { a: must(page, '[data-compare-pick="a"]'), b: must(page, '[data-compare-pick="b"]') };
  const comparePlay = must<HTMLButtonElement>(page, "[data-compare-play]");
  const compareSides: Record<Side, HTMLButtonElement> = { a: must(page, '[data-compare-side="a"]'), b: must(page, '[data-compare-side="b"]') };
  const compareLive = must<HTMLElement>(page, "[data-compare-live]");
  const compareMessage = must<HTMLElement>(page, "[data-compare-message]");
  const compareShiftNote = must<HTMLElement>(page, "[data-compare-shift-note]");

  if (!hasIndexedDB()) {
    unsupported.hidden = false;
    columns.hidden = storage.hidden = true;
    upload.disabled = true;
    return;
  }

  const lang = document.documentElement.lang || undefined;
  let tracks: TrackInfo[] = [];
  let takes: TakeInfo[] = [];
  let selected: number | undefined;
  let objectUrl: string | undefined;
  let opening = 0;
  let persisted: boolean | undefined;
  let asked = false;
  let phase: Phase = "idle";
  // A file that was picked is being read and stored.
  let reading = false;
  let context: AudioContext | undefined;
  let gain: GainNode | undefined;
  let backing: { id: number; buffer: AudioBuffer } | undefined;
  // The key shift of the selected track the page is set to, and the render of a shifted copy that is under way.
  let transpose = 0;
  let shifting: { semitones: number; from: RenderOrigin; render: Render } | undefined;
  // The shift the singer has stepped to and the page has not rendered yet, and the wait that ends in the render.
  let pending: number | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;
  // The shifter, which imports its bundle the first time it is asked for a shift and never otherwise.
  const shifter = createShifter(() => import(page.dataset["transpose"] ?? "") as Promise<Engine>);
  // The karaoke copy that is being made, and what the browser's graphics are: asked once, the first time a track offers a copy, and then
  // either nothing (`gpuWhy` is undefined, the copy is offered) or why not, in words. Neither loads the worker, the model or the runtime.
  let copying: Copying | undefined;
  // The space is being looked up for a copy that is about to start.
  let checking = false;
  let gpuChecked = false;
  let gpuWhy: string | undefined;
  // The guide vocal of the selected copy: the level the slider is at (0 to 1), and the song decoded for it, which is held only while the level is above 0.
  let guideLevel = 0;
  let guideSong: { id: number; buffer: Promise<AudioBuffer> } | undefined;
  let guideToken = 0;
  let guideTimer: ReturnType<typeof setTimeout> | undefined;
  let recording: Recording | undefined;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let playing: { id: number; playback?: Playback } | undefined;
  let playToken = 0;
  let compareOpen = false;
  let picked: Record<Side, number | undefined> = { a: undefined, b: undefined };
  let audible: Side = "a";
  let comparing: { playback?: Comparison } | undefined;
  let compareNotice = "";
  let pickOptions = "";

  const say = (text: string): void => {
    status.textContent = text;
  };

  const dateFormat = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  const metaOf = (track: TrackInfo): string => [track.key, formatDuration(track.duration)].filter(Boolean).join(" · ");
  /** The key of the track with the shift it is set to beside it, "G minor, +2", or the shift alone for a track with no key. */
  const shiftedKey = (track: TrackInfo): string | undefined =>
    transpose === 0 ? track.key : track.key ? `${track.key}, ${transposeText(transpose)}` : t("studioTakeShift", { shift: transposeText(transpose) });
  const kindText = (track: TrackInfo): string => t(track.kind === "instrumental" ? "studioKindInstrumental" : "studioKindSong");
  let takeCounts = new Map<number, number>();

  function releaseAudio(): void {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  }

  function resetCompare(): void {
    compareOpen = false;
    picked = { a: undefined, b: undefined };
    audible = "a";
    compareNotice = "";
    compareLive.textContent = "";
  }

  function closeDetail(): void {
    opening++;
    selected = undefined;
    resetCompare();
    stopPlayback();
    backing = undefined;
    resetShift();
    resetKaraoke();
    resetGuide();
    releaseAudio();
    detail.hidden = true;
    formStatus.textContent = "";
  }

  function drawDetailHead(track: TrackInfo): void {
    detailTitle.textContent = trackLabel(track);
    detailMeta.textContent = [kindText(track), track.album, [shiftedKey(track), formatDuration(track.duration)].filter(Boolean).join(" · ")].filter(Boolean).join(" · ");
    audio.setAttribute("aria-label", t("studioPlayer", { title: trackLabel(track) }));
  }

  /** The one Upload button is in the empty Tracks card while there is no track, and at the top of the page after. */
  function placeUpload(): void {
    const none = tracks.length === 0;
    const home = none ? uploadEmpty : uploadSlot;
    if (upload.parentElement !== home) {
      const focused = document.activeElement === upload;
      home.append(upload);
      if (focused) upload.focus();
    }
    uploadEmpty.hidden = !none;
    uploadSlot.hidden = none;
  }

  function drawList(): void {
    empty.hidden = tracks.length > 0;
    placeUpload();
    list.replaceChildren(
      ...tracks.map((track) => {
        const item = element("li");
        const button = element("button", "studio-track");
        button.type = "button";
        button.dataset["id"] = String(track.id);
        button.disabled = phase !== "idle";
        if (track.id === selected) button.setAttribute("aria-current", "true");
        button.append(element("b", "studio-track-title", trackLabel(track)), element("span", "studio-track-meta", `${metaOf(track)} · ${countText(takeCounts.get(track.id) ?? 0)}`));
        item.append(button);
        return item;
      }),
    );
    if (selected !== undefined && !tracks.some((track) => track.id === selected)) closeDetail();
    drawTakes();
  }

  async function drawStorage(): Promise<void> {
    // Nothing is stored before the first track, and the figures would read "0 B": the card waits for one (or a take kept after its track).
    storage.hidden = tracks.length === 0 && takes.length === 0;
    spaceTracks.textContent = t("studioSpaceTracks", { size: formatSize(tracks.reduce((total, track) => total + track.size, 0), lang) });
    spaceTakes.textContent = t("studioSpaceTakes", { size: formatSize(takes.reduce((total, take) => total + take.size, 0), lang) });
    const { usage, quota } = await estimateStorage();
    spaceQuota.textContent =
      usage !== undefined && quota !== undefined
        ? t("studioSpaceQuota", { quota: formatSize(quota, lang), usage: formatSize(usage, lang) })
        : t("studioSpaceUnknown");
    const key =
      typeof navigator.storage?.persist !== "function"
        ? "studioPersistUnavailable"
        : persisted
          ? "studioPersistYes"
          : tracks.length === 0 && takes.length === 0 && !asked
            ? "studioPersistNo"
            : "studioPersistDenied";
    persistLine.textContent = t(key);
  }

  async function refresh(): Promise<void> {
    try {
      tracks = await listTracks();
    } catch {
      tracks = [];
      say(t("studioReadFailed"));
    }
    try {
      takes = await listTakes();
    } catch {
      takes = [];
      say(t("studioTakesReadFailed"));
    }
    takeCounts = countByTrack(takes);
    drawList();
    await drawStorage();
  }

  async function select(id: number, play: boolean): Promise<void> {
    const track = tracks.find((candidate) => candidate.id === id);
    if (!track || phase !== "idle") return;
    stopPlayback();
    if (backing?.id !== id) backing = undefined;
    const mine = ++opening;
    let loaded: Awaited<ReturnType<typeof loadAudio>>;
    try {
      loaded = await loadAudio(id);
    } catch {
      loaded = undefined;
    }
    if (mine !== opening) return;
    if (!loaded) {
      say(t("studioReadFailed"));
      await refresh();
      return;
    }
    releaseAudio();
    resetShift();
    // The player is the stored track again, so the guide is off, and the song it held is let go.
    resetGuide();
    if (selected !== id) {
      resetCompare();
      resetKaraoke();
    }
    selected = id;
    objectUrl = URL.createObjectURL(loaded.blob);
    audio.src = objectUrl;
    drawDetailHead(track);
    titleInput.value = track.title;
    titleInput.removeAttribute("aria-invalid");
    artistInput.value = track.artist ?? "";
    albumInput.value = track.album ?? "";
    keyInput.value = track.key ?? "";
    kindInput.value = track.kind;
    formStatus.textContent = "";
    detail.hidden = false;
    recMessage.textContent = "";
    drawLatency();
    drawShift();
    drawTakes();
    for (const button of list.querySelectorAll<HTMLElement>("[data-id]")) {
      if (button.dataset["id"] === String(id)) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    if (play) void audio.play().catch(() => undefined);
  }

  // The tag reader, imported by the first file picked and kept, a failed import included: a page asks for it at most once.
  let tagReader: Promise<typeof import("./tag-reader") | undefined> | undefined;

  /** What the tags of `file` say, or nothing when the reader does not load, the file has no tags or loading the reader and reading them take more than TAGS_TIMEOUT. */
  async function tagsOf(file: File): Promise<FileTags> {
    const loading = (tagReader ??= import(page.dataset["tagReader"] ?? "").then(
      (loaded: typeof import("./tag-reader")) => loaded,
      () => undefined,
    ));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        loading.then((reader) => (reader ? reader.readTags(file) : {})),
        new Promise<FileTags>((resolve) => {
          timer = setTimeout(() => resolve({}), TAGS_TIMEOUT);
        }),
      ]);
    } catch {
      return {};
    } finally {
      clearTimeout(timer);
    }
  }

  async function add(file: File): Promise<void> {
    if (!isAudioType(file.type)) return say(t("studioNotAudio", { name: file.name }));
    let duration: number;
    try {
      duration = await readDuration(file);
    } catch {
      return say(t("studioNotAudio", { name: file.name }));
    }
    const record = newTrack(file, duration, new Date(), await tagsOf(file));
    if (!record) return say(t("studioNotAudio", { name: file.name }));

    const { usage, quota } = await estimateStorage();
    if (
      passesThreshold(usage, quota, file.size) &&
      !window.confirm(t("studioQuotaWarn", { name: record.title, percent: Math.round(QUOTA_WARNING * 100), usage: formatSize((usage ?? 0) + file.size, lang), quota: formatSize(quota ?? 0, lang) }))
    ) {
      return;
    }

    if (tracks.length === 0 && persisted !== true && typeof navigator.storage?.persist === "function") {
      asked = true;
      persisted = await navigator.storage.persist().catch(() => false);
    }

    try {
      const info = await addTrack(record);
      say(t("studioAdded", { title: info.title }));
      await refresh();
      await select(info.id, false);
    } catch {
      say(t("studioNotStored", { name: file.name }));
      await drawStorage();
    }
  }

  // ── Latency ───────────────────────────────────────────────────────────────────

  function drawLatency(): void {
    const latency = readLatency();
    latencyLine.textContent = latency
      ? t("studioLatency", { ms: Math.round(latency.seconds * 1000), date: dateFormat.format(new Date(latency.measuredAt)) })
      : t("studioLatencyNone");
    measureButton.textContent = t(latency ? "studioMeasure" : "studioMeasureFirst");
  }

  /** Measures the latency with `stream` open, keeps it, and resolves with it in seconds. Says so when the browser will not keep it. */
  async function measureAndKeep(ctx: AudioContext, stream: MediaStream): Promise<number> {
    const seconds = await measureLatency(ctx, stream);
    const kept = saveLatency(seconds, new Date());
    drawLatency();
    if (!kept) recMessage.textContent = t("studioLatencyNotKept", { ms: Math.round(seconds * 1000) });
    return seconds;
  }

  // ── Web Audio ─────────────────────────────────────────────────────────────────

  /** The page's audio context and the backing track's volume, made when the singer first presses a button that needs them. */
  function audioContext(): { ctx: AudioContext; volume: GainNode } {
    if (!context || context.state === "closed" || !gain) {
      context = newContext();
      gain = context.createGain();
      gain.gain.value = Number(volumeInput.value) / 100;
      gain.connect(context.destination);
    }
    return { ctx: context, volume: gain };
  }

  /** The decoded audio of track `id`, as it is stored, kept for the track that is selected so a take can be started at once. */
  async function originalFor(ctx: AudioContext, id: number): Promise<AudioBuffer> {
    if (backing?.id === id) return backing.buffer;
    try {
      const loaded = await loadAudio(id);
      if (!loaded) throw new RecorderError("backing");
      const buffer = await decode(ctx, loaded.blob);
      backing = { id, buffer };
      return buffer;
    } catch (error) {
      throw error instanceof RecorderError && error.reason === "backing" ? error : new RecorderError("backing", error);
    }
  }

  /**
   * The audio of track `id` shifted by `semitones`: the original for 0, else the copy the shifter holds or renders now, which shows
   * its progress and the Cancel button. Rejects with ShiftCancelled when the render is cancelled and with ShiftFailed when it fails.
   * `started` is called when a render begins, which a shift that is already held never does.
   */
  async function backingFor(ctx: AudioContext, id: number, semitones: number, from: RenderOrigin, started?: () => void): Promise<AudioBuffer> {
    const original = await originalFor(ctx, id);
    if (semitones === 0) return original;
    const rendering = shifter.held(original, semitones) === undefined;
    const render = shifter.request(original, semitones, rendering ? (fraction) => drawRender(fraction, semitones) : undefined);
    if (rendering && shifting?.render !== render) {
      shifting = { semitones, from, render };
      shiftLive.textContent = t("studioShiftStarted", { shift: transposeText(semitones) });
      drawShift();
      started?.();
    }
    try {
      return await render.result;
    } catch (error) {
      throw error instanceof ShiftCancelled ? error : new ShiftFailed("the track could not be shifted", { cause: error });
    } finally {
      if (shifting?.render === render) {
        shifting = undefined;
        drawShift();
      }
    }
  }

  function drawRender(fraction: number, semitones: number): void {
    const percent = Math.round(fraction * 100);
    shiftProgress.value = percent;
    shiftLabel.textContent = t("studioShifting", { shift: transposeText(semitones), percent });
  }

  /** Draws the key shift: its value and what it means, the buttons (busy while a take is made or a render is under way), the render's progress, and the record button. */
  function drawShift(): void {
    const busy = phase !== "idle" || shifting !== undefined;
    const shown = pending ?? transpose;
    shiftValue.textContent = transposeText(shown);
    shiftText.textContent = shiftWords(shown);
    setBusy(shiftDown, busy || shown <= -MAX_TRANSPOSE);
    setBusy(shiftUp, busy || shown >= MAX_TRANSPOSE);
    shiftRender.hidden = shifting === undefined;
    setBusy(recordButton, phase === "preparing" || phase === "saving" || phase === "copying" || shifting !== undefined || pending !== undefined);
    drawKaraoke();
    drawGuide();
    const track = tracks.find((candidate) => candidate.id === selected);
    if (track) drawDetailHead(track);
  }

  /** Forgets the shift of the track that was selected: the render under way is cancelled, the copy dropped and the key is the track's own again. */
  function resetShift(): void {
    const render = shifting?.render;
    shifting = pending = undefined;
    clearTimeout(pendingTimer);
    render?.cancel();
    shifter.drop();
    transpose = 0;
    shiftMessage.textContent = "";
    shiftLive.textContent = "";
  }

  /** Shifts the selected track to `next` semitones and puts the result in the page's player. A render that is cancelled or fails leaves the shift where it was. */
  async function changeShift(next: number, pressed: HTMLElement): Promise<void> {
    const id = selected;
    if (id === undefined || phase !== "idle" || shifting || Math.abs(next) > MAX_TRANSPOSE) return;
    const mine = opening;
    shiftMessage.textContent = "";
    shiftLive.textContent = "";
    stopPlayback();
    audio.pause();
    try {
      const { ctx } = audioContext();
      // The Cancel button takes the focus while it works, which is where a keyboard singer needs it, and gives it back.
      const buffer = await backingFor(ctx, id, next, "control", () => shiftCancel.focus());
      if (selected !== id || opening !== mine) return;
      const source = next === 0 ? (await loadAudio(id))?.blob : wavOf(buffer);
      if (!source) throw new RecorderError("backing");
      if (selected !== id || opening !== mine) return;
      releaseAudio();
      // A shifted copy is played as it is: the song is not shifted along with it, so the guide goes off, and the song it held is let go.
      resetGuide();
      objectUrl = URL.createObjectURL(source);
      audio.src = objectUrl;
      transpose = next;
      if (next === 0) shifter.drop();
      shiftLive.textContent = next === 0 ? t("studioShiftNone") : t("studioShiftDone", { shift: transposeText(next) });
    } catch (error) {
      if (selected !== id || opening !== mine) return;
      if (error instanceof ShiftCancelled) shiftLive.textContent = t("studioShiftCancelled", { shift: transposeText(transpose) });
      else shiftMessage.textContent = problemText(error);
    } finally {
      drawShift();
      if (document.activeElement === shiftCancel || document.activeElement === document.body) pressed.focus();
    }
  }
  /** Whether the key control is stepping or rendering: playing a take then would ask the shifter for another value and cancel the control's render. */
  const shiftBusy = (): boolean => pending !== undefined || shifting?.from === "control";

  /** Moves the shift one semitone from where the singer has stepped to; the render starts when the pressing stops. */
  function stepShift(delta: number, pressed: HTMLElement): void {
    if (selected === undefined || phase !== "idle" || shifting) return;
    const next = (pending ?? transpose) + delta;
    if (Math.abs(next) > MAX_TRANSPOSE) return;
    clearTimeout(pendingTimer);
    pending = next === transpose ? undefined : next;
    drawShift();
    if (pending === undefined) return;
    pendingTimer = setTimeout(() => {
      const target = pending;
      pending = undefined;
      if (target !== undefined) void changeShift(target, pressed);
    }, SHIFT_DELAY);
  }
  shiftDown.addEventListener("click", () => {
    if (!isBusy(shiftDown)) stepShift(-1, shiftDown);
  });
  shiftUp.addEventListener("click", () => {
    if (!isBusy(shiftUp)) stepShift(1, shiftUp);
  });
  shiftCancel.addEventListener("click", () => shifting?.render.cancel());

  // ── Karaoke copy ──────────────────────────────────────────────────────────────

  /** Asks the browser once whether it has a real WebGPU adapter, which is all the page asks of it; the worker is not started. */
  async function checkGraphics(): Promise<void> {
    if (gpuChecked) return;
    gpuChecked = true;
    try {
      await providersFor((navigator as unknown as { gpu?: GpuFacts }).gpu);
    } catch (error) {
      gpuWhy = failureMessage(error instanceof VocalError ? error.code : "no-adapter");
    }
    drawKaraoke();
  }

  /**
   * Draws the karaoke copy of the selected track: nothing for a track that does not offer one (an instrumental, a copy); else the button,
   * busy while anything else is going on, or in its place the reason this browser cannot make one; and, while one is made, its progress and Cancel.
   */
  function drawKaraoke(): void {
    const track = tracks.find((candidate) => candidate.id === selected);
    // A copy that is being made keeps its group, Cancel included, whatever the details form saves meanwhile.
    const offered = copying !== undefined || (track !== undefined && offersCopy(track));
    karaoke.hidden = !offered;
    karaokeRender.hidden = copying === undefined;
    if (!offered) return;
    void checkGraphics();
    karaokeWhy.hidden = gpuWhy === undefined;
    karaokeWhy.textContent = gpuWhy ?? "";
    karaokeMake.hidden = !gpuChecked || gpuWhy !== undefined;
    setBusy(karaokeMake, phase !== "idle" || shifting !== undefined || pending !== undefined);
  }

  function resetKaraoke(): void {
    karaokeMessage.textContent = "";
    karaokeNote.textContent = "";
    karaokeLive.textContent = "";
  }

  /** Whether this browser has kept the model of an earlier copy, so the copy does not need the space of it again. */
  async function modelKept(): Promise<boolean> {
    try {
      // The worker opens its cache before it fetches the model, so a run that stopped during the download leaves the cache there and empty.
      if (typeof caches === "undefined" || !(await caches.has(MODEL_CACHE))) return false;
      return (await (await caches.open(MODEL_CACHE)).keys()).length > 0;
    } catch {
      return false;
    }
  }

  /** What the progress line and bar say; no `percent` is a bar with no value, which the browser draws as under way. */
  function drawCopy(label: string, percent?: number): void {
    karaokeLabel.textContent = label;
    if (percent === undefined) karaokeProgress.removeAttribute("value");
    else karaokeProgress.value = percent;
  }

  /**
   * Makes the karaoke copy of the selected track: checks it first (its length, a copy it already has, the space), then decodes it, hands it to
   * the worker, and keeps the result as a track of its own, which it selects. Nothing is requested before this is pressed. Cancel, or a failure,
   * keeps nothing, and the page is as it was; the singer is told which.
   */
  async function makeCopy(): Promise<void> {
    const id = selected;
    const track = tracks.find((candidate) => candidate.id === id);
    if (id === undefined || !track || !offersCopy(track) || copying || checking || phase !== "idle" || shifting || pending !== undefined || !gpuChecked || gpuWhy !== undefined) return;
    resetKaraoke();
    if (tooLong(track.duration)) {
      karaokeMessage.textContent = t("studioKaraokeTooLong", { title: trackLabel(track), length: formatDuration(track.duration), max: formatDuration(MAX_COPY_SECONDS) });
      return;
    }
    const earlier = copiesOf(tracks, id)[0];
    if (earlier && !window.confirm(t("studioKaraokeAgain", { title: trackLabel(track), copy: trackLabel(earlier) }))) return;

    // The space is asked about before anything starts, so declining leaves the page, the announcements and the decoded track as they were.
    checking = true;
    let kept: boolean;
    let usage: number | undefined;
    let quota: number | undefined;
    try {
      kept = await modelKept();
      ({ usage, quota } = await estimateStorage());
    } finally {
      checking = false;
    }
    if (selected !== id || phase !== "idle") return;
    if (
      copyPassesQuota(usage, quota, track.duration, kept) &&
      !window.confirm(t("studioKaraokeQuotaWarn", { name: trackLabel(track), percent: Math.round(QUOTA_WARNING * 100), usage: formatSize((usage ?? 0) + spaceNeeded(track.duration, kept), lang), quota: formatSize(quota ?? 0, lang) }))
    ) {
      return;
    }

    const run: Copying = { id, cancelled: false };
    copying = run;
    // The decoded track the recorder holds is of no use while the copy is made, and is decoded again when a take is started.
    backing = undefined;
    shifter.drop();
    setPhase("copying");
    drawCopy(t("studioKaraokePreparing"));
    karaokeLive.textContent = t("studioKaraokeStarted", { title: trackLabel(track) });
    // The Cancel button takes the focus while it works, which is where a keyboard singer needs it, and gives it back.
    karaokeCancel.focus();
    let stored: TrackInfo | undefined;
    try {
      let channels: Float32Array[];
      try {
        const loaded = await loadAudio(id);
        if (!loaded) throw new CopyUnreadable();
        channels = await decode44(loaded.blob);
      } catch (error) {
        // A track the browser cannot read or decode again gives the same result when tried again; running out of memory does not.
        throw error instanceof CopyUnreadable || failureCode(error) !== "out-of-memory" ? new CopyUnreadable("the track could not be read", { cause: error }) : error;
      }
      if (run.cancelled) throw new CopyCancelled();
      let milestone = 0;
      const handlers: Handlers = {
        onDownload: (done, total) => drawCopy(t(total > 0 ? "studioKaraokeDownloading" : "studioKaraokeDownloadingUnknown", { loaded: formatSize(done, lang), total: formatSize(total, lang) }), total > 0 ? Math.round((done / total) * 100) : undefined),
        onStage: (stage) => {
          drawCopy(t(stage === "session" ? "studioKaraokeStarting" : "studioKaraokeSeparating", { percent: 0 }), stage === "session" ? undefined : 0);
          if (stage === "separating") karaokeLive.textContent = t("studioKaraokeSeparating", { percent: 0 });
        },
        onProgress: (fraction) => {
          const percent = Math.round(fraction * 100);
          drawCopy(t("studioKaraokeSeparating", { percent }), percent);
          if (percent >= milestone + 25) {
            milestone = Math.floor(percent / 25) * 25;
            karaokeLive.textContent = t("studioKaraokeSeparating", { percent: milestone });
          }
        },
      };
      run.removal = startRemoval(page.dataset["vocalWorker"] ?? "", channels, handlers);
      const result = await run.removal.result;
      if (!result || run.cancelled) throw new CopyCancelled();
      const frames = result.channels[0]?.length ?? 0;
      // Encoded where the browser can, and checked against the samples it came from; the WAV where it cannot, or where the copy would not line up.
      drawCopy(t("studioKaraokeSaving", { percent: 0 }), 0);
      karaokeLive.textContent = t("studioKaraokeSavingLive");
      run.encoding = new AbortController();
      const encoded = await encodeCopy(result.channels, {
        signal: run.encoding.signal,
        onProgress: (fraction) => drawCopy(t("studioKaraokeSaving", { percent: Math.round(fraction * 100) }), Math.round(fraction * 100)),
        onChecking: () => drawCopy(t("studioKaraokeChecking")),
      });
      if (run.cancelled) throw new CopyCancelled();
      const record = copyRecord(track, encoded?.blob ?? wavOfChannels(result.channels, SAMPLE_RATE), frames, new Date());
      if (!record) throw new VocalError("failed");
      try {
        stored = await addTrack(record);
      } catch {
        karaokeMessage.textContent = t("studioKaraokeNotStored");
      }
    } catch (error) {
      if (error instanceof CopyCancelled) karaokeNote.textContent = t("studioKaraokeCancelled");
      else if (error instanceof CopyUnreadable) karaokeMessage.textContent = t("studioKaraokeUnreadable");
      else karaokeMessage.textContent = failureMessage(failureCode(error));
    } finally {
      copying = undefined;
      karaokeLive.textContent = "";
      setPhase("idle");
    }
    if (!stored) {
      if (document.activeElement === karaokeCancel || document.activeElement === document.body) karaokeMake.focus();
      return;
    }
    // The copy is the track now: choosing it drops the decoded source and its key shift, and it takes the Record button's place for the singer.
    await refresh();
    await select(stored.id, false);
    say(t("studioKaraokeDone", { title: stored.title }));
    recordButton.focus();
  }
  karaokeMake.addEventListener("click", () => {
    if (!isBusy(karaokeMake)) void makeCopy();
  });
  karaokeCancel.addEventListener("click", () => {
    if (!copying) return;
    copying.cancelled = true;
    copying.removal?.cancel();
    copying.encoding?.abort();
  });

  // ── Guide vocal ───────────────────────────────────────────────────────────────

  /** The stored song `track` is a karaoke copy of: nothing for a track that is not a copy, or whose song is gone. */
  const songOf = (track: TrackInfo | undefined): TrackInfo | undefined => (track?.from === undefined ? undefined : tracks.find((candidate) => candidate.id === track.from));

  /** The slider and what it says, at the level the page holds. */
  function drawGuideValue(): void {
    const text = guideLevel === 0 ? t("studioGuideOff") : t("studioGuideValue", { percent: Math.round(guideLevel * 100) });
    guideInput.value = String(Math.round(guideLevel * 100));
    guideInput.setAttribute("aria-valuetext", text);
    guideValue.textContent = text;
  }

  /**
   * Draws the guide vocal of the selected track: nothing unless it is a karaoke copy whose song is stored (and the browser has Web Audio, which
   * decoding the song needs). The slider is off while anything else is going on and at any key shift but 0, with the reason in words. A copy
   * whose song has gone loses its guide: the slider is hidden and the player is the copy alone.
   */
  function drawGuide(): void {
    const track = tracks.find((candidate) => candidate.id === selected);
    const offered = songOf(track) !== undefined && canPlay();
    guide.hidden = !offered;
    if (!offered) {
      if (guideLevel > 0 && track) {
        resetGuide();
        void showPlain(track.id);
      }
      return;
    }
    guideInput.disabled = phase !== "idle" || shifting !== undefined || pending !== undefined || transpose !== 0;
    guideShifted.hidden = (pending ?? transpose) === 0;
  }

  /** Puts the guide at 0 and lets the song go. The player is left as it is: whoever calls this says what it plays. */
  function resetGuide(): void {
    guideToken++;
    clearTimeout(guideTimer);
    guideLevel = 0;
    guideSong = undefined;
    guideMessage.textContent = "";
    guideLive.textContent = "";
    drawGuideValue();
  }

  /** Puts the stored copy, with no guide, in the player, at the same place and playing or not as it was. */
  function swapPlayer(source: Blob): void {
    const at = audio.currentTime;
    const wasPlaying = !audio.paused;
    releaseAudio();
    objectUrl = URL.createObjectURL(source);
    audio.src = objectUrl;
    audio.addEventListener(
      "loadedmetadata",
      () => {
        audio.currentTime = at;
        if (wasPlaying) void audio.play().catch(() => undefined);
      },
      { once: true },
    );
  }

  async function showPlain(id: number): Promise<void> {
    const mine = opening;
    const loaded = await loadAudio(id).catch(() => undefined);
    if (loaded && selected === id && opening === mine && guideLevel === 0) swapPlayer(loaded.blob);
  }

  /** The guide could not be made: it goes to 0, the song is let go, the singer is told, and the player is the copy alone. */
  function failGuide(id: number): void {
    guideLevel = 0;
    guideSong = undefined;
    drawGuideValue();
    guideLive.textContent = "";
    guideMessage.textContent = t("studioGuideFailed");
    void showPlain(id);
  }

  /** The song `id` decoded in `ctx`: read the first time it is asked for, and held until the guide is reset or goes back to 0. */
  function songFor(ctx: AudioContext, id: number): Promise<AudioBuffer> {
    if (guideSong?.id === id) return guideSong.buffer;
    const buffer = (async () => {
      const loaded = await loadAudio(id);
      if (!loaded) throw new RecorderError("backing");
      return decode(ctx, loaded.blob);
    })();
    const held = { id, buffer };
    guideSong = held;
    buffer.catch(() => {
      if (guideSong === held) guideSong = undefined;
    });
    return buffer;
  }

  /**
   * The guide a take or a comparison over track `id`, sung at `semitones`, is played with: the song at the slider's level. Nothing when the
   * slider is at 0, the track is not the selected copy or the take was sung at a shifted key (the song is not shifted). A song that cannot
   * be read gives nothing too, and the page says so.
   */
  async function guideFor(ctx: AudioContext, id: number, semitones: number): Promise<Guide | undefined> {
    const song = songOf(tracks.find((candidate) => candidate.id === selected));
    const level = guideLevel;
    if (level === 0 || id !== selected || semitones !== 0 || !song) return undefined;
    try {
      return { source: await songFor(ctx, song.id), level };
    } catch {
      failGuide(id);
      return undefined;
    }
  }

  /** Mixes the player's audio at the slider's level, or puts the copy back when it is at 0, once the slider has been still for GUIDE_DELAY. */
  async function applyGuide(): Promise<void> {
    const id = selected;
    const song = songOf(tracks.find((candidate) => candidate.id === id));
    if (id === undefined || !song) return;
    if (phase !== "idle") {
      guideTimer = setTimeout(() => void applyGuide(), GUIDE_DELAY);
      return;
    }
    const mine = ++guideToken;
    const opened = opening;
    const level = guideLevel;
    const stale = (): boolean => mine !== guideToken || selected !== id || opening !== opened;
    guideMessage.textContent = "";
    try {
      if (level === 0) {
        const loaded = await loadAudio(id);
        if (!loaded) throw new RecorderError("backing");
        if (stale()) return;
        swapPlayer(loaded.blob);
        guideLive.textContent = t("studioGuideStopped");
        return;
      }
      const { ctx } = audioContext();
      guideLive.textContent = t("studioGuidePreparing");
      const [copy, source] = await Promise.all([originalFor(ctx, id), songFor(ctx, song.id)]);
      if (stale()) return;
      swapPlayer(wavOf(guideBuffer(copy, { source, level })));
      guideLive.textContent = t("studioGuideLevel", { percent: Math.round(level * 100) });
    } catch {
      if (!stale()) failGuide(id);
    }
  }
  guideInput.addEventListener("input", () => {
    if (guideInput.disabled) return;
    guideLevel = clampLevel(Number(guideInput.value) / 100);
    // Back at 0 the song is let go at once, not after the mix is undone.
    if (guideLevel === 0) guideSong = undefined;
    drawGuideValue();
    guideToken++;
    clearTimeout(guideTimer);
    guideTimer = setTimeout(() => void applyGuide(), GUIDE_DELAY);
  });

  volumeInput.addEventListener("input", () => {
    if (gain) gain.gain.value = Number(volumeInput.value) / 100;
  });

  // ── Recording ─────────────────────────────────────────────────────────────────

  function setPhase(next: Phase): void {
    phase = next;
    recordButton.dataset["phase"] = next;
    recordLabel.textContent = t(next === "recording" ? "studioRecordStop" : "studioRecord");
    recState.textContent = t(
      next === "recording" ? "studioStateRecording" : next === "preparing" ? "studioStatePreparing" : next === "saving" ? "studioStateSaving" : next === "copying" ? "studioStateCopying" : "studioStateReady",
    );
    if (next !== "recording") recTime.textContent = "";
    const locked = next !== "idle";
    setBusy(upload, locked || reading);
    setBusy(deleteButton, locked);
    setBusy(measureButton, locked);
    for (const button of list.querySelectorAll<HTMLButtonElement>("button")) button.disabled = locked;
    drawShift();
    drawTakes();
  }

  const announce = (text: string): void => {
    recLive.textContent = text;
  };

  async function startRecording(section?: string): Promise<void> {
    const id = selected;
    if (id === undefined || phase !== "idle" || shifting || pending !== undefined) return;
    recMessage.textContent = "";
    announce("");
    if (!canRecord()) {
      recMessage.textContent = t("studioMicUnsupported");
      return;
    }
    setPhase("preparing");
    stopPlayback();
    audio.pause();
    let stream: MediaStream | undefined;
    try {
      const { ctx, volume } = audioContext();
      await ctx.resume();
      // A take is sung at the shift the page is set to; when the copy of it is gone (a take played at another shift replaced it) it is rendered again.
      const semitones = transpose;
      const buffer = await backingFor(ctx, id, semitones, "control");
      stream = await openMic();
      const shift = readLatency()?.seconds ?? (await measureAndKeep(ctx, stream));
      const session = await record(ctx, stream, buffer, volume);
      recording = session;
      setPhase("recording");
      announce(t("studioRecordingStarted"));
      ticker = setInterval(() => {
        recTime.textContent = formatDuration(session.elapsed());
      }, 250);
      const mic = stream;
      void session.result
        .finally(() => {
          stopStream(mic);
          clearInterval(ticker);
          recording = undefined;
        })
        .then(
          (recorded) => saveTake(id, recorded, shift, semitones, section),
          (error: unknown) => {
            recMessage.textContent = problemText(error);
            setPhase("idle");
          },
        );
    } catch (error) {
      stopStream(stream);
      recMessage.textContent = error instanceof ShiftCancelled ? "" : problemText(error);
      setPhase("idle");
    }
  }

  async function saveTake(id: number, recorded: { blob: Blob; type: string; duration: number }, shift: number, semitones: number, section?: string): Promise<void> {
    setPhase("saving");
    const name = nextName((n) => t("studioTakeName", { n }), takes.filter((take) => take.track === id).map((take) => take.name));
    const made = newTake(recorded, { track: id, name, duration: recorded.duration, shift, transpose: semitones, ...(section === undefined ? {} : { section }) }, new Date());
    try {
      if (!made) throw new Error("not a take");
      const { usage, quota } = await estimateStorage();
      if (
        passesThreshold(usage, quota, recorded.blob.size) &&
        !window.confirm(t("studioTakeQuotaWarn", { name, percent: Math.round(QUOTA_WARNING * 100), usage: formatSize((usage ?? 0) + recorded.blob.size, lang), quota: formatSize(quota ?? 0, lang) }))
      ) {
        setPhase("idle");
        return;
      }
      await addTake(made);
      announce(t("studioRecordingStopped", { name }));
    } catch {
      recMessage.textContent = t("studioTakeNotStored", { name });
    }
    setPhase("idle");
    await refresh();
  }

  recordButton.addEventListener("click", () => {
    if (phase === "recording") recording?.stop();
    else void startRecording();
  });

  measureButton.addEventListener("click", () => {
    if (phase !== "idle") return;
    recMessage.textContent = "";
    setPhase("preparing");
    void (async () => {
      let stream: MediaStream | undefined;
      try {
        const { ctx } = audioContext();
        await ctx.resume();
        stream = await openMic();
        const seconds = await measureAndKeep(ctx, stream);
        announce(t("studioMeasured", { ms: Math.round(seconds * 1000) }));
      } catch (error) {
        recMessage.textContent = problemText(error);
      } finally {
        stopStream(stream);
        setPhase("idle");
      }
    })();
  });

  // ── Takes ─────────────────────────────────────────────────────────────────────

  type TakeAction = "play" | "redo" | "rename" | "section" | "export" | "delete" | "stage";

  function takeRow(take: TakeInfo): HTMLLIElement {
    const item = element("li", "studio-take");
    const info = element("span", "studio-take-info");
    const meta = [dateFormat.format(new Date(take.recordedAt)), formatDuration(take.duration), take.section, take.transpose === 0 ? undefined : t("studioTakeShift", { shift: transposeText(take.transpose) })].filter(Boolean).join(" · ");
    info.append(element("b", "studio-take-name", take.name), element("span", "studio-take-meta", meta));
    const stage = element("select", "studio-take-stage");
    stage.dataset["take"] = String(take.id);
    stage.dataset["action"] = "stage";
    stage.disabled = phase !== "idle";
    stage.setAttribute("aria-label", t("studioTakeStageLabel", { name: take.name }));
    for (const value of STAGES) {
      const option = element("option", undefined, stageText(value));
      option.value = value;
      stage.append(option);
    }
    stage.value = take.stage;
    const actions = element("span", "studio-take-actions");
    const labels: [TakeAction, string][] = [
      ["play", playing?.id === take.id ? "studioTakeStop" : "studioTakePlay"],
      ...(take.track === selected ? [["redo", "studioTakeRedo"] as [TakeAction, string]] : []),
      ["rename", "studioTakeRename"],
      ["section", "studioTakeSection"],
      ["export", "studioTakeExport"],
      ["delete", "studioTakeDelete"],
    ];
    for (const [action, key] of labels) {
      const button = element("button", "studio-take-button", t(key));
      button.type = "button";
      button.dataset["take"] = String(take.id);
      button.dataset["action"] = action;
      button.disabled = phase !== "idle";
      button.setAttribute("aria-label", t("studioTakeAction", { action: t(key), name: take.name }));
      if (action === "play") button.toggleAttribute("data-playing", playing?.id === take.id);
      actions.append(button);
    }
    item.append(info, stage, actions);
    return item;
  }

  /** Draws the takes of the selected track and, apart, those whose track is gone, newest first, and keeps the focus on the button it was on. */
  function drawTakes(): void {
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const focused = active?.dataset["take"] !== undefined ? { take: active.dataset["take"], action: active.dataset["action"] } : undefined;
    const track = tracks.find((candidate) => candidate.id === selected);
    const mine = takes.filter((take) => take.track === selected).sort(newestFirst);
    const lost = takes.filter((take) => !tracks.some((candidate) => candidate.id === take.track)).sort(newestFirst);
    takesTitle.textContent = track ? t(track.kind === "instrumental" ? "studioTakesOverInstrumental" : "studioTakesOf", { title: trackLabel(track) }) : t("studioTakes");
    takesEmpty.hidden = mine.length > 0;
    takeList.replaceChildren(...mine.map(takeRow));
    drawCompare(mine);
    drawStudy(track, mine);
    drawKaraoke();
    drawGuide();
    orphans.hidden = lost.length === 0;
    orphanList.replaceChildren(...lost.map(takeRow));
    if (focused) page.querySelector<HTMLElement>(`[data-take="${focused.take}"][data-action="${focused.action}"]`)?.focus();
  }

  /** The stages of the takes `mine` of `track` in words, with how many takes and how much recorded time each holds, and the takes by date, oldest first, with their stage in words. */
  function drawStudy(track: TrackInfo | undefined, mine: TakeInfo[]): void {
    studyBlock.hidden = !track || mine.length === 0;
    if (!track || mine.length === 0) return;
    const { stages, timeline } = studyOf(mine);
    studyTitle.textContent = t(track.kind === "instrumental" ? "studioStudyInstrumental" : "studioStudySong", { title: trackLabel(track) });
    const mark = (stage: Stage): HTMLElement => {
      const shape = element("span", "studio-mark");
      shape.dataset["stage"] = stage;
      shape.setAttribute("aria-hidden", "true");
      return shape;
    };
    studyStages.replaceChildren(
      ...stages.map((total) => {
        const item = element("li", "studio-stage");
        const text = total.takes === 0 ? countText(0) : `${countText(total.takes)} · ${t("studioRecordedTime", { time: formatDuration(total.seconds) })}`;
        item.append(mark(total.stage), element("b", "studio-stage-name", stageText(total.stage)), element("span", "studio-stage-count", text));
        return item;
      }),
    );
    studyTimeline.replaceChildren(
      ...timeline.map((take) => {
        const item = element("li", "studio-stage");
        const meta = [dateFormat.format(new Date(take.recordedAt)), take.name, take.section].filter(Boolean).join(" · ");
        item.append(mark(take.stage), element("b", "studio-stage-name", stageText(take.stage)), element("span", "studio-stage-count", meta));
        return item;
      }),
    );
  }

  function stopPlayback(): void {
    playToken++;
    const current = playing;
    const compared = comparing;
    playing = comparing = undefined;
    if (shifting?.from === "player") shifting.render.cancel();
    current?.playback?.stop();
    compared?.playback?.stop();
    if (compared) compareLive.textContent = t("studioCompareStopped");
    if (current || compared) drawTakes();
  }

  // ── Compare ───────────────────────────────────────────────────────────────────

  const sideLetter = (side: Side): string => side.toUpperCase();
  const takeNamed = (side: Side): TakeInfo | undefined => takes.find((take) => take.id === picked[side]);

  /**
   * Draws the comparison of the takes `mine` of the selected track: whether it is offered, what is chosen as A and B and what is audible.
   * Keeps the choice that is still valid. Two takes are compared over one copy of the track, so only takes sung at the same key shift
   * are: a take with no other at its shift cannot be chosen, and B is always at the shift of A.
   */
  function drawCompare(mine: TakeInfo[]): void {
    const pool = mine.filter((take) => mine.some((other) => other.id !== take.id && other.transpose === take.transpose));
    const offered = pool.length >= 2;
    const ids = new Set(mine.map((take) => take.id));
    const pairable = new Set(pool.map((take) => take.id));
    const valid = (id: number | undefined): number | undefined => (id !== undefined && pairable.has(id) ? id : undefined);
    const lost = (picked.a !== undefined && !ids.has(picked.a)) || (picked.b !== undefined && !ids.has(picked.b));
    if (comparing && (lost || !offered)) {
      playToken++;
      comparing.playback?.stop();
      comparing = undefined;
      compareLive.textContent = t("studioCompareStopped");
    }
    if (lost && compareOpen && offered) compareNotice = t("studioCompareGone");
    if (!offered) {
      compareOpen = false;
      compareNotice = "";
    }
    // Without a valid choice, A is the take before the newest and B the newest: the last two, in the order they were sung.
    let a = valid(picked.a);
    let b = valid(picked.b) === a ? undefined : valid(picked.b);
    const shiftOf = (id: number | undefined): number | undefined => mine.find((take) => take.id === id)?.transpose;
    if (a !== undefined && b !== undefined && shiftOf(a) !== shiftOf(b)) b = undefined;
    const group = pool.filter((take) => take.transpose === (shiftOf(a ?? b) ?? pool[0]?.transpose));
    if (a !== undefined && !group.some((take) => take.id === a)) a = undefined;
    const order = [group[1], group[0], ...group.slice(2)].filter((take): take is TakeInfo => take !== undefined);
    picked = { a, b };
    picked.a ??= order.find((take) => take.id !== b)?.id;
    picked.b ??= order.find((take) => take.id !== picked.a)?.id;

    compareToggle.hidden = !offered;
    compareToggle.setAttribute("aria-expanded", String(compareOpen));
    compareToggle.disabled = phase !== "idle";
    comparePanel.hidden = !compareOpen;
    const labelOf = (take: TakeInfo): string => (take.transpose === 0 ? take.name : `${take.name} · ${t("studioTakeShift", { shift: transposeText(take.transpose) })}`);
    const options = JSON.stringify(mine.map((take) => [take.id, labelOf(take)]));
    const locked = phase !== "idle";
    for (const side of ["a", "b"] as const) {
      const select = comparePicks[side];
      if (options !== pickOptions) select.replaceChildren(...mine.map((take) => Object.assign(element("option", undefined, labelOf(take)), { value: String(take.id) })));
      select.value = String(picked[side] ?? "");
      select.disabled = locked || comparing !== undefined;
      const rival = picked[side === "a" ? "b" : "a"];
      for (const option of select.options) option.disabled = option.value === String(rival) || !pairable.has(Number(option.value));
      const button = compareSides[side];
      button.textContent = t("studioCompareSide", { side: sideLetter(side), name: takeNamed(side)?.name ?? "" });
      button.setAttribute("aria-pressed", String(audible === side));
      button.disabled = locked;
    }
    pickOptions = options;
    compareShiftNote.hidden = new Set(mine.map((take) => take.transpose)).size < 2;
    comparePlay.disabled = locked;
    comparePlay.textContent = t(comparing ? "studioTakeStop" : "studioComparePlay");
    comparePlay.classList.toggle("button-stop", comparing !== undefined);
    comparePlay.classList.toggle("button-play", comparing === undefined);
    compareMessage.textContent = compareNotice;
    // A rename of the take that is heard changes what the line says it is.
    if (comparing?.playback) compareLive.textContent = t("studioComparePlaying", { side: sideLetter(audible), name: takeNamed(audible)?.name ?? "" });
  }

  /** Makes `next` the take that is heard, now when the comparison plays and from the start of the next one when it does not. */
  function chooseSide(next: Side): void {
    if (next === audible) return;
    audible = next;
    if (comparing?.playback?.switchTo(next)) compareLive.textContent = t("studioComparePlaying", { side: sideLetter(next), name: takeNamed(next)?.name ?? "" });
    drawTakes();
  }

  async function playCompare(): Promise<void> {
    const id = selected;
    if (id === undefined || !takeNamed("a") || !takeNamed("b") || shiftBusy()) return;
    stopPlayback();
    audio.pause();
    compareNotice = "";
    compareLive.textContent = "";
    if (!canPlay()) {
      compareNotice = t("studioPlayUnsupported");
      return drawTakes();
    }
    if (guideLevel > 0 && (takeNamed("a")?.transpose ?? 0) !== 0) compareNotice = t("studioGuideTakeShifted");
    const mine = playToken;
    comparing = {};
    drawTakes();
    let failed: Side | undefined;
    const voice = async (ctx: AudioContext, side: Side): Promise<Voice> => {
      const take = takeNamed(side);
      try {
        const loaded = take ? await loadTake(take.id) : undefined;
        if (!take || !loaded) throw new RecorderError("unplayable");
        return { buffer: await decode(ctx, loaded.blob), shift: take.shift };
      } catch (error) {
        failed ??= side;
        throw error;
      }
    };
    try {
      const { ctx, volume } = audioContext();
      await ctx.resume();
      const [a, b] = await Promise.all([voice(ctx, "a"), voice(ctx, "b")]);
      // The two takes were sung at one shift, which drawCompare keeps; the track plays at it.
      const shift = takeNamed("a")?.transpose ?? 0;
      const over = await backingFor(ctx, id, shift, "player");
      const guided = await guideFor(ctx, id, shift);
      if (mine !== playToken) return;
      const playback = compareTogether(ctx, { a, b }, over, volume, audible, guided);
      comparing = { playback };
      compareLive.textContent = t("studioComparePlaying", { side: sideLetter(audible), name: takeNamed(audible)?.name ?? "" });
      void playback.done.then(() => {
        if (comparing?.playback === playback) stopPlayback();
      });
    } catch (error) {
      if (mine !== playToken) return;
      comparing = undefined;
      const which = failed;
      compareNotice =
        error instanceof ShiftCancelled
          ? ""
          : which !== undefined
            ? t("studioCompareUnplayable", { side: sideLetter(which), name: takeNamed(which)?.name ?? "" })
            : error instanceof ShiftFailed
              ? t("studioShiftFailed")
              : t(error instanceof RecorderError && error.reason === "backing" ? "studioCompareBackingFailed" : "studioPlayUnsupported");
      drawTakes();
    }
  }

  compareToggle.addEventListener("click", () => {
    if (phase !== "idle") return;
    compareOpen = !compareOpen;
    compareNotice = "";
    compareLive.textContent = "";
    if (!compareOpen) stopPlayback();
    drawTakes();
    if (compareOpen) comparePicks.a.focus();
  });
  // Escape closes the comparison, which stops it, and gives the focus back to the button that opened it.
  comparePanel.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || phase !== "idle") return;
    event.preventDefault();
    compareOpen = false;
    compareNotice = "";
    compareLive.textContent = "";
    stopPlayback();
    drawTakes();
    compareToggle.focus();
  });
  comparePlay.addEventListener("click", () => {
    if (phase !== "idle") return;
    if (comparing) stopPlayback();
    else void playCompare();
  });
  for (const side of ["a", "b"] as const) {
    comparePicks[side].addEventListener("change", () => {
      picked[side] = Number(comparePicks[side].value);
      compareNotice = "";
      // The other take must be at the same shift: when it is not, it becomes the newest other take that is.
      const rival = side === "a" ? "b" : "a";
      const chosen = takeNamed(side);
      if (chosen && takeNamed(rival)?.transpose !== chosen.transpose) {
        const next = takes.filter((take) => take.track === chosen.track && take.id !== chosen.id && take.transpose === chosen.transpose).sort(newestFirst)[0];
        picked[rival] = next?.id;
        if (next) compareNotice = t("studioCompareMoved", { side: sideLetter(rival), name: next.name });
      }
      drawTakes();
    });
    compareSides[side].addEventListener("click", () => chooseSide(side));
  }
  // The keys work only while the focus is inside the comparison (WCAG 2.1.4: a letter key that cannot be turned off must not act on the whole page), and not in a field that reads the letter itself.
  document.addEventListener("keydown", (event) => {
    const side = sideForKey(event);
    if (!compareOpen || side === undefined || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : undefined;
    if (!(target && comparePanel.contains(target))) return;
    if (target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
    if (target instanceof HTMLInputElement && !["range", "checkbox", "radio", "button"].includes(target.type)) return;
    event.preventDefault();
    chooseSide(side);
  });

  async function playTake(take: TakeInfo): Promise<void> {
    if (playing?.id === take.id) return stopPlayback();
    if (shiftBusy()) return;
    stopPlayback();
    audio.pause();
    if (!canPlay()) return say(t("studioPlayUnsupported"));
    say("");
    const mine = playToken;
    playing = { id: take.id };
    drawTakes();
    try {
      const { ctx, volume } = audioContext();
      await ctx.resume();
      const loaded = await loadTake(take.id);
      if (!loaded) throw new RecorderError("unplayable");
      const voice = await decode(ctx, loaded.blob);
      const over = tracks.some((candidate) => candidate.id === take.track) ? await backingFor(ctx, take.track, take.transpose, "player") : undefined;
      // The guide is the song at the slider's level over the selected copy, for a take sung at the copy's own key.
      const guided = over ? await guideFor(ctx, take.track, take.transpose) : undefined;
      if (mine !== playToken) return;
      if (over && guideLevel > 0 && take.track === selected && take.transpose !== 0) say(t("studioGuideTakeShifted"));
      const playback = playTogether(ctx, voice, take.shift, over, volume, guided);
      playing = { id: take.id, playback };
      void playback.done.then(() => {
        if (playing?.playback === playback) stopPlayback();
      });
    } catch (error) {
      if (mine !== playToken) return;
      playing = undefined;
      drawTakes();
      if (!(error instanceof ShiftCancelled)) say(problemText(error));
    }
  }

  async function exportTake(take: TakeInfo): Promise<void> {
    try {
      const loaded = await loadTake(take.id);
      if (!loaded) throw new Error("gone");
      const file = exportName(take.name, loaded.type);
      const url = URL.createObjectURL(loaded.blob);
      const link = element("a");
      link.href = url;
      link.download = file;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say(t("studioTakeExported", { name: take.name, file }));
    } catch {
      say(t("studioTakeExportFailed"));
    }
  }

  async function renameOne(take: TakeInfo): Promise<void> {
    const next = window.prompt(t("studioTakeRenamePrompt", { name: take.name }), take.name);
    if (next === null) return;
    if (next.trim() === "") return say(t("studioTakeNameRequired"));
    try {
      if (!(await renameTake(take.id, next))) throw new Error("not renamed");
      await refresh();
      say(t("studioTakeRenamed", { name: takes.find((candidate) => candidate.id === take.id)?.name ?? next.trim() }));
    } catch {
      say(t("studioTakeRenameFailed"));
    }
  }

  async function sectionOne(take: TakeInfo): Promise<void> {
    const next = window.prompt(t("studioTakeSectionPrompt", { name: take.name }), take.section ?? "");
    if (next === null) return;
    try {
      if (!(await setSection(take.id, next))) throw new Error("not changed");
      await refresh();
      say(t(next.trim() === "" ? "studioTakeSectionCleared" : "studioTakeSectionSet", { name: take.name }));
    } catch {
      say(t("studioTakeSectionFailed"));
    }
  }

  async function changeStage(take: TakeInfo, stage: Stage): Promise<void> {
    takeLive.textContent = "";
    try {
      if (!(await setStage(take.id, stage))) throw new Error("not changed");
      await refresh();
      takeLive.textContent = t("studioTakeStageChanged", { name: take.name, stage: stageText(stage) });
    } catch {
      await refresh();
      say(t("studioTakeStageFailed"));
    }
  }

  async function deleteOne(take: TakeInfo): Promise<void> {
    if (!window.confirm(t("studioTakeDeleteConfirm", { name: take.name }))) return;
    try {
      if (playing?.id === take.id) stopPlayback();
      if (comparing && (picked.a === take.id || picked.b === take.id)) stopPlayback();
      await deleteTake(take.id);
      await refresh();
      say(t("studioTakeDeleted", { name: take.name }));
      (selected === undefined ? upload : recordButton).focus();
    } catch {
      say(t("studioTakeDeleteFailed"));
    }
  }

  function onTakeClick(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-take]");
    const take = takes.find((candidate) => String(candidate.id) === button?.dataset["take"]);
    if (!button || !take || phase !== "idle") return;
    const action = button.dataset["action"] as TakeAction;
    if (action === "play") void playTake(take);
    else if (action === "redo") void startRecording(take.section).then(() => recordButton.focus());
    else if (action === "rename") void renameOne(take);
    else if (action === "section") void sectionOne(take);
    else if (action === "export") void exportTake(take);
    else if (action === "delete") void deleteOne(take);
  }
  function onTakeChange(event: Event): void {
    const select = (event.target as Element).closest<HTMLSelectElement>("select[data-take]");
    const take = takes.find((candidate) => String(candidate.id) === select?.dataset["take"]);
    if (!select || !take || phase !== "idle") return;
    if (isStage(select.value)) void changeStage(take, select.value);
  }
  takeList.addEventListener("click", onTakeClick);
  orphanList.addEventListener("click", onTakeClick);
  takeList.addEventListener("change", onTakeChange);
  orphanList.addEventListener("change", onTakeChange);
  audio.addEventListener("play", stopPlayback);

  upload.addEventListener("click", () => {
    if (!isBusy(upload)) fileInput.click();
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    say("");
    reading = true;
    setBusy(upload, true);
    void add(file).finally(() => {
      reading = false;
      setBusy(upload, phase !== "idle");
    });
  });

  list.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("[data-id]");
    if (button) void select(Number(button.dataset["id"]), true);
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const id = selected;
    if (id === undefined) return;
    if (titleInput.value.trim() === "") {
      titleInput.setAttribute("aria-invalid", "true");
      formStatus.textContent = t("studioTitleRequired");
      titleInput.focus();
      return;
    }
    titleInput.removeAttribute("aria-invalid");
    void editTrack(id, { title: titleInput.value, artist: artistInput.value, album: albumInput.value, key: keyInput.value, ...(isKind(kindInput.value) ? { kind: kindInput.value } : {}) })
      .then((changed) => {
        if (!changed) throw new Error("not changed");
        return refresh();
      })
      .then(() => {
        const track = tracks.find((candidate) => candidate.id === id);
        if (!track || selected !== id) return;
        drawDetailHead(track);
        titleInput.value = track.title;
        artistInput.value = track.artist ?? "";
        albumInput.value = track.album ?? "";
        keyInput.value = track.key ?? "";
        kindInput.value = track.kind;
        formStatus.textContent = t("studioSaved");
      })
      .catch(() => {
        formStatus.textContent = t("studioSaveFailed");
      });
  });

  titleInput.addEventListener("input", () => titleInput.removeAttribute("aria-invalid"));

  deleteButton.addEventListener("click", () => {
    const id = selected;
    const track = tracks.find((candidate) => candidate.id === id);
    if (id === undefined || !track || phase !== "idle" || !window.confirm(t("studioDeleteConfirm", { title: trackLabel(track) }))) return;
    const count = takeCounts.get(id) ?? 0;
    const withTakes = count > 0 && window.confirm(t("studioDeleteTakesConfirm", { title: trackLabel(track), count: countText(count) }));
    void (async () => {
      if (withTakes) await deleteTakesOf(id);
      await deleteTrack(id);
      closeDetail();
      say(t(count === 0 ? "studioDeleted" : withTakes ? "studioDeletedWithTakes" : "studioDeletedKeepTakes", { title: trackLabel(track) }));
      upload.focus();
      await refresh();
    })().catch(() => {
      formStatus.textContent = t("studioDeleteFailed");
      void refresh();
    });
  });

  window.addEventListener("pagehide", () => {
    releaseAudio();
    stopPlayback();
    shifting?.render.cancel();
    shifter.drop();
    resetGuide();
    if (copying) {
      copying.cancelled = true;
      copying.removal?.cancel();
    }
    recording?.stop();
    void context?.close().catch(() => undefined);
    context = gain = undefined;
  });
  // Back from another page with this one cached: pagehide took the player's audio, and another tab may have changed the tracks.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    const id = selected;
    void refresh().then(() => (id !== undefined && selected === id ? select(id, false) : undefined));
  });

  drawLatency();
  void (async () => {
    persisted = await navigator.storage?.persisted?.().catch(() => false);
    await refresh();
    // `?take=<id>`, from the Progress page: its track is chosen and the take's Play button has the focus.
    const take = takes.find((candidate) => String(candidate.id) === new URLSearchParams(location.search).get("take"));
    if (!take) return;
    if (tracks.some((track) => track.id === take.track)) await select(take.track, false);
    page.querySelector<HTMLElement>(`[data-take="${take.id}"][data-action="play"]`)?.focus();
  })();
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-studio]");
if (page) start(page);
