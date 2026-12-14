import { AuthError, onChange, signIn } from "./auth";
import type { Entry, Gallery } from "./gallery-client";
import { failureText, publishText } from "./gallery-text";
import { t } from "./i18n";
import { loadMyExercises } from "./my-exercises";
import type { MyExercise } from "./my-exercises";
import { PUBLISH_EVENT } from "./share-menu";
import type { PublishRequest } from "./share-menu";

/*
 * Publishing to the community (layouts/_partials/publish-dialog.html, docs/gallery.md). It is a script of its own, loaded by the Library
 * page and the Exercise editor only in a build with the community gallery, so a build without it carries none of this. The Publish item
 * of a Share menu (share-menu.ts) raises `PUBLISH_EVENT` with the text to publish, and this answers it; the menu is the one way to publish,
 * on the editor (the text on screen) and on Made by me (a saved exercise), signed in or not. Signed out, the dialog says that publishing
 * needs an account and its button goes to sign in, coming back to the page. The first publish after the page was opened says first, in one
 * sentence, what becomes public. A `profile_required` opens the display-name step, and the publish goes on once the name is saved.
 *
 * On the Library page it also finds the tiles that library.ts makes (`data-mine-id`) and marks the ones the account has published, again
 * when the list is rebuilt, but only while someone is signed in.
 *
 * It is a dialog (`<dialog>`, so the page behind it is inert and Escape closes it) that is only opened when there is a question to ask:
 * signing in, the first publish, and a name. Everything else is said where the page asked (`PublishRequest.say`). Closing a dialog
 * returns the focus to the button that opened it, the Share button.
 *
 * The list of what the account has published (`GET /gallery/mine`) lags the table by a moment, so what a publish answers is kept here
 * and merged with that list, never replaced by it.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`publish markup is missing ${selector}`);
  return element;
}

export type Step = "signin" | "confirm" | "name" | "message";
type Choice = { go: true; name: string } | { go: false };

/** The question a Publish starts with: to sign in when nobody is, otherwise what becomes public until that has been said once, otherwise none. */
export function firstStep(signedIn: boolean, acknowledged: boolean): Step | undefined {
  if (!signedIn) return "signin";
  return acknowledged ? undefined : "confirm";
}

