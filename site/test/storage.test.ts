import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { PENDING_KEY, SESSION_KEY } from "../assets/js/auth";
import { addCheckin, isCheckins, loadCheckins } from "../assets/js/checkin";
import { OBJECT_STORES, getAll, replaceAll } from "../assets/js/db";
import { slugOf } from "../assets/js/files";
import { REPORTED_KEY } from "../assets/js/gallery-client";
import { LABELS_KEY } from "../assets/js/labels";
import { loadNudgeDismissed } from "../assets/js/nudge-dismissed";
import { loadCheckWanted } from "../assets/js/pitch-setting";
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
import { RECORD_KEY } from "../assets/js/sync";
import { MODE_KEY, PALETTE_KEY } from "../assets/js/theme";
import type { CheckinRecord } from "../assets/js/checkin";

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

const CHECKIN: CheckinRecord = {
  at: "2026-03-01T10:20:30.000Z",
  played: "warm-up/siren",
  rating: "comfortable",
  items: [{ id: "warm-up/siren", tempo: 100, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "G4" }],
};

/** What versions before the planned instances kept under `singing-practice.plan`, and wrote into a backup as `plan`. */
const CHOICE = { plan: "range-builder", start: "2026-03-02", days: [1, 3, 5, 0] };

/** The instance the old choice becomes: the plan's id is its own. */
const MIGRATED = { id: "range-builder", ...CHOICE };

/** Two instances of one plan, overlapping. */
const PLANNED = [MIGRATED, { id: "p1k2j3h4g5f", plan: "range-builder", start: "2026-03-09", days: [1, 2, 6] }];

/** An instance with a time of day and two moved sessions, which a version before them cannot read. */
const TIMED = { ...MIGRATED, time: "19:30", moves: { "4": "2026-03-20", "5": "2026-03-23" } };

/** An instance with the plan the singer changed, which a version before it cannot read. */
const CONTENT = {
  weeks: 3,
  sessionsPerWeek: 2,
  session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }, { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 } }],
  rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
};
const CHANGED = { ...TIMED, content: CONTENT };

/** An instance with level steps and edits of single sessions, which a version before them cannot read. */
const ADJUSTED = {
  ...MIGRATED,
  steps: { "4": -1, "9": 2 },
  edits: { "4": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "80" } }, { kind: "pause", seconds: 20 }] }, "6": { items: [{ kind: "exercise", id: "range/major-arpeggio" }], later: true } },
};

/** A plan the singer wrote. */
const MY_PLAN = { id: "my-k3j2h4g5abcde", title: "Morning", description: "Warm up, then climb.", content: CONTENT };

const storeOf = (name: string): Store => STORES.find((store) => store.name === name) as Store;

/** A device with every store set, the check-ins in its IndexedDB. */
const device = async () => {
  const idb = new IDBFactory();
  const storage = full();
  await addCheckin(CHECKIN, storage, idb);
  await addCheckin({ ...CHECKIN, at: "2026-03-02T10:20:30.000Z", rating: "easy" }, storage, idb);
  return { storage, idb };
};

/** A device with every store set but the check-ins. */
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
  storage.setItem(KEYS.routines, JSON.stringify([{ id: "r1", title: "Morning", items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "90" } }, { kind: "pause", seconds: 20 }] }]));
  storage.setItem(KEYS.planned, JSON.stringify(PLANNED));
  storage.setItem(KEYS.myPlans, JSON.stringify([MY_PLAN]));
  storage.setItem(KEYS.pitchCheck, "true");
  storage.setItem(KEYS.accountNudge, "true");
  return storage;
};

