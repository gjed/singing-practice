import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { slugOf } from "../assets/js/files";
import { LABELS_KEY } from "../assets/js/labels";
import { SAVED_RANGE_KEY } from "../assets/js/layers";
import { STORAGE_KEY } from "../assets/js/language";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  KEYS,
  MAX_TEXT,
  STORES,
  applyBackup,
  checkBackup,
  createBackup,
  loadMyExercises,
  readStore,
  restoreBackup,
  saveMyExercise,
} from "../assets/js/storage";
import type { Store } from "../assets/js/storage";
import { MODE_KEY, PALETTE_KEY } from "../assets/js/theme";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");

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

const SIREN = "{title: Siren}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 5 3 | 1:2 r:2\n";
const FIFTHS = "{title: Fifths}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 5 1 | 5:2 r:2\n";

const CHECKIN = {
  at: "2026-03-01T10:20:30.000Z",
  played: "warm-up/siren",
  rating: "comfortable",
  items: [{ id: "warm-up/siren", tempo: 100, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "G4" }],
};

const storeOf = (name: string): Store => STORES.find((store) => store.name === name) as Store;

/** A device with every store set. */
const full = () => {
  const storage = memory();
  const at = new Date("2026-03-01T10:00:00Z");
  storage.setItem(KEYS.language, "it");
  storage.setItem(KEYS.mode, "dark");
  storage.setItem(KEYS.palette, "default");
  storage.setItem(KEYS.noteLabels, "solfege");
  storage.setItem(KEYS.range, JSON.stringify({ start: "A2", end: "E4" }));
  saveMyExercise(SIREN, at, storage, () => "one");
  saveMyExercise(FIFTHS, new Date("2026-03-02T10:00:00Z"), storage, () => "two");
  storage.setItem(KEYS.favourites, JSON.stringify(["warm-up/siren", "range/major-arpeggio"]));
  storage.setItem(KEYS.checkins, JSON.stringify([CHECKIN]));
  storage.setItem(KEYS.routines, JSON.stringify([{ id: "r1", title: "Morning", items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "90" } }, { kind: "pause", seconds: 20 }] }]));
  return storage;
};

describe("the keys", () => {
  it("each has one store, with a name of its own", () => {
    expect(STORES.map((store) => store.key).sort()).toEqual(Object.values(KEYS).sort());
    expect(new Set(STORES.map((store) => store.name)).size).toBe(STORES.length);
    for (const key of Object.values(KEYS)) expect(key).toMatch(/^singing-practice\.[A-Za-z]+$/);
  });

  it("are the ones the older readers use", () => {
    expect(STORAGE_KEY).toBe(KEYS.language);
    expect(MODE_KEY).toBe(KEYS.mode);
    expect(PALETTE_KEY).toBe(KEYS.palette);
    expect(LABELS_KEY).toBe(KEYS.noteLabels);
    expect(SAVED_RANGE_KEY).toBe(KEYS.range);
    const head = readFileSync(join(site, "layouts/_partials/theme-init.html"), "utf8");
    expect(head).toContain(`"${KEYS.mode}"`);
    expect(head).toContain(`"${KEYS.palette}"`);
  });

  it("are in a module with no imports, which the pages that run everywhere use instead of storage.ts", () => {
    expect(readFileSync(join(site, "assets/js/store-keys.ts"), "utf8")).not.toMatch(/^import /m);
    for (const name of ["theme", "language", "labels", "layers", "range", "nav", "library", "settings", "my-exercises", "favourites", "star", "checkin", "routines"]) {
      expect(readFileSync(join(site, `assets/js/${name}.ts`), "utf8"), name).not.toMatch(/from "\.\/storage"/);
    }
  });

  it("include every singing-practice key the site's scripts and templates name", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]));
    const found = new Set<string>();
    for (const file of [...files(join(site, "assets/js")), ...files(join(site, "layouts"))]) {
      for (const match of readFileSync(file, "utf8").matchAll(/singing-practice\.[A-Za-z]+/g)) found.add(match[0]);
    }
    expect(found.size).toBeGreaterThan(0);
    for (const key of found) expect(Object.values(KEYS), key).toContain(key);
  });
});

