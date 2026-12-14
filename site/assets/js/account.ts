import { getSession, isConfigured, onChange, signOut } from "./auth";
import type { Session } from "./auth";
import { pageDeletion } from "./delete-account";
import { progressText, startDeleteView } from "./delete-view";
import { download } from "./files";
import { t } from "./i18n";
import { bindSignInButtons } from "./sign-in-buttons";
import { createBackup } from "./storage";
import { JUST_NOW_MS, getStatus, isEnabled, onStatus, resolveAccount, syncNow } from "./sync";
import type { SyncStatus } from "./sync";

/*
 * The Account section of the settings page (layouts/settings.html), present only when the build has the sign-in values. Signed out it
 * has a button to sign in and one to create an account; signed in it shows the address of the account and a button to sign out. The address is read from the id
 * token for display only (auth.ts). A change of the session, here or in another tab, is shown as it happens.
 *
 * When the build also has the API's address, signed in it shows the state of the sync (sync.ts, docs/sync.md) in one line that is a
 * live region, what stays on this device only and why, a "Sync now" button, and, when a different account signed in on a device that has
 * data, the question of what to do with it. None of it moves the focus.
 *
 * With the API's address and the user pool's region too it has "Delete my account", an inline confirmation and the same status line
 * for its progress and result (delete-account.ts, delete-view.ts, docs/privacy.md).
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`account markup is missing ${selector}`);
  return element;
}

/**
 * Whether the line of this section should say that the session ended: it does when someone was signed in and is not, and the line has nothing
 * in it or only the "Signed in as …" sentence of the return from managed login (marked `data-account-arrival`), which is no longer true.
 */
export const saysSignedOut = (wasSignedIn: boolean, session: Session, lineText: string, isArrival: boolean): boolean => wasSignedIn && !session.signedIn && (lineText === "" || isArrival);

type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** The one line of the sync status, in the page's language. Empty when there is nothing to say (signed out, off, suspended), except an account deleted on another device. */
export function statusLine(status: SyncStatus, now: number, lang: string, t: Translate): string {
  switch (status.state) {
    case "syncing":
    case "idle":
      return t("syncSyncing");
    case "synced":
      return status.syncedAt === undefined || now - status.syncedAt < JUST_NOW_MS
        ? t("syncSynced")
        : t("syncSyncedAt", { time: new Date(status.syncedAt).toLocaleString(lang, { dateStyle: "short", timeStyle: "short" }) });
    case "offline":
      return t("syncOffline");
    case "busy":
      return t("syncBusy");
    case "error":
      return t("syncError", { code: status.code ?? "error" });
    case "choose":
      return t("syncChooseStatus");
    case "finishDeletion":
      return t("syncFinishDeletion");
    case "signedOut":
      return status.code === "account_deleted" ? t("syncAccountDeleted") : "";
    default:
      return "";
  }
}

/** What stays on this device only, and why; and the changes of the account that could not be used. Empty when there are none. */
export function keptLine(status: SyncStatus, t: Translate): string {
  const { tooLarge, refused, full } = status.kept;
  const reasons = [
    tooLarge > 0 ? t("syncKeptTooLarge", { count: tooLarge }) : "",
    refused > 0 ? t("syncKeptRefused", { count: refused }) : "",
    full > 0 ? t("syncKeptFull", { count: full }) : "",
  ].filter((reason) => reason !== "");
  const parts = [reasons.length > 0 ? t("syncKept", { reasons: reasons.join(", ") }) : "", status.skipped > 0 ? t("syncSkipped", { count: status.skipped }) : ""];
  return parts.filter((part) => part !== "").join(" ");
}

/** Downloads a backup of this device's stores and resolves with the name of the file; throws when they cannot be read. */
async function downloadBackup(): Promise<string> {
  const date = new Date();
  const name = `singing-practice-backup-${date.toISOString().slice(0, 10)}.json`;
  download(name, `${JSON.stringify(await createBackup(date), null, 2)}\n`, "application/json");
  return name;
}

/** How long a run goes on before the line says "Syncing…". */
const SYNCING_SHOWN_AFTER_MS = 1500;

