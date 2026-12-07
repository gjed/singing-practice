/*
 * The site's IndexedDB database, with no DOM apart from `indexedDB`. One database holds what is too big or too many
 * for localStorage: the check-in history and the Studio's backing tracks and takes (#116). A thing that needs a
 * place there adds its object store name to OBJECT_STORES and one step to UPGRADES; the version is the number of steps,
 * and the browser runs the steps a device has not seen when the database opens.
 *
 * Every call opens the database, does its work in one transaction and closes it again, so no connection is held that
 * could block a later upgrade from another tab. A browser that refuses IndexedDB (a private window, blocked storage,
 * a full disk) makes the call reject: callers treat that as "not stored", and nothing is thrown into the page.
 */

export const DB_NAME = "singing-practice";

/**
 * The object stores, by what they hold. Each one lists its records oldest first, in the order they were added. The
 * check-ins are read and written as a whole list; `tracks` and `takes` hold audio blobs, so they are read and written one
 * record at a time, by the key `add` returns (`getEntries`, `get`, `update`, `remove`), never through `modify` or `replaceAll`.
 */
export const OBJECT_STORES = { checkins: "checkins", tracks: "tracks", takes: "takes" } as const;
export type ObjectStore = (typeof OBJECT_STORES)[keyof typeof OBJECT_STORES];

/** Step `n` takes a database at version `n` to `n + 1`. Steps are only ever added at the end. */
const UPGRADES: readonly ((db: IDBDatabase) => void)[] = [
  (db) => void db.createObjectStore(OBJECT_STORES.checkins, { autoIncrement: true }),
  (db) => void db.createObjectStore(OBJECT_STORES.tracks, { autoIncrement: true }),
  (db) => void db.createObjectStore(OBJECT_STORES.takes, { autoIncrement: true }),
];

export const DB_VERSION = UPGRADES.length;

/** What `idb` stands for in the functions below: the browser's `indexedDB`, unless a test passes its own. */
export type Factory = Pick<IDBFactory, "open">;

function open(idb?: Factory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (reason: unknown): void => {
      settled = true;
      reject(reason instanceof Error ? reason : new Error("IndexedDB is not available"));
    };
    try {
      const request = (idb ?? indexedDB).open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event) => {
        for (let version = event.oldVersion; version < DB_VERSION; version++) UPGRADES[version]?.(request.result);
      };
      request.onsuccess = () => {
        // A request that was given up on as blocked can still succeed later; the connection is of no use then.
        if (settled) request.result.close();
        else resolve(request.result);
      };
      request.onerror = () => fail(request.error);
      request.onblocked = () => fail(new Error("IndexedDB is blocked by another tab"));
    } catch (error) {
      fail(error);
    }
  });
}

