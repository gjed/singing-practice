/*
 * The single DynamoDB table, as the handlers see it. Only the calls the API makes are here, so a test can stand in for
 * the table with a small in-memory fake (api/test/fake-table.ts) and the real one (dynamo.ts) stays a thin translation.
 *
 * Layout. Everything a user owns shares the partition `USER#<sub>`, so one consistent query finds it all:
 *
 *   sk `META`                 the user's change counter: `seq` (last cursor handed out) and `items` (how many items)
 *   sk `PROFILE`              the public display name
 *   sk `DELETED`              the marker of a deleted account (account.ts, markDeleted): `deletedAt` (ms) and `expiresAt` (epoch SECONDS,
 *                             the table's time to live attribute), kept while the user's access token can still be used
 *   sk `ITEM#<kind>#<id>`     a synced item: `value` (JSON text), `updatedAt`, `deleted`, and its `cursor`
 *   sk `REPORT#<entry id>`    a report the user made on someone's entry: `reason`, `reportedAt`, `entryAt`
 *   sk `RATE#<what>`          how much of a rate limit (src/rate.ts) the user has spent: `count`, `windowStart`
 *
 * The marker is the only row that has `expiresAt`, so the time to live (infra/dynamodb.tf) deletes nothing else. It has no
 * `cursor`, so it is not in `by-cursor` and `GET /items` never lists it; delete-my-data leaves it.
 *
 * A report is the reporter's own row, not a row of the entry: no route reads it, and delete-my-data finds it with the
 * rest of the partition (and takes the report back off the entry's count, `withdrawReport`). What the entry holds of its
 * reports is a number, `reports`, that names nobody; `restoredAt` is when an admin last restored it.
 *
 * A gallery entry is its own partition, `GAL#<id>` with sk `ENTRY`, because anyone reads it by id. It is found by
 * owner and by time through two global secondary indexes, so delete-my-data must sweep those as well as the partition:
 *
 *   index `by-cursor`  (local)   pk + `cursor`: a user's items in change order. Sparse: only synced items have a cursor.
 *   index `gallery`    (global)  `listPK` + `listSK`: visible entries by time. Sparse: an entry is in it only while visible.
 *   index `owner`      (global)  `ownerSub` + `publishedAt`: the entries one user published, hidden ones included.
 */

export type Item = Record<string, unknown>;

export type Key = { pk: string; sk: string };

export interface Page {
  items: Item[];
  /** Where the next page starts, as DynamoDB's LastEvaluatedKey. Present when the page may not be the last. */
  lastKey?: Item;
}

export interface QueryOptions {
  limit: number;
  startKey?: Item;
  /** Strongly consistent. Not available on global secondary indexes. */
  consistent?: boolean;
}

/** The change counter of one user, moved from `from` to `to` together with the writes that use the new cursors. */
export interface Bump {
  pk: string;
  from: number;
  to: number;
  /** How many of the writes are items the user did not have before. */
  addItems: number;
}

/** A condition of a write did not hold: the item exists, is someone else's, or the counter moved. */
export class ConditionFailed extends Error {
  constructor() {
    super("condition failed");
    this.name = "ConditionFailed";
  }
}

export const META_SK = "META";
export const PROFILE_SK = "PROFILE";
export const DELETED_SK = "DELETED";
export const ENTRY_SK = "ENTRY";
export const GALLERY_LIST = "GALLERY";

export const REPORT_PREFIX = "REPORT#";

export const userPk = (sub: string): string => `USER#${sub}`;
export const reportKey = (sub: string, entryId: string): Key => ({ pk: userPk(sub), sk: `${REPORT_PREFIX}${entryId}` });
export const itemKey = (sub: string, kind: string, id: string): Key => ({ pk: userPk(sub), sk: `ITEM#${kind}#${id}` });
export const entryKey = (id: string): Key => ({ pk: `GAL#${id}`, sk: ENTRY_SK });

