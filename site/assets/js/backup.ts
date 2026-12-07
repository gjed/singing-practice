import { download } from "./files";
import { t } from "./i18n";
import { migrateCheckins } from "./checkin";
import { applyBackup, checkBackup, createBackup } from "./storage";
import type { Context, RestoreError } from "./storage";

/*
 * Back up and restore, on the settings page. "Back up my data" downloads one JSON file of everything the site keeps
 * on this device (storage.ts), the check-in history from IndexedDB included. "Restore" reads such a file, checks every value of it, asks, and only then replaces
 * what is stored and reloads; a file that fails any check is refused and nothing changes. Nothing in the file is
 * evaluated: it is parsed as JSON and each value is checked against its store.
 */

const MAX_BYTES = 8 * 1024 * 1024;

/** A sessionStorage flag, not a store: set before the reload that follows a restore, so the page that loads says the restore is done, since the message written before the reload is gone. */
const RESTORED = "singing-practice-restored";

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`backup markup is missing ${selector}`);
  return element;
}

const dateOf = (now: Date): string => now.toISOString().slice(0, 10);

const problem = (error: RestoreError, name: string | undefined): string => {
  switch (error) {
    case "format":
      return t("restoreFormat");
    case "newer":
      return t("restoreNewer");
    case "unknown-key":
      return t("restoreUnknownKey", { name: name ?? "" });
    case "invalid":
      return t("restoreInvalid", { name: name ?? "" });
    case "storage":
      return t("restoreStorage");
    default:
      return t("restoreMalformed");
  }
};

function start(section: HTMLElement): void {
  const backupButton = must<HTMLButtonElement>(section, "[data-backup]");
  const restoreButton = must<HTMLButtonElement>(section, "[data-restore]");
  const fileInput = must<HTMLInputElement>(section, "[data-restore-file]");
  const status = must<HTMLElement>(section, "[data-backup-status]");

  const languageLinks = [...document.querySelectorAll<HTMLAnchorElement>("[data-language-switch] a[data-language]")];
  const context = (): Context => ({
    languages: languageLinks.map((link) => link.dataset["language"] ?? ""),
    palettes: (document.body.dataset["palettes"] ?? "").split(" ").filter(Boolean),
    plans: (section.dataset["plans"] ?? "").split(" ").filter(Boolean),
  });

  const show = (text: string): void => void (status.textContent = text);

  try {
    if (sessionStorage.getItem(RESTORED) !== null) {
      sessionStorage.removeItem(RESTORED);
      // A live region that already holds text when the page loads is shown but, in most screen readers, not announced: the text is written once the page has settled and the region is registered.
      window.setTimeout(() => show(t("restoreDoneAfter")), 1000);
    }
  } catch {
    // No session storage: the restore still happened, the page just cannot say so after the reload.
  }

  backupButton.addEventListener("click", async () => {
    const now = new Date();
    const name = `singing-practice-backup-${dateOf(now)}.json`;
    let backup: Awaited<ReturnType<typeof createBackup>>;
    try {
      backup = await createBackup(now);
    } catch {
      show(t("backupUnreadable"));
      return;
    }
    download(name, `${JSON.stringify(backup, null, 2)}\n`, "application/json");
    show(t("backupDone", { name }));
  });

  restoreButton.addEventListener("click", () => fileInput.click());

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    show("");
    if (file.size > MAX_BYTES) {
      show(t("restoreTooLarge", { mb: MAX_BYTES / (1024 * 1024) }));
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      show(t("restoreUnreadable"));
      return;
    }
    const checked = checkBackup(text, context());
    if (!checked.ok) {
      show(problem(checked.error, checked.name));
      return;
    }
    if (!window.confirm(t("restoreConfirm"))) return;
    const applied = await applyBackup(checked.data);
    if (!applied.ok) {
      show(t("restoreStorage"));
      return;
    }
    show(t("restoreDone"));
    try {
      sessionStorage.setItem(RESTORED, "1");
    } catch {
      // See above.
    }
    // The language the backup holds may not be this page's: go to the same page in it, or reload this one.
    const language = checked.data["language"];
    const link = languageLinks.find((candidate) => candidate.dataset["language"] === language);
    if (link && language !== document.documentElement.lang) location.href = link.href;
    else location.reload();
  });
}

const section = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-backup-section]");
if (section) {
  start(section);
  void migrateCheckins();
}
