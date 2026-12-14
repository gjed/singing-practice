import { getSession, isConfigured, onChange, takeSignedIn } from "./auth";
import type { Session } from "./auth";
import { t } from "./i18n";
import { bindSignInButtons } from "./sign-in-buttons";
import type { Control, Translate } from "./sign-in-buttons";

/*
 * Who is signed in, and the way to sign in or create an account, on every page with the shell (docs/shell.md#account). The markup is
 * layouts/_partials/account-entry.html, in the sidebar's foot (a phone has it on You, which is the Settings page, and not on every page). It is
 * written hidden and shown here, so a page that cannot run this script has no button that does nothing, and a build without the sign-in values
 * has none at all and does not load this script. Made by me and the gallery have a prompt (`data-account-prompt`) that is shown while signed
 * out (and Made by me a line that is shown while signed in instead of it, `data-account-signed-in`), and the Account section of Settings has its own (`data-account-own`): while a page shows one the shell's entry stays out of the way,
 * so a screen never asks twice.
 *
 * The session is read from storage (`getSession`) and followed (`onChange`, which includes another tab). Nothing here starts a sign-in or
 * asks the pool for a token: a page that only looks must not leave the page or spend the refresh token (docs/auth.md).
 */

export interface Hideable {
  hidden: boolean | string;
}

/** The parts of one account entry. */
export interface EntryView {
  root: Hideable;
  /** The signed-out state: the line, "Sign in" and "Create an account". */
  out: Hideable;
  /** The signed-in state: the link to the Account section of Settings. */
  signedIn: Hideable;
  /** The visible text of the link: the address, shortened by the stylesheet. */
  email: { textContent: string | null };
  link: { setAttribute(name: string, value: string): void };
  note: { textContent: string | null };
  /** Whether the focus is on a control of the entry. */
  hasFocus?: () => boolean;
  /** Puts the focus on the control that is shown for `state`. */
  focus?: (state: "out" | "signedIn") => void;
}

/**
 * What the entry shows for `session`. `quiet` is for a page that shows its own signed-out prompt: the entry is not shown then, and still
 * is once signed in (the address, which links to the Account section).
 */
export function showEntry(view: EntryView, session: Session, t: Translate, quiet = false): void {
  // The control that had the focus is hidden by this: the focus goes to the one that takes its place, and does not drop to the page.
  const focused = view.hasFocus?.() ?? false;
  view.root.hidden = quiet && !session.signedIn;
  view.out.hidden = session.signedIn;
  view.signedIn.hidden = !session.signedIn;
  if (session.signedIn) {
    view.email.textContent = session.email ?? t("accountSignedIn");
    view.link.setAttribute("aria-label", session.email ? t("accountSignedInAs", { email: session.email }) : t("accountSignedIn"));
  }
  if (focused) view.focus?.(session.signedIn ? "signedIn" : "out");
}

/** The prompt of a page that uses the account (Made by me, the gallery): there while signed out, gone once signed in. */
export const showPrompt = (prompt: Hideable, session: Session): void => {
  prompt.hidden = session.signedIn;
};

/** What a page shows only to a visitor who is signed in (`data-account-signed-in`: the gallery link of Made by me, in the place of the prompt). */
export const showMember = (member: Hideable, session: Session): void => {
  member.hidden = !session.signedIn;
};

/**
 * The page a sign-in comes back to says so: "Signed in as …", once, in its status line. A page has one in its Account card (`data-account-status`,
 * Settings); every other page has the one the shell writes (`data-account-flash`), since the phone's pages no longer have an entry of their own.
 */
export function sayArrival(arrived: boolean, session: Session, line: { textContent: string | null } | null, t: Translate): void {
  if (!arrived || !session.signedIn || !line) return;
  line.textContent = session.email ? t("accountSignedInAs", { email: session.email }) : t("accountSignedIn");
}

/**
 * What the page's own line (`data-account-flash`) becomes when the session changes: nothing to do when someone signed in, and when the session
 * ended, the sentence that says so (once, when it was open and the page does not say it elsewhere) or an empty line, so the arrival sentence is
 * not left saying "Signed in". The entry has its own note, but it is not shown on a phone, nor where the page's prompt took its place.
 */
export function flashOnChange(was: boolean, session: Session, announce: boolean, entryShown: boolean, t: Translate): string | undefined {
  if (session.signedIn) return undefined;
  return was && announce && !entryShown ? t("accountSignedOut") : "";
}

/** What this module takes from auth.ts: the two reads, and no way to sign in or to refresh. */
export interface Account {
  getSession(): Session;
  onChange(listener: (session: Session) => void): () => void;
}

