import { ConditionFailed, GALLERY_LIST, META_SK, entryKey } from "../src/table.js";
import type { Bump, Item, Key, Moderated, Page, QueryOptions, Table } from "../src/table.js";

const idOf = (key: Key): string => `${key.pk}\u0000${key.sk}`;
const clone = <T>(value: T): T => structuredClone(value);

/** What hiding does to a row: the same as src/dynamo.ts, for the hide of an admin and the hide of the third report. */
function hideRow(entry: Item): void {
  entry.status = "hidden";
  delete entry.listPK;
  delete entry.listSK;
}

type Sort = (item: Item) => string | number;

/**
 * The table in memory: the calls of src/table.ts with DynamoDB's behaviour the handlers rely on. A query returns
 * `lastKey` whenever it stopped at its limit (as DynamoDB does, even when nothing is left); an index holds only the items
 * that have its key attributes (sparse); the counter of `commit` is checked and moved together with the writes.
 * Eventual consistency is not modelled, except through `lagIndexes`.
 */
export class FakeTable implements Table {
  readonly rows = new Map<string, Item>();
  /** Runs inside `commit`, before its check: a test moves the counter here as another device would. */
  beforeCommit?: () => void;
  /** Runs inside `reportEntry`, before its checks: a test lets another report in first here. */
  beforeReport?: () => void;
  /** Runs inside `delete`, before its checks: a test hides an entry here as a report would, between the read and the delete. */
  beforeDelete?: () => void;
  commits = 0;
  /** Global secondary index reads answer from this frozen copy of the rows when set: a lagging index. */
  lagIndexes?: Item[];

  /** Every row the table holds, for a test that asks whether anything is left. */
  dump(): Item[] {
    return [...this.rows.values()].map(clone);
  }

  async get(key: Key): Promise<Item | undefined> {
    const row = this.rows.get(idOf(key));
    return row && clone(row);
  }

  async batchGet(keys: readonly Key[]): Promise<Item[]> {
    return keys.flatMap((key) => {
      const row = this.rows.get(idOf(key));
      return row ? [clone(row)] : [];
    });
  }

  private page(candidates: Item[], sort: Sort, forward: boolean, options: QueryOptions): Page {
    const compare = (a: Item, b: Item): number => {
      const order = (x: unknown, y: unknown): number => (x === y ? 0 : (x as string | number) < (y as string | number) ? -1 : 1);
      return order(sort(a), sort(b)) || order(a.pk, b.pk) || order(a.sk, b.sk);
    };
    const sorted = candidates.sort((a, b) => (forward ? compare(a, b) : compare(b, a)));
    const start = options.startKey;
    const after = start ? sorted.filter((item) => (forward ? compare(item, start) : compare(start, item)) > 0) : sorted;
    const items = after.slice(0, options.limit).map(clone);
    const last = items.at(-1);
    return { items, ...(last && items.length === options.limit ? { lastKey: this.keyOf(last) } : {}) };
  }

  private keyOf(item: Item): Item {
    const key: Item = { pk: item.pk, sk: item.sk };
    for (const name of ["listPK", "listSK", "ownerSub", "publishedAt", "cursor"]) if (item[name] !== undefined) key[name] = item[name];
    return key;
  }

  private index(): Item[] {
    return this.lagIndexes ?? [...this.rows.values()];
  }

  async queryUser(pk: string, skPrefix: string, options: QueryOptions): Promise<Page> {
    const rows = [...this.rows.values()].filter((row) => row.pk === pk && (row.sk as string).startsWith(skPrefix));
    return this.page(rows, (row) => row.sk as string, true, options);
  }

  async queryCursor(pk: string, after: number, options: QueryOptions): Promise<Page> {
    const rows = [...this.rows.values()].filter((row) => row.pk === pk && typeof row.cursor === "number" && row.cursor > after);
    return this.page(rows, (row) => row.cursor as number, true, options);
  }

  async queryGallery(options: QueryOptions): Promise<Page> {
    const rows = this.index().filter((row) => row.listPK === "GALLERY");
    return this.page(rows, (row) => row.listSK as string, false, options);
  }

