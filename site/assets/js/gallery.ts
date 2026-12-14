import { AuthError, onChange, signIn } from "./auth";
import { REASONS, gallery } from "./gallery-client";
import type { Entry, Reason } from "./gallery-client";
import { failureText, reportText, unpublishText } from "./gallery-text";
import { entryTile, markReported } from "./gallery-view";
import type { Tile, TileOptions } from "./gallery-view";
import { t } from "./i18n";
import { shareLink } from "./share";
import { saveMyExercise } from "./storage";

/*
 * The community gallery page (layouts/gallery.html, docs/gallery.md), present only when the build has the sign-in values and the API's
 * address. Anyone can browse it, signed in or not: the newest published exercises, 20 a page, with a Load more button. Each entry can be
 * opened in the editor (an ephemeral share link, so nothing is stored) or saved to Made by me; opening one never plays anything.
 *
 * Signed in, the page also lists what the account has published (`GET /gallery/mine`), each with Unpublish; an entry the maintainer or
 * the reports hid is flagged as hidden, and says that unpublishing will not remove it. Anyone signed out sees none of it.
 *
 * Signed in, each entry that is not the visitor's own has Report: a small dialog with the four reasons and no free text. Signed out it
 * asks to sign in, and comes back to this page. The page never says whether a report hid an entry. The ids reported on this device are
 * kept only so the button can say "Reported" (gallery-client.ts); the API stays the authority and takes a repeat as a no-op.
 *
 * Everything that happens is said in one live region (`role="status"`), which announces without taking the focus. A failed call leaves
 * the list as it was. Nothing here throws into the page: the client answers with values (gallery-client.ts).
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`gallery markup is missing ${selector}`);
  return element;
}

function start(root: HTMLElement): void {
  const client = gallery();
  const editor = root.dataset["editor"] ?? "";
  const lang = document.documentElement.lang;
  const status = must<HTMLElement>(root, "[data-gallery-status]");
  const list = must<HTMLElement>(root, "[data-gallery-list]");
  const more = must<HTMLButtonElement>(root, "[data-gallery-more]");
  const retry = must<HTMLButtonElement>(root, "[data-gallery-retry]");
  const heading = must<HTMLElement>(root, "[data-gallery-heading]");
  const mineSection = must<HTMLElement>(root, "[data-gallery-mine]");
  const mineHeading = must<HTMLElement>(root, "[data-gallery-mine-heading]");
  const mineList = must<HTMLElement>(root, "[data-gallery-mine-list]");
  const mineEmpty = must<HTMLElement>(root, "[data-gallery-mine-empty]");
  const reportDialog = must<HTMLDialogElement>(document, "[data-report-dialog]");
  const reportForm = must<HTMLFormElement>(reportDialog, "[data-report-form]");
  const reportTarget = must<HTMLElement>(reportDialog, "[data-report-target]");
  const reportChoice = must<HTMLElement>(reportDialog, "[data-report-choice]");
  const reportSignIn = must<HTMLElement>(reportDialog, "[data-report-signin]");
  const reportStatus = must<HTMLElement>(reportDialog, "[data-report-status]");
  const reportSend = must<HTMLButtonElement>(reportDialog, "[data-report-send]");
  const reportSignInButton = must<HTMLButtonElement>(reportDialog, "[data-report-signin-button]");
  const reportCancel = must<HTMLButtonElement>(reportDialog, "[data-report-cancel]");
  const radios = [...reportDialog.querySelectorAll<HTMLInputElement>("input[name=reason]")];

  let cursor: string | undefined;
  let loading = false;

  /** Writes to the live region; the same words again are not announced again, so a repeat clears it first. */
  const say = (text: string): void => {
    if (status.textContent === text) status.textContent = "";
    status.textContent = text;
  };

  /** Moves the focus to `fallback` when the element that has it is about to be hidden, so it never drops to the page. */
  const keepFocus = (hiding: HTMLElement, fallback: HTMLElement): void => {
    if (document.activeElement === hiding) fallback.focus();
  };

  const saved = (entry: Entry): void => {
    const result = saveMyExercise(entry.text);
    say(result.ok ? t("gallerySaved", { title: result.exercise.title }) : t("gallerySaveFailed"));
  };

  /** A tile with what every entry has: Open in editor (a share link made here, so nothing is stored) and Save to Made by me. */
  const tileOf = (entry: Entry, options?: TileOptions): Tile => {
    const tile = entryTile(document, entry, t, lang, options);
    const open = tile.open;
    if (open) {
      shareLink(editor, entry.text).then(
        (href) => {
          open.href = href;
          open.hidden = false;
        },
        // A link that could not be made leaves the button hidden; the entry can still be saved.
        () => undefined,
      );
    }
    tile.save?.addEventListener("click", () => saved(entry));
    return tile;
  };

  /** The ids of the caller's own entries, from `GET /gallery/mine`: an entry that is yours cannot be reported, so it has no Report button. */
  const owned = new Set<string>();
  const publicTiles = new Map<string, Tile>();

  const addTile = (entry: Entry): HTMLElement => {
    const tile = tileOf(entry, { reported: client.reported().has(entry.id) });
    const { item, report } = tile;
    if (owned.has(entry.id)) report?.remove();
    else report?.addEventListener("click", () => void reportEntry(entry, report, item));
    publicTiles.set(entry.id, tile);
    list.append(item);
    return item;
  };

  /** Takes an entry that is no longer there off the public list, and puts the focus on the next entry's control or on the heading. */
  const dropPublic = (id: string): void => {
    const item = publicTiles.get(id)?.item;
    publicTiles.delete(id);
    if (!item) return;
    const next = (item.nextElementSibling ?? item.previousElementSibling)?.querySelector<HTMLElement>("summary, button, a[href]");
    const focused = item.contains(document.activeElement);
    item.remove();
    if (focused) (next ?? heading).focus();
  };

  // ---- Report

  let reporting: { entry: Entry; opener: HTMLElement; item: HTMLElement } | undefined;
  let sending = false;

  const showReport = (signedIn: boolean): void => {
    reportChoice.hidden = !signedIn;
    reportSignIn.hidden = signedIn;
    reportSend.hidden = !signedIn;
    reportSignInButton.hidden = signedIn;
  };

  const reportEntry = (entry: Entry, opener: HTMLElement, item: HTMLElement): void => {
    if (opener.getAttribute("aria-disabled") === "true" || sending) return;
    reporting = { entry, opener, item };
    reportTarget.textContent = t("galleryReportTarget", { title: entry.title === "" ? t("galleryUntitled") : entry.title });
    reportStatus.textContent = "";
    for (const radio of radios) radio.checked = false;
    const signedIn = client.signedIn();
    showReport(signedIn);
    reportDialog.showModal();
    (signedIn ? (radios[0] ?? reportCancel) : reportSignInButton).focus();
  };

  const closeReport = (): void => {
    if (reportDialog.open) reportDialog.close();
  };

  reportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const current = reporting;
    if (!current || sending) return;
    const reason = radios.find((radio) => radio.checked)?.value as Reason | undefined;
    if (reason === undefined || !REASONS.includes(reason)) {
      reportStatus.textContent = t("galleryReasonRequired");
      radios[0]?.focus();
      return;
    }
    sending = true;
    reportStatus.textContent = t("galleryReportSending");
    const result = await client.report(current.entry.id, reason);
    if (result.kind === "reported") {
      sending = false;
      closeReport();
      markReported(current.opener, current.entry.title === "" ? t("galleryUntitled") : current.entry.title, t);
      say(reportText(result, t));
      current.opener.focus();
    } else if (result.kind === "gone") {
      // The API answers the same `404` for an entry that is gone and one that is the caller's own, and `owned` may not be known yet
      // (GET /gallery/mine failed, or answered after the list): the account's own list is read again before anything is taken off.
      const own = await client.mine();
      sending = false;
      if (own.kind !== "ok") {
        reportStatus.textContent = failureText(own, t);
        return;
      }
      setMine(own.entries);
      closeReport();
      if (owned.has(current.entry.id)) {
        say(t("galleryReportOwn"));
        (current.item.querySelector<HTMLElement>("summary") ?? heading).focus();
      } else {
        say(reportText(result, t));
        dropPublic(current.entry.id);
      }
    } else if (result.kind === "signedOut") {
      sending = false;
      showReport(false);
      reportStatus.textContent = t("gallerySignedOutNow");
      reportSignInButton.focus();
    } else {
      // The dialog stays open with what happened and the choice as it was, so the visitor can try again or leave.
      sending = false;
      reportStatus.textContent = reportText(result, t);
    }
  });
  reportCancel.addEventListener("click", closeReport);
  reportSignInButton.addEventListener("click", async () => {
    reportSignInButton.setAttribute("aria-disabled", "true");
    try {
      // Back to this page, with its query: nothing of what is open now is kept.
      await signIn(`${location.pathname}${location.search}`);
    } catch (error) {
      reportSignInButton.removeAttribute("aria-disabled");
      reportStatus.textContent = error instanceof AuthError && error.reason === "unconfigured" ? t("galleryUnavailableBuild") : t("gallerySignInFailed");
    }
  });
  // Escape closes it, and the focus goes back to the button that opened it (the entry may be gone).
  reportDialog.addEventListener("close", () => {
    if (reporting && reporting.opener.isConnected && document.activeElement !== reporting.opener) reporting.opener.focus();
  });

  // ---- Published by me

  /** The caller's own entries as they are shown, newest first; a publish elsewhere in the session is not known to this page. */
  let mine: Entry[] = [];

  const paintMine = (): void => {
    mineSection.hidden = !client.signedIn();
    mineEmpty.hidden = mine.length > 0;
    mineList.replaceChildren(...mine.map(mineTile));
  };

  /** Takes an entry off both lists, and puts the focus on the next one's control, or on the heading of the list that held it. */
  const forget = (tile: HTMLElement, entry: Entry): void => {
    const next = (tile.nextElementSibling ?? tile.previousElementSibling)?.querySelector<HTMLElement>("button, a[href]");
    mine = mine.filter((own) => own.id !== entry.id);
    tile.remove();
    for (const shown of list.querySelectorAll(`[data-entry="${CSS.escape(entry.id)}"]`)) shown.remove();
    mineEmpty.hidden = mine.length > 0;
    (next ?? mineHeading).focus();
  };

  const mineTile = (entry: Entry): HTMLElement => {
    const tile = tileOf(entry, { mine: true });
    tile.unpublish?.addEventListener("click", async () => {
      const button = tile.unpublish as HTMLButtonElement;
      if (button.getAttribute("aria-disabled") === "true") return;
      button.setAttribute("aria-disabled", "true");
      say(t("galleryUnpublishing"));
      const result = await client.unpublish(entry.id);
      button.removeAttribute("aria-disabled");
      say(unpublishText(result, entry.status === "hidden", t));
      // A hidden entry stays where it is: the API answered 204 and kept it. Anything that was not answered leaves the list as it was.
      if (result.kind === "gone" || (result.kind === "removed" && entry.status !== "hidden")) forget(tile.item, entry);
    });
    return tile.item;
  };

  /** Takes the caller's own entries as they are now. The index lags the table: an entry this page just published is not in it yet, and this page publishes nothing, so nothing is merged. */
  const setMine = (entries: Entry[]): void => {
    mine = entries;
    owned.clear();
    for (const entry of mine) owned.add(entry.id);
    // The public list may be on the page already: an entry that is yours loses its Report button.
    for (const id of owned) publicTiles.get(id)?.report?.remove();
    paintMine();
  };

  const loadMine = async (): Promise<void> => {
    if (!client.signedIn()) {
      mine = [];
      paintMine();
      return;
    }
    const result = await client.mine();
    // Failing quietly would hide a section that is the visitor's own: it says so, and keeps what it had.
    if (result.kind !== "ok") {
      mineSection.hidden = false;
      say(failureText(result, t));
      return;
    }
    setMine(result.entries);
  };

  const load = async (): Promise<void> => {
    if (loading) return;
    loading = true;
    const first = list.children.length === 0;
    more.setAttribute("aria-disabled", "true");
    retry.setAttribute("aria-disabled", "true");
    say(first ? t("galleryLoading") : t("galleryLoadingMore"));
    const result = await client.page(cursor);
    loading = false;
    more.removeAttribute("aria-disabled");
    retry.removeAttribute("aria-disabled");
    if (result.kind !== "ok") {
      // The list stays as it was. On the first page there is nothing to retry from but the button; after it, Load more is the retry.
      say(failureText(result, t));
      retry.hidden = !first || result.kind === "off";
      // A list that never loaded has no heading to show: the message and Try again stand alone.
      heading.hidden = first;
      return;
    }
    heading.hidden = false;
    if (document.activeElement === retry) heading.focus();
    retry.hidden = true;
    const added = result.entries.map(addTile);
    cursor = result.cursor;
    const hidden = cursor === undefined;
    if (hidden) keepFocus(more, added[0]?.querySelector<HTMLElement>("summary") ?? heading);
    more.hidden = hidden;
    const total = list.children.length;
    say(total === 0 ? t("galleryEmpty") : t(hidden ? "galleryAllShown" : "galleryShown", { n: total }));
  };

  more.addEventListener("click", () => {
    if (more.getAttribute("aria-disabled") !== "true") void load();
  });
  retry.addEventListener("click", () => {
    if (retry.getAttribute("aria-disabled") !== "true") void load();
  });
  // Back on the network with nothing shown: try again without being asked.
  window.addEventListener("online", () => {
    if (!loading && list.children.length === 0 && !retry.hidden) void load();
  });

  onChange(() => void loadMine());
  void loadMine();
  void load();
}

const root = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-gallery]");
if (root && gallery().enabled()) start(root);