describe("the keys", () => {
  it("each has one store, with a name of its own", () => {
    // The check-ins are in IndexedDB and the single plan is the instances now: their keys are only where older versions kept them.
    expect([...STORES.map((store) => store.key), KEYS.checkins, KEYS.plan].sort()).toEqual(Object.values(KEYS).sort());
    expect(STORES.map((store) => store.key)).not.toContain(KEYS.plan);
    expect(STORES.map((store) => store.name)).not.toContain("checkins");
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
    for (const name of ["theme", "language", "labels", "layers", "range", "nav", "library", "settings", "my-exercises", "favourites", "star", "checkin", "routines", "plan-choice", "pitch-setting"]) {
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
  const accepts = (name: string, value: unknown, context = {}) => (name === "checkins" ? isCheckins(value) : storeOf(name).check(value, context));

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
    expect(accepts("pitchCheck", true)).toBe(true);
    expect(accepts("pitchCheck", false)).toBe(true);
    expect(accepts("accountNudge", true)).toBe(true);
    expect(accepts("accountNudge", false)).toBe(true);
    expect(accepts("planned", PLANNED)).toBe(true);
    expect(accepts("planned", [])).toBe(true);
    expect(accepts("planned", [{ id: "p1", plan: "daily-warm-up-habit", start: "2024-02-29", days: [] }])).toBe(true);
    expect(accepts("planned", [TIMED, { ...MIGRATED, id: "p2", time: "07:05" }])).toBe(true);
    expect(accepts("planned", [CHANGED, { ...MIGRATED, id: "p2", content: CONTENT }])).toBe(true);
    expect(accepts("planned", [ADJUSTED, { ...CHANGED, id: "p2", steps: { "5": 1 } }])).toBe(true);
    expect(accepts("myPlans", [])).toBe(true);
    expect(accepts("myPlans", [MY_PLAN, { id: "my-2", title: "Evening", content: CONTENT }])).toBe(true);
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
    expect(accepts("pitchCheck", "true")).toBe(false);
    expect(accepts("pitchCheck", 1)).toBe(false);
    expect(accepts("pitchCheck", null)).toBe(false);
    expect(accepts("pitchCheck", { wanted: true })).toBe(false);
    expect(accepts("accountNudge", "true")).toBe(false);
    expect(accepts("accountNudge", 1)).toBe(false);
    expect(accepts("accountNudge", null)).toBe(false);
    expect(accepts("accountNudge", { dismissed: true })).toBe(false);
    expect(accepts("planned", {})).toBe(false);
    expect(accepts("planned", CHOICE)).toBe(false);
    expect(accepts("planned", [CHOICE])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, id: "Range Builder" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, plan: "Range Builder" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, start: "2026-02-30" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, start: "2026-3-2" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, days: [1, 1] }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, days: [7] }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, days: "1,3" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, extra: 1 }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, time: "25:00" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, time: "7:30" }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, moves: { "0": "2026-03-20" } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, moves: { "4": "2026-02-30" } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, moves: { "4": "tomorrow" } }])).toBe(false);
    expect(accepts("planned", [MIGRATED, MIGRATED])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, content: { ...CONTENT, weeks: 0 } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, content: { ...CONTENT, session: [] } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, content: { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "400" } }] } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, content: { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", settings: { start: "C3" } }] } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, content: { ...CONTENT, rules: { advance: ["easy"], hold: ["easy"] } } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, content: null }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, steps: { "4": 0 } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, steps: { "0": 1 } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, edits: { "4": { items: [] } } }])).toBe(false);
    expect(accepts("planned", [{ ...MIGRATED, edits: { "4": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "400" } }] } } }])).toBe(false);
  });

  it("keep an instance of a plan the library does not have, as the page only does not show it", () => {
    expect(accepts("planned", PLANNED, { plans: ["agility-starter"] })).toBe(true);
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

  it("keeps an entry whose text no longer parses, and never overwrites a list it cannot read", async () => {
    const stale = { id: "old", text: "{title: Broken\n", title: "Old", savedAt: "2026-01-01T00:00:00.000Z" };
    const storage = memory({ [KEYS.myExercises]: JSON.stringify([stale]) });
    expect(loadMyExercises(storage)).toEqual([stale]);
    expect((await createBackup(new Date(), storage, new IDBFactory())).data["myExercises"]).toEqual([stale]);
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
  it("names the format, the version, the time and each stored value under its store's name", async () => {
    const { storage, idb } = await device();
    const backup = await createBackup(new Date("2026-05-06T07:08:09Z"), storage, idb);
    expect(backup.format).toBe(BACKUP_FORMAT);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup.exportedAt).toBe("2026-05-06T07:08:09.000Z");
    expect(Object.keys(backup.data).sort()).toEqual([...STORES.map((store) => store.name), "checkins"].sort());
    expect(backup.data["range"]).toEqual({ start: "A2", end: "E4" });
    expect(backup.data["mode"]).toBe("dark");
    expect(backup.data["checkins"]).toEqual([CHECKIN, { ...CHECKIN, at: "2026-03-02T10:20:30.000Z", rating: "easy" }]);
    expect(JSON.stringify(backup)).not.toContain("singing-practice.");
  });

  it("leaves out what is not stored or not usable", async () => {
    const backup = await createBackup(new Date(), memory({ [KEYS.mode]: "dark", [KEYS.noteLabels]: "numbers", [KEYS.range]: "{" }), new IDBFactory());
    expect(backup.data).toEqual({ mode: "dark" });
  });

  it("is made, with the rest, on a browser that has no IndexedDB", async () => {
    const backup = await createBackup(new Date(), memory({ [KEYS.mode]: "dark" }));
    expect(backup.data).toEqual({ mode: "dark" });
  });

  it("carries check-ins an older version left in localStorage, which it moves first", async () => {
    const [storage, idb] = [memory({ [KEYS.checkins]: JSON.stringify([CHECKIN]) }), new IDBFactory()];
    expect((await createBackup(new Date(), storage, idb)).data["checkins"]).toEqual([CHECKIN]);
    expect(storage.map.has(KEYS.checkins)).toBe(false);
  });

  describe("when IndexedDB cannot be read", () => {
    const refusing = {
      open: () => {
        throw new DOMException("denied", "SecurityError");
      },
    };

    it("carries the list an older version left in localStorage, which could not be moved", async () => {
      const storage = memory({ [KEYS.mode]: "dark", [KEYS.checkins]: JSON.stringify([CHECKIN]) });
      const backup = await createBackup(new Date(), storage, refusing);
      expect(backup.data).toEqual({ mode: "dark", checkins: [CHECKIN] });
      expect(storage.map.has(KEYS.checkins)).toBe(true);
    });

    it("is refused, not made without the history, when there is no list to carry", async () => {
      await expect(createBackup(new Date(), memory({ [KEYS.mode]: "dark" }), refusing)).rejects.toBeInstanceOf(Error);
      const garbage = memory({ [KEYS.checkins]: "{not json" });
      await expect(createBackup(new Date(), garbage, refusing)).rejects.toBeInstanceOf(Error);
      expect(garbage.map.get(KEYS.checkins)).toBe("{not json");
    });
  });

  it("restores to the same data on an empty device, through the file text", async () => {
    const source = await device();
    const file = JSON.stringify(await createBackup(new Date(), source.storage, source.idb), null, 2);
    const [target, idb] = [memory(), new IDBFactory()];
    expect((await restoreBackup(file, { languages: ["en", "it"], palettes: ["default"] }, target, idb)).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual(Object.fromEntries(source.storage.map));
    expect(await loadCheckins(target, idb)).toEqual(await loadCheckins(source.storage, source.idb));
    expect((await createBackup(new Date(0), target, idb)).data).toEqual((await createBackup(new Date(0), source.storage, source.idb)).data);
  });

  it("restores check-ins with and without a duration, so a file made before it was kept still restores", async () => {
    const timed = { ...CHECKIN, at: "2026-03-02T10:20:30.000Z", seconds: 312 };
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { checkins: [CHECKIN, timed] } });
    const [target, idb] = [memory(), new IDBFactory()];
    expect((await restoreBackup(file, {}, target, idb)).ok).toBe(true);
    expect(await loadCheckins(target, idb)).toEqual([CHECKIN, timed]);
    expect((await createBackup(new Date(0), target, idb)).data["checkins"]).toEqual([CHECKIN, timed]);
    const bad = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { checkins: [{ ...CHECKIN, seconds: -1 }] } });
    expect((await restoreBackup(bad, {}, memory(), new IDBFactory())).ok).toBe(false);
  });

  it("restores a file made before the check-ins moved, which holds the same list under the same name", async () => {
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark", checkins: [CHECKIN] } });
    const [target, idb] = [memory(), new IDBFactory()];
    expect((await restoreBackup(file, {}, target, idb)).ok).toBe(true);
    expect(await loadCheckins(target, idb)).toEqual([CHECKIN]);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark" });
  });

  it("restores more than 500 check-ins", async () => {
    const many = Array.from({ length: 800 }, (_, n) => ({ ...CHECKIN, at: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString() }));
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { checkins: many } });
    const [target, idb] = [memory(), new IDBFactory()];
    expect((await restoreBackup(file, {}, target, idb)).ok).toBe(true);
    expect(await loadCheckins(target, idb)).toEqual(many);
  });

  it("restores a backup made before routines existed, with no routines", async () => {
    const target = memory({ [KEYS.routines]: JSON.stringify([{ id: "r1", title: "Morning", items: [] }]) });
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark", favourites: ["warm-up/siren"] } });
    expect((await restoreBackup(file, {}, target, new IDBFactory())).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark", [KEYS.favourites]: JSON.stringify(["warm-up/siren"]) });
  });

  it("restores a backup made before plans existed, with no plan, and clears the instances and the single plan of older versions", async () => {
    const target = memory({ [KEYS.plan]: JSON.stringify(CHOICE), [KEYS.planned]: JSON.stringify(PLANNED) });
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark", routines: [] } });
    expect((await restoreBackup(file, { plans: ["range-builder"] }, target, new IDBFactory())).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark", [KEYS.routines]: "[]" });
  });

  it("restores a backup made before the pitch check existed, with the check off", async () => {
    const target = memory({ [KEYS.pitchCheck]: "true" });
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark", plan: CHOICE } });
    expect((await restoreBackup(file, { plans: ["range-builder"] }, target, new IDBFactory())).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark", [KEYS.planned]: JSON.stringify([MIGRATED]) });
    expect(loadCheckWanted(target)).toBe(false);
  });

  it("carries the pitch check choice and restores it", async () => {
    const source = await device();
    const backup = await createBackup(new Date(), source.storage, source.idb);
    expect(backup.data["pitchCheck"]).toBe(true);
    const target = memory();
    expect((await restoreBackup(JSON.stringify(backup), { plans: ["range-builder"] }, target, new IDBFactory())).ok).toBe(true);
    expect(loadCheckWanted(target)).toBe(true);
    source.storage.setItem(KEYS.pitchCheck, "false");
    expect((await createBackup(new Date(), source.storage, source.idb)).data["pitchCheck"]).toBe(false);
  });

  it("carries that the account banner is over and restores it, and a backup without it leaves the banner to show again", async () => {
    const source = await device();
    const backup = await createBackup(new Date(), source.storage, source.idb);
    expect(backup.data["accountNudge"]).toBe(true);
    const target = memory();
    expect((await restoreBackup(JSON.stringify(backup), { plans: ["range-builder"] }, target, new IDBFactory())).ok).toBe(true);
    expect(loadNudgeDismissed(target)).toBe(true);
    const older = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark" } });
    const kept = memory({ [KEYS.accountNudge]: "true" });
    expect((await restoreBackup(older, { plans: ["range-builder"] }, kept, new IDBFactory())).ok).toBe(true);
    expect(loadNudgeDismissed(kept)).toBe(false);
  });

  it("carries the planned instances and restores both of them, in order", async () => {
    const source = await device();
    const backup = await createBackup(new Date(), source.storage, source.idb);
    expect(backup.data["planned"]).toEqual(PLANNED);
    expect(backup.data).not.toHaveProperty("plan");
    const target = memory();
    const result = await restoreBackup(JSON.stringify(backup), { plans: ["range-builder"] }, target, new IDBFactory());
    expect(result.ok).toBe(true);
    expect(JSON.parse(target.map.get(KEYS.planned) as string)).toEqual(PLANNED);
    expect(target.map.has(KEYS.plan)).toBe(false);
  });

  it("carries the time of day and the moved sessions of an instance and restores them", async () => {
    const source = await device();
    source.storage.setItem(KEYS.planned, JSON.stringify([TIMED, PLANNED[1]]));
    const backup = await createBackup(new Date(), source.storage, source.idb);
    expect(backup.data["planned"]).toEqual([TIMED, PLANNED[1]]);
    const target = memory();
    const result = await restoreBackup(JSON.stringify(backup), { plans: ["range-builder"] }, target, new IDBFactory());
    expect(result.ok).toBe(true);
    expect(JSON.parse(target.map.get(KEYS.planned) as string)).toEqual([TIMED, PLANNED[1]]);
  });

  it("carries the level steps and the edited sessions of an instance and restores them", async () => {
    const source = await device();
    source.storage.setItem(KEYS.planned, JSON.stringify([ADJUSTED, PLANNED[1]]));
    const backup = await createBackup(new Date(), source.storage, source.idb);
    expect(backup.data["planned"]).toEqual([ADJUSTED, PLANNED[1]]);
    const target = memory();
    const result = await restoreBackup(JSON.stringify(backup), { plans: ["range-builder"] }, target, new IDBFactory());
    expect(result.ok).toBe(true);
    expect(JSON.parse(target.map.get(KEYS.planned) as string)).toEqual([ADJUSTED, PLANNED[1]]);
  });

  it("carries the plan an instance was changed to and restores it, whole", async () => {
    const source = await device();
    source.storage.setItem(KEYS.planned, JSON.stringify([CHANGED, PLANNED[1]]));
    const backup = await createBackup(new Date(), source.storage, source.idb);
    expect(backup.data["planned"]).toEqual([CHANGED, PLANNED[1]]);
    const target = memory();
    const result = await restoreBackup(JSON.stringify(backup), { plans: ["range-builder"] }, target, new IDBFactory());
    expect(result.ok).toBe(true);
    expect(JSON.parse(target.map.get(KEYS.planned) as string)).toEqual([CHANGED, PLANNED[1]]);
  });

  it("restores a backup made by the version with the single plan into one instance, with the plan's id so that its check-ins still count", async () => {
    const written = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: "2026-03-05T10:00:00.000Z",
      data: { language: "en", plan: CHOICE, checkins: [{ ...CHECKIN, played: "plan/range-builder" }] },
    });
    const target = memory({ [KEYS.planned]: JSON.stringify(PLANNED) });
    const idb = new IDBFactory();
    const result = await restoreBackup(written, { plans: ["range-builder"], languages: ["en", "it"] }, target, idb);
    expect(result).toMatchObject({ ok: true, data: { planned: [MIGRATED] } });
    expect(JSON.parse(target.map.get(KEYS.planned) as string)).toEqual([MIGRATED]);
    expect(target.map.has(KEYS.plan)).toBe(false);
    expect((await getAll<CheckinRecord>(OBJECT_STORES.checkins, idb)).map((record) => record.played)).toEqual(["plan/range-builder"]);
  });

  it("restores a backup of the instances over a device that still holds the single plan, which is then not moved into the list", async () => {
    const target = memory({ [KEYS.plan]: JSON.stringify({ ...CHOICE, plan: "agility-starter" }) });
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { planned: [PLANNED[1]] } });
    expect((await restoreBackup(file, {}, target, new IDBFactory())).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.planned]: JSON.stringify([PLANNED[1]]) });
  });

  it("makes a backup of a device that has not yet moved its single plan into the list, with the instance the plan becomes", async () => {
    const storage = memory({ [KEYS.plan]: JSON.stringify(CHOICE) });
    const backup = await createBackup(new Date(), storage, new IDBFactory());
    expect(backup.data).toEqual({ planned: [MIGRATED] });
    expect(storage.map.has(KEYS.plan)).toBe(false);
  });

  it("replaces what is stored: a store the file lacks is cleared, the check-ins too", async () => {
    const { storage: target, idb } = await device();
    target.setItem(KEYS.range, JSON.stringify({ start: "C3", end: "C4" }));
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark" } });
    expect((await restoreBackup(file, {}, target, idb)).ok).toBe(true);
    expect(Object.fromEntries(target.map)).toEqual({ [KEYS.mode]: "dark" });
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual([]);
  });

  it("replaces the check-ins stored with the file's", async () => {
    const { storage: target, idb } = await device();
    const mine = { ...CHECKIN, at: "2026-04-04T04:04:04.000Z", played: "range/major-arpeggio" };
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { checkins: [mine] } });
    expect((await restoreBackup(file, {}, target, idb)).ok).toBe(true);
    expect(await loadCheckins(target, idb)).toEqual([mine]);
  });

  it("clears the key older versions kept check-ins under, so they are not moved back on the next load", async () => {
    const [target, idb] = [memory({ [KEYS.checkins]: JSON.stringify([CHECKIN]) }), new IDBFactory()];
    const file = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: "2026-01-01T00:00:00Z", data: { mode: "dark" } });
    expect((await restoreBackup(file, {}, target, idb)).ok).toBe(true);
    expect(target.map.has(KEYS.checkins)).toBe(false);
    expect(await loadCheckins(target, idb)).toEqual([]);
  });
});

