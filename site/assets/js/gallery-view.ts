import { parse } from "@singing-practice/engine";
import type { Entry } from "./gallery-client";
import type { Translate } from "./gallery-text";
import { MAX_TEXT } from "./my-exercises";

/*
 * What the gallery page shows of an entry, with the DOM taken as an argument so a test can hand over a small one. The words for an
 * answer of the API are in gallery-text.ts, which needs no engine.
 *
 * An entry is data from a stranger: its text, title and display name are written with `textContent` and `createElement`, never as HTML,
 * and the text is only ever parsed, to know whether it can be opened. It is never evaluated: raw Strudel is not accepted anywhere on
 * the site, and an entry whose text does not parse is listed as one that cannot be opened and offers neither Open nor Save.
 */

/** The part of the document the view builds with. */
export type Doc = Pick<Document, "createElement">;

/** Whether `text` is an exercise the editor can take: it parses, and it is not longer than a saved exercise may be. */
export const canOpen = (text: string): boolean => text.length <= MAX_TEXT && parse(text).ok;

const make = (doc: Doc, tag: "li" | "p" | "span" | "div" | "h3" | "details" | "summary" | "pre" | "a" | "button" | "time", className?: string, text?: string) => {
  const created = doc.createElement(tag);
  if (className !== undefined) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
};

/** The published date in the page's language. A date the browser cannot format is shown as the API wrote it. */
export function dateText(iso: string, lang: string): string {
  try {
    return new Intl.DateTimeFormat(lang || undefined, { dateStyle: "medium" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** The parts of an entry's tile the page works with. */
export interface Tile {
  item: HTMLLIElement;
  /** The row of buttons at the foot of the tile. */
  actions: HTMLElement;
  /** Open in editor: hidden until the page has made its link, and absent when the text cannot be opened. */
  open: HTMLAnchorElement | undefined;
  /** Save to Made by me: absent when the text cannot be opened. */
  save: HTMLButtonElement | undefined;
  /** Unpublish: only on the caller's own entries. */
  unpublish: HTMLButtonElement | undefined;
  /** Report: on every entry that is not the caller's own. */
  report: HTMLButtonElement | undefined;
}

export interface TileOptions {
  /** The caller's own entry: it has Unpublish, and a hidden one says so. */
  mine?: boolean;
  /** An entry this device has reported already: its button says so. */
  reported?: boolean;
}

/** Makes a Report button say "Reported" for this device. The button stays focusable (`aria-disabled`, not `disabled`), so the focus is not lost. */
export function markReported(button: HTMLElement, title: string, t: Translate): void {
  button.textContent = t("galleryReported");
  button.setAttribute("aria-label", t("galleryReportedLabel", { title }));
  button.setAttribute("aria-disabled", "true");
}

/**
 * The tile of one entry: who published it and when, its title, its text to read on request, and the actions that need no session:
 * Open in editor and Save to Made by me. Opening never plays anything. The title and name are only ever text.
 */
export function entryTile(doc: Doc, entry: Entry, t: Translate, lang: string, options: TileOptions = {}): Tile {
  const item = make(doc, "li", "tile tile-gallery") as HTMLLIElement;
  item.setAttribute("data-entry", entry.id);
  const title = entry.title === "" ? t("galleryUntitled") : entry.title;

  const label = make(doc, "p", "label");
  label.append(make(doc, "span", undefined, entry.displayName === "" ? t("galleryNoName") : t("galleryBy", { name: entry.displayName })), make(doc, "span", undefined, " · "));
  const when = make(doc, "time", undefined, t("galleryWhen", { date: dateText(entry.publishedAt, lang) })) as HTMLTimeElement;
  when.dateTime = entry.publishedAt;
  label.append(when);

  const text = make(doc, "details", "gallery-text");
  text.append(make(doc, "summary", undefined, t("galleryShowText")), make(doc, "pre", undefined, entry.text));

  const actions = make(doc, "div", "tile-foot gallery-actions");
  const tile: Tile = { item, actions, open: undefined, save: undefined, unpublish: undefined, report: undefined };
  item.append(label, make(doc, "h3", "gallery-title", title), text);
  if (canOpen(entry.text)) {
    const open = make(doc, "a", "gallery-button", t("galleryOpen")) as HTMLAnchorElement;
    open.setAttribute("aria-label", t("galleryOpenLabel", { title }));
    open.hidden = true;
    const save = make(doc, "button", "gallery-button", t("gallerySave")) as HTMLButtonElement;
    save.type = "button";
    save.setAttribute("aria-label", t("gallerySaveLabel", { title }));
    actions.append(open, save);
    tile.open = open;
    tile.save = save;
  } else {
    item.append(make(doc, "p", "description", t("galleryCannotOpen")));
  }
  if (!options.mine) {
    const report = make(doc, "button", "gallery-button", t("galleryReport")) as HTMLButtonElement;
    report.type = "button";
    report.setAttribute("aria-label", t("galleryReportLabel", { title }));
    if (options.reported) markReported(report, title, t);
    actions.append(report);
    tile.report = report;
  } else {
    if (entry.status === "hidden") item.append(make(doc, "p", "gallery-hidden", t("galleryHiddenNote")));
    const unpublish = make(doc, "button", "gallery-button", t("galleryUnpublish")) as HTMLButtonElement;
    unpublish.type = "button";
    unpublish.setAttribute("aria-label", t("galleryUnpublishLabel", { title }));
    actions.append(unpublish);
    tile.unpublish = unpublish;
  }
  item.append(actions);
  return tile;
}