describe("the validators", () => {
  const accepts = (name: string, value: unknown, context = {}) => storeOf(name).check(value, context);

  it("accept the values the site writes", () => {
    expect(accepts("language", "en")).toBe(true);
    expect(accepts("mode", "system")).toBe(true);
    expect(accepts("palette", "default")).toBe(true);
    expect(accepts("noteLabels", "letters")).toBe(true);
    expect(accepts("range", { start: "A2", end: "E4" })).toBe(true);
    expect(accepts("range", { start: "C3", end: "C3" })).toBe(true);
    expect(accepts("myExercises", [])).toBe(true);
    expect(accepts("favourites", [])).toBe(true);
    expect(accepts("favourites", ["warm-up/siren", "range/major-arpeggio"])).toBe(true);
    expect(accepts("checkins", [])).toBe(true);
    expect(accepts("checkins", [CHECKIN])).toBe(true);
    expect(accepts("routines", [])).toBe(true);
    expect(accepts("routines", [{ id: "r1", title: "Morning", items: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }] }])).toBe(true);
  });

  it("refuse anything else", () => {
    expect(accepts("language", "English")).toBe(false);
    expect(accepts("language", 3)).toBe(false);
    expect(accepts("mode", "night")).toBe(false);
    expect(accepts("palette", "Not A Palette!")).toBe(false);
    expect(accepts("noteLabels", "numbers")).toBe(false);
    expect(accepts("range", { start: "E4", end: "A2" })).toBe(false);
    expect(accepts("range", { start: "H9", end: "A2" })).toBe(false);
    expect(accepts("range", { start: "A2" })).toBe(false);
    expect(accepts("range", { start: "A2", end: "E4", extra: 1 })).toBe(false);
    expect(accepts("range", "A2-E4")).toBe(false);
    expect(accepts("myExercises", {})).toBe(false);
    expect(accepts("favourites", {})).toBe(false);
    expect(accepts("favourites", "warm-up/siren")).toBe(false);
    expect(accepts("favourites", [3])).toBe(false);
    expect(accepts("favourites", ["not an id"])).toBe(false);
    expect(accepts("favourites", ["warm-up/siren", "warm-up/siren"])).toBe(false);
    expect(accepts("checkins", {})).toBe(false);
    expect(accepts("checkins", [{ ...CHECKIN, rating: "fine" }])).toBe(false);
    expect(accepts("checkins", [{ ...CHECKIN, items: [] }])).toBe(false);
    expect(accepts("routines", {})).toBe(false);
    expect(accepts("routines", [{ id: "r1", title: "", items: [] }])).toBe(false);
  });

  it("check a language and a palette against the ones the build ships, when the page says which", () => {
    expect(accepts("language", "it", { languages: ["en", "it"] })).toBe(true);
    expect(accepts("language", "de", { languages: ["en", "it"] })).toBe(false);
    expect(accepts("palette", "default", { palettes: ["default", "dusk"] })).toBe(true);
    expect(accepts("palette", "neon", { palettes: ["default", "dusk"] })).toBe(false);
  });

  it("refuse a saved exercise that is malformed, too long or repeats an id", () => {
    const good = { id: "one", text: SIREN, title: "Siren", savedAt: "2026-03-01T10:00:00.000Z" };
    expect(accepts("myExercises", [good])).toBe(true);
    expect(accepts("myExercises", [{ ...good, id: "has space" }])).toBe(false);
    expect(accepts("myExercises", [{ ...good, savedAt: "yesterday" }])).toBe(false);
    expect(accepts("myExercises", [{ ...good, title: 4 }])).toBe(false);
    expect(accepts("myExercises", [{ ...good, extra: true }])).toBe(false);
    expect(accepts("myExercises", [good, { ...good, text: FIFTHS }])).toBe(false);
    expect(accepts("myExercises", [{ ...good, text: `${SIREN}${"#".repeat(MAX_TEXT)}` }])).toBe(false);
  });

  it("are applied to what is read from storage", () => {
    expect(readStore(storeOf("mode"), {}, memory({ [KEYS.mode]: "dark" }))).toBe("dark");
    expect(readStore(storeOf("mode"), {}, memory({ [KEYS.mode]: "night" }))).toBeUndefined();
    expect(readStore(storeOf("range"), {}, memory({ [KEYS.range]: "{not json" }))).toBeUndefined();
    expect(readStore(storeOf("range"), {}, memory())).toBeUndefined();
    expect(
      readStore(storeOf("mode"), {}, {
        getItem: () => {
          throw new Error("storage is off");
        },
      }),
    ).toBeUndefined();
  });
});