/** Starts publishing on a page. Does nothing when the build has no community gallery or the page has no dialog for it. */
export function startPublishing(client: Gallery): void {
  const dialog = document.querySelector<HTMLDialogElement>("[data-publish-dialog]");
  // Only the Library page has the Made by me tiles to mark, and a tab to say a failed read in.
  const pageStatus = document.querySelector<HTMLElement>("[data-publish-status]");
  const list = document.querySelector<HTMLElement>("[data-mine-list]");
  if (!dialog || !client.enabled()) return;
  const title = must<HTMLElement>(dialog, "[data-publish-title]");
  const notice = must<HTMLElement>(dialog, "[data-publish-notice]");
  const signInNotice = must<HTMLElement>(dialog, "[data-publish-signin]");
  const nameGroup = must<HTMLElement>(dialog, "[data-publish-name-group]");
  const nameInput = must<HTMLInputElement>(dialog, "[data-publish-name]");
  const nameError = must<HTMLElement>(dialog, "[data-publish-name-error]");
  const dialogStatus = must<HTMLElement>(dialog, "[data-publish-dialog-status]");
  const form = must<HTMLFormElement>(dialog, "[data-publish-form]");
  const go = must<HTMLButtonElement>(dialog, "[data-publish-go]");
  const cancel = must<HTMLButtonElement>(dialog, "[data-publish-cancel]");

  /** What this account has published, by `.vex` text: what a publish answered, merged with `GET /gallery/mine`. */
  const published = new Map<string, Entry>();
  const slots: { slot: HTMLElement; entry: MyExercise }[] = [];
  let acknowledged = false;
  let running = false;
  let waiting: ((choice: Choice) => void) | undefined;

  /** Says `text` in the dialog while it is open, otherwise where `elsewhere` says. The same words again are announced again. */
  const speak = (text: string, elsewhere: ((text: string) => void) | undefined): void => {
    if (dialog.open) {
      if (dialogStatus.textContent === text) dialogStatus.textContent = "";
      dialogStatus.textContent = text;
      return;
    }
    elsewhere?.("");
    elsewhere?.(text);
  };

  // ---- the marks of the tiles

  /** Whether what the account has published has been read since the session last changed. Until it has, a tile shows no mark. */
  let ready = false;
  let wanted = false;
  let loaded = false;

  const paint = ({ slot, entry }: (typeof slots)[number]): void => {
    if (!client.signedIn() || !ready) return slot.replaceChildren();
    const found = published.get(entry.text);
    if (found) {
      const mark = document.createElement("span");
      mark.className = "label gallery-mark";
      mark.textContent = found.status === "hidden" ? t("galleryMarkHidden") : t("galleryMarkPublished");
      return slot.replaceChildren(mark);
    }
    return slot.replaceChildren();
  };

  const paintAll = (): void => {
    for (let at = slots.length - 1; at >= 0; at--) {
      const known = slots[at] as (typeof slots)[number];
      if (known.slot.isConnected) paint(known);
      else slots.splice(at, 1);
    }
  };

  /**
   * Reads what the account has published, and shows it. Signed out there is nothing to read. When the read fails the tiles stay as they
   * are (blank until a read has worked), the failure is said in the tab, and the next time Made by me is shown it is read again.
   */
  const refresh = async (): Promise<void> => {
    if (!client.signedIn()) {
      published.clear();
      ready = true;
    } else {
      const result = await client.mine();
      if (result.kind === "ok") {
        for (const entry of result.entries) published.set(entry.text, entry);
        ready = true;
      } else {
        loaded = false;
        speak(failureText(result, t), (text) => void (pageStatus && (pageStatus.textContent = text)));
      }
    }
    paintAll();
  };

  // ---- the dialog

  const show = (step: Step): void => {
    title.textContent = step === "name" ? t("galleryNameTitle") : t("galleryPublishTitle");
    notice.hidden = step !== "confirm";
    signInNotice.hidden = step !== "signin";
    nameGroup.hidden = step !== "name";
    go.hidden = step === "message";
    go.textContent = step === "name" ? t("galleryNameSave") : step === "signin" ? t("accountSignIn") : t("galleryPublishConfirm");
    cancel.textContent = step === "message" ? t("galleryClose") : t("galleryCancel");
    (step === "confirm" || step === "signin" ? go : step === "name" ? nameInput : cancel).focus();
  };

  const settle = (choice: Choice): void => {
    const resolve = waiting;
    waiting = undefined;
    resolve?.(choice);
  };

  const ask = (step: Step): Promise<Choice> =>
    new Promise((resolve) => {
      waiting = resolve;
      show(step);
    });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    settle({ go: true, name: nameInput.value });
  });
  cancel.addEventListener("click", () => settle({ go: false }));
  // Escape, or `close()`: whoever is waiting for an answer is told it is no.
  dialog.addEventListener("close", () => settle({ go: false }));

  /** The display-name step: asks until the API takes a name, or the visitor gives up. `true` when a name is set. */
  const askName = async (): Promise<boolean> => {
    dialogStatus.textContent = "";
    nameError.textContent = "";
    nameInput.removeAttribute("aria-invalid");
    for (;;) {
      const choice = await ask("name");
      if (!choice.go) return false;
      dialogStatus.textContent = t("galleryNameSaving");
      const result = await client.setName(choice.name.trim());
      dialogStatus.textContent = "";
      if (result.kind === "named") return true;
      if (result.kind === "bad_name") {
        nameError.textContent = result.message === "" ? t("galleryNameRefused") : result.message;
        nameInput.setAttribute("aria-invalid", "true");
        continue;
      }
      // The name could not be sent at all: said in the dialog, which then only closes.
      dialogStatus.textContent = failureText(result, t);
      await ask("message");
      return false;
    }
  };

  /** Publishes `request.text`: signing in first when nobody is signed in, saying what becomes public the first time, and asking for a name when the account has none. */
  const publish = async (request: PublishRequest): Promise<void> => {
    if (running) return;
    running = true;
    const { text, opener } = request;
    let modal = false;
    const open = (): void => {
      if (modal) return;
      modal = true;
      dialog.showModal();
    };
    const close = (): void => {
      if (dialog.open) dialog.close();
    };
    try {
      const first = firstStep(client.signedIn(), acknowledged);
      if (first !== undefined) {
        open();
        dialogStatus.textContent = "";
        const choice = await ask(first);
        if (!choice.go) return close();
        if (first === "signin") {
          try {
            await signIn(request.returnTo ?? `${location.pathname}${location.search}`);
          } catch (error) {
            dialogStatus.textContent = error instanceof AuthError && error.reason === "unconfigured" ? t("galleryUnavailableBuild") : t("gallerySignInFailed");
            await ask("message");
            close();
          }
          return;
        }
        acknowledged = true;
      }
      for (let named = false; ; ) {
        speak(t("galleryPublishing"), request.say);
        const result = await client.publish(text);
        if (result.kind === "profile_required" && !named) {
          open();
          if (!(await askName())) return close();
          named = true;
          continue;
        }
        if (result.kind === "published" || result.kind === "already") {
          published.set(text, result.entry);
          dialogStatus.textContent = "";
          close();
          speak(publishText(result, t), request.say);
          paintAll();
          return;
        }
        // Anything else is told in the dialog if it is open, and where the page asked if not; the exercise stays as it was.
        const failure = publishText(result.kind === "profile_required" ? { kind: "failed", status: 422, code: "profile_required" } : result, t);
        if (dialog.open) {
          dialogStatus.textContent = failure;
          await ask("message");
          close();
        } else {
          speak(failure, request.say);
        }
        return;
      }
    } finally {
      running = false;
      if (!dialog.open && opener.isConnected) opener.focus();
    }
  };

  document.addEventListener(PUBLISH_EVENT, (event) => void publish((event as CustomEvent<PublishRequest>).detail));

  // ---- the tiles of Made by me: the editor has none

  if (!list) return;

  /** Adds the mark of a published exercise to the foot of the tile of a saved exercise that has none yet, before the Share menu's button. */
  const decorate = (item: Element, entry: MyExercise): void => {
    const foot = item.querySelector<HTMLElement>(".tile-foot");
    if (!foot || item.querySelector(".gallery-slot")) return;
    const slot = document.createElement("span");
    slot.className = "gallery-slot";
    foot.insertBefore(slot, foot.querySelector("[data-share-menu]"));
    const known = { slot, entry };
    slots.push(known);
    paint(known);
  };

  /** Reads what the account has published, once and again when the session changes: only when Made by me is shown, so a visit to the Library that never opens it makes no call. */
  const load = (): void => {
    wanted = true;
    if (loaded) return;
    loaded = true;
    void refresh();
  };

  const decorateAll = (): void => {
    const saved = new Map(loadMyExercises().map((entry) => [entry.id, entry]));
    for (const item of list.children) {
      const entry = saved.get((item as HTMLElement).dataset["mineId"] ?? "");
      if (entry) decorate(item, entry);
    }
    if (!list.hidden && list.children.length > 0) load();
  };

  // The tab is built and shown by library.ts: its tiles come and go when the list is rebuilt, and it is shown or hidden with the tab.
  new MutationObserver(decorateAll).observe(list, { childList: true, attributes: true, attributeFilter: ["hidden"] });
  onChange(() => {
    ready = false;
    loaded = wanted;
    if (wanted) void refresh();
    else paintAll();
  });
  decorateAll();
}
