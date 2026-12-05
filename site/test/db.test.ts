import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { DB_NAME, DB_VERSION, OBJECT_STORES, add, getAll, modify, replaceAll } from "../assets/js/db";
import type { Factory } from "../assets/js/db";

const { checkins } = OBJECT_STORES;

/** Opens the database at `version` the way a build with fewer or more upgrade steps would, and lets `setup` fill it. */
function openAt(idb: IDBFactory, version: number, setup: (db: IDBDatabase) => void = () => undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = idb.open(DB_NAME, version);
    request.onupgradeneeded = () => setup(request.result);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

describe("the database", () => {
  it("is created on first use with an object store for each thing it keeps, at the version of the upgrade steps", async () => {
    const idb = new IDBFactory();
    expect(await getAll(checkins, idb)).toEqual([]);
    const databases = await idb.databases();
    expect(databases).toEqual([{ name: DB_NAME, version: DB_VERSION }]);
  });

  it("keeps what was stored when it is opened again", async () => {
    const idb = new IDBFactory();
    await add(checkins, { n: 1 }, idb);
    await add(checkins, { n: 2 }, idb);
    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("runs only the upgrade steps a device has not seen", async () => {
    const idb = new IDBFactory();
    await openAt(idb, 1, (db) => void db.createObjectStore(checkins, { autoIncrement: true }));
    await add(checkins, { n: 1 }, idb);
    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }]);
  });

  it("refuses to open a database made by a newer build, without throwing", async () => {
    const idb = new IDBFactory();
    await openAt(idb, DB_VERSION + 1, (db) => void db.createObjectStore(checkins, { autoIncrement: true }));
    await expect(getAll(checkins, idb)).rejects.toBeInstanceOf(Error);
    await expect(add(checkins, { n: 1 }, idb)).rejects.toBeInstanceOf(Error);
  });
});

describe("the calls", () => {
  it("add records after the ones stored, and get them back in that order", async () => {
    const idb = new IDBFactory();
    for (const n of [3, 1, 2]) await add(checkins, { n }, idb);
    expect(await getAll(checkins, idb)).toEqual([{ n: 3 }, { n: 1 }, { n: 2 }]);
  });

  it("replace all the records at once", async () => {
    const idb = new IDBFactory();
    await add(checkins, { n: 1 }, idb);
    await replaceAll(checkins, [{ n: 5 }, { n: 4 }], idb);
    expect(await getAll(checkins, idb)).toEqual([{ n: 5 }, { n: 4 }]);
    await replaceAll(checkins, [], idb);
    expect(await getAll(checkins, idb)).toEqual([]);
  });

  it("modify hands over what is stored and stores what comes back, or leaves it when nothing does", async () => {
    const idb = new IDBFactory();
    await replaceAll(checkins, [{ n: 1 }], idb);
    await modify<{ n: number }>(checkins, (current) => [...current, { n: 2 }], idb);
    await modify(checkins, () => undefined, idb);
    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("modify writes nothing, and rejects, when its change throws", async () => {
    const idb = new IDBFactory();
    await replaceAll(checkins, [{ n: 1 }], idb);
    await expect(
      modify(
        checkins,
        () => {
          throw new Error("no");
        },
        idb,
      ),
    ).rejects.toBeInstanceOf(Error);
    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }]);
  });

  it("do not interleave: concurrent changes each see the other's result", async () => {
    const idb = new IDBFactory();
    await Promise.all(Array.from({ length: 8 }, (_, n) => modify<{ n: number }>(checkins, (current) => [...current, { n }], idb)));
    expect(await getAll<{ n: number }>(checkins, idb)).toHaveLength(8);
  });

  it("write nothing when a record cannot be stored", async () => {
    const idb = new IDBFactory();
    await replaceAll(checkins, [{ n: 1 }], idb);
    await expect(replaceAll(checkins, [{ n: 2 }, () => undefined], idb)).rejects.toBeInstanceOf(Error);
    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }]);
  });
});

describe("a browser that refuses IndexedDB", () => {
  const refusing: Factory = {
    open: () => {
      throw new DOMException("denied", "SecurityError");
    },
  };
  const failing: Factory = {
    open: () => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => request.onerror?.call(request, new Event("error")));
      return request;
    },
  };
  const blocked: Factory = {
    open: () => {
      const request = { result: { close: () => undefined } } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent));
      return request;
    },
  };

  it("makes every call reject with an error, never throw", async () => {
    for (const idb of [refusing, failing, blocked]) {
      await expect(getAll(checkins, idb)).rejects.toBeInstanceOf(Error);
      await expect(add(checkins, {}, idb)).rejects.toBeInstanceOf(Error);
      await expect(replaceAll(checkins, [], idb)).rejects.toBeInstanceOf(Error);
      await expect(modify(checkins, () => [], idb)).rejects.toBeInstanceOf(Error);
    }
  });

  it("makes every call reject when there is no IndexedDB at all", async () => {
    // This environment has none.
    await expect(getAll(checkins)).rejects.toBeInstanceOf(Error);
  });
});