describe("my exercises", () => {
  it("saves the text with an id, the parsed title and the time", () => {
    const storage = memory();
    const result = saveMyExercise(SIREN, new Date("2026-03-01T10:00:00Z"), storage, () => "abc");
    expect(result).toEqual({ ok: true, exercise: { id: "abc", text: SIREN, title: "Siren", savedAt: "2026-03-01T10:00:00.000Z" } });
    expect(loadMyExercises(storage)).toEqual([result.ok && result.exercise]);
  });

  it("keeps an entry whose text no longer parses, and never overwrites a list it cannot read", () => {
    const stale = { id: "old", text: "{title: Broken\n", title: "Old", savedAt: "2026-01-01T00:00:00.000Z" };
    const storage = memory({ [KEYS.myExercises]: JSON.stringify([stale]) });
    expect(loadMyExercises(storage)).toEqual([stale]);
    expect(createBackup(new Date(), storage).data["myExercises"]).toEqual([stale]);
    expect(saveMyExercise(SIREN, new Date("2026-03-01T10:00:00Z"), storage, () => "new").ok).toBe(true);
    expect(loadMyExercises(storage).map((entry) => entry.id)).toEqual(["old", "new"]);

    const unreadable = JSON.stringify([stale, { id: 7 }]);
    const broken = memory({ [KEYS.myExercises]: unreadable });
    expect(saveMyExercise(SIREN, new Date(), broken)).toEqual({ ok: false, error: "storage" });
    expect(broken.map.get(KEYS.myExercises)).toBe(unreadable);
    const garbage = memory({ [KEYS.myExercises]: "{not json" });
    expect(saveMyExercise(SIREN, new Date(), garbage)).toEqual({ ok: false, error: "storage" });
    expect(garbage.map.get(KEYS.myExercises)).toBe("{not json");
  });

  it("keeps each exercise, oldest first, and renews the time of one saved again", () => {
    const storage = full();
    expect(loadMyExercises(storage).map((entry) => entry.title)).toEqual(["Siren", "Fifths"]);
    saveMyExercise(SIREN, new Date("2026-04-01T00:00:00Z"), storage, () => "three");
    const all = loadMyExercises(storage);
    expect(all.map((entry) => [entry.id, entry.savedAt])).toEqual([
      ["one", "2026-04-01T00:00:00.000Z"],
      ["two", "2026-03-02T10:00:00.000Z"],
    ]);
  });

  it("writes an edited exercise over the entry it replaces, keeping its id and place", () => {
    const storage = full();
    const edited = SIREN.replace("1 3 5 3", "1 3 5 8");
    const result = saveMyExercise(edited, new Date("2026-04-01T00:00:00Z"), storage, () => "three", "one");
    expect(result).toMatchObject({ ok: true, exercise: { id: "one", text: edited, title: "Siren", savedAt: "2026-04-01T00:00:00.000Z" } });
    expect(loadMyExercises(storage).map((entry) => [entry.id, entry.text === edited])).toEqual([
      ["one", true],
      ["two", false],
    ]);
    const retitled = saveMyExercise(edited.replace("Siren", "Siren two"), new Date(), storage, () => "four", "one");
    expect(retitled).toMatchObject({ ok: true, exercise: { id: "one", title: "Siren two" } });
    expect(loadMyExercises(storage)).toHaveLength(2);
  });

  it("saves as a new entry when the id to replace is no longer stored", () => {
    const storage = full();
    const result = saveMyExercise("{title: Gone}\n1 5 1\n", new Date(), storage, () => "three", "missing");
    expect(result).toMatchObject({ ok: true, exercise: { id: "three" } });
    expect(loadMyExercises(storage).map((entry) => entry.id)).toEqual(["one", "two", "three"]);
  });

  it("still renews an entry that holds the same text instead of making a duplicate, whatever it was asked to replace", () => {
    const storage = full();
    const result = saveMyExercise(FIFTHS, new Date("2026-04-01T00:00:00Z"), storage, () => "three", "one");
    expect(result).toMatchObject({ ok: true, exercise: { id: "two", savedAt: "2026-04-01T00:00:00.000Z" } });
    expect(loadMyExercises(storage).map((entry) => [entry.id, entry.text])).toEqual([
      ["one", SIREN],
      ["two", FIFTHS],
    ]);
  });

  it("refuses text that does not parse, or is too long, and a browser that will not store it", () => {
    const storage = memory();
    expect(saveMyExercise("{title: Broken\n", new Date(), storage)).toEqual({ ok: false, error: "invalid" });
    expect(saveMyExercise(`${SIREN}${"#".repeat(MAX_TEXT)}`, new Date(), storage)).toEqual({ ok: false, error: "too-large" });
    expect(saveMyExercise(SIREN, new Date(), memory({}, KEYS.myExercises))).toEqual({ ok: false, error: "storage" });
    expect(storage.map.size).toBe(0);
  });
});