describe("a restore", () => {
  const file = (changes: Record<string, unknown> = {}, data: Record<string, unknown> = { mode: "dark" }) =>
    JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: "2026-01-01T00:00:00Z", data, ...changes });
  const before = { [KEYS.mode]: "light", [KEYS.noteLabels]: "letters" };

  const refused = async (text: string, error: string, name?: string, context = {}) => {
    const [storage, idb] = [memory(before), new IDBFactory()];
    await addCheckin(CHECKIN, storage, idb);
    const result = await restoreBackup(text, context, storage, idb);
    expect(result).toEqual(name === undefined ? { ok: false, error } : { ok: false, error, name });
    expect(Object.fromEntries(storage.map)).toEqual(before);
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual([CHECKIN]);
  };

  it("refuses text that is not JSON, and JSON that is not a backup, and changes nothing", async () => {
    await refused("{ nope", "malformed");
    await refused("", "malformed");
    await refused("[1, 2]", "malformed");
    await refused("null", "malformed");
    await refused(file({ format: "something-else" }), "format");
    await refused(JSON.stringify({ mode: "dark" }), "format");
    await refused(file({ version: "1" }), "malformed");
    await refused(file({ version: 0 }), "malformed");
    await refused(file({ data: [] }), "malformed");
    await refused(file({ data: undefined }), "malformed");
    await refused(file({ exportedAt: undefined }), "malformed");
  });

  it("refuses a file from a newer version, even when it holds nothing this version knows", async () => {
    await refused(file({ version: BACKUP_VERSION + 1 }), "newer");
    await refused(file({ version: BACKUP_VERSION + 1 }, { mode: "dark", shinyNewThing: 1 }), "newer");
  });

  it("refuses a file with a key no store has, naming it", async () => {
    await refused(file({}, { mode: "dark", collections: [] }), "unknown-key", "collections");
    await refused(file({}, { "singing-practice.mode": "dark" }), "unknown-key", "singing-practice.mode");
  });

  it("refuses a value its store refuses, naming the store, even when the rest is good", async () => {
    await refused(file({}, { mode: "dark", noteLabels: "numbers" }), "invalid", "noteLabels");
    await refused(file({}, { range: { start: "E4", end: "A2" } }), "invalid", "range");
    await refused(file({}, { myExercises: [{ id: "a", text: "{title: Broken\n", savedAt: "2026-01-01T00:00:00Z" }] }), "invalid", "myExercises");
    await refused(file({}, { palette: "Not A Palette!" }), "invalid", "palette", { palettes: ["default"] });
    await refused(file({}, { language: 3 }), "invalid", "language", { languages: ["en", "it"] });
    await refused(file({}, { mode: "dark", checkins: [{ ...CHECKIN, rating: "fine" }] }), "invalid", "checkins");
    await refused(file({}, { checkins: {} }), "invalid", "checkins");
  });

  it("drops a well formed language or palette this build does not ship and restores the rest", async () => {
    const storage = memory({ ...before, [KEYS.palette]: "default" });
    const data = { mode: "dark", palette: "neon", language: "de", noteLabels: "solfege" };
    const result = await restoreBackup(file({}, data), { palettes: ["default"], languages: ["en", "it"] }, storage, new IDBFactory());
    expect(result).toEqual({ ok: true, data: { mode: "dark", noteLabels: "solfege" } });
    expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark", [KEYS.noteLabels]: "solfege" });
  });

  it("drops the single plan of older versions for a plan the library no longer has, or a start that is not a day, and restores the rest", async () => {
    for (const choice of [{ ...CHOICE, plan: "gone-plan" }, { ...CHOICE, start: "2026-02-30" }]) {
      const storage = memory({ ...before, [KEYS.plan]: JSON.stringify(CHOICE) });
      const result = await restoreBackup(file({}, { mode: "dark", plan: choice }), { plans: ["range-builder"] }, storage, new IDBFactory());
      expect(result).toEqual({ ok: true, data: { mode: "dark" } });
      expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark" });
    }
  });

  it("drops a list of instances with a start that is not a day, and restores the rest", async () => {
    const storage = memory({ ...before, [KEYS.planned]: JSON.stringify(PLANNED) });
    const result = await restoreBackup(file({}, { mode: "dark", planned: [{ ...MIGRATED, start: "2026-02-30" }] }), { plans: ["range-builder"] }, storage, new IDBFactory());
    expect(result).toEqual({ ok: true, data: { mode: "dark" } });
    expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark" });
  });

  it("drops a list with a moved day that is not a day, and restores the rest", async () => {
    const storage = memory({ ...before, [KEYS.planned]: JSON.stringify(PLANNED) });
    const result = await restoreBackup(file({}, { mode: "dark", planned: [{ ...MIGRATED, moves: { "4": "2026-02-30" } }] }), { plans: ["range-builder"] }, storage, new IDBFactory());
    expect(result).toEqual({ ok: true, data: { mode: "dark" } });
    expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark" });
  });

  it("drops a pitch check value that is not a boolean and restores the rest, as the file is still good", async () => {
    for (const value of ["yes", 1, null, { wanted: true }, []]) {
      const storage = memory({ ...before, [KEYS.pitchCheck]: "true" });
      const result = await restoreBackup(file({}, { mode: "dark", pitchCheck: value }), {}, storage, new IDBFactory());
      expect(result).toEqual({ ok: true, data: { mode: "dark" } });
      expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark" });
    }
  });

  it("refuses a plan choice that is malformed, in the single plan of older versions and in the instances", async () => {
    await refused(file({}, { mode: "dark", plan: { ...CHOICE, days: [9] } }), "invalid", "plan", { plans: ["range-builder"] });
    await refused(file({}, { plan: "range-builder" }), "invalid", "plan");
    await refused(file({}, { mode: "dark", myPlans: [{ ...MY_PLAN, title: " " }] }), "invalid", "myPlans");
    await refused(file({}, { myPlans: [{ ...MY_PLAN, content: { ...CONTENT, weeks: 0 } }] }), "invalid", "myPlans");
    await refused(file({}, { myPlans: [MY_PLAN, MY_PLAN] }), "invalid", "myPlans");
    await refused(file({}, { myPlans: [{ ...MY_PLAN, id: "range-builder" }] }), "invalid", "myPlans");
    await refused(file({}, { myPlans: MY_PLAN }), "invalid", "myPlans");
    // Thirty items of sixteen settings: valid content, and a record over the 32 KiB one plan may take.
    const item = { kind: "exercise", id: `${"a".repeat(38)}/${"b".repeat(38)}`, settings: Object.fromEntries(Array.from({ length: 16 }, (_, at) => [`s${at}-${"k".repeat(24)}`.slice(0, 24), "v".repeat(32)])) };
    await refused(file({}, { myPlans: [{ ...MY_PLAN, content: { ...CONTENT, session: Array.from({ length: 30 }, () => item) } }] }), "invalid", "myPlans");
    await refused(file({}, { mode: "dark", planned: [{ ...MIGRATED, days: [9] }] }), "invalid", "planned");
    await refused(file({}, { planned: CHOICE }), "invalid", "planned");
    await refused(file({}, { planned: [MIGRATED, MIGRATED] }), "invalid", "planned");
    await refused(file({}, { planned: [{ ...MIGRATED, time: "25:00" }] }), "invalid", "planned");
    await refused(file({}, { mode: "dark", planned: [{ ...MIGRATED, moves: { "0": "2026-03-20" } }] }), "invalid", "planned");
    await refused(file({}, { planned: [{ ...MIGRATED, moves: ["2026-03-20"] }] }), "invalid", "planned");
  });

  it("refuses a backup whose instance has content that is not valid, as it refuses any other value its store does not take", async () => {
    const bad = [
      { ...CONTENT, weeks: 0 },
      { ...CONTENT, sessionsPerWeek: 9 },
      { ...CONTENT, session: [] },
      { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "fast" } }] },
      { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", settings: { voice: "bass" } }] },
      { ...CONTENT, session: [{ kind: "exercise", id: "warm-up/siren", progress: {} }] },
      { ...CONTENT, rules: { advance: ["easy"], hold: ["easy"] } },
      { ...CONTENT, rules: { advance: [], hold: [] } },
      { ...CONTENT, title: "Mine" },
      "range-builder",
    ];
    for (const content of bad) {
      const storage = memory({ ...before, [KEYS.planned]: JSON.stringify(PLANNED) });
      const result = await restoreBackup(file({}, { mode: "dark", planned: [{ ...MIGRATED, content }] }), { plans: ["range-builder"] }, storage, new IDBFactory());
      expect(result, JSON.stringify(content)).toEqual({ ok: false, error: "invalid", name: "planned" });
      expect(JSON.parse(storage.map.get(KEYS.planned) as string)).toEqual(PLANNED);
    }
  });

  it("refuses a backup whose instance has level steps or edits that are not valid, as it refuses any other value its store does not take", async () => {
    const bad = [
      { steps: { "4": 0 } },
      { steps: { "4": 1.5 } },
      { steps: { "4": 100 } },
      { steps: { five: 1 } },
      { steps: [1] },
      { edits: { "4": { items: [] } } },
      { edits: { "4": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { start: "C3" } }] } } },
      { edits: { "4": { items: [{ kind: "pause", seconds: 0 }] } } },
      { edits: { "4": { items: [{ kind: "pause", seconds: 20 }], later: false } } },
      { edits: { "4": { items: [{ kind: "pause", seconds: 20 }], from: 4 } } },
      { edits: { "4": [{ kind: "pause", seconds: 20 }] } },
    ];
    for (const change of bad) {
      const storage = memory({ ...before, [KEYS.planned]: JSON.stringify(PLANNED) });
      const result = await restoreBackup(file({}, { mode: "dark", planned: [{ ...MIGRATED, ...change }] }), { plans: ["range-builder"] }, storage, new IDBFactory());
      expect(result, JSON.stringify(change)).toEqual({ ok: false, error: "invalid", name: "planned" });
      expect(JSON.parse(storage.map.get(KEYS.planned) as string)).toEqual(PLANNED);
    }
  });

  it("puts back what was stored when the browser refuses a write part way, in localStorage and in IndexedDB", async () => {
    const [storage, idb] = [memory(before, KEYS.range), new IDBFactory()];
    storage.map.set(KEYS.checkins, JSON.stringify([CHECKIN]));
    await replaceAll(OBJECT_STORES.checkins, [{ ...CHECKIN, played: "range/major-arpeggio" }], idb);
    const result = await applyBackup({ mode: "dark", noteLabels: "solfege", range: { start: "A2", end: "E4" }, checkins: [CHECKIN, CHECKIN] }, storage, idb);
    expect(result).toEqual({ ok: false, error: "storage" });
    expect(Object.fromEntries(storage.map)).toEqual({ ...before, [KEYS.checkins]: JSON.stringify([CHECKIN]) });
    expect(await getAll(OBJECT_STORES.checkins, idb)).toEqual([{ ...CHECKIN, played: "range/major-arpeggio" }]);
  });

  it("puts the instances and the single plan of older versions back when the restore of the instances fails", async () => {
    const stored = { [KEYS.planned]: JSON.stringify(PLANNED), [KEYS.plan]: JSON.stringify({ ...CHOICE, plan: "agility-starter" }) };
    const storage = memory({ ...before, ...stored }, KEYS.planned);
    const result = await applyBackup({ mode: "dark", planned: [PLANNED[1]] }, storage, new IDBFactory());
    expect(result).toEqual({ ok: false, error: "storage" });
    expect(Object.fromEntries(storage.map)).toEqual({ ...before, ...stored });
  });

  it("changes nothing when IndexedDB will not take the check-ins", async () => {
    const storage = memory(before);
    const refusing = {
      open: () => {
        throw new DOMException("denied", "SecurityError");
      },
    };
    expect(await applyBackup({ mode: "dark", checkins: [CHECKIN] }, storage, refusing)).toEqual({ ok: false, error: "storage" });
    expect(Object.fromEntries(storage.map)).toEqual(before);
  });

  it("still restores a file with no check-ins on a browser that has no IndexedDB", async () => {
    const storage = memory(before);
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(true);
    expect(Object.fromEntries(storage.map)).toEqual({ [KEYS.mode]: "dark" });
  });

  it("can be checked without writing", () => {
    expect(checkBackup(file(), {}).ok).toBe(true);
  });
});

