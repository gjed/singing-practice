import { t } from "./i18n";
import { QUOTA_WARNING, addTrack, deleteTrack, editTrack, formatDuration, formatSize, isAudioType, listTracks, loadAudio, newTrack, passesThreshold, readDuration } from "./track";
import type { TrackInfo } from "./track";

/*
 * The Studio page (studio/): the backing tracks on the device (track.ts), read when the page opens and again after every change,
 * so the list is what is stored and nothing is kept twice. A track is added from a file picked with the Upload button, played
 * with the browser's own audio controls (a track the browser cannot play was refused at upload), and renamed, given a key or
 * deleted from the details beside the player. Before an upload that would take the site past QUOTA_WARNING of what the browser
 * allows, the singer is asked; the first upload also asks the browser to keep the site's data (`navigator.storage.persist`).
 * A browser without IndexedDB gets a message and nothing else; one without the Storage API only loses the figures and the
 * warning. Nothing here throws into the page: what the browser refuses is said in words.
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

/** What the browser says about the space the site uses and may use, or nothing for a browser without the Storage API. */
async function estimateStorage(): Promise<{ usage?: number; quota?: number }> {
  try {
    const { usage, quota } = (await navigator.storage?.estimate?.()) ?? {};
    return { ...(typeof usage === "number" ? { usage } : {}), ...(typeof quota === "number" ? { quota } : {}) };
  } catch {
    return {};
  }
}

const metaOf = (track: TrackInfo): string => [track.key, formatDuration(track.duration)].filter(Boolean).join(" · ");

function start(page: HTMLElement): void {
  const upload = must<HTMLButtonElement>(page, "[data-upload]");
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
  const keyInput = must<HTMLInputElement>(page, "[data-key]");
  const formStatus = must<HTMLElement>(page, "[data-form-status]");
  const deleteButton = must<HTMLButtonElement>(page, "[data-delete]");
  const spaceTracks = must<HTMLElement>(page, "[data-space-tracks]");
  const spaceQuota = must<HTMLElement>(page, "[data-space-quota]");
  const persistLine = must<HTMLElement>(page, "[data-persist]");

  if (!hasIndexedDB()) {
    unsupported.hidden = false;
    columns.hidden = storage.hidden = true;
    upload.disabled = true;
    return;
  }

  const lang = document.documentElement.lang || undefined;
  let tracks: TrackInfo[] = [];
  let selected: number | undefined;
  let objectUrl: string | undefined;
  let opening = 0;
  let persisted: boolean | undefined;
  let asked = false;

  const say = (text: string): void => {
    status.textContent = text;
  };

  function releaseAudio(): void {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  }

  function closeDetail(): void {
    opening++;
    selected = undefined;
    releaseAudio();
    detail.hidden = true;
    formStatus.textContent = "";
  }

  function drawDetailHead(track: TrackInfo): void {
    detailTitle.textContent = track.title;
    detailMeta.textContent = metaOf(track);
    audio.setAttribute("aria-label", t("studioPlayer", { title: track.title }));
  }

  function drawList(): void {
    empty.hidden = tracks.length > 0;
    list.replaceChildren(
      ...tracks.map((track) => {
        const item = element("li");
        const button = element("button", "studio-track");
        button.type = "button";
        button.dataset["id"] = String(track.id);
        if (track.id === selected) button.setAttribute("aria-current", "true");
        button.append(element("b", "studio-track-title", track.title), element("span", "studio-track-meta", metaOf(track)));
        item.append(button);
        return item;
      }),
    );
    if (selected !== undefined && !tracks.some((track) => track.id === selected)) closeDetail();
  }

  async function drawStorage(): Promise<void> {
    spaceTracks.textContent = t("studioSpaceTracks", { size: formatSize(tracks.reduce((total, track) => total + track.size, 0), lang) });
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
          : tracks.length === 0 && !asked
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
    drawList();
    await drawStorage();
  }

  async function select(id: number, play: boolean): Promise<void> {
    const track = tracks.find((candidate) => candidate.id === id);
    if (!track) return;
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
    selected = id;
    objectUrl = URL.createObjectURL(loaded.blob);
    audio.src = objectUrl;
    drawDetailHead(track);
    titleInput.value = track.title;
    titleInput.removeAttribute("aria-invalid");
    keyInput.value = track.key ?? "";
    formStatus.textContent = "";
    detail.hidden = false;
    for (const button of list.querySelectorAll<HTMLElement>("[data-id]")) {
      if (button.dataset["id"] === String(id)) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
    if (play) void audio.play().catch(() => undefined);
  }

  async function add(file: File): Promise<void> {
    if (!isAudioType(file.type)) return say(t("studioNotAudio", { name: file.name }));
    let duration: number;
    try {
      duration = await readDuration(file);
    } catch {
      return say(t("studioNotAudio", { name: file.name }));
    }
    const record = newTrack(file, duration, new Date());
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

  upload.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    say("");
    upload.disabled = true;
    void add(file).finally(() => {
      upload.disabled = false;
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
    void editTrack(id, { title: titleInput.value, key: keyInput.value })
      .then((changed) => {
        if (!changed) throw new Error("not changed");
        return refresh();
      })
      .then(() => {
        const track = tracks.find((candidate) => candidate.id === id);
        if (!track || selected !== id) return;
        drawDetailHead(track);
        titleInput.value = track.title;
        keyInput.value = track.key ?? "";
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
    if (id === undefined || !track || !window.confirm(t("studioDeleteConfirm", { title: track.title }))) return;
    void deleteTrack(id)
      .then(() => {
        closeDetail();
        say(t("studioDeleted", { title: track.title }));
        upload.focus();
        return refresh();
      })
      .catch(() => {
        formStatus.textContent = t("studioDeleteFailed");
      });
  });

  window.addEventListener("pagehide", releaseAudio);
  // Back from another page with this one cached: pagehide took the player's audio, and another tab may have changed the tracks.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    const id = selected;
    void refresh().then(() => (id !== undefined && selected === id ? select(id, false) : undefined));
  });

  void (async () => {
    persisted = await navigator.storage?.persisted?.().catch(() => false);
    await refresh();
  })();
}

const page = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-studio]");
if (page) start(page);
