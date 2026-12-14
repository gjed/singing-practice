import { getSession, isConfigured, onChange } from "./auth";
import type { Session } from "./auth";
import { loadCheckins } from "./checkin";
import type { Factory } from "./db";
import { loadFavourites } from "./favourites";
import { t } from "./i18n";
import { loadMyExercises } from "./my-exercises";
import { loadNudgeDismissed, saveNudgeDismissed } from "./nudge-dismissed";
import { bindSignInButtons } from "./sign-in-buttons";
import type { Control } from "./sign-in-buttons";
import { KEYS } from "./store-keys";

/*
 * The one suggestion of an account (docs/shell.md#account): a banner at the head of the page, "Keep this on your other devices: sign in
 * or create an account.", shown once there is something worth keeping (a first favourite, a saved exercise or a check-in), to a visitor
 * who is signed out. The markup is layouts/_partials/account-nudge.html, written hidden and shown here, and only in a build that has the
 * sign-in values and the API's address, which is also where this script is loaded: a build without them says nothing about an account.
 *
 * What is saved is read when the page loads, from the same stores the pages read, so an item saved in another tab counts too and the
 * banner shows on the next page and not on the one where the item was saved. Dismissing it (the focus goes to the main area, not to the page's top), or being signed in, ends it for good on this
 * device (nudge-dismissed.ts). While the page shows a signed-out prompt of its own (`data-account-prompt`, `data-account-own`: Made by
 * me, the gallery, the Account card of Settings) the banner is not shown, as the shell's entry is not (account-entry.ts): a screen asks
 * once. The reverse holds too: while the banner is shown it counts as the page's own prompt, so the shell's entry is hidden and a desktop
 * page does not ask in two places.
 *
 * Like the entry, it only reads the stored session. Showing it starts no sign-in and asks for no token; the buttons do, when pressed.
 */

type Local = Pick<Storage, "getItem" | "removeItem">;

/** Whether anything is saved on this device that an account would keep: a favourite, an exercise saved from the editor or a check-in. */
export async function hasSavedItem(storage?: Local, idb?: Factory): Promise<boolean> {
  if (loadFavourites(storage).length > 0 || loadMyExercises(storage).length > 0) return true;
  return (await loadCheckins(storage, idb)).length > 0;
}

export interface NudgeState {
  saved: boolean;
  dismissed: boolean;
  signedIn: boolean;
  /** Whether the page shows a signed-out prompt of its own. */
  ownPrompt: boolean;
}

/** Whether the banner is shown. */
export const nudgeShown = (state: NudgeState): boolean => state.saved && !state.dismissed && !state.signedIn && !state.ownPrompt;

/** What this module takes from auth.ts: the two reads, and no way to sign in or to refresh. */
export interface Account {
  getSession(): Session;
  onChange(listener: (session: Session) => void): () => void;
}

/** Where the end of the banner is kept. */
export interface Flag {
  load(): boolean;
  save(): boolean;
}

/** What the page's main area is to this module: the place the focus goes when the banner that had it is gone. */
export interface Landing {
  setAttribute(name: string, value: string): void;
  focus(options?: { preventScroll: boolean }): void;
}

/**
 * The close button is hidden with the banner and the focus would drop to the page: it goes to the main area instead, which takes the focus
 * without being a stop of the Tab order (`tabindex="-1"`, the same as the skip link's target), and the page does not scroll.
 */
export function keepFocus(hadFocus: boolean, landing: Landing | null): void {
  if (!hadFocus || !landing) return;
  landing.setAttribute("tabindex", "-1");
  landing.focus({ preventScroll: true });
}

export interface Nudge {
  /** Shows or hides the banner for what is known now; writes only a change. */
  render(): void;
  /** The visitor said no. */
  dismiss(): void;
  /** Reads the stored flag and session again: a page restored from the back/forward cache, or a tab that was told of a change. */
  refresh(): void;
}

/**
 * Shows the banner for `root` while `nudgeShown`. Nothing is read from IndexedDB for a visitor who is signed in or has dismissed it, and a
 * session that is seen signed in ends the banner for good, so signing out later does not bring it back.
 */
export function followNudge(
  root: { hidden: boolean | string },
  account: Account,
  flag: Flag,
  saved: () => Promise<boolean>,
  ownPrompt: () => boolean = () => false,
): Nudge {
  let dismissed = flag.load();
  let signedIn = false;
  let hasSaved = false;
  const render = (): void => {
    const hidden = !nudgeShown({ saved: hasSaved, dismissed, signedIn, ownPrompt: ownPrompt() });
    if (root.hidden !== hidden) root.hidden = hidden;
  };
  const settle = (session: Session): void => {
    signedIn = session.signedIn;
    if (signedIn && !dismissed) {
      dismissed = true;
      flag.save();
    }
    render();
  };
  settle(account.getSession());
  account.onChange(settle);
  if (!dismissed) {
    saved().then(
      (found) => {
        hasSaved = found;
        render();
      },
      () => undefined,
    );
  }
  return {
    render,
    dismiss: () => {
      dismissed = true;
      flag.save();
      render();
    },
    refresh: () => {
      dismissed = flag.load();
      settle(account.getSession());
    },
  };
}

function start(): void {
  if (typeof document === "undefined" || !isConfigured()) return;
  const root = document.querySelector<HTMLElement>("[data-account-nudge]");
  if (!root) return;
  const note = root.querySelector<HTMLElement>("[data-account-note]");
  const buttons = (selector: string): Control[] => [...root.querySelectorAll<HTMLButtonElement>(selector)];
  const reset = bindSignInButtons({ signIn: buttons("[data-account-sign-in]"), signUp: buttons("[data-account-sign-up]") }, (text) => {
    if (note) note.textContent = text;
  });
  // Not the banner itself: it is marked `data-account-own` so that the shell's entry steps aside while it is shown (account-entry.ts), and
  // it must not count itself as another prompt.
  const own = [...document.querySelectorAll<HTMLElement>("[data-account-prompt], [data-account-own]:not([data-account-nudge])")];
  // A place counts while it and everything around it is shown: the Library's prompt is in the Made by me tab, which is hidden on the others.
  const ownPrompt = (): boolean => own.some((place) => place.closest("[hidden]") === null);
  const nudge = followNudge(root, { getSession, onChange }, { load: () => loadNudgeDismissed(), save: () => saveNudgeDismissed() }, () => hasSavedItem(), ownPrompt);
  root.querySelector("[data-account-nudge-dismiss]")?.addEventListener("click", () => {
    const hadFocus = root.contains(document.activeElement);
    nudge.dismiss();
    keepFocus(hadFocus, document.getElementById("main"));
  });
  // A tab was opened or the other page's prompt appeared: only a change of `hidden` is written, so this watcher sees nothing of its own.
  if (own.length > 0) new MutationObserver(nudge.render).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === KEYS.accountNudge) nudge.refresh();
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    reset();
    if (note) note.textContent = "";
    nudge.refresh();
  });
}

if (typeof document !== "undefined") {
  try {
    start();
  } catch {
    // A page that only looks must never throw at the visitor: without this script the banner stays hidden.
  }
}