/** What hiding or restoring an entry did. */
export type Moderated = "changed" | "unchanged" | "missing";

export interface Table {
  get(key: Key, consistent?: boolean): Promise<Item | undefined>;
  /** The items that exist, in no particular order. */
  batchGet(keys: readonly Key[], consistent?: boolean): Promise<Item[]>;
  /** The partition `pk`, in key order, optionally only the sort keys that start with `skPrefix`. */
  queryUser(pk: string, skPrefix: string, options: QueryOptions): Promise<Page>;
  /** The synced items of `pk` with a cursor above `after`, oldest change first, whole items. */
  queryCursor(pk: string, after: number, options: QueryOptions): Promise<Page>;
  /** The visible gallery entries, newest first. */
  queryGallery(options: QueryOptions): Promise<Page>;
  /** The entries `ownerSub` published, newest first. */
  queryOwner(ownerSub: string, options: QueryOptions): Promise<Page>;
  put(item: Item, options?: { ifAbsent?: boolean }): Promise<void>;
  /**
   * Deletes the item. With `ifOwner`, only an item whose `ownerSub` is that; with `ifVisible`, only one whose `status` is
   * `visible`. Throws ConditionFailed when a condition does not hold or the item is absent.
   */
  delete(key: Key, options?: { ifOwner?: string; ifVisible?: boolean }): Promise<void>;
  /** Deletes the keys, whichever exist. */
  deleteMany(keys: readonly Key[]): Promise<void>;
  /**
   * Spends one of `limit` in the window of `key`'s row (`count`, `windowStart`): a window that has run `windowMs` is over and
   * the next call starts a new one. Atomic, so calls that arrive together cannot spend more than `limit`. Answers 0 when it
   * was spent, otherwise the milliseconds until the window ends (at least 1000).
   */
  take(key: Key, limit: number, windowMs: number, now: number): Promise<number>;
  /** Sets `displayName` of an entry that still exists. */
  setDisplayName(key: Key, displayName: string): Promise<void>;
  /**
   * One transaction: puts `report` (a `REPORT#` row with `entryId` and `entryAt`, the entry's `publishedAt`) and moves the
   * `reports` count of that entry from `seen` to `seen + 1`; with `hide`, it also sets the entry `hidden` and takes its
   * `listPK` and `listSK` away, in the same write. Throws ConditionFailed, and writes nothing, when the reporter already
   * reported this entry, or the entry is gone or not visible, or its count is no longer `seen`.
   */
  reportEntry(report: Item, seen: number, hide: boolean): Promise<void>;
  /**
   * Hides an entry: `status` `hidden`, and `listPK` and `listSK` taken away, so the public index no longer holds it. The
   * same change `reportEntry` makes with `hide`. `unchanged` when it already was, `missing` when there is no such entry.
   */
  hideEntry(key: Key): Promise<Moderated>;
  /**
   * Shows a hidden entry again: `status` `visible`, `listPK` and `listSK` (`listSK` given) put back, its count of reports
   * back to 0 and `restoredAt` set, so that reports made before do not count. `unchanged` when it was not hidden, `missing`
   * when there is no such entry.
   */
  restoreEntry(key: Key, listSK: string, restoredAt: string): Promise<Moderated>;
  /**
   * Deletes the `REPORT#` row `report` (as `reportEntry` wrote it) and takes it off the count of its entry when the entry
   * is still the one it was made on and the count includes it, in one transaction. Otherwise the row is deleted alone.
   */
  withdrawReport(report: Item): Promise<void>;
  /**
   * Writes `puts` and moves the user's counter in one transaction, or writes nothing and throws ConditionFailed when
   * the counter is no longer `from`. A cursor is therefore handed out in the order the writes happen, which is what
   * lets a reader that has seen cursor N be sure it has seen every change up to N.
   */
  commit(bump: Bump, puts: readonly Item[]): Promise<void>;
}