describe("the sign-in session", () => {
  const SESSION = JSON.stringify({ idToken: "id-secret", accessToken: "access-secret", refreshToken: "refresh-secret", expiresAt: 1 });
  const kept = () => memory({ [SESSION_KEY]: SESSION, [PENDING_KEY]: "pending-secret" });

  it("is not one of the keys, and no store reads or writes it", () => {
    expect(Object.values(KEYS)).not.toContain(SESSION_KEY);
    expect(Object.values(KEYS)).not.toContain(PENDING_KEY);
    expect(STORES.map((store) => store.key)).not.toContain(SESSION_KEY);
    expect(SESSION_KEY).not.toMatch(/^singing-practice\.[A-Za-z]+$/);
  });

  it("is not in a backup, whatever else the device holds", async () => {
    const { storage, idb } = await device();
    storage.setItem(SESSION_KEY, SESSION);
    storage.setItem(PENDING_KEY, "pending-secret");
    const text = JSON.stringify(await createBackup(new Date(), storage, idb));
    for (const secret of ["id-secret", "access-secret", "refresh-secret", "pending-secret", SESSION_KEY, PENDING_KEY]) expect(text).not.toContain(secret);
    expect(Object.keys(JSON.parse(text).data).sort()).toEqual([...STORES.map((store) => store.name), "checkins"].sort());
  });

  it("is not signed in by a restore, nor signed out by one", async () => {
    const storage = kept();
    storage.setItem(KEYS.mode, "light");
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(true);
    expect(storage.map.get(SESSION_KEY)).toBe(SESSION);
    expect(storage.map.get(PENDING_KEY)).toBe("pending-secret");
    expect(storage.map.get(KEYS.mode)).toBe("dark");

    const empty = kept();
    expect((await applyBackup({}, empty)).ok).toBe(true);
    expect(empty.map.get(SESSION_KEY)).toBe(SESSION);

    const signedOut = memory({ [KEYS.mode]: "light" });
    expect((await applyBackup({ mode: "dark" }, signedOut)).ok).toBe(true);
    expect(signedOut.map.has(SESSION_KEY)).toBe(false);
  });

  it("is refused as a name in a backup file, under its key or under any name", () => {
    for (const name of [SESSION_KEY, PENDING_KEY, "session", "auth", "tokens"]) {
      const result = checkBackup(JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: "2026-01-01T00:00:00Z", data: { [name]: SESSION } }));
      expect(result, name).toMatchObject({ ok: false, error: "unknown-key" });
    }
  });

  it("is not touched by a restore that fails to store a value", async () => {
    const storage = memory({ [SESSION_KEY]: SESSION }, KEYS.mode);
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(false);
    expect(storage.map.get(SESSION_KEY)).toBe(SESSION);
  });
});

