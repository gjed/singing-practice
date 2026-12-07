import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { DB_NAME, DB_VERSION, OBJECT_STORES, add, addGroup, get, getAll, getEntries, modify, remove, replaceAll, update } from "../assets/js/db";
import type { Factory } from "../assets/js/db";

const { checkins, tracks, takes } = OBJECT_STORES;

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

  it("takes a device on version 1, with its check-ins, to the current version with the check-ins intact and the tracks store present", async () => {
    const idb = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const request = idb.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(checkins, { autoIncrement: true });
        store.add({ n: 1 });
        store.add({ n: 2 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    expect(DB_VERSION).toBeGreaterThan(1);

    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }, { n: 2 }]);
    expect(await getAll(tracks, idb)).toEqual([]);
    expect(await idb.databases()).toEqual([{ name: DB_NAME, version: DB_VERSION }]);
  });

  it("takes a device on version 2, with a track and check-ins, to the current version with both intact and the takes store present", async () => {
    const idb = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const request = idb.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(checkins, { autoIncrement: true }).add({ n: 1 });
        request.result.createObjectStore(tracks, { autoIncrement: true }).add({ title: "a" });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    expect(DB_VERSION).toBeGreaterThan(2);

    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }]);
    expect(await getAll(tracks, idb)).toEqual([{ title: "a" }]);
    expect(await getAll(takes, idb)).toEqual([]);
    expect(await idb.databases()).toEqual([{ name: DB_NAME, version: DB_VERSION }]);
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

describe("the calls on one record", () => {
  const light = (value: unknown): string | undefined => (typeof value === "object" && value !== null ? (value as { title?: string }).title : undefined);

  it("add resolves with the key, and get reads the record back by it", async () => {
    const idb = new IDBFactory();
    const first = await add(tracks, { title: "a" }, idb);
    const second = await add(tracks, { title: "b" }, idb);
    expect(first).not.toEqual(second);
    expect(await get(tracks, second, idb)).toEqual({ title: "b" });
    expect(await get(tracks, 99, idb)).toBeUndefined();
  });

  it("getEntries lists the keys with what `light` keeps of each record, oldest first, and leaves out the records it refuses", async () => {
    const idb = new IDBFactory();
    const a = await add(tracks, { title: "a", big: "x".repeat(1000) }, idb);
    await add(tracks, { nothing: true }, idb);
    const c = await add(tracks, { title: "c" }, idb);
    expect(await getEntries(tracks, light, idb)).toEqual([
      { key: a, value: "a" },
      { key: c, value: "c" },
    ]);
    expect(await getEntries(tracks, light, new IDBFactory())).toEqual([]);
  });

  it("update changes one record under the same key and touches no other", async () => {
    const idb = new IDBFactory();
    const a = await add(tracks, { title: "a" }, idb);
    const b = await add(tracks, { title: "b" }, idb);
    expect(await update<{ title: string }>(tracks, a, (current) => ({ ...current, title: "A" }), idb)).toBe(true);
    expect(await get(tracks, a, idb)).toEqual({ title: "A" });
    expect(await get(tracks, b, idb)).toEqual({ title: "b" });
  });

  it("update does not put back a record that is gone, and writes nothing when its change returns nothing or throws", async () => {
    const idb = new IDBFactory();
    const a = await add(tracks, { title: "a" }, idb);
    await remove(tracks, a, idb);
    expect(await update(tracks, a, () => ({ title: "back" }), idb)).toBe(false);
    expect(await getEntries(tracks, light, idb)).toEqual([]);

    const b = await add(tracks, { title: "b" }, idb);
    expect(await update(tracks, b, () => undefined, idb)).toBe(false);
    await expect(
      update(
        tracks,
        b,
        () => {
          throw new Error("no");
        },
        idb,
      ),
    ).rejects.toBeInstanceOf(Error);
    expect(await get(tracks, b, idb)).toEqual({ title: "b" });
  });

  it("remove deletes one record by its key and does not mind one that is not there", async () => {
    const idb = new IDBFactory();
    const a = await add(tracks, { title: "a" }, idb);
    const b = await add(tracks, { title: "b" }, idb);
    await remove(tracks, a, idb);
    await remove(tracks, a, idb);
    expect(await getEntries(tracks, light, idb)).toEqual([{ key: b, value: "b" }]);
  });

  it("keep the check-ins, the tracks and the takes apart", async () => {
    const idb = new IDBFactory();
    await add(checkins, { n: 1 }, idb);
    await add(tracks, { title: "a" }, idb);
    await add(takes, { title: "t" }, idb);
    expect(await getAll(checkins, idb)).toEqual([{ n: 1 }]);
    expect(await getAll(tracks, idb)).toEqual([{ title: "a" }]);
    expect(await getAll(takes, idb)).toEqual([{ title: "t" }]);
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
      await expect(get(tracks, 1, idb)).rejects.toBeInstanceOf(Error);
      await expect(getEntries(tracks, () => 1, idb)).rejects.toBeInstanceOf(Error);
      await expect(update(tracks, 1, () => ({}), idb)).rejects.toBeInstanceOf(Error);
      await expect(remove(tracks, 1, idb)).rejects.toBeInstanceOf(Error);
    }
  });

  it("makes every call reject when there is no IndexedDB at all", async () => {
    // This environment has none.
    await expect(getAll(checkins)).rejects.toBeInstanceOf(Error);
  });
});

describe("addGroup", () => {
  const withKey = (key: IDBValidKey | undefined) => ({ track: key });

  it("stores a record and the records made from its key, in one go", async () => {
    const idb = new IDBFactory();
    await addGroup({ store: tracks, value: { title: "a" } }, takes, (key) => [withKey(key), { ...withKey(key), second: true }], idb);
    const [key] = (await getEntries(tracks, (value) => value, idb)).map((entry) => entry.key);
    expect(await getAll(takes, idb)).toEqual([{ track: key }, { track: key, second: true }]);
    await addGroup({ store: tracks, value: { title: "b" } }, takes, () => [], idb);
    expect(await getAll(tracks, idb)).toEqual([{ title: "a" }, { title: "b" }]);
  });

  it("stores records with no parent, and gives the function no key", async () => {
    const idb = new IDBFactory();
    await addGroup(undefined, takes, (key) => [{ key: key ?? "none" }, { key: "two" }], idb);
    expect(await getAll(takes, idb)).toEqual([{ key: "none" }, { key: "two" }]);
    expect(await getAll(tracks, idb)).toEqual([]);
  });

  it("stores none of it when a record cannot be made or stored", async () => {
    const idb = new IDBFactory();
    await add(tracks, { title: "kept" }, idb);
    await expect(
      addGroup(
        { store: tracks, value: { title: "lost" } },
        takes,
        () => {
          throw new Error("no");
        },
        idb,
      ),
    ).rejects.toBeInstanceOf(Error);
    // A symbol cannot be cloned into the store, which refuses the second record.
    await expect(addGroup({ store: tracks, value: { title: "lost" } }, takes, () => [{ ok: 1 }, { bad: Symbol("x") }], idb)).rejects.toBeInstanceOf(Error);
    expect(await getAll(tracks, idb)).toEqual([{ title: "kept" }]);
    expect(await getAll(takes, idb)).toEqual([]);
  });

  it("rejects, rather than throws, when the browser refuses IndexedDB", async () => {
    const refusing: Factory = {
      open() {
        throw new Error("blocked");
      },
    };
    await expect(addGroup(undefined, takes, () => [], refusing)).rejects.toBeInstanceOf(Error);
  });
});
