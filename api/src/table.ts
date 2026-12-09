/*
 * The single DynamoDB table, as the handlers see it. Only the calls the API makes are here, so a test can stand in for
 * the table with a small in-memory fake (api/test/fake-table.ts) and the real one (dynamo.ts) stays a thin translation.
 *
 * Layout. Everything a user owns shares the partition `USER#<sub>`, so one consistent query finds it all:
 *
 *   sk `META`                 the user's change counter: `seq` (last cursor handed out) and `items` (how many items)
 *   sk `PROFILE`              the public display name
 *   sk `ITEM#<kind>#<id>`     a synced item: `value` (JSON text), `updatedAt`, `deleted`, and its `cursor`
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
export const ENTRY_SK = "ENTRY";
export const GALLERY_LIST = "GALLERY";

export const userPk = (sub: string): string => `USER#${sub}`;
export const itemKey = (sub: string, kind: string, id: string): Key => ({ pk: userPk(sub), sk: `ITEM#${kind}#${id}` });
export const entryKey = (id: string): Key => ({ pk: `GAL#${id}`, sk: ENTRY_SK });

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
  /** Sets `displayName` of an entry that still exists. */
  setDisplayName(key: Key, displayName: string): Promise<void>;
  /**
   * Writes `puts` and moves the user's counter in one transaction, or writes nothing and throws ConditionFailed when
   * the counter is no longer `from`. A cursor is therefore handed out in the order the writes happen, which is what
   * lets a reader that has seen cursor N be sure it has seen every change up to N.
   */
  commit(bump: Bump, puts: readonly Item[]): Promise<void>;
}
