import { createHash } from "node:crypto";
import { HttpError, badRequest, notFound } from "./http.js";
import { MAX_GALLERY_PAGE, MAX_GALLERY_TEXT, MAX_PUBLISHED_PER_USER } from "./limits.js";
import { spend } from "./rate.js";
import { ConditionFailed, ENTRY_SK, GALLERY_LIST, PROFILE_SK, entryKey, userPk } from "./table.js";
import type { Item, Table } from "./table.js";
import { vexTitle } from "./validate.js";

/** An entry as anyone reads it: who published it, its title and text, and when. Nothing that identifies the account. */
export interface PublicEntry {
  id: string;
  displayName: string;
  title: string;
  text: string;
  publishedAt: string;
}

/** An entry as its owner reads it, with whether it is shown. */
export interface OwnEntry extends PublicEntry {
  status: "visible" | "hidden";
}

export const publicEntryOf = (item: Item): PublicEntry => ({
  id: item.id as string,
  displayName: item.displayName as string,
  title: item.title as string,
  text: item.text as string,
  publishedAt: item.publishedAt as string,
});

export const ownEntryOf = (item: Item): OwnEntry => ({ ...publicEntryOf(item), status: item.status === "hidden" ? "hidden" : "visible" });

/**
 * The id of an entry is a hash of the owner and the text: publishing the same text twice finds the entry again, so a retry
 * does not duplicate it, and a hidden entry cannot be shown again by publishing it again. It reveals nothing about the owner.
 */
const entryId = (sub: string, text: string): string => createHash("sha256").update(sub).update("\n").update(text).digest("base64url").slice(0, 22);

const ENTRY_ID = /^[A-Za-z0-9_-]{22}$/;
const LIST_SK = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{12}Z#[A-Za-z0-9_-]{22}$/;

export const isEntryId = (raw: string): boolean => ENTRY_ID.test(raw);

export function entryIdOf(raw: string | undefined): string {
  if (raw === undefined || !ENTRY_ID.test(raw)) throw notFound();
  return raw;
}

export async function publishEntry(table: Table, sub: string, text: unknown, now: number): Promise<{ entry: OwnEntry; created: boolean }> {
  const title = vexTitle(text, MAX_GALLERY_TEXT);
  const profile = await table.get({ pk: userPk(sub), sk: PROFILE_SK }, true);
  if (!profile) throw new HttpError(422, "profile_required", "set a display name before publishing");
  const body = text as string;
  const id = entryId(sub, body);
  const existing = await table.get(entryKey(id), true);
  if (existing) return { entry: ownEntryOf(existing), created: false };

  const own = await table.queryOwner(sub, { limit: MAX_PUBLISHED_PER_USER });
  if (own.items.length >= MAX_PUBLISHED_PER_USER)
    throw new HttpError(422, "limit_reached", `an account keeps at most ${MAX_PUBLISHED_PER_USER} exercises published`);

  await spend(table, sub, "publish", now);
  const publishedAt = new Date(now).toISOString();
  const item: Item = {
    ...entryKey(id),
    id,
    ownerSub: sub,
    displayName: profile.displayName,
    title,
    text: body,
    publishedAt,
    status: "visible",
    listPK: GALLERY_LIST,
    listSK: `${publishedAt}#${id}`,
  };
  try {
    await table.put(item, { ifAbsent: true });
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    const winner = await table.get(entryKey(id), true);
    if (winner) return { entry: ownEntryOf(winner), created: false };
  }
  return { entry: ownEntryOf(item), created: true };
}

/**
 * Deletes the caller's entry. An entry that is not there and one that is someone else's answer the same: not found.
 * A hidden entry is not deleted, and the answer is the same as for one that was: the id is a hash of owner and text, so
 * deleting it would let the owner publish the same text again as a new, visible entry and undo the hide. It stays hidden
 * until the owner deletes the account data, and a republish finds it. The delete is conditional on the entry still being
 * visible, so a hide that lands between the read and the delete is not undone either.
 */
export async function unpublishEntry(table: Table, sub: string, id: string): Promise<void> {
  const entry = await table.get(entryKey(id), true);
  if (entry?.ownerSub !== sub) throw notFound();
  if (entry.status === "hidden") return;
  try {
    await table.delete(entryKey(id), { ifOwner: sub, ifVisible: true });
  } catch (error) {
    if (!(error instanceof ConditionFailed)) throw error;
    const now = await table.get(entryKey(id), true);
    if (now?.ownerSub === sub && now.status === "hidden") return;
    throw notFound();
  }
}

export async function readEntry(table: Table, id: string): Promise<PublicEntry> {
  const item = await table.get(entryKey(id));
  if (!item || item.status !== "visible") throw notFound();
  return publicEntryOf(item);
}

export async function ownEntries(table: Table, sub: string): Promise<OwnEntry[]> {
  const page = await table.queryOwner(sub, { limit: MAX_PUBLISHED_PER_USER });
  return page.items.map(ownEntryOf);
}

const encodeCursor = (key: Item): string => Buffer.from(JSON.stringify({ pk: key.pk, sk: key.sk, listPK: key.listPK, listSK: key.listSK })).toString("base64url");

/** The start key a cursor holds, rebuilt from checked parts: a made-up cursor cannot name anything but a gallery position. */
function decodeCursor(cursor: string): Item {
  try {
    const raw: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const { pk, sk, listPK, listSK } = raw as Record<string, unknown>;
    if (
      typeof pk === "string" &&
      /^GAL#[A-Za-z0-9_-]{22}$/.test(pk) &&
      sk === ENTRY_SK &&
      listPK === GALLERY_LIST &&
      typeof listSK === "string" &&
      LIST_SK.test(listSK)
    )
      return { pk, sk, listPK, listSK };
  } catch {
    // Falls through to the error below.
  }
  throw badRequest("cursor is not one this API gave");
}

/** One page of the visible entries, newest first. `cursor` is present when there may be more. */
export async function listEntries(table: Table, limit: number, cursor: string | undefined): Promise<{ entries: PublicEntry[]; cursor?: string }> {
  const page = await table.queryGallery({ limit: Math.min(limit, MAX_GALLERY_PAGE), ...(cursor ? { startKey: decodeCursor(cursor) } : {}) });
  const entries = page.items.filter((item) => item.status === "visible").map(publicEntryOf);
  return page.lastKey ? { entries, cursor: encodeCursor(page.lastKey) } : { entries };
}

/** Puts a new display name on every entry the caller published. */
export async function renameEntries(table: Table, sub: string, displayName: string): Promise<void> {
  const own = await table.queryOwner(sub, { limit: MAX_PUBLISHED_PER_USER });
  for (const item of own.items) await table.setDisplayName({ pk: item.pk as string, sk: item.sk as string }, displayName);
}
