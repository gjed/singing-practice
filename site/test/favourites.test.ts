import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { MAX_FAVOURITES, isFavourites, knownFavourites, loadFavourites, toggleFavourite } from "../assets/js/favourites";
import { KEYS, createBackup, restoreBackup } from "../assets/js/storage";

function memory(entries: Record<string, string> = {}, failOn?: string) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === failOn) throw new Error("quota");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
  };
}

const stored = (storage: ReturnType<typeof memory>) => storage.map.get(KEYS.favourites);

describe("toggleFavourite", () => {
  it("stars at the end of the list and unstars, keeping the starred order", () => {
    const storage = memory();
    expect(toggleFavourite("warm-up/siren", storage)).toEqual({ ok: true, ids: ["warm-up/siren"], starred: true });
    expect(toggleFavourite("range/major-arpeggio", storage)).toEqual({ ok: true, ids: ["warm-up/siren", "range/major-arpeggio"], starred: true });
    expect(toggleFavourite("agility/five-note-scale", storage)).toMatchObject({ ids: ["warm-up/siren", "range/major-arpeggio", "agility/five-note-scale"] });
    expect(toggleFavourite("range/major-arpeggio", storage)).toEqual({ ok: true, ids: ["warm-up/siren", "agility/five-note-scale"], starred: false });
    expect(loadFavourites(storage)).toEqual(["warm-up/siren", "agility/five-note-scale"]);
    expect(toggleFavourite("range/major-arpeggio", storage)).toMatchObject({ ids: ["warm-up/siren", "agility/five-note-scale", "range/major-arpeggio"] });
  });

  it("keeps an id the library no longer has", () => {
    const storage = memory({ [KEYS.favourites]: JSON.stringify(["gone/exercise"]) });
    expect(toggleFavourite("warm-up/siren", storage)).toMatchObject({ ids: ["gone/exercise", "warm-up/siren"] });
  });

  it("refuses an id that is not a library id, and a full list, and changes nothing", () => {
    const storage = memory();
    expect(toggleFavourite("Not An Id", storage)).toEqual({ ok: false });
    expect(toggleFavourite("../x", storage)).toEqual({ ok: false });
    expect(stored(storage)).toBeUndefined();
    const full = Array.from({ length: MAX_FAVOURITES }, (_, at) => `range/e${at}`);
    const crowded = memory({ [KEYS.favourites]: JSON.stringify(full) });
    expect(toggleFavourite("warm-up/siren", crowded)).toEqual({ ok: false });
    expect(toggleFavourite("range/e0", crowded)).toMatchObject({ ok: true, starred: false });
  });

  it("never overwrites what is stored but cannot be read", () => {
    for (const raw of ["{not json", JSON.stringify({ a: 1 }), JSON.stringify(["warm-up/siren", "warm-up/siren"]), JSON.stringify([3])]) {
      const storage = memory({ [KEYS.favourites]: raw });
      expect(toggleFavourite("range/major-arpeggio", storage)).toEqual({ ok: false });
      expect(stored(storage)).toBe(raw);
    }
  });

  it("reports a storage that refuses the write", () => {
    expect(toggleFavourite("warm-up/siren", memory({}, KEYS.favourites))).toEqual({ ok: false });
  });
});

describe("loadFavourites", () => {
  it("is empty when nothing usable is stored", () => {
    expect(loadFavourites(memory())).toEqual([]);
    expect(loadFavourites(memory({ [KEYS.favourites]: "{" }))).toEqual([]);
    expect(loadFavourites(memory({ [KEYS.favourites]: JSON.stringify("warm-up/siren") }))).toEqual([]);
    expect(loadFavourites({ getItem: () => { throw new Error("blocked"); } })).toEqual([]);
  });
});

describe("knownFavourites", () => {
  it("skips the ids the library does not have, in starred order", () => {
    const known = new Set(["range/major-arpeggio", "warm-up/siren"]);
    expect(knownFavourites(["warm-up/siren", "gone/exercise", "range/major-arpeggio"], known)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    expect(knownFavourites([], known)).toEqual([]);
  });
});

describe("isFavourites", () => {
  it("holds only library ids, each once", () => {
    expect(isFavourites([])).toBe(true);
    expect(isFavourites(["range/major-arpeggio"])).toBe(true);
    expect(isFavourites(["range/major-arpeggio", "range/major-arpeggio"])).toBe(false);
    expect(isFavourites("range/major-arpeggio")).toBe(false);
    expect(isFavourites([null])).toBe(false);
  });
});

describe("favourites in a backup", () => {
  it("are carried, in order, and restored to the same list", async () => {
    const source = memory({ [KEYS.favourites]: JSON.stringify(["warm-up/siren", "range/major-arpeggio"]) });
    const backup = await createBackup(new Date(), source, new IDBFactory());
    expect(backup.data["favourites"]).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    const target = memory({ [KEYS.favourites]: JSON.stringify(["agility/five-note-scale"]) });
    expect((await restoreBackup(JSON.stringify(backup), {}, target, new IDBFactory())).ok).toBe(true);
    expect(loadFavourites(target)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
  });

  it("are cleared by a backup that has none, and refused when malformed", async () => {
    const target = memory({ [KEYS.favourites]: JSON.stringify(["warm-up/siren"]) });
    const file = (data: unknown) => JSON.stringify({ format: "singing-practice-backup", version: 1, exportedAt: "2026-01-01T00:00:00Z", data });
    expect((await restoreBackup(file({ mode: "dark" }), {}, target, new IDBFactory())).ok).toBe(true);
    expect(loadFavourites(target)).toEqual([]);
    expect(await restoreBackup(file({ favourites: ["nope nope"] }), {}, target, new IDBFactory())).toEqual({ ok: false, error: "invalid", name: "favourites" });
  });
});