/** Runs `work` in one transaction on `stores`, and resolves with what it handed to `finish` once the transaction has committed. */
async function run<T>(
  stores: readonly ObjectStore[],
  mode: IDBTransactionMode,
  idb: Factory | undefined,
  work: (transaction: IDBTransaction, finish: (value: T) => void) => void,
): Promise<T> {
  const db = await open(idb);
  try {
    return await new Promise<T>((resolve, reject) => {
      let result: T;
      const transaction = db.transaction([...stores], mode);
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction was aborted"));
      try {
        work(transaction, (value) => void (result = value));
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

/** Runs `work` in one transaction on `store`, and resolves with what it handed to `finish` once the transaction has committed. */
const inTransaction = <T>(
  store: ObjectStore,
  mode: IDBTransactionMode,
  idb: Factory | undefined,
  work: (objects: IDBObjectStore, finish: (value: T) => void) => void,
): Promise<T> => run<T>([store], mode, idb, (transaction, finish) => work(transaction.objectStore(store), finish));

/** Every record of `store`, in the order they were added. */
export const getAll = <T>(store: ObjectStore, idb?: Factory): Promise<T[]> =>
  inTransaction<T[]>(store, "readonly", idb, (objects, finish) => {
    const request = objects.getAll();
    request.onsuccess = () => finish(request.result as T[]);
  });

/** Adds `value` after the records of `store`, and resolves with the key it was stored under. */
export const add = (store: ObjectStore, value: unknown, idb?: Factory): Promise<IDBValidKey> =>
  inTransaction<IDBValidKey>(store, "readwrite", idb, (objects, finish) => {
    const request = objects.add(value);
    request.onsuccess = () => finish(request.result);
  });

/**
 * Adds `parent` to its store, when there is one, and the records `children` returns for the key it was stored under (`undefined`
 * without a parent) to `childStore`, all in one transaction: either every one of them is stored or none, so a failure part way
 * (a full disk) leaves nothing of the group behind.
 */
export const addGroup = (
  parent: { store: ObjectStore; value: unknown } | undefined,
  childStore: ObjectStore,
  children: (parentKey: IDBValidKey | undefined) => readonly unknown[],
  idb?: Factory,
): Promise<void> =>
  run<void>(parent ? [parent.store, childStore] : [childStore], "readwrite", idb, (transaction) => {
    const addChildren = (key: IDBValidKey | undefined): void => {
      const objects = transaction.objectStore(childStore);
      for (const child of children(key)) objects.add(child);
    };
    if (!parent) return addChildren(undefined);
    const request = transaction.objectStore(parent.store).add(parent.value);
    request.onsuccess = () => {
      try {
        addChildren(request.result);
      } catch {
        transaction.abort();
      }
    };
  });

/** A record of a store with its key. */
export interface Entry<T> {
  key: IDBValidKey;
  value: T;
}

/**
 * The records of `store` with their keys, oldest first, each cut down by `light` as soon as it is read, so a list of
 * records that hold blobs keeps only the fields `light` returns and not the blobs. A `light` that returns `undefined`
 * leaves its record out of the list.
 */
export const getEntries = <T>(store: ObjectStore, light: (value: unknown) => T | undefined, idb?: Factory): Promise<Entry<T>[]> =>
  inTransaction<Entry<T>[]>(store, "readonly", idb, (objects, finish) => {
    const entries: Entry<T>[] = [];
    finish(entries);
    const request = objects.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const value = light(cursor.value);
      if (value !== undefined) entries.push({ key: cursor.key, value });
      cursor.continue();
    };
  });

/** The record stored under `key`, or `undefined` when there is none. */
export const get = <T>(store: ObjectStore, key: IDBValidKey, idb?: Factory): Promise<T | undefined> =>
  inTransaction<T | undefined>(store, "readonly", idb, (objects, finish) => {
    const request = objects.get(key);
    request.onsuccess = () => finish(request.result as T | undefined);
  });

/**
 * Hands the record stored under `key` to `change` and, when it returns a record, stores that under the same key, in one
 * transaction: nothing else of the store is touched. Resolves with whether a record was written: `false` when there is no
 * record under `key` (it was removed meanwhile; it is not put back) or `change` returns nothing. If `change` throws,
 * nothing is written.
 */
export const update = <T>(store: ObjectStore, key: IDBValidKey, change: (current: T) => T | undefined, idb?: Factory): Promise<boolean> =>
  inTransaction<boolean>(store, "readwrite", idb, (objects, finish) => {
    finish(false);
    const request = objects.get(key);
    request.onsuccess = () => {
      if (request.result === undefined) return;
      const next = change(request.result as T);
      if (next === undefined) return;
      objects.put(next, key);
      finish(true);
    };
  });

/** Removes the record stored under `key`. Removing one that is not there is not an error. */
export const remove = (store: ObjectStore, key: IDBValidKey, idb?: Factory): Promise<void> =>
  inTransaction<void>(store, "readwrite", idb, (objects) => void objects.delete(key));

/**
 * Reads the records of `store`, hands them to `change` and, when it returns a list, makes that list what the store holds,
 * all in one transaction: another tab's `modify` or `add` runs before or after it, never in between. A `change` that returns
 * nothing leaves the store as it is. If `change` throws, nothing is written.
 */
export const modify = <T>(store: ObjectStore, change: (current: T[]) => T[] | undefined, idb?: Factory): Promise<void> =>
  inTransaction<void>(store, "readwrite", idb, (objects) => {
    const request = objects.getAll();
    request.onsuccess = () => {
      const next = change(request.result as T[]);
      if (next === undefined) return;
      objects.clear();
      for (const value of next) objects.add(value);
    };
  });

/** Makes `values` what `store` holds, in that order, in one transaction. */
export const replaceAll = (store: ObjectStore, values: readonly unknown[], idb?: Factory): Promise<void> => modify(store, () => [...values], idb);
