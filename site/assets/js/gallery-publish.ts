import { onChange } from "./auth";
import type { Entry, Gallery } from "./gallery-client";
import { failureText, publishText } from "./gallery-text";
import { t } from "./i18n";
import { loadMyExercises } from "./my-exercises";
import type { MyExercise } from "./my-exercises";

/*
 * Publishing from the Made by me tab of the Library (layouts/library.html, docs/gallery.md). It is a script of its own, loaded by the
 * Library page only in a build with the community gallery, so a build without it carries none of this; it finds the tiles that
 * library.ts makes (`data-mine-id`) and decorates them, again when the list is rebuilt. Each saved exercise gets a "Publish to the
 * community" button, only while someone is signed in and only in a build with the community gallery; a published one carries a mark
 * instead. The first publish after the page was opened says first, in one sentence, what becomes public. A `profile_required` opens the
 * display-name step, and the publish goes on once the name is saved.
 *
 * It is a dialog (`<dialog>`, so the page behind it is inert and Escape closes it) that is only opened when there is a question to ask:
 * the first publish, and a name. Everything else is said in the live region of the tab. Closing a dialog returns the focus to the
 * button that opened it, and when that button is gone (the exercise is published now) to the exercise's title link.
 *
 * The list of what the account has published (`GET /gallery/mine`) lags the table by a moment, so what a publish answers is kept here
 * and merged with that list, never replaced by it.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`publish markup is missing ${selector}`);
  return element;
}

type Step = "confirm" | "name" | "message";
type Choice = { go: true; name: string } | { go: false };

/** Starts publishing on the Library page. Does nothing when the build has no community gallery or the page has no dialog for it. */
export function startPublishing(client: Gallery): void {
  const dialog = document.querySelector<HTMLDialogElement>("[data-publish-dialog]");
  const pageStatus = document.querySelector<HTMLElement>("[data-publish-status]");
  const list = document.querySelector<HTMLElement>("[data-mine-list]");
  if (!dialog || !pageStatus || !list || !client.enabled()) return;
  const title = must<HTMLElement>(dialog, "[data-publish-title]");
  const notice = must<HTMLElement>(dialog, "[data-publish-notice]");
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

  const say = (text: string): void => {
    const region = dialog.open ? dialogStatus : pageStatus;
    if (region.textContent === text) region.textContent = "";
    region.textContent = text;
  };

  const titleLink = (from: Element | null): HTMLElement | null => from?.closest("li")?.querySelector<HTMLElement>(".tile-title") ?? null;

  // ---- the marks and buttons of the tiles

  /** Whether what the account has published has been read since the session last changed. Until it has, a tile shows neither a button nor a mark, so a published one never offers Publish for a moment. */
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
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tile-edit";
    button.textContent = t("galleryPublish");
    button.setAttribute("aria-label", t("galleryPublishLabel", { title: entry.title === "" ? entry.id : entry.title }));
    button.addEventListener("click", () => void publish(entry, button));
    slot.replaceChildren(button);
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
        say(failureText(result, t));
      }
    }
    paintAll();
  };

  // ---- the dialog

  const show = (step: Step): void => {
    title.textContent = step === "name" ? t("galleryNameTitle") : t("galleryPublishTitle");
    notice.hidden = step !== "confirm";
    nameGroup.hidden = step !== "name";
    go.hidden = step === "message";
    go.textContent = step === "name" ? t("galleryNameSave") : t("galleryPublishConfirm");
    cancel.textContent = step === "message" ? t("galleryClose") : t("galleryCancel");
    (step === "confirm" ? go : step === "name" ? nameInput : cancel).focus();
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

  const publish = async (entry: MyExercise, opener: HTMLElement): Promise<void> => {
    if (running) return;
    running = true;
    const item = opener.closest("li");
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
      if (!acknowledged) {
        open();
        dialogStatus.textContent = "";
        const choice = await ask("confirm");
        if (!choice.go) return close();
        acknowledged = true;
      }
      for (let named = false; ; ) {
        say(t("galleryPublishing"));
        const result = await client.publish(entry.text);
        if (result.kind === "profile_required" && !named) {
          open();
          if (!(await askName())) return close();
          named = true;
          continue;
        }
        if (result.kind === "published" || result.kind === "already") {
          published.set(entry.text, result.entry);
          dialogStatus.textContent = "";
          close();
          pageStatus.textContent = "";
          pageStatus.textContent = publishText(result, t);
          paintAll();
          titleLink(item)?.focus();
          return;
        }
        // Anything else is told in the dialog if it is open, and in the tab if not; the exercise stays as it was.
        const text = publishText(result.kind === "profile_required" ? { kind: "failed", status: 422, code: "profile_required" } : result, t);
        if (dialog.open) {
          dialogStatus.textContent = text;
          await ask("message");
          close();
        } else {
          say(text);
        }
        return;
      }
    } finally {
      running = false;
      if (!dialog.open && opener.isConnected) opener.focus();
    }
  };

  // ---- the tiles of Made by me

  /** Adds the publish button, or the mark, to the foot of the tile of a saved exercise that has none yet. */
  const decorate = (item: Element, entry: MyExercise): void => {
    const foot = item.querySelector<HTMLElement>(".tile-foot");
    if (!foot || item.querySelector(".gallery-slot")) return;
    const slot = document.createElement("span");
    slot.className = "gallery-slot";
    foot.append(slot);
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