  async queryOwner(ownerSub: string, options: QueryOptions): Promise<Page> {
    const rows = this.index().filter((row) => row.ownerSub === ownerSub);
    return this.page(rows, (row) => row.publishedAt as string, false, options);
  }

  async put(item: Item, options?: { ifAbsent?: boolean }): Promise<void> {
    if (options?.ifAbsent && this.rows.has(idOf(item as unknown as Key))) throw new ConditionFailed();
    this.rows.set(idOf(item as unknown as Key), clone(item));
  }

  async delete(key: Key, options?: { ifOwner?: string; ifVisible?: boolean }): Promise<void> {
    this.beforeDelete?.();
    const row = this.rows.get(idOf(key));
    if (options?.ifOwner !== undefined && row?.ownerSub !== options.ifOwner) throw new ConditionFailed();
    if (options?.ifVisible && row?.status !== "visible") throw new ConditionFailed();
    this.rows.delete(idOf(key));
  }

  async deleteMany(keys: readonly Key[]): Promise<void> {
    for (const key of keys) this.rows.delete(idOf(key));
  }

  async take(key: Key, limit: number, windowMs: number, now: number): Promise<number> {
    const row = this.rows.get(idOf(key));
    if (row && (row.windowStart as number) > now - windowMs) {
      if ((row.count as number) >= limit) return Math.max(1000, (row.windowStart as number) + windowMs - now);
      row.count = (row.count as number) + 1;
      return 0;
    }
    this.rows.set(idOf(key), { ...key, windowStart: now, count: 1 });
    return 0;
  }

  async setDisplayName(key: Key, displayName: string): Promise<void> {
    const row = this.rows.get(idOf(key));
    if (row) row.displayName = displayName;
  }

  async reportEntry(report: Item, seen: number, hide: boolean): Promise<void> {
    this.beforeReport?.();
    const existing = this.rows.get(idOf(report as unknown as Key));
    if (existing && existing.entryAt === report.entryAt) throw new ConditionFailed();
    const entry = this.rows.get(idOf(entryKey(report.entryId as string)));
    if (!entry || entry.status !== "visible" || ((entry.reports as number | undefined) ?? 0) !== seen) throw new ConditionFailed();
    this.rows.set(idOf(report as unknown as Key), clone(report));
    entry.reports = seen + 1;
    if (hide) hideRow(entry);
  }

  async hideEntry(key: Key): Promise<Moderated> {
    const entry = this.rows.get(idOf(key));
    if (!entry) return "missing";
    if (entry.status === "hidden") return "unchanged";
    hideRow(entry);
    return "changed";
  }

  async restoreEntry(key: Key, listSK: string, restoredAt: string): Promise<Moderated> {
    const entry = this.rows.get(idOf(key));
    if (!entry) return "missing";
    if (entry.status !== "hidden") return "unchanged";
    Object.assign(entry, { status: "visible", listPK: GALLERY_LIST, listSK, reports: 0, restoredAt });
    return "changed";
  }

  async withdrawReport(report: Item): Promise<void> {
    const row = this.rows.get(idOf(report as unknown as Key));
    const entry = this.rows.get(idOf(entryKey(report.entryId as string)));
    if (row && entry && entry.publishedAt === report.entryAt && ((entry.reports as number | undefined) ?? 0) > 0) {
      if (entry.restoredAt === undefined || (entry.restoredAt as string) < (report.reportedAt as string)) entry.reports = (entry.reports as number) - 1;
    }
    this.rows.delete(idOf(report as unknown as Key));
  }

  async commit(bump: Bump, puts: readonly Item[]): Promise<void> {
    this.beforeCommit?.();
    const metaKey = { pk: bump.pk, sk: META_SK };
    const meta = this.rows.get(idOf(metaKey));
    const seq = meta?.seq as number | undefined;
    if (bump.from === 0 ? seq !== undefined && seq !== 0 : seq !== bump.from) throw new ConditionFailed();
    this.commits += 1;
    for (const item of puts) this.rows.set(idOf(item as unknown as Key), clone(item));
    this.rows.set(idOf(metaKey), { ...metaKey, seq: bump.to, items: ((meta?.items as number | undefined) ?? 0) + bump.addItems });
  }
}
