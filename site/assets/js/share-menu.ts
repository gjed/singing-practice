import { MAX_BYTES, ShareError } from "./share-link";
import { MAX_URL } from "./submit";
import type { IssueLink } from "./submit";

/*
 * The Share menu: one button that opens a menu of the ways to share an exercise, on the Exercise editor, the player and Made by me
 * (layouts/_partials/share-menu.html is its markup, and the pages hand it what each item does).
 *
 * Copy link puts a link to the Exercise editor with the text in it on the clipboard (share-link.ts), and shows the link in a field when the
 * browser refuses the clipboard. Publish to the community asks the community gallery to publish the text: this file only says so, with an
 * event (`PUBLISH_EVENT`) that gallery-publish.ts answers, so a build without the gallery carries none of it and has no such item.
 * Suggest for the official library opens a prefilled GitHub issue in a new tab (submit.ts).
 *
 * The menu is a button with `aria-expanded` and a `popover` list of `menuitem` buttons. A popover is in the top layer, so it is not cut by
 * the card of a tile (which clips what it holds). The arrow keys, Home and End move
 * through the items, Escape closes it and puts the focus back on the Share button, and Tab leaves it. Everything an item says goes to the
 * page's one `role="status"` line.
 */

export type ShareItem = "copy" | "publish" | "suggest";
export type SharePage = "editor" | "player" | "mine";

/**
 * The items a page offers, in the order of the menu. The player's exercise is the library's already, so it has nothing to publish to
 * the community; the editor and Made by me share text that is the singer's, so they offer all three. Publish is left out of a build
 * without the community gallery. Signed in or not, Publish is in the menu: signed out it asks to sign in (gallery-publish.ts).
 */
export function shareItems(page: SharePage, gallery: boolean): ShareItem[] {
  return page === "player" || !gallery ? ["copy", "suggest"] : ["copy", "publish", "suggest"];
}

/** What a page asks the community gallery to publish: the text, the button to give the focus back to, where to say what happens, and where sign-in comes back to. */
export interface PublishRequest {
  text: string;
  opener: HTMLElement;
  say: (text: string) => void;
  /** The path to come back to after signing in. The page the singer is on when absent. */
  returnTo?: string;
}

/** The event a Publish item raises on the document, with a `PublishRequest` as its detail. */
export const PUBLISH_EVENT = "share-publish";

export interface ShareDeps {
  t: (key: string, values?: Readonly<Record<string, string | number>>) => string;
  /** Whether the text has errors, so there is nothing to share yet. */
  blocked: () => boolean;
  /** The link to copy. Rejects with a `ShareError` when the text is too long to share. */
  link: () => Promise<string>;
  /** The GitHub issue for the text, or why there is none. */
  issue: () => IssueLink;
  clipboard: Pick<Clipboard, "writeText"> | undefined;
  /** Opens the issue in a new tab. */
  open: (url: string) => void;
  /** Writes to the page's status line. */
  say: (text: string) => void;
  /** Shows the link in a field to copy by hand, or hides the field for `undefined`. */
  showLink: (link: string | undefined) => void;
  /** Asks the community gallery to publish. Absent on a page that does not offer Publish. */
  publish?: () => void | Promise<void>;
}

/** What each item does. Every one starts from a clean status line and a hidden fallback field, and says what happened. */
export function shareActions(deps: ShareDeps): Record<ShareItem, () => Promise<void>> {
  const { t, say } = deps;
  const kilobytes = MAX_BYTES / 1024;
  const ready = (): boolean => {
    deps.showLink(undefined);
    say("");
    if (!deps.blocked()) return true;
    say(t("shareNeedsText"));
    return false;
  };
  return {
    async copy() {
      if (!ready()) return;
      let link: string;
      try {
        link = await deps.link();
      } catch (error) {
        say(error instanceof ShareError && error.code === "too-large" ? t("shareTooLong", { kb: kilobytes }) : t("shareFailed"));
        return;
      }
      try {
        if (!deps.clipboard) throw new Error("no clipboard");
        await deps.clipboard.writeText(link);
        say(t("shareCopied"));
      } catch {
        deps.showLink(link);
        say(t("shareCopyFailed"));
      }
    },
    async suggest() {
      if (!ready()) return;
      const issue = deps.issue();
      if (!issue.ok) {
        say(t("submitTooLong", { length: issue.length, max: MAX_URL }));
        return;
      }
      say(t("submitOpened"));
      deps.open(issue.url);
    },
    async publish() {
      if (!ready()) return;
      await deps.publish?.();
    },
  };
}

