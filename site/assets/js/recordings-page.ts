import { download } from "./files";
import { t } from "./i18n";
import { exportRecordings, importRecordings } from "./recordings";
import type { Imported } from "./recordings";
import { RecordingsError } from "./recordings-zip";
import { listTakes } from "./take";
import { QUOTA_WARNING, estimateStorage, formatSize, listTracks } from "./track";

/*
 * The Recordings section of the settings page: "Export recordings" downloads every backing track and take as one zip, "Import recordings"
 * adds the tracks and takes of such a zip to the device (recordings.ts, recordings-zip.ts). What each did is written in the status line,
 * which a screen reader reads out. Export is disabled, with a line saying why, while there is nothing to export. A file that is not one
 * of these zips, or that fails any check, is refused with its own message and nothing is changed.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`recordings markup is missing ${selector}`);
  return element;
}

const tracksText = (n: number): string => t(n === 1 ? "recordingsTracksOne" : "recordingsTracksMany", { n });
const takesText = (n: number): string => t(n === 1 ? "recordingsTakesOne" : "recordingsTakesMany", { n });
const countsText = (tracks: number, takes: number): string => t("recordingsCounts", { tracks: tracksText(tracks), takes: takesText(takes) });

const REASON_KEYS = {
  "not-zip": "recordingsNotZip",
  unsupported: "recordingsUnsupported",
  unreadable: "recordingsUnreadable",
  "no-index": "recordingsNoIndex",
  format: "recordingsFormat",
  newer: "recordingsNewer",
  invalid: "recordingsInvalid",
  missing: "recordingsMissing",
  crc: "recordingsCrc",
  "too-many": "recordingsTooMany",
  "too-large": "recordingsTooLarge",
  empty: "recordingsNothing",
  space: "recordingsSpace",
  storage: "recordingsStorage",
} as const;

function problem(error: unknown, otherwise: string): string {
  if (!(error instanceof RecordingsError)) return t(otherwise);
  if (error.reason === "storage" && error.added && error.added.tracks + error.added.takes > 0) {
    return t("recordingsStoragePartial", { added: countsText(error.added.tracks, error.added.takes) });
  }
  return t(REASON_KEYS[error.reason], { name: error.detail ?? "", percent: Math.round(QUOTA_WARNING * 100) });
}

function importedText(result: Imported): string {
  const added = result.tracksAdded + result.takesAdded > 0;
  const skipped = result.tracksSkipped + result.takesSkipped > 0;
  if (!added) return t(skipped ? "recordingsImportedNone" : "recordingsImportedEmpty");
  const addedText = countsText(result.tracksAdded, result.takesAdded);
  return skipped ? t("recordingsImportedSkipped", { added: addedText, skipped: countsText(result.tracksSkipped, result.takesSkipped) }) : t("recordingsImported", { added: addedText });
}

function start(section: HTMLElement): void {
  const exportButton = must<HTMLButtonElement>(section, "[data-recordings-export]");
  const importButton = must<HTMLButtonElement>(section, "[data-recordings-import]");
  const fileInput = must<HTMLInputElement>(section, "[data-recordings-file]");
  const status = must<HTMLElement>(section, "[data-recordings-status]");

  const lang = document.documentElement.lang || undefined;
  const show = (text: string): void => void (status.textContent = text);
  let any = true;
  let busy = false;
  const draw = (): void => {
    exportButton.disabled = busy || !any;
    importButton.disabled = busy;
  };

  /** Finds out whether there is anything to export. A browser that will not say leaves Export enabled, so pressing it gives the reason. */
  async function look(): Promise<void> {
    try {
      const [tracks, takes] = await Promise.all([listTracks(), listTakes()]);
      any = tracks.length + takes.length > 0;
    } catch {
      any = true;
    }
    draw();
  }

  /** Runs `work` with both buttons disabled, so two zips are never made or read at once. */
  async function working(work: () => Promise<void>): Promise<void> {
    busy = true;
    draw();
    show(t("recordingsWorking"));
    try {
      await work();
    } finally {
      busy = false;
      await look();
    }
  }

  exportButton.addEventListener("click", () =>
    working(async () => {
      try {
        const now = new Date();
        const name = `singing-practice-recordings-${now.toISOString().slice(0, 10)}.zip`;
        const exported = await exportRecordings(now);
        download(name, exported.blob, "application/zip");
        show(t("recordingsExported", { counts: countsText(exported.tracks, exported.takes), size: formatSize(exported.size, lang), name }));
      } catch (error) {
        show(problem(error, "recordingsExportFailed"));
      }
    }),
  );

  importButton.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    void working(async () => {
      try {
        show(importedText(await importRecordings(file, estimateStorage)));
      } catch (error) {
        show(problem(error, "recordingsStorage"));
      }
    });
  });

  void look().then(() => {
    if (!any) show(t("recordingsNothing"));
  });
}

const section = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-recordings-section]");
if (section) start(section);