/**
 * Shows the state of the session in every entry and prompt, and again whenever it changes, here or in another tab. A session that
 * ends while the page is open is said once in the entry (when `announce`; the Account section of Settings says it itself). Returns what shows
 * the stored session again without saying anything: a page restored from the back/forward cache is not sent the `storage` events it missed.
 *
 * `ownPrompt` says whether the page shows its own signed-out prompt right now, and `watch` is given what to call when that may have changed
 * (a tab of the Library was opened): the entry is hidden while it does.
 */
export function followSession(
  account: Account,
  views: { entries: readonly EntryView[]; prompts: readonly Hideable[]; members?: readonly Hideable[] },
  t: Translate,
  announce = true,
  ownPrompt: () => boolean = () => false,
  watch?: (changed: () => void) => void,
): () => void {
  const show = (session: Session): void => {
    for (const prompt of views.prompts) showPrompt(prompt, session);
    for (const member of views.members ?? []) showMember(member, session);
    for (const entry of views.entries) showEntry(entry, session, t, ownPrompt());
  };
  // Only a change is written: the page's own watcher sees every write to `hidden`, so one that changes nothing would never end.
  watch?.(() => {
    const quiet = !account.getSession().signedIn && ownPrompt();
    for (const entry of views.entries) if (entry.root.hidden !== quiet) entry.root.hidden = quiet;
  });
  let was = account.getSession().signedIn;
  show(account.getSession());
  account.onChange((session) => {
    show(session);
    for (const entry of views.entries) {
      if (session.signedIn) entry.note.textContent = "";
      else if (was && announce) entry.note.textContent = t("accountSignedOut");
    }
    was = session.signedIn;
  });
  return () => {
    const session = account.getSession();
    show(session);
    was = session.signedIn;
  };
}

function entryView(root: HTMLElement): EntryView | undefined {
  const out = root.querySelector<HTMLElement>("[data-account-out]");
  const signedIn = root.querySelector<HTMLAnchorElement>("[data-account-in]");
  const email = root.querySelector<HTMLElement>("[data-account-email]");
  const note = root.querySelector<HTMLElement>("[data-account-note]");
  const signInButton = root.querySelector<HTMLButtonElement>("[data-account-sign-in]");
  if (!out || !signedIn || !email || !note || !signInButton) return undefined;
  return {
    root,
    out,
    signedIn,
    email,
    link: signedIn,
    note,
    hasFocus: () => root.contains(document.activeElement),
    focus: (state) => (state === "out" ? signInButton : signedIn).focus(),
  };
}

function start(): void {
  if (typeof document === "undefined" || !isConfigured()) return;
  const roots = [...document.querySelectorAll<HTMLElement>("[data-account-entry]")];
  const prompts = [...document.querySelectorAll<HTMLElement>("[data-account-prompt]")];
  const members = [...document.querySelectorAll<HTMLElement>("[data-account-signed-in]")];
  const entries = roots.map(entryView).filter((view): view is EntryView => view !== undefined);
  if (entries.length === 0 && prompts.length === 0) return;

  const resets = [...roots, ...prompts].map((place) => {
    const note = place.querySelector<HTMLElement>("[data-account-note]");
    const buttons = (selector: string): Control[] => [...place.querySelectorAll<HTMLButtonElement>(selector)];
    const reset = bindSignInButtons({ signIn: buttons("[data-account-sign-in]"), signUp: buttons("[data-account-sign-up]") }, (text) => {
      if (note) note.textContent = text;
    });
    return () => {
      reset();
      if (note) note.textContent = "";
    };
  });
  const own = [...prompts, ...document.querySelectorAll<HTMLElement>("[data-account-own]")];
  // A place counts while it and everything around it is shown: the Library's prompt is in the Made by me tab, which is hidden on the others.
  const ownPrompt = (): boolean => own.some((place) => place.closest("[hidden]") === null);
  const watch = (changed: () => void): void => new MutationObserver(changed).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  const resync = followSession({ getSession, onChange }, { entries, prompts, members }, t, document.querySelector("[data-account-section]") === null, ownPrompt, watch);
  const flash = document.querySelector<HTMLElement>("[data-account-flash]");
  const status = document.querySelector<HTMLElement>("[data-account-status]");
  sayArrival(takeSignedIn(), getSession(), status ?? flash, t);
  // The Account card's line says "Signed in as …" until the session ends: account.ts says that it ended, over a line marked like this.
  if (status?.textContent) status.setAttribute("data-account-arrival", "");
  let was = getSession().signedIn;
  onChange((session) => {
    const text = flashOnChange(was, session, status === null, roots.some((root) => root.getClientRects().length > 0), t);
    if (flash && text !== undefined) flash.textContent = text;
    was = session.signedIn;
  });
  // The browser's back button restores the page as it was: from the sign-in page with the buttons off, and with the session of the time it was left.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    for (const reset of resets) reset();
    resync();
  });
}

if (typeof document !== "undefined") {
  try {
    start();
  } catch {
    // A page that only looks must never throw at the visitor: without this script the entry stays hidden.
  }
}
