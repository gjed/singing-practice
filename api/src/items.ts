import { HttpError, badRequest, isRecord } from "./http.js";
import { FUTURE_SKEW_MS, MAX_BATCH_ITEMS, MAX_ITEMS_PER_USER, MAX_WRITE_ATTEMPTS } from "./limits.js";
import { ConditionFailed, META_SK, itemKey, userPk } from "./table.js";
import type { Item, Table } from "./table.js";
import { idOf, kindOf, updatedAtOf, valueText } from "./validate.js";

/** A change a client asks for: a new value for `(kind, id)`, or its deletion. */
export interface Change {
  kind: string;
  id: string;
  updatedAt: number;
  /** Absent for a deletion. JSON text. */
  value?: string;
}

/** What the server holds for `(kind, id)` after a change was tried, and whether the change won. */
export interface Outcome {
  kind: string;
  id: string;
  applied: boolean;
  updatedAt: number;
  deleted: boolean;
  cursor: number;
}

/** An item as the changes list returns it. A deleted item has no value. */
export interface SyncedItem {
  kind: string;
  id: string;
  updatedAt: number;
  deleted: boolean;
  cursor: number;
  value?: unknown;
}

const outcomeOf = (item: Item, applied: boolean): Outcome => ({
  kind: item.kind as string,
  id: item.id as string,
  applied,
  updatedAt: item.updatedAt as number,
  deleted: item.deleted === true,
  cursor: item.cursor as number,
});

export const syncedItemOf = (item: Item): SyncedItem => {
  const synced: SyncedItem = {
    kind: item.kind as string,
    id: item.id as string,
    updatedAt: item.updatedAt as number,
    deleted: item.deleted === true,
    cursor: item.cursor as number,
  };
  if (item.deleted !== true) synced.value = JSON.parse(item.value as string);
  return synced;
};

/** One change from a request: `{ kind, id, updatedAt, value }` or `{ kind, id, updatedAt, deleted: true }`. */
export function changeOf(raw: unknown, now: number): Change {
  if (!isRecord(raw)) throw badRequest("each item must be an object");
  const kind = kindOf(raw.kind);
  return changeFor(kind, idOf(raw.id), raw, now);
}

/** The change a request makes to the item at a path: the kind and id come from the path, the rest from `raw`. */
export function changeFor(kind: string, id: string, raw: Record<string, unknown>, now: number): Change {
  const updatedAt = updatedAtOf(raw.updatedAt, now, FUTURE_SKEW_MS);
  if (raw.deleted === true) return { kind, id, updatedAt };
  if (raw.deleted !== undefined && raw.deleted !== false) throw badRequest("deleted must be true or left out");
  return { kind, id, updatedAt, value: valueText(kind, raw.value) };
}

export function batchOf(raw: Record<string, unknown>, now: number): Change[] {
  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > MAX_BATCH_ITEMS)
    throw badRequest(`items must be a list of 1 to ${MAX_BATCH_ITEMS} items`);
  const changes = raw.items.map((entry: unknown) => changeOf(entry, now));
  if (new Set(changes.map((change) => `${change.kind}/${change.id}`)).size !== changes.length)
    throw badRequest("an item appears twice in the batch");
  return changes;
}

/**
 * Applies the changes for `sub`. A change wins when its `updatedAt` is above the stored one (last change wins), and
 * a deletion is a change like another: it leaves a tombstone, which carries the cursor of the deletion so the
 * other devices learn of it. A change that loses is not an error: its outcome has `applied: false` and the stored
 * state. The winners take the next cursors, in the order given, in one transaction that also moves the user's
 * counter; if another write of the same user moves it first, everything is read again and decided again.
 */
export async function applyChanges(table: Table, sub: string, changes: readonly Change[]): Promise<{ results: Outcome[]; cursor: number }> {
  const pk = userPk(sub);
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const meta = await table.get({ pk, sk: META_SK }, true);
    const start = (meta?.seq as number | undefined) ?? 0;
    const itemCount = (meta?.items as number | undefined) ?? 0;
    const stored = new Map((await table.batchGet(changes.map((change) => itemKey(sub, change.kind, change.id)), true)).map((item) => [item.sk, item]));

    let cursor = start;
    let added = 0;
    const puts: Item[] = [];
    const results: Outcome[] = [];
    for (const change of changes) {
      const key = itemKey(sub, change.kind, change.id);
      const current = stored.get(key.sk);
      if (current && change.updatedAt <= (current.updatedAt as number)) {
        results.push(outcomeOf(current, false));
        continue;
      }
      cursor += 1;
      if (!current) added += 1;
      const item: Item = { ...key, kind: change.kind, id: change.id, updatedAt: change.updatedAt, deleted: change.value === undefined, cursor };
      if (change.value !== undefined) item.value = change.value;
      puts.push(item);
      results.push(outcomeOf(item, true));
    }
    if (itemCount + added > MAX_ITEMS_PER_USER)
      throw new HttpError(422, "limit_reached", `an account keeps at most ${MAX_ITEMS_PER_USER} items, deletions included`);
    if (puts.length === 0) return { results, cursor: start };
    try {
      await table.commit({ pk, from: start, to: cursor, addItems: added }, puts);
      return { results, cursor };
    } catch (error) {
      if (!(error instanceof ConditionFailed)) throw error;
    }
  }
  throw new HttpError(409, "conflict", "another change of this account got in first: try again");
}

/**
 * The caller's changes after `since`, oldest first, with the cursor to ask from next.
 *
 * A batch writes its items in one transaction, and a query is read-committed against a transaction: one that runs while a
 * batch commits can return some of its items and not the others. A reader that stored the cursor of the item it saw would
 * never get the ones it missed. So the cursor of the last page (`more` false) trails the newest item by the most one
 * transaction can hold, and the reader sees the tail again on its next call. A change seen twice is harmless: last change wins.
 */
export async function listChanges(table: Table, sub: string, since: number, limit: number): Promise<{ items: SyncedItem[]; cursor: number; more: boolean }> {
  const page = await table.queryCursor(userPk(sub), since, { limit: limit + 1, consistent: true });
  const items = page.items.slice(0, limit).map(syncedItemOf);
  const more = page.items.length > limit || page.lastKey !== undefined;
  const last = items.at(-1)?.cursor;
  return { items, cursor: last === undefined ? since : more ? last : Math.max(since, last - MAX_BATCH_ITEMS), more };
}