describe("the sync record", () => {
  const RECORD = JSON.stringify({ version: 1, sub: "account-secret", cursor: 7, items: { "favourites/range_major-arpeggio": [1, "digest"] }, refused: {} });
  const kept = () => memory({ [RECORD_KEY]: RECORD });

  it("is a device-only key: not one of the keys, and no store reads or writes it", () => {
    expect(Object.values(KEYS)).not.toContain(RECORD_KEY);
    expect(STORES.map((store) => store.key)).not.toContain(RECORD_KEY);
    expect(RECORD_KEY).toMatch(/^singing-practice-device\./);
    expect(RECORD_KEY).not.toMatch(/^singing-practice\.[A-Za-z]+$/);
  });

  it("is not in a backup, whatever else the device holds", async () => {
    const { storage, idb } = await device();
    storage.setItem(RECORD_KEY, RECORD);
    const text = JSON.stringify(await createBackup(new Date(), storage, idb));
    for (const secret of ["account-secret", RECORD_KEY, "digest"]) expect(text).not.toContain(secret);
  });

  it("is neither written nor cleared by a restore, which the sync then finds as changes of the stores", async () => {
    const storage = kept();
    storage.setItem(KEYS.favourites, JSON.stringify(["range/major-arpeggio"]));
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(true);
    expect(storage.map.get(RECORD_KEY)).toBe(RECORD);
    expect(storage.map.has(KEYS.favourites)).toBe(false);
    const empty = kept();
    expect((await applyBackup({}, empty)).ok).toBe(true);
    expect(empty.map.get(RECORD_KEY)).toBe(RECORD);
  });

  it("is refused as a name in a backup file", () => {
    for (const name of [RECORD_KEY, "sync", "syncRecord"]) {
      const result = checkBackup(JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: "2026-01-01T00:00:00Z", data: { [name]: RECORD } }));
      expect(result, name).toMatchObject({ ok: false, error: "unknown-key" });
    }
  });

  it("is not touched by a restore that fails to store a value", async () => {
    const storage = memory({ [RECORD_KEY]: RECORD }, KEYS.mode);
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(false);
    expect(storage.map.get(RECORD_KEY)).toBe(RECORD);
  });
});