describe("a backup", () => {
  it("names the format, the version, the time and each stored value under its store's name", () => {
    const backup = createBackup(new Date("2026-05-06T07:08:09Z"), full());
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.exportedAt).toBe("2026-05-06T07:08:09.000Z");
    expect(Object.keys(backup.data).sort()).toEqual(STORES.map((store) => store.name).sort());
    expect(backup.data["range"]).toEqual({ start: "A2", end: "E4" });
    expect(backup.data["mode"]).toBe("dark");
    expect(JSON.stringify(backup)).not.toContain("singing-practice.");
  });

  it("leaves out what is not stored or not usable", () => {
    const backup = createBackup(new Date(), memory({ [KEYS.mode]: "dark", [KEYS.noteLabels]: "numbers", [KEYS.range]: "{" }));
    expect(backup.data).toEqual({ mode: "dark" });
  });

  it("restores to the same data on an empty device, through the file text", () => {
    const source = full();
    const file = JSON.stringify(createBackup(new Date(), source), null, 2);
    const target = memory();
    expect(restoreBackup(file, { languages: ["en", "it"], palettes: ["default"] }, target).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual(Object.fromEntries(source.map));
    expect(createBackup(new Date(0), target).data).toEqual(createBackup(new Date(0), source).data);
  });

  it("restores a backup made before routines existed, with no routines", () => {
    const target = memory({ [KEYS.routines]: JSON.stringify([{ id: "r1", title: "Morning", items: [] }]) });
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark", favourites: ["warm-up/siren"] } });
    expect(restoreBackup(file, {}, target).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark", [KEYS.favourites]: JSON.stringify(["warm-up/siren"]) });
  });

  it("replaces what is stored: a store the file lacks is cleared", () => {
    const target = memory({ [KEYS.mode]: "light", [KEYS.palette]: "default", [KEYS.range]: JSON.stringify({ start: "C3", end: "C4" }) });
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark" } });
    expect(restoreBackup(file, {}, target).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark" });
  });
});

describe("a restore", () => {
  const file = (changes: Record<string, unknown> = {}, data: Record<string, unknown> = { mode: "dark" }) =>
    JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: "2026-01-01T00:00:00Z", data, ...changes });
  const before = { [KEYS.mode]: "light", [KEYS.noteLabels]: "letters" };

  const refused = (text: string, error: string, name?: string, context = {}) => {
    const storage = memory(before);
    const result = restoreBackup(text, context, storage);
    expect(result).toEqual(name === undefined ? { ok: false, error } : { ok: false, error, name });
    expect(Object.fromEntries(storage.map)).toEqual(before);
  };

  it("refuses text that is not JSON, and JSON that is not a backup, and changes nothing", () => {
    refused("{ nope", "malformed");
    refused("", "malformed");
    refused("[1, 2]", "malformed");
    refused("null", "malformed");
    refused(file({ format: "something-else" }), "format");
    refused(JSON.stringify({ mode: "dark" }), "format");
    refused(file({ version: "1" }), "malformed");
    refused(file({ version: 0 }), "malformed");
    refused(file({ data: [] }), "malformed");
    refused(file({ data: undefined }), "malformed");
    refused(file({ exportedAt: undefined }), "malformed");
  });

  it("refuses a file from a newer version, even when it holds nothing this version knows", () => {
    refused(file({ version: BACKUP_VERSION + 1 }), "newer");
    refused(file({ version: BACKUP_VERSION + 1 }, { mode: "dark", shinyNewThing: 1 }), "newer");
  });

  it("refuses a file with a key no store has, naming it", () => {
    refused(file({}, { mode: "dark", collections: [] }), "unknown-key", "collections");
    refused(file({}, { "singing-practice.mode": "dark" }), "unknown-key", "singing-practice.mode");
  });

  it("refuses a value its store refuses, naming the store, even when the rest is good", () => {
    refused(file({}, { mode: "dark", noteLabels: "numbers" }), "invalid", "noteLabels");
    refused(file({}, { range: { start: "E4", end: "A2" } }), "invalid", "range");
    refused(file({}, { myExercises: [{ id: "a", text: "{title: Broken\n", savedAt: "2026-01-01T00:00:00Z" }] }), "invalid", "myExercises");
    refused(file({}, { palette: "Not A Palette!" }), "invalid", "palette", { palettes: ["default"] });
    refused(file({}, { language: 3 }), "invalid", "language", { languages: ["en", "it"] });
  });

  it("drops a well formed language or palette this build does not ship and restores the rest", () => {
    const storage = memory({ ...before, [KEYS.palette]: "default" });
    const data = { mode: "dark", palette: "neon", language: "de", noteLabels: "solfege" };
    const result = restoreBackup(file({}, data), { palettes: ["default"], languages: ["en", "it"] }, storage);
    expect(result).toEqual({ ok: true, data: { mode: "dark", noteLabels: "solfege" } });
    expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark", [KEYS.noteLabels]: "solfege" });
  });

  it("puts back what was stored when the browser refuses a write part way", () => {
    const storage = memory(before, KEYS.range);
    const result = applyBackup({ mode: "dark", noteLabels: "solfege", range: { start: "A2", end: "E4" } }, storage);
    expect(result).toEqual({ ok: false, error: "storage" });
    expect(Object.fromEntries(storage.map)).toEqual(before);
  });

  it("can be checked without writing", () => {
    expect(checkBackup(file(), {}).ok).toBe(true);
  });
});

describe("slugOf", () => {
  it("makes a file name from a title", () => {
    expect(slugOf("Siren, 5ths!")).toBe("siren-5ths");
    expect(slugOf("  Scala  più lenta ")).toBe("scala-piu-lenta");
    expect(slugOf("")).toBe("exercise");
    expect(slugOf("☃")).toBe("exercise");
    expect(slugOf("a".repeat(100)).length).toBe(60);
  });
});