/** The item to focus after `key` in a menu of `count` items with the focus on `index`, wrapping round, or `undefined` for a key that does not move. */
export function moveFocus(key: string, index: number, count: number): number | undefined {
  if (count <= 0) return undefined;
  if (key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowUp") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a menu of `size` goes, in viewport coordinates, for a button at `anchor`: under it with its left edge on the button's, or above it
 * when there is not room below and there is more above, and never closer than `margin` to the edge of the viewport.
 */
export function placeMenu(anchor: Box, size: Pick<Box, "width" | "height">, viewport: Pick<Box, "width" | "height">, gap = 6, margin = 8): { left: number; top: number } {
  const below = anchor.top + anchor.height + gap;
  const above = anchor.top - gap - size.height;
  const roomBelow = viewport.height - margin - below;
  const roomAbove = anchor.top - gap - margin;
  const top = size.height <= roomBelow || roomBelow >= roomAbove ? below : above;
  const left = Math.max(margin, Math.min(anchor.left, viewport.width - margin - size.width));
  return { left, top: Math.max(margin, top) };
}

type Handlers = Partial<Record<ShareItem, () => void | Promise<void>>>;

/** The parts of a share menu (layouts/_partials/share-menu.html) that the script works. */
export interface ShareMenuParts {
  root: HTMLElement;
  status: HTMLElement;
  fallback: HTMLElement;
  field: HTMLInputElement;
}

export function shareMenuParts(root: HTMLElement): ShareMenuParts {
  const find = <T extends Element>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`share menu markup is missing ${selector}`);
    return element;
  };
  return { root, status: find("[data-share-status]"), fallback: find("[data-share-fallback]"), field: find("[data-share-link]") };
}

let counter = 0;

/**
 * Makes the menu of `root` work. An item with no handler is removed, so a page offers what it gives a handler for. A handler runs after the
 * menu is closed and the focus is back on the Share button, so what an item opens (a dialog) returns the focus there when it closes.
 */
