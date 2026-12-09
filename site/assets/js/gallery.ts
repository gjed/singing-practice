import { gallery } from "./gallery-client";
import type { Entry } from "./gallery-client";
import { failureText } from "./gallery-text";
import { entryTile } from "./gallery-view";
import { t } from "./i18n";
import { shareLink } from "./share";
import { saveMyExercise } from "./storage";

/*
 * The community gallery page (layouts/gallery.html, docs/gallery.md), present only when the build has the sign-in values and the API's
 * address. Anyone can browse it, signed in or not: the newest published exercises, 20 a page, with a Load more button. Each entry can be
 * opened in the editor (an ephemeral share link, so nothing is stored) or saved to Made by me; opening one never plays anything.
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

  const addTile = (entry: Entry): HTMLElement => {
    const tile = entryTile(document, entry, t, lang);
    if (tile.open) {
      const open = tile.open;
      shareLink(editor, entry.text).then(
        (href) => {
          open.href = href;
          open.hidden = false;
        },
        () => undefined,
      );
    }
    tile.save?.addEventListener("click", () => {
      const result = saveMyExercise(entry.text);
      say(result.ok ? t("gallerySaved", { title: result.exercise.title }) : t("gallerySaveFailed"));
    });
    list.append(tile.item);
    return tile.item;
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
      return;
    }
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

  void load();
}

const root = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-gallery]");
if (root && gallery().enabled()) start(root);