describe("the ids reported in the gallery", () => {
  const REPORTED = JSON.stringify(["entry-secret-1", "entry-secret-2"]);
  const kept = () => memory({ [REPORTED_KEY]: REPORTED });

  it("is a device-only key: not one of the keys, and no store reads or writes it", () => {
    expect(Object.values(KEYS)).not.toContain(REPORTED_KEY);
    expect(STORES.map((store) => store.key)).not.toContain(REPORTED_KEY);
    expect(REPORTED_KEY).toMatch(/^singing-practice-device\./);
    expect(REPORTED_KEY).not.toMatch(/^singing-practice\.[A-Za-z]+$/);
  });

  it("is not in a backup, whatever else the device holds", async () => {
    const { storage, idb } = await device();
    storage.setItem(REPORTED_KEY, REPORTED);
    const text = JSON.stringify(await createBackup(new Date(), storage, idb));
    for (const secret of ["entry-secret-1", "entry-secret-2", REPORTED_KEY]) expect(text).not.toContain(secret);
    expect(Object.keys(JSON.parse(text).data).sort()).toEqual([...STORES.map((store) => store.name), "checkins"].sort());
  });

  it("is neither written nor cleared by a restore", async () => {
    const storage = kept();
    storage.setItem(KEYS.favourites, JSON.stringify(["range/major-arpeggio"]));
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(true);
    expect(storage.map.get(REPORTED_KEY)).toBe(REPORTED);
    expect(storage.map.has(KEYS.favourites)).toBe(false);
    const empty = kept();
    expect((await applyBackup({}, empty)).ok).toBe(true);
    expect(empty.map.get(REPORTED_KEY)).toBe(REPORTED);
  });

  it("is refused as a name in a backup file", () => {
    for (const name of [REPORTED_KEY, "reported", "gallery"]) {
      const result = checkBackup(JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: "2026-01-01T00:00:00Z", data: { [name]: REPORTED } }));
      expect(result, name).toMatchObject({ ok: false, error: "unknown-key" });
    }
  });

  it("is not touched by a restore that fails to store a value", async () => {
    const storage = memory({ [REPORTED_KEY]: REPORTED }, KEYS.mode);
    expect((await applyBackup({ mode: "dark" }, storage)).ok).toBe(false);
    expect(storage.map.get(REPORTED_KEY)).toBe(REPORTED);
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