function startSync(section: HTMLElement): void {
  const box = section.querySelector<HTMLElement>("[data-sync]");
  if (!box || !isEnabled()) return;
  const line = must<HTMLElement>(box, "[data-sync-status]");
  const kept = must<HTMLElement>(box, "[data-sync-kept]");
  const now = must<HTMLButtonElement>(box, "[data-sync-now]");
  const choose = must<HTMLElement>(box, "[data-sync-choose]");
  const merge = must<HTMLButtonElement>(box, "[data-sync-merge]");
  const backup = must<HTMLButtonElement>(box, "[data-sync-backup]");
  const replace = must<HTMLButtonElement>(box, "[data-sync-replace]");
  let refresh: ReturnType<typeof setTimeout> | undefined;

  const show = (status: SyncStatus, how: "event" | "tick" | "late" = "event"): void => {
    clearTimeout(refresh);
    const working = status.state === "syncing" || status.state === "idle";
    // Not `disabled`: a disabled button that has the focus drops it to the page.
    now.setAttribute("aria-disabled", String(working || status.state === "choose"));
    const asking = status.state === "choose";
    // The focus is on a button of the question when it goes away (after the answer): it goes to the one that is left.
    const focused = document.activeElement;
    choose.hidden = !asking;
    if (!asking && focused && choose.contains(focused)) now.focus();
    // A run that ends in a moment is not worth a "Syncing…" that is read out and then replaced: it is said only when it lasts.
    if (working && how === "event") {
      refresh = setTimeout(() => show(getStatus(), "late"), SYNCING_SHOWN_AFTER_MS);
      return;
    }
    const text = statusLine(status, Date.now(), document.documentElement.lang, t);
    if (line.textContent !== text) {
      // The line "Synced just now" turning into the time is a clock ticking, not news: it is changed without being read out.
      if (how === "tick") line.setAttribute("aria-live", "off");
      line.textContent = text;
      if (how === "tick") setTimeout(() => line.removeAttribute("aria-live"), 200);
    }
    const note = keptLine(status, t);
    kept.textContent = note;
    kept.hidden = note === "";
    if (status.state === "synced") refresh = setTimeout(() => show(getStatus(), "tick"), JUST_NOW_MS + 1000);
  };

  show(getStatus());
  onStatus((status) => show(status));

  now.addEventListener("click", () => {
    if (now.getAttribute("aria-disabled") === "true") return;
    line.textContent = t("syncSyncing");
    void syncNow();
  });
  merge.addEventListener("click", () => void resolveAccount("merge"));
  backup.addEventListener("click", async () => {
    try {
      line.textContent = t("backupDone", { name: await downloadBackup() });
    } catch {
      line.textContent = t("backupUnreadable");
    }
  });
  replace.addEventListener("click", () => {
    if (window.confirm(t("syncReplaceConfirm"))) void resolveAccount("replace");
  });
}

/**
 * "Delete my account" (delete-account.ts, delete-view.ts), present only when the build has what it needs: the markup is not written
 * without the API's address and the user pool's region, and a page that cannot do it (no region in the address) leaves it hidden.
 */
function startDelete(section: HTMLElement, status: HTMLElement): void {
  const box = section.querySelector<HTMLElement>("[data-delete]");
  if (!box) return;
  let last: string | undefined;
  const deletion = pageDeletion((progress) => {
    // The count of items going up is not news each time: it is changed without being read out, and a new step is.
    const quiet = last === progress.step;
    last = progress.step;
    if (quiet) status.setAttribute("aria-live", "off");
    status.textContent = progressText(progress, t);
    if (quiet) setTimeout(() => status.removeAttribute("aria-live"), 200);
  });
  if (!deletion) return;
  box.hidden = false;
  startDeleteView(
    {
      open: must<HTMLButtonElement>(box, "[data-delete-open]"),
      step: must<HTMLElement>(box, "[data-delete-step]"),
      backup: must<HTMLButtonElement>(box, "[data-delete-backup]"),
      cancel: must<HTMLButtonElement>(box, "[data-delete-cancel]"),
      confirm: must<HTMLButtonElement>(box, "[data-delete-confirm]"),
      status,
    },
    { deletion, t, backup: downloadBackup },
  );
}

function start(section: HTMLElement): void {
  const out = must<HTMLElement>(section, "[data-account-out]");
  const signedIn = must<HTMLElement>(section, "[data-account-in]");
  const who = must<HTMLElement>(section, "[data-account-who]");
  const signInButton = must<HTMLButtonElement>(section, "[data-account-sign-in]");
  const signUpButton = must<HTMLButtonElement>(section, "[data-account-sign-up]");
  const signOutButton = must<HTMLButtonElement>(section, "[data-account-sign-out]");
  const status = must<HTMLElement>(section, "[data-account-status]");

  const show = (session: Session): void => {
    const focused = document.activeElement;
    out.hidden = session.signedIn;
    signedIn.hidden = !session.signedIn;
    who.textContent = session.signedIn ? (session.email ? t("accountSignedInAs", { email: session.email }) : t("accountSignedIn")) : "";
    // A button that was in focus and is now hidden would drop the focus to the page: it goes to the one that took its place.
    if (focused && section.contains(focused) && focused.closest("[hidden]")) (session.signedIn ? signOutButton : signInButton).focus();
  };

  show(getSession());
  let wasSignedIn = getSession().signedIn;
  onChange((session) => {
    show(session);
    // Signed out by something other than this page's own button (a refused refresh, another tab): say so, since nothing else would.
    if (saysSignedOut(wasSignedIn, session, status.textContent ?? "", status.hasAttribute("data-account-arrival"))) status.textContent = t("accountSignedOut");
    if (!session.signedIn) status.removeAttribute("data-account-arrival");
    wasSignedIn = session.signedIn;
  });

  // "Sign in" and "Create an account": both go to managed login and come back to the callback page (auth.ts); the second opens its sign-up page.
  const resetButtons = bindSignInButtons({ signIn: [signInButton], signUp: [signUpButton] }, (text) => (status.textContent = text));

  signOutButton.addEventListener("click", () => {
    status.textContent = t("accountSigningOut");
    signOutButton.disabled = true;
    signOut();
  });

  // Signed out because the account was deleted on another device: the sync box is hidden with the session, so it is said here.
  if (isEnabled())
    onStatus((sync) => {
      if (sync.state === "signedOut" && sync.code === "account_deleted") status.textContent = statusLine(sync, Date.now(), document.documentElement.lang, t);
    });

  startSync(section);
  startDelete(section, status);

  // The browser's back button from the sign-in page restores this page as it was, with the button disabled.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    resetButtons();
    signOutButton.disabled = false;
    status.textContent = "";
    show(getSession());
  });
}

const section = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-account-section]");
if (section && isConfigured()) start(section);