export function attachShareMenu(root: HTMLElement, handlers: Handlers): void {
  const button = root.querySelector<HTMLButtonElement>("[data-share-button]");
  const list = root.querySelector<HTMLElement>("[data-share-list]");
  if (!button || !list) throw new Error("share menu markup is missing its button or list");
  counter += 1;
  list.id = `share-menu-${counter}`;
  button.setAttribute("aria-controls", list.id);
  const field = root.querySelector<HTMLInputElement>("[data-share-link]");
  const label = root.querySelector<HTMLLabelElement>("[data-share-label]");
  if (field && label) {
    field.id = `share-link-${counter}`;
    label.htmlFor = field.id;
  }
  for (const item of list.querySelectorAll<HTMLButtonElement>("[data-share-item]")) {
    if (!handlers[item.dataset["shareItem"] as ShareItem]) item.remove();
  }
  const items = [...list.querySelectorAll<HTMLButtonElement>("[data-share-item]")];
  if (items.length === 0) {
    root.hidden = true;
    return;
  }

  const isOpen = (): boolean => list.matches(":popover-open");
  const place = (): void => {
    const anchor = button.getBoundingClientRect();
    const spot = placeMenu(
      { left: anchor.left, top: anchor.top, width: anchor.width, height: anchor.height },
      { width: list.offsetWidth, height: list.offsetHeight },
      { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
    );
    list.style.left = `${spot.left}px`;
    list.style.top = `${spot.top}px`;
  };
  // A press outside the menu closes it. The list is a manual popover, so the page does this and the browser does not: a press on the
  // Share button would otherwise close it before its click opened it again.
  const outside = (event: Event): void => {
    if (event.target instanceof Node && !list.contains(event.target) && !button.contains(event.target)) hide();
  };
  const hide = (): void => {
    if (isOpen()) list.hidePopover();
    button.setAttribute("aria-expanded", "false");
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, { capture: true });
    document.removeEventListener("pointerdown", outside);
  };
  const open = (focus: "first" | "last"): void => {
    if (!isOpen()) list.showPopover();
    button.setAttribute("aria-expanded", "true");
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    document.addEventListener("pointerdown", outside);
    (focus === "first" ? items[0] : items[items.length - 1])?.focus();
  };
  const close = (): void => {
    hide();
    button.focus();
  };

  button.addEventListener("click", () => (isOpen() ? close() : open("first")));
  button.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    open(event.key === "ArrowDown" ? "first" : "last");
  });
  list.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "Tab") {
      // Back on the button first, so the Tab that is on its way moves on from the button and not from an item that is about to go.
      close();
      return;
    }
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = moveFocus(event.key, at < 0 ? 0 : at, items.length);
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  });
  for (const item of items) {
    item.addEventListener("click", () => {
      const run = handlers[item.dataset["shareItem"] as ShareItem];
      close();
      void run?.();
    });
  }
}

/** What a page gives its menu: the words, what the text is, and what to publish. */
export interface ShareMount {
  t: ShareDeps["t"];
  /** Whether the text has errors, so there is nothing to share yet. Never, when absent. */
  blocked?: ShareDeps["blocked"];
  link: ShareDeps["link"];
  issue: ShareDeps["issue"];
  /** What to publish, and where sign-in comes back to. Without it the page has no Publish item. */
  publish?: () => Pick<PublishRequest, "text" | "returnTo"> | Promise<Pick<PublishRequest, "text" | "returnTo">>;
}

/**
 * Makes the menu in `root` work for `page`: the items `shareItems` says (Publish only when the markup has it, which is the build with the
 * gallery), each doing what `shareActions` says, with the status line and the field of the markup. Returns `clear`, which empties them,
 * for a page whose text changes under them.
 */
export function mountShareMenu(root: HTMLElement, page: SharePage, mount: ShareMount): { clear: () => void } {
  const { status, fallback, field } = shareMenuParts(root);
  const button = root.querySelector<HTMLButtonElement>("[data-share-button]");
  if (!button) throw new Error("share menu markup is missing its button");
  const say = (text: string): void => void (status.textContent = text);
  const showLink = (link: string | undefined): void => {
    fallback.hidden = link === undefined;
    if (link === undefined) return;
    field.value = link;
    field.select();
  };
  const actions = shareActions({
    t: mount.t,
    blocked: mount.blocked ?? (() => false),
    link: mount.link,
    issue: mount.issue,
    clipboard: typeof navigator === "undefined" ? undefined : navigator.clipboard,
    open: (url) => void window.open(url, "_blank", "noopener"),
    say,
    showLink,
    publish: mount.publish
      ? async () => {
          const what = await (mount.publish as NonNullable<ShareMount["publish"]>)();
          document.dispatchEvent(new CustomEvent<PublishRequest>(PUBLISH_EVENT, { detail: { ...what, opener: button, say } }));
        }
      : undefined,
  });
  const offered = shareItems(page, root.querySelector('[data-share-item="publish"]') !== null && mount.publish !== undefined);
  attachShareMenu(root, Object.fromEntries(offered.map((item) => [item, actions[item]])));
  return {
    clear: () => {
      say("");
      showLink(undefined);
    },
  };
}
