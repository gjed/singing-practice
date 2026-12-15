import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PENDING_KEY, SESSION_KEY } from "../assets/js/auth";
import type { Locks } from "../assets/js/auth";
import { CHANGED, announceChange } from "../assets/js/changed";
import { addCheckin, loadCheckins } from "../assets/js/checkin";
import type { CheckinRecord } from "../assets/js/checkin";
import { toggleFavourite } from "../assets/js/favourites";
import { savePlanned } from "../assets/js/plan-choice";
import { MAX_MY_PLAN_BYTES, loadMyPlans, recordOf } from "../assets/js/my-plans";
import type { MyPlan } from "../assets/js/my-plans";
import { RANGE_CHANGED } from "../assets/js/range";
import { createRoutine, updateRoutines } from "../assets/js/routines";
import type { Planned } from "../assets/js/schedule";
import { STORES, KEYS, loadMyExercises } from "../assets/js/storage";
import { applyBackup, createBackup, saveMyExercise } from "../assets/js/storage";
import {
  BATCH,
  DELETING_KEY,
  ITEM_RESERVE,
  RANGE_EVENT,
  RECORD_KEY,
  SYNC_LOCK,
  WATCHED_KEYS,
  canonical,
  checkinId,
  createSync,
  decodeItemId,
  digest,
  encodeItemId,
  clearDeleting,
  markDeleting,
  readApiBase,
  subOf,
} from "../assets/js/sync";
import type { Sync, SyncEnv } from "../assets/js/sync";
import { FakeApi, conflict, fault, network, throttled, tokenFor, unavailable } from "./fake-api";

const BASE = "https://api.test";
const T0 = Date.parse("2026-12-09T10:00:00.000Z");

const SIREN = "{title: Siren}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 5 3 | 1:2 r:2\n";
const FIFTHS = "{title: Fifths}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 5 1 | 5:2 r:2\n";

const RANGE = { start: "A2", end: "E4" };
/** The single plan of versions before the planned instances, which a device that has not updated still syncs as `plan/_`. */
const CHOICE = { plan: "range-builder", start: "2026-03-02", days: [1, 3, 5, 0] };
/** Two overlapping instances of one plan: the migrated one, with the plan's id, and one planned since. */
const PLANNED: Planned[] = [
  { id: "range-builder", plan: "range-builder", start: "2026-03-02", days: [1, 3, 5, 0] },
  { id: "p1k2j3h4g5f", plan: "range-builder", start: "2026-03-09", days: [2, 6] },
];

const exercise = (id: string, text = SIREN, title = "Siren") => ({ id, text, title, savedAt: "2026-03-01T10:00:00.000Z" });
const routine = (id: string, title = "Morning") => ({ id, title, items: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }] });
const session = (at: string, played = "warm-up/siren"): CheckinRecord => ({
  at,
  played,
  rating: "comfortable",
  items: [{ id: "warm-up/siren", tempo: 100, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "G4" }],
});

function memory(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  const gets: string[] = [];
  return {
    map,
    gets,
    getItem: (key: string) => (gets.push(key), map.get(key) ?? null),
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

/** A Web Locks stand-in: one holder per name at a time, the others queue in order. */
function fakeLocks(): Locks {
  const queues = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      const turn = (queues.get(name) ?? Promise.resolve()).then(callback);
      queues.set(
        name,
        turn.catch(() => undefined),
      );
      return turn;
    },
  };
}

const clock = { t: T0 };

interface Timer {
  callback: () => void;
  ms: number;
  cancelled: boolean;
}

interface Browser {
  storage: ReturnType<typeof memory>;
  idb: IDBFactory;
  locks: Locks | undefined;
}

interface Device extends Browser {
  sync: Sync;
  state: { sub: string; signedIn: boolean; online: boolean };
  /** How many times the sync ended the session on this device. */
  signOuts: { count: number };
  sleeps: number[];
  timers: Timer[];
  announced: string[];
  watchers: (() => void)[];
}

interface Options {
  sub?: string;
  baseUrl?: string | undefined;
  configured?: boolean;
  signedIn?: boolean;
  browser?: Browser;
  locks?: boolean;
  tag?: string;
  order?: string[];
  fetch?: SyncEnv["fetch"];
}

/** A device: a browser with its storage and IndexedDB, and one tab of the site in it that syncs through `api`. */
function device(api: FakeApi, options: Options = {}): Device {
  const browser: Browser = options.browser ?? { storage: memory(), idb: new IDBFactory(), locks: options.locks === false ? undefined : fakeLocks() };
  const state = { sub: options.sub ?? "alice", signedIn: options.signedIn ?? true, online: true };
  const sleeps: number[] = [];
  const timers: Timer[] = [];
  const announced: string[] = [];
  const watchers: (() => void)[] = [];
  const signOuts = { count: 0 };
  const sync = createSync({
    baseUrl: "baseUrl" in options ? options.baseUrl : BASE,
    isConfigured: () => options.configured ?? true,
    signedIn: () => state.signedIn,
    getAccessToken: async () => (state.signedIn ? tokenFor(state.sub) : undefined),
    signOut: () => {
      signOuts.count += 1;
      state.signedIn = false;
    },
    storage: browser.storage,
    idb: browser.idb,
    fetch:
      options.fetch ??
      ((input, init) => {
        options.order?.push(options.tag ?? "");
        return api.fetch(input, init);
      }),
    now: () => clock.t,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock.t += ms;
    },
    timer: (callback, ms) => {
      const timer = { callback, ms, cancelled: false };
      timers.push(timer);
      return () => void (timer.cancelled = true);
    },
    locks: browser.locks,
    online: () => state.online,
    watch: (notify) => void watchers.push(notify),
    announce: (keys) => void announced.push(...keys),
  });
  return { ...browser, sync, state, signOuts, sleeps, timers, announced, watchers };
}

const write = (d: Pick<Browser, "storage">, key: string, value: unknown): void => d.storage.setItem(key, JSON.stringify(value));
const read = (d: Pick<Browser, "storage">, key: string): unknown => {
  const raw = d.storage.map.get(key);
  return raw === undefined ? undefined : JSON.parse(raw);
};
const favourites = (d: Browser): unknown => read(d, KEYS.favourites);
const kindsOf = (api: FakeApi, sub = "alice"): string[] => [...new Set(api.all(sub).map((item) => item.kind))].sort();
const later = (ms = 1000): number => (clock.t += ms);

/** What the page does after a change: tells the sync, which looks after a pause, unlike the Sync now button. Resolves when that run has ended. */
async function touch(d: Device): Promise<void> {
  const done = new Promise<void>((resolve) => {
    const stop = d.sync.onStatus((status) => {
      if (status.state === "syncing") return;
      stop();
      resolve();
    });
  });
  d.sync.notify();
  d.timers.filter((timer) => !timer.cancelled && timer.ms === 2000).at(-1)?.callback();
  await done;
}

const ids = (count: number, prefix = "cat"): string[] => Array.from({ length: count }, (_, index) => `${prefix}/exercise-${index}`);

describe("item ids", () => {
  it("write an exercise id into the API's alphabet and back", () => {
    for (const id of ["range/major-arpeggio", "warm-up/siren", "a/b", "x1/y2-z3", "category-with-hyphens/slug-with-many-hyphens-1"]) {
      const encoded = encodeItemId(id);
      expect(encoded, id).toBeDefined();
      expect(encoded).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(decodeItemId(encoded as string)).toBe(id);
    }
  });

  it("round trip for every shape of exercise id, in a table of generated ones", () => {
    const words = ["a", "z9", "siren", "5ths", "warm-up", "range-builder", "x-1-2"];
    const seen = new Set<string>();
    for (const category of words) {
      for (const slug of words) {
        const id = `${category}/${slug}`;
        const encoded = encodeItemId(id) as string;
        expect(decodeItemId(encoded)).toBe(id);
        expect(encoded).not.toContain("/");
        expect(encoded.length).toBeLessThanOrEqual(64);
        seen.add(encoded);
      }
    }
    // No two exercises share an item.
    expect(seen.size).toBe(words.length * words.length);
  });

  it("have none for what is not an exercise id, or is too long for the API", () => {
    for (const id of ["", "siren", "a/b/c", "A/b", "a/B", "a_b/c", "a//b", "/a", "a/", "a b/c", "é/é", `${"a".repeat(40)}/${"b".repeat(30)}`]) expect(encodeItemId(id), id).toBeUndefined();
    expect(encodeItemId(`${"a".repeat(31)}/${"b".repeat(32)}`)).toHaveLength(64);
    expect(encodeItemId(`${"a".repeat(32)}/${"b".repeat(32)}`)).toBeUndefined();
  });

  it("are decoded only when they are one an exercise makes", () => {
    for (const id of ["nounderscore", "a_b_c", "A_b", "_", "a-_b", "a__b"]) expect(decodeItemId(id), id).toBeUndefined();
  });

  it("name a check-in from the time it ended and what was played", () => {
    const base = session("2026-03-01T10:20:30.000Z");
    const id = checkinId(base);
    expect(id).toMatch(/^[0-9a-z]{22}$/);
    expect(checkinId({ ...base })).toBe(id);
    expect(checkinId({ ...base, rating: "easy", seconds: 4 } as CheckinRecord)).toBe(id);
    expect(checkinId({ ...base, at: "2026-03-01T10:20:30.001Z" })).not.toBe(id);
    expect(checkinId({ ...base, played: "warm-up/other" })).not.toBe(id);
    const all = new Set<string>();
    for (let minute = 0; minute < 2000; minute++) all.add(checkinId(session(new Date(T0 + minute * 60_000).toISOString(), minute % 2 ? "daily-warm-up" : "mine/r1")));
    expect(all.size).toBe(2000);
  });

  it("do not depend on the order of an object's keys when a value is compared", () => {
    expect(canonical({ b: 1, a: { d: 1, c: [{ y: 1, x: 2 }] } })).toBe(canonical({ a: { c: [{ x: 2, y: 1 }], d: 1 }, b: 1 }));
    expect(digest({ a: 1, b: 2 })).toBe(digest({ b: 2, a: 1 }));
    expect(digest({ a: 1 })).not.toBe(digest({ a: 2 }));
    expect(digest("x")).toMatch(/^[0-9a-z]{11}$/);
  });
});

describe("the account of a token", () => {
  it("is its sub, read without checking", () => {
    expect(subOf(tokenFor("abc-123"))).toBe("abc-123");
    expect(subOf("nonsense")).toBeUndefined();
    expect(subOf("a.b.c")).toBeUndefined();
  });
});

describe("the API's address", () => {
  const doc = (config: unknown) => ({ getElementById: () => ({ textContent: JSON.stringify(config) }) as HTMLElement });
  it("is read from the page configuration, https only", () => {
    expect(readApiBase(doc({ apiBaseUrl: "https://abc.execute-api.eu-central-1.amazonaws.com/" }))).toBe("https://abc.execute-api.eu-central-1.amazonaws.com");
    expect(readApiBase(doc({ apiBaseUrl: "https://example.test/v1//" }))).toBe("https://example.test/v1");
    expect(readApiBase(doc({ apiBaseUrl: "http://localhost:8787" }))).toBe("http://localhost:8787");
    expect(readApiBase(doc({ apiBaseUrl: "http://example.test" }))).toBeUndefined();
    expect(readApiBase(doc({ apiBaseUrl: "" }))).toBeUndefined();
    expect(readApiBase(doc({ loginBaseUrl: "https://x.test" }))).toBeUndefined();
    expect(readApiBase(doc({ apiBaseUrl: 3 }))).toBeUndefined();
    expect(readApiBase({ getElementById: () => null })).toBeUndefined();
  });

  it("is the same event the range page fires", () => {
    expect(RANGE_EVENT).toBe(RANGE_CHANGED);
  });
});

describe("a sync that is off", () => {
  const stuff = (d: Device) => {
    write(d, KEYS.favourites, ["warm-up/siren"]);
    d.storage.gets.length = 0;
  };

  it.each([
    ["built without the API's address", { baseUrl: undefined }],
    ["built with an empty address", { baseUrl: "" }],
    ["built without the sign-in values", { configured: false }],
  ])("reads nothing and calls nothing when %s", async (_name, options) => {
    const api = new FakeApi();
    const d = device(api, options);
    stuff(d);
    d.sync.start();
    d.sync.notify();
    expect(d.sync.isEnabled()).toBe(false);
    expect((await d.sync.syncNow()).state).toBe("off");
    await d.sync.resolveAccount("merge");
    expect(api.calls).toHaveLength(0);
    expect(d.storage.gets).toEqual([]);
    expect(d.watchers).toHaveLength(0);
    expect(d.timers).toHaveLength(0);
    expect(d.storage.map.has(RECORD_KEY)).toBe(false);
  });

  it("reads and calls nothing when nobody is signed in", async () => {
    const api = new FakeApi();
    const d = device(api, { signedIn: false });
    stuff(d);
    expect((await d.sync.syncNow()).state).toBe("signedOut");
    expect(api.calls).toHaveLength(0);
    expect(d.storage.gets).toEqual([]);
    expect(d.storage.map.has(RECORD_KEY)).toBe(false);
  });

  it("treats a session that has no token now as offline, and tries again", async () => {
    const api = new FakeApi();
    const d = device(api);
    write(d, KEYS.favourites, ["warm-up/siren"]);
    d.state.sub = "alice";
    const unusable = createSync({
      baseUrl: BASE,
      isConfigured: () => true,
      signedIn: () => true,
      getAccessToken: async () => undefined,
      signOut: () => undefined,
      storage: d.storage,
      idb: d.idb,
      fetch: api.fetch,
      now: () => clock.t,
      sleep: async () => undefined,
      timer: (callback, ms) => (d.timers.push({ callback, ms, cancelled: false }), () => undefined),
      locks: undefined,
      online: () => true,
      watch: () => undefined,
      announce: () => undefined,
    });
    expect((await unusable.syncNow()).state).toBe("offline");
    expect(api.calls).toHaveLength(0);
    expect(d.timers.at(-1)?.ms).toBe(60_000);
  });

  it("makes no call while the device is offline", async () => {
    const api = new FakeApi();
    const d = device(api);
    d.state.online = false;
    write(d, KEYS.favourites, ["warm-up/siren"]);
    expect((await d.sync.syncNow()).state).toBe("offline");
    expect(api.calls).toHaveLength(0);
  });
});

describe("the first sign-in of a device", () => {
  it("sends what the device has in batches of at most 25, then pulls from the start and keeps the cursor", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ids(60));
    write(a, KEYS.routines, [routine("r1"), routine("r2", "Evening")]);
    write(a, KEYS.myExercises, [exercise("x1")]);
    write(a, KEYS.range, RANGE);
    write(a, KEYS.planned, PLANNED);
    await addCheckin(session("2026-03-01T10:00:00.000Z"), a.storage, a.idb);
    await addCheckin(session("2026-03-02T10:00:00.000Z", "mine/r1"), a.storage, a.idb);
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    const posts = api.calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => call.keys.length)).toEqual([25, 25, 18]);
    expect(Math.max(...posts.map((call) => call.keys.length))).toBeLessThanOrEqual(BATCH);
    const pulls = api.calls.filter((call) => call.method === "GET");
    expect(pulls[0]?.path).toBe("/items?since=0&limit=100");
    expect(api.all("alice")).toHaveLength(60 + 2 + 1 + 1 + 2 + 2);
    expect(kindsOf(api)).toEqual(["checkins", "favourites", "myExercises", "planned", "range", "routines"]);
    const record = read(a, RECORD_KEY) as { cursor: number; sub: string };
    expect(record.sub).toBe("alice");
    expect(record.cursor).toBeGreaterThan(0);
  });

  it("sends the small stores before the check-ins, and each favourite, routine and exercise as an item of its own", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r1")]);
    write(a, KEYS.myExercises, [exercise("x1"), exercise("x2", FIFTHS, "Fifths")]);
    write(a, KEYS.range, RANGE);
    write(a, KEYS.planned, PLANNED);
    await addCheckin(session("2026-03-01T10:00:00.000Z"), a.storage, a.idb);
    await a.sync.syncNow();
    const keys = api.calls.find((call) => call.method === "POST")?.keys ?? [];
    expect(keys.at(-1)?.startsWith("checkins/")).toBe(true);
    expect(keys).toEqual(expect.arrayContaining(["favourites/warm-up_siren", "favourites/range_major-arpeggio", "routines/r1", "myExercises/x1", "myExercises/x2", "range/_", "planned/range-builder", "planned/p1k2j3h4g5f"]));
    expect(api.item("alice", "favourites", "warm-up_siren")?.value).toBe("warm-up/siren");
    expect(api.item("alice", "myExercises", "x2")?.value).toEqual(exercise("x2", FIFTHS, "Fifths"));
    expect(api.item("alice", "range", "_")?.value).toEqual(RANGE);
  });

  it("keeps the language, mode, palette, note names and microphone check, and every device-only key, on the device", async () => {
    const api = new FakeApi();
    const secret = "refresh-secret-value";
    const a = device(api);
    a.storage.setItem(KEYS.language, "en");
    a.storage.setItem(KEYS.mode, "dark");
    a.storage.setItem(KEYS.palette, "default");
    a.storage.setItem(KEYS.noteLabels, "letters");
    a.storage.setItem(KEYS.pitchCheck, "true");
    a.storage.setItem(SESSION_KEY, JSON.stringify({ idToken: secret, accessToken: secret, refreshToken: secret, expiresAt: 1 }));
    a.storage.setItem(PENDING_KEY, secret);
    a.storage.setItem("singing-practice-device.latency", "42");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    expect(kindsOf(api)).toEqual(["favourites"]);
    expect(JSON.stringify(api.all("alice"))).not.toContain(secret);
    expect(WATCHED_KEYS).not.toContain(KEYS.mode);
    expect([...WATCHED_KEYS].sort()).toEqual([KEYS.favourites, KEYS.myExercises, KEYS.myPlans, KEYS.planned, KEYS.range, KEYS.routines].sort());
    expect(WATCHED_KEYS).not.toContain(KEYS.plan);
    expect(a.storage.gets).not.toContain(SESSION_KEY);
    expect(a.storage.gets).not.toContain("singing-practice-device.latency");
  });

  it("is not repeated: a second run with nothing changed sends nothing", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ids(30));
    await a.sync.syncNow();
    const before = api.calls.length;
    await a.sync.syncNow();
    expect(api.calls.slice(before).every((call) => call.method === "GET")).toBe(true);
    expect(api.calls.slice(before)[0]?.path).toMatch(/^\/items\?since=\d+&limit=100$/);
    expect(api.calls.slice(before)[0]?.path).not.toBe("/items?since=0&limit=100");
  });
});

describe("two devices of one account", () => {
  async function pair() {
    const api = new FakeApi();
    const a = device(api);
    const b = device(api);
    return { api, a, b };
  }

  it("end with the same favourites, routines, saved exercises, range, planned instances and check-ins", async () => {
    const { a, b } = await pair();
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r1"), routine("r2", "Evening")]);
    write(a, KEYS.myExercises, [exercise("x1"), exercise("x2", FIFTHS, "Fifths")]);
    write(a, KEYS.range, RANGE);
    write(a, KEYS.planned, PLANNED);
    await addCheckin(session("2026-03-02T10:00:00.000Z", "mine/r1"), a.storage, a.idb);
    await addCheckin(session("2026-03-01T10:00:00.000Z"), a.storage, a.idb);
    await a.sync.syncNow();
    later();
    expect((await b.sync.syncNow()).state).toBe("synced");
    expect(favourites(b)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    expect(read(b, KEYS.routines)).toEqual([routine("r1"), routine("r2", "Evening")]);
    expect(loadMyExercises(b.storage)).toEqual([exercise("x1"), exercise("x2", FIFTHS, "Fifths")]);
    expect(read(b, KEYS.range)).toEqual(RANGE);
    expect(read(b, KEYS.planned)).toEqual(PLANNED);
    expect((await loadCheckins(b.storage, b.idb)).map((record) => record.at)).toEqual(["2026-03-01T10:00:00.000Z", "2026-03-02T10:00:00.000Z"]);
    // What the pulled values are is what the stores accept, and the pages that show them are told.
    for (const store of STORES.filter((one) => ["favourites", "routines", "myExercises", "range", "planned"].includes(one.name))) {
      expect(store.check(read(b, store.key), {}), store.name).toBe(true);
    }
    expect([...new Set(b.announced)].sort()).toEqual([KEYS.favourites, KEYS.myExercises, KEYS.planned, KEYS.range, KEYS.routines].sort());
  });

  it("do not send back what they just received", async () => {
    const { api, a, b } = await pair();
    write(a, KEYS.favourites, ["warm-up/siren"]);
    write(a, KEYS.routines, [routine("r1")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    const before = api.calls.length;
    later();
    await b.sync.syncNow();
    expect(api.calls.slice(before).filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("that each added a favourite before they met both end with both", async () => {
    const { a, b } = await pair();
    write(a, KEYS.favourites, ["warm-up/siren"]);
    write(b, KEYS.favourites, ["range/major-arpeggio"]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect([...(favourites(a) as string[])].sort()).toEqual(["range/major-arpeggio", "warm-up/siren"]);
    expect([...(favourites(b) as string[])].sort()).toEqual(["range/major-arpeggio", "warm-up/siren"]);
    // Each keeps its own order, and what arrives is added at the end.
    expect(favourites(b)).toEqual(["range/major-arpeggio", "warm-up/siren"]);
  });

  it("that each saved an exercise or made a routine before they met both end with both", async () => {
    const { a, b } = await pair();
    write(a, KEYS.myExercises, [exercise("xa")]);
    write(b, KEYS.myExercises, [exercise("xb", FIFTHS, "Fifths")]);
    write(a, KEYS.routines, [routine("ra")]);
    write(b, KEYS.routines, [routine("rb", "Evening")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    for (const d of [a, b]) {
      expect(loadMyExercises(d.storage).map((one) => one.id).sort()).toEqual(["xa", "xb"]);
      expect((read(d, KEYS.routines) as { id: string }[]).map((one) => one.id).sort()).toEqual(["ra", "rb"]);
    }
  });

  it("that each made check-ins keep all of them, once, oldest first", async () => {
    const { a, b } = await pair();
    await addCheckin(session("2026-03-03T10:00:00.000Z"), a.storage, a.idb);
    await addCheckin(session("2026-03-01T10:00:00.000Z"), b.storage, b.idb);
    await addCheckin(session("2026-03-03T10:00:00.000Z"), b.storage, b.idb);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    for (const d of [a, b]) expect((await loadCheckins(d.storage, d.idb)).map((record) => record.at)).toEqual(["2026-03-01T10:00:00.000Z", "2026-03-03T10:00:00.000Z"]);
  });

  it("learn of a delete from a tombstone, and of an item coming back", async () => {
    const { api, a, b } = await pair();
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r1"), routine("r2")]);
    write(a, KEYS.myExercises, [exercise("x1")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    write(a, KEYS.favourites, ["range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r2")]);
    write(a, KEYS.myExercises, []);
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "warm-up_siren")).toMatchObject({ deleted: true });
    expect(api.item("alice", "favourites", "warm-up_siren")?.value).toBeUndefined();
    later();
    await b.sync.syncNow();
    expect(favourites(b)).toEqual(["range/major-arpeggio"]);
    expect(read(b, KEYS.routines)).toEqual([routine("r2")]);
    expect(loadMyExercises(b.storage)).toEqual([]);
    later();
    write(b, KEYS.favourites, ["range/major-arpeggio", "warm-up/siren"]);
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect(favourites(a)).toEqual(["range/major-arpeggio", "warm-up/siren"]);
  });

  it("learn that the range was cleared and that an instance was stopped", async () => {
    const { a, b } = await pair();
    write(a, KEYS.range, RANGE);
    write(a, KEYS.planned, PLANNED);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.range)).toEqual(RANGE);
    expect(read(b, KEYS.planned)).toEqual(PLANNED);
    later();
    a.storage.removeItem(KEYS.range);
    write(a, KEYS.planned, [PLANNED[1]]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    expect(b.storage.map.has(KEYS.range)).toBe(false);
    expect(read(b, KEYS.planned)).toEqual([PLANNED[1]]);
  });

  it("never delete a check-in from the account when one is gone from a device, and ignore a tombstone for one", async () => {
    const { api, a, b } = await pair();
    await addCheckin(session("2026-03-01T10:00:00.000Z"), a.storage, a.idb);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    const applied = await applyBackup({}, a.storage, a.idb);
    expect(applied.ok).toBe(true);
    await a.sync.syncNow();
    expect(api.all("alice").every((item) => !item.deleted)).toBe(true);
    api.seed("alice", "checkins", checkinId(session("2026-03-01T10:00:00.000Z")), later(10_000));
    later();
    await b.sync.syncNow();
    expect(await loadCheckins(b.storage, b.idb)).toHaveLength(1);
  });
});

describe("a device's first sync and the values that are the whole of a store", () => {
  const OLD = { start: "C3", end: "C4" };
  const accountWith = (api: FakeApi, sub = "alice") => {
    api.seed(sub, "range", "_", later(), RANGE);
    api.seed(sub, "favourites", "range_major-arpeggio", later(), "range/major-arpeggio");
  };
  const phone = (api: FakeApi, options: Options = {}) => {
    const d = device(api, options);
    write(d, KEYS.range, OLD);
    write(d, KEYS.favourites, ["warm-up/siren"]);
    return d;
  };

  it("takes the account's range over the one the device has, and leaves the account's as it was", async () => {
    const api = new FakeApi();
    accountWith(api);
    const before = [api.item("alice", "range", "_")];
    const b = phone(api);
    later();
    expect((await b.sync.syncNow()).state).toBe("synced");
    expect(read(b, KEYS.range)).toEqual(RANGE);
    expect([api.item("alice", "range", "_")]).toEqual(before);
    expect(api.calls.some((call) => call.keys.some((key) => key === "range/_"))).toBe(false);
    // The lists still merge: each has the other's favourite, and the phone's went up.
    expect([...(favourites(b) as string[])].sort()).toEqual(["range/major-arpeggio", "warm-up/siren"]);
    expect(api.item("alice", "favourites", "warm-up_siren")?.value).toBe("warm-up/siren");
    // The laptop, which had them, does not get the phone's.
    const laptop = device(api);
    await laptop.sync.syncNow();
    expect(read(laptop, KEYS.range)).toEqual(RANGE);
  });

  it("sends its own when the account holds none, or only a deleted one", async () => {
    const api = new FakeApi();
    api.seed("alice", "favourites", "range_major-arpeggio", later(), "range/major-arpeggio");
    api.seed("alice", "range", "_", later());
    const b = phone(api);
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.range)).toEqual(OLD);
    expect(api.item("alice", "range", "_")).toMatchObject({ deleted: false, value: OLD });
  });

  it("is only for a first sync: later, a range set here is sent like any change", async () => {
    const api = new FakeApi();
    accountWith(api);
    const b = device(api);
    await b.sync.syncNow();
    later();
    write(b, KEYS.range, OLD);
    await b.sync.syncNow();
    expect(api.item("alice", "range", "_")?.value).toEqual(OLD);
  });

  it("keeps the device's values when the account cannot be read, and decides at the next run", async () => {
    const api = new FakeApi();
    accountWith(api);
    const b = phone(api);
    for (let index = 0; index < 10; index++) api.script.push(() => network);
    expect((await b.sync.syncNow()).state).toBe("offline");
    expect(read(b, KEYS.range)).toEqual(OLD);
    expect(api.calls.filter((call) => call.method !== "GET")).toEqual([]);
    api.script.length = 0;
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.range)).toEqual(RANGE);
    expect(api.item("alice", "range", "_")?.value).toEqual(RANGE);
  });

  it("is also the meaning of adding a device's data to a different account", async () => {
    const api = new FakeApi();
    const a = phone(api);
    await a.sync.syncNow();
    accountWith(api, "bob");
    a.state.sub = "bob";
    await a.sync.syncNow();
    later();
    expect((await a.sync.resolveAccount("merge")).state).toBe("synced");
    expect(read(a, KEYS.range)).toEqual(RANGE);
    expect(api.item("bob", "range", "_")?.value).toEqual(RANGE);
    expect(favourites(a)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    expect(api.item("bob", "favourites", "warm-up_siren")).toBeDefined();
  });
});

describe("last change wins", () => {
  it("takes the later of two edits of one routine, on both devices", async () => {
    const api = new FakeApi();
    const a = device(api);
    const b = device(api);
    write(a, KEYS.routines, [routine("r1", "Morning")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    write(a, KEYS.routines, [routine("r1", "Morning, A's edit")]);
    later(5000);
    write(b, KEYS.routines, [routine("r1", "Morning, B's edit")]);
    // B's edit is noticed later, so it is the last change; A's run comes first, as the check would.
    await a.sync.syncNow();
    later(5000);
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    for (const d of [a, b]) expect(read(d, KEYS.routines)).toEqual([routine("r1", "Morning, B's edit")]);
  });

  it.each([
    ["as old as", 0],
    ["older than", -5000],
  ])("lets a pulled change that is %s the local one lose", async (_name, delta) => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.range, RANGE);
    await a.sync.syncNow();
    const rival = api.account("alice").items.get("range/_");
    const stamped = rival?.updatedAt as number;
    expect(stamped).toBeGreaterThan(0);
    // The account now holds another value that its cursor puts after ours but whose time is not later: what a device with a slow clock leaves.
    const account = api.account("alice");
    account.seq += 1;
    account.items.set("range/_", { ...(rival as object), updatedAt: stamped + delta, value: { start: "C3", end: "C4" }, cursor: account.seq } as never);
    later();
    await a.sync.syncNow();
    expect(read(a, KEYS.range)).toEqual(RANGE);
    // A later one wins.
    account.seq += 1;
    account.items.set("range/_", { ...(rival as object), updatedAt: stamped + 1, value: { start: "C3", end: "C4" }, cursor: account.seq } as never);
    later();
    await a.sync.syncNow();
    expect(read(a, KEYS.range)).toEqual({ start: "C3", end: "C4" });
  });

  it("adopts what the account holds when it answers that a change was not applied", async () => {
    const api = new FakeApi();
    const a = device(api);
    // Not the device's first sync, so the range is sent like any change.
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    later();
    write(a, KEYS.range, RANGE);
    // The same millisecond on another device that got there first: the API keeps its change and ours is not applied.
    api.seed("alice", "range", "_", clock.t, { start: "C3", end: "C4" });
    await a.sync.syncNow();
    expect(read(a, KEYS.range)).toEqual({ start: "C3", end: "C4" });
    expect(api.item("alice", "range", "_")?.value).toEqual({ start: "C3", end: "C4" });
  });

  it("applies a delete made after what this device last saw, and keeps what it added meanwhile", async () => {
    const api = new FakeApi();
    const a = device(api);
    const b = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    write(a, KEYS.favourites, []);
    await a.sync.syncNow();
    later(5000);
    write(b, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    // B has not seen the delete: it still holds the favourite, and adds another.
    await b.sync.syncNow();
    expect(favourites(b)).toEqual(["range/major-arpeggio"]);
  });
});

describe("what comes from the account is checked", () => {
  it("is skipped and counted when it is not a value its store can hold, and never thrown into the page", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    const t = later();
    api.seed("alice", "favourites", "not-the-id", t, "range/major-arpeggio");
    api.seed("alice", "favourites", "bad_id", t, "Not An Id");
    api.seed("alice", "favourites", "a_b", t, 5);
    api.seed("alice", "routines", "r9", t, { id: "r9", title: "", items: [] });
    api.seed("alice", "routines", "r8", t, { id: "other", title: "x", items: [] });
    api.seed("alice", "myExercises", "x9", t, { id: "x9", text: 3 });
    api.seed("alice", "range", "_", t, { start: "G9", end: "C0" });
    api.seed("alice", "planned", "p1", t, "nonsense");
    api.seed("alice", "checkins", "abcdefghijklmnopqrstuv", t, { at: "yesterday" });
    api.seed("alice", "checkins", checkinId(session("2026-03-01T10:00:00.000Z")), t, session("2026-04-01T10:00:00.000Z"));
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.skipped).toBe(10);
    expect(favourites(a)).toEqual(["warm-up/siren"]);
    expect(a.storage.map.has(KEYS.routines)).toBe(false);
    expect(a.storage.map.has(KEYS.range)).toBe(false);
    expect(a.storage.map.has(KEYS.planned)).toBe(false);
    expect(await loadCheckins(a.storage, a.idb)).toEqual([]);
  });

  it("is left alone when it is of a kind that stays on the device", async () => {
    const api = new FakeApi();
    const a = device(api);
    a.storage.setItem(KEYS.mode, "light");
    api.seed("alice", "mode", "_", later(), "dark");
    api.seed("alice", "language", "_", later(), "it");
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(a.storage.map.get(KEYS.mode)).toBe("light");
    expect(a.storage.map.has(KEYS.language)).toBe(false);
  });

  it("does not make a list pass the bounds of its store: the one that would is skipped", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    for (let index = 0; index < 52; index++) api.seed("alice", "routines", `r${index}`, t, routine(`r${index}`, `Routine ${index}`));
    const status = await a.sync.syncNow();
    expect((read(a, KEYS.routines) as unknown[]).length).toBe(50);
    expect(status.skipped).toBe(2);
  });

  it("is not written over a store that cannot be read, and is asked for again", async () => {
    const api = new FakeApi();
    const a = device(api);
    a.storage.setItem(KEYS.favourites, "{not json");
    api.seed("alice", "favourites", "warm-up_siren", later(), "warm-up/siren");
    api.seed("alice", "range", "_", later(), RANGE);
    await a.sync.syncNow();
    expect(a.storage.map.get(KEYS.favourites)).toBe("{not json");
    expect(read(a, KEYS.range)).toEqual(RANGE);
    // The cursor did not move past the change that could not be written, so a later run (after the text is repaired) gets it.
    write(a, KEYS.favourites, []);
    later();
    await a.sync.syncNow();
    expect(favourites(a)).toEqual(["warm-up/siren"]);
  });

  it("does not take away what a visitor added while a run was going", async () => {
    const api = new FakeApi();
    const a = device(api);
    api.seed("alice", "favourites", "range_major-arpeggio", later(), "range/major-arpeggio");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    // The page's own write lands after the run has looked at the stores and before it applies what it pulled.
    api.script.push(() => undefined, (call) => (call.method === "GET" ? (write(a, KEYS.favourites, ["warm-up/siren", "cat/added-meanwhile"]), undefined) : undefined));
    await a.sync.syncNow();
    expect(favourites(a)).toEqual(["warm-up/siren", "cat/added-meanwhile", "range/major-arpeggio"]);
    later();
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "cat_added-meanwhile")?.value).toBe("cat/added-meanwhile");
  });
});

describe("what the account would not take", () => {
  it("keeps a value over 96 KiB on the device, says so, and never asks for it", async () => {
    const api = new FakeApi();
    const a = device(api);
    // 40000 three-byte characters: under MAX_TEXT as characters, over the API's 96 KiB as JSON.
    write(a, KEYS.myExercises, [exercise("big", `{title: Big}\n# ${"€".repeat(40_000)}\n`), exercise("x1")]);
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.kept).toEqual({ tooLarge: 1, refused: 0, full: 0 });
    expect(api.item("alice", "myExercises", "big")).toBeUndefined();
    expect(api.item("alice", "myExercises", "x1")).toBeDefined();
    const before = api.calls.length;
    await a.sync.syncNow();
    expect(api.calls.slice(before).some((call) => call.keys.includes("myExercises/big"))).toBe(false);
    expect((await a.sync.syncNow()).kept.tooLarge).toBe(1);
  });

  it("reports an exercise the API cannot parse by its code, sends the others, and does not ask again", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.myExercises, [exercise("good"), exercise("bad", "this is {not a valid exercise", "Bad"), exercise("alsogood", FIFTHS, "Fifths")]);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.kept).toEqual({ tooLarge: 0, refused: 1, full: 0 });
    expect(api.item("alice", "myExercises", "good")).toBeDefined();
    expect(api.item("alice", "myExercises", "alsogood")).toBeDefined();
    expect(api.item("alice", "myExercises", "bad")).toBeUndefined();
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
    const before = api.calls.length;
    later();
    await touch(a);
    expect(a.sync.getStatus().kept.refused).toBe(1);
    expect(api.calls.slice(before).filter((call) => call.method !== "GET")).toEqual([]);
    // An edit makes it worth trying again; so does Sync now.
    write(a, KEYS.myExercises, [exercise("good"), exercise("bad", SIREN, "Bad"), exercise("alsogood", FIFTHS, "Fifths")]);
    later();
    const fixed = await a.sync.syncNow();
    expect(fixed.kept.refused).toBe(0);
    expect(api.item("alice", "myExercises", "bad")).toBeDefined();
  });

  it("reports what a clock that is days ahead makes the API refuse, and tries again only on Sync now", async () => {
    const api = new FakeApi();
    const a = device(api);
    api.clock = () => clock.t - 3 * 24 * 60 * 60 * 1000;
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    const status = await a.sync.syncNow();
    expect(status.kept.refused).toBe(2);
    // A run that nobody asked for is the page noticing a change: it does not send what was refused again.
    const before = api.calls.length;
    await touch(a);
    expect(api.calls.slice(before).filter((call) => call.method !== "GET")).toEqual([]);
    expect(a.sync.getStatus().kept.refused).toBe(2);
    api.clock = () => clock.t;
    later();
    expect((await a.sync.syncNow()).kept.refused).toBe(0);
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
  });

  it("sends as many items as an account that is nearly full has room for, then keeps the rest on the device without looping", async () => {
    const api = new FakeApi();
    api.limit = 30;
    const a = device(api);
    write(a, KEYS.favourites, ids(40));
    write(a, KEYS.routines, [routine("r1")]);
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(api.all("alice")).toHaveLength(30);
    expect(status.kept.full).toBe(41 - 30);
    expect(favourites(a)).toHaveLength(40);
    expect(read(a, RECORD_KEY)).toMatchObject({ full: true });
    // Nothing new is sent while it is full; what the account already has is still kept up to date.
    const before = api.calls.length;
    later();
    write(a, KEYS.favourites, ids(40).filter((id) => id !== "cat/exercise-3"));
    await touch(a);
    const again = a.sync.getStatus();
    expect(again.state).toBe("synced");
    const sent = api.calls.slice(before).filter((call) => call.method !== "GET");
    expect(sent.map((call) => call.keys).flat()).toEqual(["favourites/cat_exercise-3"]);
    expect(api.item("alice", "favourites", "cat_exercise-3")?.deleted).toBe(true);
    expect(again.kept.full).toBe(41 - 30);
    // Sync now tries again what did not fit, once, and ends the same way.
    const retried = await a.sync.syncNow();
    expect(retried.state).toBe("synced");
    expect(retried.kept.full).toBe(41 - 30);
    expect(api.calls.length - before).toBeLessThan(120);
  });

  it("keeps room for the small stores: check-ins stop short of the account's limit, newest first", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    // The account already holds almost everything check-ins may take: three more would reach the reserve.
    for (let index = 0; index < 5000 - ITEM_RESERVE - 3; index++) api.seed("alice", "favourites", `f${index}`, t);
    await a.sync.syncNow();
    for (const day of ["01", "02", "03", "04"]) await addCheckin(session(`2026-03-${day}T10:00:00.000Z`), a.storage, a.idb);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    later();
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
    const sent = api.all("alice").filter((item) => item.kind === "checkins");
    expect(sent).toHaveLength(3);
    expect(sent.some((item) => item.id === checkinId(session("2026-03-01T10:00:00.000Z")))).toBe(false);
    expect(status.kept.full).toBe(1);
  }, 30_000);

  it("does not retry a 400, a 413 or a 422 within a run", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    api.script.push(() => new Response(JSON.stringify({ error: { code: "bad_request", message: "no" } }), { status: 400 }));
    const status = await a.sync.syncNow();
    expect(status.kept.refused).toBe(1);
    expect(a.sleeps).toEqual([]);
    expect(api.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });
});

describe("a request that fails for a reason that passes", () => {
  const withFavourite = () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    return { api, a };
  };

  it("is tried again after a 429, with a wait", async () => {
    const { api, a } = withFavourite();
    api.script.push(() => throttled());
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(a.sleeps).toEqual([1000]);
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
  });

  it("waits as long as a 503 says, to a cap", async () => {
    const { api, a } = withFavourite();
    api.script.push(() => unavailable("2"), () => unavailable("600"));
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(a.sleeps).toEqual([2000, 60_000]);
  });

  it("waits longer each time without a Retry-After, to a cap", async () => {
    const { api, a } = withFavourite();
    api.script.push(() => throttled(), () => throttled(), () => throttled(), () => throttled());
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(a.sleeps).toEqual([1000, 2000, 4000, 8000]);
  });

  it("is tried again after a network failure, then gives up for now and says it is offline", async () => {
    const { api, a } = withFavourite();
    api.script.push(() => network, () => network, () => network);
    expect((await a.sync.syncNow()).state).toBe("synced");
    expect(a.sleeps).toEqual([1000, 2000, 4000]);
    const down = withFavourite();
    for (let index = 0; index < 10; index++) down.api.script.push(() => network);
    const status = await down.a.sync.syncNow();
    expect(status).toMatchObject({ state: "offline", code: "unreachable" });
    expect(down.a.sleeps).toEqual([1000, 2000, 4000, 8000]);
    expect(down.api.calls).toHaveLength(5);
    // It is tried again later, and then nothing was lost: what was not sent is sent.
    expect(down.a.timers.at(-1)?.ms).toBe(60_000);
    down.api.script.length = 0;
    down.a.timers.at(-1)?.callback();
    await down.a.sync.syncNow();
    expect(down.api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
    expect(down.a.sync.getStatus().state).toBe("synced");
  });

  it("is tried again after a 409 conflict", async () => {
    const { api, a } = withFavourite();
    api.script.push(() => conflict());
    expect((await a.sync.syncNow()).state).toBe("synced");
    expect(a.sleeps).toEqual([1000]);
  });

  it("ends the run as busy when it never stops being throttled, keeps what was not sent, and waits longer to try again", async () => {
    const { api, a } = withFavourite();
    for (let index = 0; index < 20; index++) api.script.push(() => throttled());
    const status = await a.sync.syncNow();
    expect(status).toMatchObject({ state: "busy", code: "too_many_requests" });
    expect(a.timers.at(-1)?.ms).toBe(60_000);
    for (let index = 0; index < 20; index++) api.script.push(() => throttled());
    await a.sync.syncNow();
    expect(a.timers.at(-1)?.ms).toBe(120_000);
    api.script.length = 0;
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
  });

  it("asks the token source again after a 401, and stops with an error when it is still refused", async () => {
    const { api, a } = withFavourite();
    api.script.push(() => new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }));
    expect((await a.sync.syncNow()).state).toBe("synced");
    const refused = withFavourite();
    refused.api.script.push(
      () => new Response("{}", { status: 401 }),
      () => new Response("{}", { status: 401 }),
    );
    expect((await refused.a.sync.syncNow()).state).toBe("error");
  });

  it("paces a long first sync below the heavy route's rate", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ids(80));
    await a.sync.syncNow();
    expect(a.sleeps.filter((ms) => ms === 1000)).toHaveLength(3);
  });
});

describe("a different account on the same device", () => {
  async function aliceSynced() {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r1")]);
    await addCheckin(session("2026-03-01T10:00:00.000Z"), a.storage, a.idb);
    await a.sync.syncNow();
    return { api, a };
  }

  it("is not silently merged into: the device's data stays, nothing is sent or pulled, and the visitor is asked", async () => {
    const { api, a } = await aliceSynced();
    api.seed("bob", "favourites", "cat_bobs", later(), "cat/bobs");
    const before = api.calls.length;
    a.state.sub = "bob";
    const status = await a.sync.syncNow();
    expect(status.state).toBe("choose");
    expect(api.calls.length).toBe(before);
    expect(favourites(a)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    expect(api.all("bob").map((item) => item.id)).toEqual(["cat_bobs"]);
    // It stays asked, run after run, and the record is the new account's.
    await a.sync.syncNow();
    expect(a.sync.getStatus().state).toBe("choose");
    expect(api.calls.length).toBe(before);
    expect(read(a, RECORD_KEY)).toMatchObject({ sub: "bob", ask: true, cursor: 0, items: {} });
  });

  it("is merged into when the visitor says so: the device's data goes to the account, and the account's comes here", async () => {
    const { api, a } = await aliceSynced();
    api.seed("bob", "favourites", "cat_bobs", later(), "cat/bobs");
    a.state.sub = "bob";
    await a.sync.syncNow();
    const status = await a.sync.resolveAccount("merge");
    expect(status.state).toBe("synced");
    expect([...(favourites(a) as string[])].sort()).toEqual(["cat/bobs", "range/major-arpeggio", "warm-up/siren"]);
    expect(api.all("bob").filter((item) => !item.deleted)).toHaveLength(1 + 2 + 1 + 1);
    expect(api.all("alice").length).toBeGreaterThan(0);
    expect(read(a, RECORD_KEY)).not.toHaveProperty("ask");
  });

  it("replaces what is here with the account's when the visitor says so, check-ins included", async () => {
    const { api, a } = await aliceSynced();
    const t = later();
    api.seed("bob", "favourites", "cat_bobs", t, "cat/bobs");
    api.seed("bob", "range", "_", t, RANGE);
    api.seed("bob", "checkins", checkinId(session("2026-05-01T10:00:00.000Z")), t, session("2026-05-01T10:00:00.000Z"));
    api.seed("bob", "routines", "gone", t);
    a.state.sub = "bob";
    await a.sync.syncNow();
    const status = await a.sync.resolveAccount("replace");
    expect(status.state).toBe("synced");
    expect(favourites(a)).toEqual(["cat/bobs"]);
    expect(read(a, KEYS.range)).toEqual(RANGE);
    expect(a.storage.map.has(KEYS.routines)).toBe(false);
    expect((await loadCheckins(a.storage, a.idb)).map((record) => record.at)).toEqual(["2026-05-01T10:00:00.000Z"]);
    expect(api.all("bob").filter((item) => !item.deleted)).toHaveLength(3);
    // Nothing of this device's went to the account, and the next run sends nothing.
    expect(api.calls.filter((call) => call.sub === "bob" && call.method !== "GET")).toEqual([]);
    later();
    await a.sync.syncNow();
    expect(api.calls.filter((call) => call.sub === "bob" && call.method !== "GET")).toEqual([]);
  });

  it("leaves the device as it was when the account cannot be read for the replace, and does it later", async () => {
    const { api, a } = await aliceSynced();
    api.seed("bob", "favourites", "cat_bobs", later(), "cat/bobs");
    a.state.sub = "bob";
    await a.sync.syncNow();
    for (let index = 0; index < 10; index++) api.script.push(() => network);
    const status = await a.sync.resolveAccount("replace");
    expect(status.state).toBe("offline");
    expect(favourites(a)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    api.script.length = 0;
    await a.sync.syncNow();
    expect(favourites(a)).toEqual(["cat/bobs"]);
  });

  it("does not ask a device that has nothing to merge", async () => {
    const api = new FakeApi();
    api.seed("bob", "favourites", "cat_bobs", later(), "cat/bobs");
    const a = device(api, { sub: "alice" });
    // Nothing on the device and nothing in the account: a record of alice's, and no data.
    await a.sync.syncNow();
    a.state.sub = "bob";
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(favourites(a)).toEqual(["cat/bobs"]);
  });

  it("is not needed when the same account signs in again: nothing is uploaded a second time", async () => {
    const { api, a } = await aliceSynced();
    a.state.signedIn = false;
    expect((await a.sync.syncNow()).state).toBe("signedOut");
    expect(read(a, KEYS.favourites)).toEqual(["warm-up/siren", "range/major-arpeggio"]);
    expect(a.storage.map.has(RECORD_KEY)).toBe(true);
    const before = api.calls.length;
    a.state.signedIn = true;
    later();
    await a.sync.syncNow();
    expect(api.calls.slice(before).filter((call) => call.method !== "GET")).toEqual([]);
    // What changed while signed out is sent.
    a.state.signedIn = false;
    write(a, KEYS.favourites, ["warm-up/siren"]);
    a.state.signedIn = true;
    later();
    await a.sync.syncNow();
    expect(api.calls.slice(before).filter((call) => call.method !== "GET").map((call) => call.keys)).toEqual([["favourites/range_major-arpeggio"]]);
  });
});

describe("the sync record", () => {
  it("is a device-only key: not a store, not in the backup, and a restore neither writes nor clears it", async () => {
    expect(RECORD_KEY.startsWith("singing-practice-device.")).toBe(true);
    expect(Object.values(KEYS)).not.toContain(RECORD_KEY);
    expect(STORES.map((store) => store.key)).not.toContain(RECORD_KEY);
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    const record = a.storage.map.get(RECORD_KEY);
    expect(record).toBeDefined();
    const backup = JSON.stringify(await createBackup(new Date(), a.storage, a.idb));
    expect(backup).not.toContain(RECORD_KEY);
    expect(backup).not.toContain("warm-up_siren");
    expect((await applyBackup({ mode: "dark" }, a.storage, a.idb)).ok).toBe(true);
    expect(a.storage.map.get(RECORD_KEY)).toBe(record);
  });

  it("makes a restore a set of local changes: what the file lacks is deleted from the account, what it adds is sent", async () => {
    const api = new FakeApi();
    const a = device(api);
    const b = device(api);
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r1")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    const restored = await applyBackup({ favourites: ["range/major-arpeggio", "cat/from-the-file"], myExercises: [exercise("x1")] }, a.storage, a.idb);
    expect(restored.ok).toBe(true);
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "warm-up_siren")?.deleted).toBe(true);
    expect(api.item("alice", "routines", "r1")?.deleted).toBe(true);
    expect(api.item("alice", "favourites", "cat_from-the-file")?.value).toBe("cat/from-the-file");
    expect(api.item("alice", "myExercises", "x1")).toBeDefined();
    later();
    await b.sync.syncNow();
    expect(favourites(b)).toEqual(["range/major-arpeggio", "cat/from-the-file"]);
    expect(read(b, KEYS.routines)).toEqual([]);
  });

  it("makes an unreadable store a thing to leave alone: nothing in it is a delete", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    write(a, KEYS.routines, [routine("r1")]);
    await a.sync.syncNow();
    a.storage.setItem(KEYS.favourites, "{broken");
    later();
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "warm-up_siren")?.deleted).toBe(false);
    expect(a.storage.map.get(KEYS.favourites)).toBe("{broken");
  });

  it("is kept before anything is sent: a device that cannot keep it ends the run with an error and sends nothing", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    write(a, KEYS.range, RANGE);
    const set = a.storage.setItem;
    a.storage.setItem = (key: string, value: string) => {
      if (key === RECORD_KEY) throw new Error("quota");
      set(key, value);
    };
    for (let run = 0; run < 3; run++) {
      const status = await a.sync.syncNow();
      expect(status).toMatchObject({ state: "error", code: "storage" });
    }
    expect(api.calls.filter((call) => call.method !== "GET")).toEqual([]);
    // Once it can be kept, the device is sent as it was.
    a.storage.setItem = set;
    later();
    expect((await a.sync.syncNow()).state).toBe("synced");
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
  });

  it("is forgotten by forget(), and the data stays", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    a.sync.forget();
    expect(a.storage.map.has(RECORD_KEY)).toBe(false);
    expect(favourites(a)).toEqual(["warm-up/siren"]);
    expect(a.sync.getStatus()).toMatchObject({ state: "idle", kept: { tooLarge: 0, refused: 0, full: 0 }, skipped: 0 });
    // The device is new to the account again, so it is sent once more; the account keeps one item.
    later();
    await a.sync.syncNow();
    expect(api.all("alice")).toHaveLength(1);
  });
});

describe("two tabs", () => {
  it("never run at the same time: one waits for the other's lock", async () => {
    const api = new FakeApi();
    const order: string[] = [];
    const first = device(api, { tag: "a", order });
    const second = device(api, { tag: "b", order, browser: first });
    write(first, KEYS.favourites, ids(30));
    await Promise.all([first.sync.syncNow(), second.sync.syncNow()]);
    expect(order.length).toBeGreaterThanOrEqual(4);
    expect(order.join("")).toMatch(/^(a+b+|b+a+)$/);
    expect(api.all("alice")).toHaveLength(30);
  });

  it("still finish, and leave one copy of everything, without Web Locks", async () => {
    const api = new FakeApi();
    const first = device(api, { locks: false });
    const second = device(api, { browser: first });
    write(first, KEYS.favourites, ids(10));
    await Promise.all([first.sync.syncNow(), second.sync.syncNow()]);
    expect(api.all("alice")).toHaveLength(10);
    expect(favourites(first)).toHaveLength(10);
  });

  it("run once in a tab however many times they are asked in a row", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    const runs = [a.sync.syncNow(), a.sync.syncNow(), a.sync.syncNow()];
    await Promise.all(runs);
    // One run and the one more it was asked for while it went: two pulls at most.
    expect(api.calls.filter((call) => call.method === "GET").length).toBeLessThanOrEqual(2);
    expect(api.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("see the check of the lock go through the one name", async () => {
    const api = new FakeApi();
    const names: string[] = [];
    const base = fakeLocks();
    const a = device(api, { browser: { storage: memory(), idb: new IDBFactory(), locks: { request: (name, callback) => (names.push(name), base.request(name, callback)) } } });
    await a.sync.syncNow();
    expect(names).toEqual([SYNC_LOCK]);
    expect(SYNC_LOCK.startsWith("singing-practice-device.")).toBe(true);
  });
});

describe("when a run happens", () => {
  it("starts once: the first run follows the load, and the page's reasons to look again are registered", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    a.sync.start();
    a.sync.start();
    expect(a.watchers).toHaveLength(1);
    expect(a.timers.map((timer) => timer.ms)).toEqual([800]);
    expect(api.calls).toHaveLength(0);
    a.timers[0]?.callback();
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
  });

  it("looks once, after a pause, however many changes come in a row", async () => {
    const api = new FakeApi();
    const a = device(api);
    a.sync.start();
    const [notify] = a.watchers as [() => void];
    notify();
    notify();
    notify();
    const pending = a.timers.filter((timer) => !timer.cancelled && timer.ms === 2000);
    expect(pending).toHaveLength(1);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    pending[0]?.callback();
    await a.sync.syncNow();
    expect(api.item("alice", "favourites", "warm-up_siren")).toBeDefined();
  });

  it("has a hook that says nothing where there is no page", () => {
    expect(() => announceChange()).not.toThrow();
    expect(CHANGED).toBe("singing-practice:changed");
  });

  describe("is told by every writer of a store that syncs", () => {
    afterEach(() => void vi.unstubAllGlobals());
    const page = () => {
      const target = new EventTarget();
      const heard: string[] = [];
      target.addEventListener(CHANGED, () => void heard.push("changed"));
      vi.stubGlobal("document", target);
      return heard;
    };

    it("when a favourite, a routine, a saved exercise, the planned instances or a check-in is written, and when a backup is restored", async () => {
      const heard = page();
      const storage = memory();
      const idb = new IDBFactory();
      expect(toggleFavourite("warm-up/siren", storage).ok).toBe(true);
      expect(heard).toHaveLength(1);
      expect(updateRoutines((all) => createRoutine(all, "Morning", "r1"), storage).ok).toBe(true);
      expect(heard).toHaveLength(2);
      expect(saveMyExercise(SIREN, new Date(), storage).ok).toBe(true);
      expect(heard).toHaveLength(3);
      expect(savePlanned(PLANNED, storage)).toBe(true);
      expect(heard).toHaveLength(4);
      expect(await addCheckin(session("2026-03-01T10:00:00.000Z"), storage, idb)).toBe(true);
      expect(heard).toHaveLength(5);
      expect((await applyBackup({ favourites: [] }, storage, idb)).ok).toBe(true);
      expect(heard).toHaveLength(6);
    });

    it("but not when the write was refused", async () => {
      const heard = page();
      const storage = memory();
      expect(toggleFavourite("not an id", storage).ok).toBe(false);
      expect(saveMyExercise("{not exercise", new Date(), storage).ok).toBe(false);
      expect(savePlanned([{ id: "x", plan: "x", start: "nonsense", days: [] }], storage)).toBe(false);
      expect(await addCheckin({ at: "yesterday" } as unknown as CheckinRecord, storage, new IDBFactory())).toBe(false);
      expect(heard).toEqual([]);
    });
  });
});

describe("suspend and forget, for deleting the account", () => {
  it("stops the runs and refuses every request until the page is reloaded", async () => {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    const before = api.calls.length;
    await a.sync.suspend();
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    a.sync.notify();
    expect((await a.sync.syncNow()).state).toBe("suspended");
    await a.sync.resolveAccount("merge");
    expect(api.calls).toHaveLength(before);
    expect(a.timers.filter((timer) => !timer.cancelled && timer.ms === 2000)).toHaveLength(0);
    expect(api.item("alice", "favourites", "range_major-arpeggio")).toBeUndefined();
  });

  it("waits for the run in flight, which ends before it sends anything more", async () => {
    const api = new FakeApi();
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    let first = true;
    const gate = new Promise<void>((resolve) => void (release = resolve));
    const reached = new Promise<void>((resolve) => void (entered = resolve));
    const a = device(api, {
      fetch: async (input, init) => {
        if (first) {
          first = false;
          entered?.();
          await gate;
        }
        return api.fetch(input, init);
      },
    });
    write(a, KEYS.favourites, ids(60));
    const run = a.sync.syncNow();
    await reached;
    let suspended = false;
    const waiting = a.sync.suspend().then(() => void (suspended = true));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(suspended).toBe(false);
    release?.();
    await waiting;
    await run;
    expect(suspended).toBe(true);
    expect(a.sync.getStatus().state).toBe("suspended");
    // The one request that was in flight finished; the batches after it were never sent.
    expect(api.calls.filter((call) => call.method !== "GET").length).toBeLessThanOrEqual(1);
    expect(api.all("alice").length).toBeLessThanOrEqual(25);
    const after = api.calls.length;
    await a.sync.syncNow();
    expect(api.calls).toHaveLength(after);
  });

  it("holds the lock of the runs, so no other tab of the device sends anything either", async () => {
    const api = new FakeApi();
    const first = device(api);
    const other = device(api, { browser: first });
    write(first, KEYS.favourites, ["warm-up/siren"]);
    await first.sync.suspend();
    let finished = false;
    void other.sync.syncNow().then(() => void (finished = true));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(finished).toBe(false);
    expect(api.calls).toHaveLength(0);
  });

  it("lets go of the lock when the record is forgotten, so another tab can sync, and this one stays suspended", async () => {
    const api = new FakeApi();
    const first = device(api);
    const other = device(api, { browser: first });
    write(first, KEYS.favourites, ["warm-up/siren"]);
    await first.sync.suspend();
    let finished = false;
    void other.sync.syncNow().then(() => void (finished = true));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(finished).toBe(false);
    first.sync.forget();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(finished).toBe(true);
    const calls = api.calls.length;
    expect((await first.sync.syncNow()).state).toBe("suspended");
    expect(api.calls).toHaveLength(calls);
  });

  it("works without Web Locks too", async () => {
    const api = new FakeApi();
    const a = device(api, { locks: false });
    await a.sync.suspend();
    expect((await a.sync.syncNow()).state).toBe("suspended");
    expect(api.calls).toHaveLength(0);
  });
});

describe("what is shown", () => {
  it("tells the listener each change of the status, and stops when it is told to", async () => {
    const api = new FakeApi();
    const a = device(api);
    const seen: string[] = [];
    const stop = a.sync.onStatus((status) => void seen.push(status.state));
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    expect(seen).toEqual(["syncing", "synced"]);
    expect(a.sync.getStatus().syncedAt).toBe(clock.t);
    stop();
    await a.sync.syncNow();
    expect(seen).toEqual(["syncing", "synced"]);
  });

  it("starts as syncing when someone is signed in, and as signed out when nobody is", () => {
    const api = new FakeApi();
    expect(device(api).sync.getStatus().state).toBe("syncing");
    expect(device(api, { signedIn: false }).sync.getStatus().state).toBe("signedOut");
    expect(device(api, { configured: false }).sync.getStatus().state).toBe("off");
  });
});

describe("an account deleted on another device", () => {
  async function aliceSynced() {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    write(a, KEYS.routines, [routine("r1")]);
    await a.sync.syncNow();
    return { api, a };
  }
  const writes = (api: FakeApi) => api.calls.filter((call) => call.method !== "GET");

  it("is the signed-out state: one refused write, no retry, the device signed out and its data kept", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    const before = writes(api).length;
    const status = await a.sync.syncNow();
    expect(status.state).toBe("signedOut");
    expect(status.code).toBe("account_deleted");
    expect(writes(api).slice(before)).toHaveLength(1);
    expect(a.signOuts.count).toBe(1);
    expect(a.state.signedIn).toBe(false);
    expect(a.sleeps).toEqual([]);
    expect(a.timers.filter((timer) => !timer.cancelled && timer.ms >= 60_000)).toEqual([]);
    expect(favourites(a)).toEqual(["warm-up/siren"]);
    expect(read(a, KEYS.routines)).toEqual([routine("r1")]);
  });

  it("sends one request for a whole batch and does not send its items one at a time", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    write(a, KEYS.routines, [routine("r2")]);
    const before = api.calls.length;
    await a.sync.syncNow();
    const sent = api.calls.slice(before).filter((call) => call.method !== "GET");
    expect(sent.map((call) => `${call.method} ${call.path}`)).toEqual(["POST /items/batch"]);
  });

  it("makes no request at all afterwards, whatever asks: a change, the button, the network, a timer", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    const calls = api.calls.length;
    write(a, KEYS.favourites, ["range/major-arpeggio"]);
    await touch(a);
    await a.sync.syncNow();
    for (const timer of a.timers.filter((one) => !one.cancelled)) timer.callback();
    for (const watcher of a.watchers) watcher();
    await a.sync.syncNow();
    expect(api.calls).toHaveLength(calls);
    expect(a.sync.getStatus()).toMatchObject({ state: "signedOut", code: "account_deleted" });
    expect(a.signOuts.count).toBe(1);
  });

  it("tells the listener the reason, before the session ends", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    const seen: string[] = [];
    a.sync.onStatus((status) => void seen.push(`${status.state}:${status.code ?? ""}`));
    await a.sync.syncNow();
    expect(seen).toEqual(["syncing:", "signedOut:account_deleted"]);
  });

  it("forgets the record, so a new account signing in on this device gets what it holds without being asked", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    expect(a.storage.map.has(RECORD_KEY)).toBe(false);
    a.state.sub = "bob";
    a.state.signedIn = true;
    later();
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.code).toBeUndefined();
    expect(kindsOf(api, "bob")).toContain("favourites");
    expect(favourites(a)).toEqual(["warm-up/siren"]);
  });

  it("lets the same account sync again once the API stops refusing it, and sends all of it again: a deletion that did not finish", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    // The partial deletion left the account empty on the server; the marker has since expired.
    api.accounts.delete("alice");
    api.deleted.delete("alice");
    a.state.signedIn = true;
    later();
    const status = await a.sync.syncNow();
    expect(status).toMatchObject({ state: "synced" });
    expect(status.code).toBeUndefined();
    expect(kindsOf(api)).toEqual(["favourites", "routines"]);
  });

  it("does not call a later plain sign-out a deletion", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    api.deleted.delete("alice");
    a.state.signedIn = true;
    later();
    await a.sync.syncNow();
    a.state.signedIn = false;
    const status = await a.sync.syncNow();
    expect(status.state).toBe("signedOut");
    expect(status.code).toBeUndefined();
  });

  it("still reads: a device with nothing to send is not signed out by what the API holds", async () => {
    const { api, a } = await aliceSynced();
    api.deleted.add("alice");
    later();
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(a.signOuts.count).toBe(0);
  });

  it("answers only a 403 with the code account_deleted that way: any other refusal is an error as before", async () => {
    const { api, a } = await aliceSynced();
    write(a, KEYS.favourites, ["warm-up/siren"]);
    api.script.push(() => fault(403, "forbidden"));
    const status = await a.sync.syncNow();
    expect(status).toMatchObject({ state: "error", code: "forbidden" });
    expect(a.signOuts.count).toBe(0);
    expect(a.state.signedIn).toBe(true);
  });
});

describe("a deletion this device began and did not finish", () => {
  async function aliceSynced() {
    const api = new FakeApi();
    const a = device(api);
    write(a, KEYS.favourites, ["warm-up/siren", "range/major-arpeggio"]);
    await a.sync.syncNow();
    return { api, a };
  }
  const writes = (api: FakeApi) => api.calls.filter((call) => call.method !== "GET");

  it("keeps the session and the record, stops its runs and says what to do, when the refusal is for the account it was deleting", async () => {
    const { api, a } = await aliceSynced();
    a.storage.setItem(DELETING_KEY, "alice");
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    const before = writes(api).length;
    const status = await a.sync.syncNow();
    expect(status.state).toBe("finishDeletion");
    expect(status.code).toBeUndefined();
    expect(writes(api).slice(before)).toHaveLength(1);
    expect(a.signOuts.count).toBe(0);
    expect(a.state.signedIn).toBe(true);
    expect(a.storage.map.has(RECORD_KEY)).toBe(true);
    expect(a.storage.map.get(DELETING_KEY)).toBe("alice");
    expect(a.sleeps).toEqual([]);
    expect(a.timers.filter((timer) => !timer.cancelled && timer.ms >= 60_000)).toEqual([]);
    expect(favourites(a)).toEqual(["warm-up/siren"]);
  });

  it("makes no request afterwards, whatever asks, until the page is reloaded, which tries once and stops again", async () => {
    const { api, a } = await aliceSynced();
    a.storage.setItem(DELETING_KEY, "alice");
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    const calls = api.calls.length;
    write(a, KEYS.favourites, ["range/major-arpeggio"]);
    // No run follows, so there is no status change to wait for.
    a.sync.notify();
    for (const timer of a.timers.filter((one) => !one.cancelled)) timer.callback();
    await a.sync.syncNow();
    for (const watcher of a.watchers) watcher();
    expect(api.calls).toHaveLength(calls);
    expect(a.sync.getStatus().state).toBe("finishDeletion");
    const reloaded = device(api, { browser: a });
    expect((await reloaded.sync.syncNow()).state).toBe("finishDeletion");
    expect(api.calls.length - calls).toBeLessThanOrEqual(2);
    expect(reloaded.signOuts.count).toBe(0);
  });

  it("still lets the deletion run: suspend() takes over, and the status becomes suspended", async () => {
    const { api, a } = await aliceSynced();
    a.storage.setItem(DELETING_KEY, "alice");
    api.deleted.add("alice");
    write(a, KEYS.favourites, ["warm-up/siren"]);
    await a.sync.syncNow();
    await a.sync.suspend();
    expect(a.sync.getStatus().state).toBe("suspended");
  });

  it("signs the device out as for any deleted account when the mark is for another account, or there is none", async () => {
    for (const mark of ["bob", undefined]) {
      const { api, a } = await aliceSynced();
      if (mark) a.storage.setItem(DELETING_KEY, mark);
      api.deleted.add("alice");
      write(a, KEYS.favourites, ["warm-up/siren"]);
      const status = await a.sync.syncNow();
      expect(status).toMatchObject({ state: "signedOut", code: "account_deleted" });
      expect(a.signOuts.count).toBe(1);
    }
  });

  it("is marked and cleared by the page's own functions, by the account in the token", () => {
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value), removeItem: (key: string) => void map.delete(key) });
    try {
      markDeleting(tokenFor("alice"));
      expect(map.get(DELETING_KEY)).toBe("alice");
      markDeleting("not a token");
      expect(map.get(DELETING_KEY)).toBe("alice");
      clearDeleting();
      expect(map.has(DELETING_KEY)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("planned instances", () => {
  const instance = (id: string, plan = "range-builder", start = "2026-03-09", days: number[] = [2, 6]) => ({ id, plan, start, days });

  it("syncs one item for each instance, whatever its plan, to a second device that ends with the same list", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const three = [instance("range-builder", "range-builder", "2026-03-02", [1, 3, 5, 0]), instance("p1k2j3h4g5f"), instance("pdaily", "daily-warm-up-habit", "2026-03-10", [1])];
    write(a, KEYS.planned, three);
    await a.sync.syncNow();
    expect(api.all("alice").map((item) => `${item.kind}/${item.id}`).sort()).toEqual(["planned/p1k2j3h4g5f", "planned/pdaily", "planned/range-builder"]);
    expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toEqual(three[1]);
    later();
    expect((await b.sync.syncNow()).state).toBe("synced");
    expect(read(b, KEYS.planned)).toEqual(three);
    expect(b.announced).toContain(KEYS.planned);
  });

  it("follows a change of one instance and the stopping of another, each by its own last change", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    write(a, KEYS.planned, PLANNED);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    // The phone moves the start of the second and stops the first; the laptop moves the days of the first at the same time.
    write(a, KEYS.planned, [{ ...PLANNED[1], start: "2026-03-16" }]);
    write(b, KEYS.planned, [{ ...PLANNED[0], days: [1] }, PLANNED[1]]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    // The list is the same on both, though an instance that arrives is added at the end, as a routine is; the laptop's later change of
    // the first beats the phone's stopping of it, as any later change does.
    const byId = (device_: Device) => [...(read(device_, KEYS.planned) as { id: string }[])].sort((x, y) => x.id.localeCompare(y.id));
    expect(byId(a)).toEqual(byId(b));
    expect(byId(a)).toEqual([{ ...PLANNED[1], start: "2026-03-16" }, { ...PLANNED[0], days: [1] }]);
  });

  it("carries the time of day and the moved sessions of an instance, and a change of either", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const timed = { ...instance("p1k2j3h4g5f"), time: "19:30", moves: { "4": "2026-03-20" } };
    write(a, KEYS.planned, [timed]);
    await a.sync.syncNow();
    expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toEqual(timed);
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([timed]);
    later();
    const moved = { ...timed, moves: { "4": "2026-03-21", "5": "2026-03-24" } };
    write(b, KEYS.planned, [moved]);
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect(read(a, KEYS.planned)).toEqual([moved]);
    later();
    // The time is cleared: the instance is the four keys again.
    write(a, KEYS.planned, [instance("p1k2j3h4g5f")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([instance("p1k2j3h4g5f")]);
  });

  it("skips an incoming instance with a bad time or a bad move, as it does any value its store refuses", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    api.seed("alice", "planned", "p1", t, { ...instance("p1"), time: "25:00" });
    api.seed("alice", "planned", "p2", t, { ...instance("p2"), moves: { "0": "2026-03-20" } });
    api.seed("alice", "planned", "p3", t, { ...instance("p3"), moves: { "4": "2026-02-30" } });
    api.seed("alice", "planned", "p4", t, { ...instance("p4"), time: "07:05", moves: { "4": "2026-03-20" } });
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.skipped).toBe(3);
    expect(read(a, KEYS.planned)).toEqual([{ ...instance("p4"), time: "07:05", moves: { "4": "2026-03-20" } }]);
  });

  const content = (weeks = 3) => ({
    weeks,
    sessionsPerWeek: 2,
    session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }, { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 } }],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
  });

  it("carries the plan an instance was changed to, a change of it and its being put back", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const changed = { ...instance("p1k2j3h4g5f"), content: content() };
    write(a, KEYS.planned, [changed]);
    await a.sync.syncNow();
    expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toEqual(changed);
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([changed]);
    later();
    const shorter = { ...changed, content: content(2) };
    write(b, KEYS.planned, [shorter]);
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect(read(a, KEYS.planned)).toEqual([shorter]);
    later();
    // Put back to the library's plan: the record is the four keys again.
    write(a, KEYS.planned, [instance("p1k2j3h4g5f")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([instance("p1k2j3h4g5f")]);
  });

  it("skips an incoming instance whose content is not valid, and loads the valid one next to it", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    api.seed("alice", "planned", "p1", t, { ...instance("p1"), content: { ...content(), weeks: 0 } });
    api.seed("alice", "planned", "p2", t, { ...instance("p2"), content: { ...content(), session: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "400" } }] } });
    api.seed("alice", "planned", "p3", t, { ...instance("p3"), content: { ...content(), rules: { advance: ["easy"], hold: ["easy"] } } });
    api.seed("alice", "planned", "p4", t, { ...instance("p4"), content: { ...content(), session: [{ kind: "exercise", id: "warm-up/siren", settings: { end: "C5" } }] } });
    api.seed("alice", "planned", "p5", t, { ...instance("p5"), content: content() });
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.skipped).toBe(4);
    expect(read(a, KEYS.planned)).toEqual([{ ...instance("p5"), content: content() }]);
  });

  const adjusted = (id: string) => ({
    ...instance(id),
    steps: { "4": -1 },
    edits: { "5": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "80" } }, { kind: "pause", seconds: 20 }], later: true } },
  });

  it("carries the level steps and the edited sessions of an instance, a change of them and their being put back", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const changed = adjusted("p1k2j3h4g5f");
    write(a, KEYS.planned, [changed]);
    await a.sync.syncNow();
    expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toEqual(changed);
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([changed]);
    later();
    const stepped = { ...changed, steps: { "4": -1, "8": 1 } };
    write(b, KEYS.planned, [stepped]);
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect(read(a, KEYS.planned)).toEqual([stepped]);
    later();
    write(a, KEYS.planned, [instance("p1k2j3h4g5f")]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([instance("p1k2j3h4g5f")]);
  });

  it("skips an incoming instance whose level steps or edits are not valid, and loads the valid one next to it", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    api.seed("alice", "planned", "p1", t, { ...instance("p1"), steps: { "4": 0 } });
    api.seed("alice", "planned", "p2", t, { ...instance("p2"), steps: { "0": 1 } });
    api.seed("alice", "planned", "p3", t, { ...instance("p3"), edits: { "4": { items: [] } } });
    api.seed("alice", "planned", "p4", t, { ...instance("p4"), edits: { "4": { items: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "400" } }] } } });
    api.seed("alice", "planned", "p5", t, adjusted("p5"));
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.skipped).toBe(4);
    expect(read(a, KEYS.planned)).toEqual([adjusted("p5")]);
  });

  it("merges the instances two devices planned before they met, and keeps two of one plan apart", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    write(a, KEYS.planned, [instance("p1aaaaaa")]);
    write(b, KEYS.planned, [instance("p1bbbbbb", "range-builder", "2026-03-09", [2, 6])]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect((read(a, KEYS.planned) as { id: string }[]).map((one) => one.id).sort()).toEqual(["p1aaaaaa", "p1bbbbbb"]);
    expect((read(b, KEYS.planned) as { id: string }[]).map((one) => one.id).sort()).toEqual(["p1aaaaaa", "p1bbbbbb"]);
  });

  it("sends the check-ins of an instance as it does the rest: `plan/<instance id>` is an ordinary played value", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    await addCheckin(session("2026-03-02T10:00:00.000Z", "plan/p1k2j3h4g5f"), a.storage, a.idb);
    await addCheckin(session("2026-03-03T10:00:00.000Z", "plan/range-builder"), a.storage, a.idb);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    expect((await loadCheckins(b.storage, b.idb)).map((record) => record.played)).toEqual(["plan/p1k2j3h4g5f", "plan/range-builder"]);
  });

  describe("and a device whose record was made by the version before them", () => {
    /** The record that version left: a cursor, what it had synced, and no mark that it read the `planned` kind. */
    const oldRecord = (cursor: number, items: Record<string, [number, string]> = {}) => ({ version: 1, sub: "alice", cursor, items, refused: {}, synced: true });

    it("reads the account again from the start, once, so the instances planned while it was old reach it", async () => {
      const api = new FakeApi();
      const [a, b] = [device(api), device(api)];
      write(b, KEYS.favourites, ["warm-up/siren"]);
      await b.sync.syncNow();
      later();
      write(a, KEYS.planned, PLANNED);
      await a.sync.syncNow();
      // The old version of the device pulls these, ignores them, and moves its cursor past them.
      const cursor = Math.max(...api.all("alice").map((item) => item.cursor));
      write(b, RECORD_KEY, oldRecord(cursor, { "favourites/warm-up_siren": [clock.t, digest("warm-up/siren")] }));
      later();
      expect((await b.sync.syncNow()).state).toBe("synced");
      expect(read(b, KEYS.planned)).toEqual(PLANNED);
      expect((read(b, RECORD_KEY) as { planned?: boolean }).planned).toBe(true);
      // Done once: the next run starts from the cursor it has.
      write(b, RECORD_KEY, { ...(read(b, RECORD_KEY) as object), cursor: 7 });
      const calls = api.calls.length;
      later();
      await b.sync.syncNow();
      expect(api.calls.slice(calls).find((call) => call.method === "GET")?.path).toBe("/items?since=7&limit=100");
    });

    it("takes the account's copy of the instance it migrates, so another device's later change is not reverted", async () => {
      const api = new FakeApi();
      const [a, b] = [device(api), device(api)];
      write(a, KEYS.planned, [PLANNED[0]]);
      await a.sync.syncNow();
      later();
      // The laptop changes the practice days of the migrated instance; the phone, still old, holds the single plan as it was.
      write(a, KEYS.planned, [{ ...PLANNED[0], days: [2, 4] }]);
      await a.sync.syncNow();
      later(60_000);
      write(b, KEYS.plan, CHOICE);
      write(b, RECORD_KEY, oldRecord(0, { "plan/_": [T0, digest(CHOICE)] }));
      expect((await b.sync.syncNow()).state).toBe("synced");
      expect(api.item("alice", "planned", "range-builder")?.value).toMatchObject({ days: [2, 4] });
      expect(read(b, KEYS.planned)).toEqual([{ ...PLANNED[0], days: [2, 4] }]);
      expect(b.storage.map.has(KEYS.plan)).toBe(false);
    });

    it("keeps a stopped instance stopped when the old device migrates it, on both devices", async () => {
      const api = new FakeApi();
      const [a, b] = [device(api), device(api)];
      write(a, KEYS.planned, [PLANNED[0]]);
      await a.sync.syncNow();
      later();
      a.storage.removeItem(KEYS.planned);
      await a.sync.syncNow();
      expect(api.item("alice", "planned", "range-builder")).toMatchObject({ deleted: true });
      later(60_000);
      write(b, KEYS.plan, CHOICE);
      write(b, RECORD_KEY, oldRecord(0, { "plan/_": [T0, digest(CHOICE)] }));
      expect((await b.sync.syncNow()).state).toBe("synced");
      expect(api.item("alice", "planned", "range-builder")).toMatchObject({ deleted: true });
      expect(read(b, KEYS.planned) ?? []).toEqual([]);
      later();
      await a.sync.syncNow();
      expect(read(a, KEYS.planned) ?? []).toEqual([]);
    });

    it("sends the instance it migrates when the account has never held it, and a new instance with it", async () => {
      const api = new FakeApi();
      const b = device(api);
      write(b, KEYS.plan, CHOICE);
      write(b, KEYS.planned, [PLANNED[1]]);
      write(b, RECORD_KEY, oldRecord(0, { "plan/_": [T0, digest(CHOICE)] }));
      later();
      expect((await b.sync.syncNow()).state).toBe("synced");
      expect(api.item("alice", "planned", "range-builder")?.value).toEqual(PLANNED[0]);
      expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toEqual(PLANNED[1]);
    });
  });

  describe("and a first sync of a device that migrated its single plan", () => {
    it("takes what the account holds of that instance, and its stop", async () => {
      const api = new FakeApi();
      api.seed("alice", "planned", "range-builder", later(), { ...PLANNED[0], days: [2, 4] });
      api.seed("alice", "planned", "p1k2j3h4g5f", later(), PLANNED[1]);
      const b = device(api);
      write(b, KEYS.plan, CHOICE);
      later();
      await b.sync.syncNow();
      expect((read(b, KEYS.planned) as { id: string; days: number[] }[]).find((one) => one.id === "range-builder")?.days).toEqual([2, 4]);
      api.seed("alice", "planned", "range-builder", later(), undefined);
      const c = device(api);
      write(c, KEYS.plan, CHOICE);
      later();
      await c.sync.syncNow();
      expect((read(c, KEYS.planned) as { id: string }[]).map((one) => one.id)).toEqual(["p1k2j3h4g5f"]);
    });
  });

  describe("and the single plan of older versions", () => {
    it("is moved into the list on the device before anything is sent, so the account gets the instance and no `plan/_`", async () => {
      const api = new FakeApi();
      const a = device(api);
      write(a, KEYS.plan, CHOICE);
      expect((await a.sync.syncNow()).state).toBe("synced");
      expect(api.all("alice").map((item) => `${item.kind}/${item.id}`)).toEqual(["planned/range-builder"]);
      expect(api.item("alice", "planned", "range-builder")?.value).toEqual(PLANNED[0]);
      expect(a.storage.map.has(KEYS.plan)).toBe(false);
      expect(read(a, KEYS.planned)).toEqual([PLANNED[0]]);
    });

    it("is left on the account, never read, written or deleted, and counts for nothing in the status", async () => {
      const api = new FakeApi();
      api.seed("alice", "plan", "_", later(), CHOICE);
      const seeded = api.item("alice", "plan", "_");
      const a = device(api);
      write(a, KEYS.planned, PLANNED);
      later();
      const status = await a.sync.syncNow();
      expect(status).toMatchObject({ state: "synced", skipped: 0 });
      expect(api.item("alice", "plan", "_")).toEqual(seeded);
      expect(api.calls.some((call) => call.keys.includes("plan/_"))).toBe(false);
      expect(read(a, KEYS.planned)).toEqual(PLANNED);
      expect(a.storage.map.has(KEYS.plan)).toBe(false);
      // A change of it by a device that has not updated is ignored in the same way, and deleting the instances does not delete it.
      later();
      api.seed("alice", "plan", "_", later(), { ...CHOICE, plan: "agility-starter" });
      a.storage.removeItem(KEYS.planned);
      later();
      await a.sync.syncNow();
      expect(a.storage.map.has(KEYS.plan)).toBe(false);
      expect(api.item("alice", "plan", "_")).toMatchObject({ deleted: false, value: { ...CHOICE, plan: "agility-starter" } });
    });

    it("is not planned on a device that signs in to an account that holds only it, which waits for the old device to update", async () => {
      const api = new FakeApi();
      api.seed("alice", "plan", "_", later(), CHOICE);
      const a = device(api);
      later();
      expect((await a.sync.syncNow()).state).toBe("synced");
      expect(a.storage.map.has(KEYS.planned)).toBe(false);
      expect(a.storage.map.has(KEYS.plan)).toBe(false);
    });
  });

  describe("and an API that does not take the kind yet", () => {
    it("keeps them on the device, syncs the rest, and sends them when Sync now is pressed once the API takes them", async () => {
      const api = new FakeApi();
      api.kinds.delete("planned");
      const a = device(api);
      write(a, KEYS.favourites, ["warm-up/siren"]);
      write(a, KEYS.planned, PLANNED);
      later();
      const status = await a.sync.syncNow();
      expect(status.state).toBe("synced");
      expect(status.kept.refused).toBe(2);
      expect(api.all("alice").map((item) => item.kind)).toEqual(["favourites"]);
      expect(read(a, KEYS.planned)).toEqual(PLANNED);
      later();
      api.kinds.add("planned");
      const again = await a.sync.syncNow();
      expect(again.state).toBe("synced");
      expect(again.kept.refused).toBe(0);
      expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toEqual(PLANNED[1]);
      const b = device(api);
      later();
      await b.sync.syncNow();
      expect(read(b, KEYS.planned)).toEqual(PLANNED);
    });

    it("sends an instance that changed after it was refused, without Sync now", async () => {
      const api = new FakeApi();
      api.kinds.delete("planned");
      const a = device(api);
      write(a, KEYS.planned, [PLANNED[1]]);
      later();
      await a.sync.syncNow();
      api.kinds.add("planned");
      later();
      write(a, KEYS.planned, [{ ...PLANNED[1], start: "2026-03-16" }]);
      await touch(a);
      expect(api.item("alice", "planned", "p1k2j3h4g5f")?.value).toMatchObject({ start: "2026-03-16" });
    });
  });
});

describe("plans of my own", () => {
  const content = (changes: Record<string, unknown> = {}) => ({
    weeks: 4,
    sessionsPerWeek: 3,
    session: [{ kind: "exercise", id: "warm-up/siren" }, { kind: "pause", seconds: 20 }, { kind: "exercise", id: "range/major-arpeggio", settings: { tempo: "88" }, progress: { end: 1, tempo: 4 } }],
    rules: { advance: ["easy", "comfortable"], hold: ["too-hard"] },
    ...changes,
  });
  const mine = (id: string, title = "Morning", changes: Record<string, unknown> = {}): MyPlan => ({ id, title, content: content(changes) }) as unknown as MyPlan;
  const instance = (id: string, plan: string) => ({ id, plan, start: "2026-03-09", days: [2, 6] });

  it("syncs one item for each plan, with the plan's own id, to a second device that ends with the same list", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const plans = [mine("my-k1aaaaaa", "Morning"), { ...mine("my-k1bbbbbb", "Evening"), description: "After work." }];
    write(a, KEYS.myPlans, plans);
    expect((await a.sync.syncNow()).state).toBe("synced");
    expect(api.all("alice").map((item) => `${item.kind}/${item.id}`).sort()).toEqual(["myPlans/my-k1aaaaaa", "myPlans/my-k1bbbbbb"]);
    expect(api.item("alice", "myPlans", "my-k1bbbbbb")?.value).toEqual(plans[1]);
    later();
    expect((await b.sync.syncNow()).state).toBe("synced");
    expect(read(b, KEYS.myPlans)).toEqual(plans);
    expect(b.announced).toContain(KEYS.myPlans);
  });

  it("follows a plan created on one device, then edited, then deleted, on the other", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const first = mine("my-k1aaaaaa");
    // Created on the phone, seen on the laptop.
    write(a, KEYS.myPlans, [first]);
    await touch(a);
    expect(api.item("alice", "myPlans", first.id)?.value).toEqual(first);
    later();
    await b.sync.syncNow();
    expect(loadMyPlans(b.storage)).toEqual([first]);
    // Edited on the laptop: the title, the weeks and the session, seen on the phone.
    later();
    const edited = { ...first, title: "Morning, longer", description: "Eight weeks.", content: content({ weeks: 8, session: [{ kind: "exercise", id: "warm-up/siren", settings: { tempo: "70" } }] }) } as unknown as MyPlan;
    write(b, KEYS.myPlans, [edited]);
    await b.sync.syncNow();
    expect(api.item("alice", "myPlans", first.id)?.value).toEqual(edited);
    later();
    await a.sync.syncNow();
    expect(loadMyPlans(a.storage)).toEqual([edited]);
    // Deleted on the phone: a tombstone, and the laptop drops it.
    later();
    a.storage.removeItem(KEYS.myPlans);
    await a.sync.syncNow();
    expect(api.item("alice", "myPlans", first.id)).toMatchObject({ deleted: true });
    later();
    await b.sync.syncNow();
    expect(loadMyPlans(b.storage)).toEqual([]);
  });

  it("merges the plans two devices wrote before they met, and keeps a plan the other deleted deleted", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    const [one, two, three] = [mine("my-k1aaaaaa", "Morning"), mine("my-k1bbbbbb", "Evening"), mine("my-k1cccccc", "Weekend")];
    write(a, KEYS.myPlans, [one, two]);
    write(b, KEYS.myPlans, [three]);
    await a.sync.syncNow();
    later();
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    const ids = (d: Device) => loadMyPlans(d.storage).map((plan) => plan.id).sort();
    expect(ids(a)).toEqual(["my-k1aaaaaa", "my-k1bbbbbb", "my-k1cccccc"]);
    expect(ids(b)).toEqual(ids(a));
    later();
    write(b, KEYS.myPlans, loadMyPlans(b.storage).filter((plan) => plan.id !== "my-k1bbbbbb"));
    await b.sync.syncNow();
    later();
    await a.sync.syncNow();
    expect(ids(a)).toEqual(["my-k1aaaaaa", "my-k1cccccc"]);
  });

  it("keeps a plan and the instances of it as two kinds of item, each on its own", async () => {
    const api = new FakeApi();
    const [a, b] = [device(api), device(api)];
    write(a, KEYS.myPlans, [mine("my-k1aaaaaa")]);
    write(a, KEYS.planned, [instance("p1k2j3h4g5f", "my-k1aaaaaa"), instance("p2", "range-builder")]);
    await a.sync.syncNow();
    expect(api.all("alice").map((item) => `${item.kind}/${item.id}`).sort()).toEqual(["myPlans/my-k1aaaaaa", "planned/p1k2j3h4g5f", "planned/p2"]);
    later();
    await b.sync.syncNow();
    expect(read(b, KEYS.planned)).toEqual([instance("p1k2j3h4g5f", "my-k1aaaaaa"), instance("p2", "range-builder")]);
    // The plan is deleted and its instance goes on: deleting one item does not touch the other.
    later();
    a.storage.removeItem(KEYS.myPlans);
    await a.sync.syncNow();
    expect(api.item("alice", "myPlans", "my-k1aaaaaa")).toMatchObject({ deleted: true });
    expect(api.item("alice", "planned", "p1k2j3h4g5f")).toMatchObject({ deleted: false });
    later();
    await b.sync.syncNow();
    expect(loadMyPlans(b.storage)).toEqual([]);
    expect(read(b, KEYS.planned)).toHaveLength(2);
  });

  it("is checked when it comes from the account: a plan that is not valid is skipped and counted, never loaded", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    const good = mine("my-k1aaaaaa");
    api.seed("alice", "myPlans", good.id, t, good);
    api.seed("alice", "myPlans", "my-k1badtitle", t, mine("my-k1badtitle", "   "));
    api.seed("alice", "myPlans", "my-k1badweeks", t, mine("my-k1badweeks", "Bad", { weeks: 0 }));
    api.seed("alice", "myPlans", "my-k1empty", t, mine("my-k1empty", "Empty", { session: [] }));
    api.seed("alice", "myPlans", "my-k1setting", t, mine("my-k1setting", "Setting", { session: [{ kind: "exercise", id: "warm-up/siren", settings: { start: "C3" } }] }));
    api.seed("alice", "myPlans", "my-k1other", t, mine("my-k1elsewhere", "Id of another"));
    api.seed("alice", "myPlans", "range-builder", t, mine("range-builder", "A library id"));
    api.seed("alice", "myPlans", "my-k1text", t, "nonsense");
    const item = { kind: "exercise", id: `${"a".repeat(38)}/${"b".repeat(38)}`, settings: Object.fromEntries(Array.from({ length: 16 }, (_, at) => [`s${at}-${"k".repeat(24)}`.slice(0, 24), "v".repeat(32)])) };
    const big = mine("my-k1big", "Big", { session: Array.from({ length: 30 }, () => item) });
    expect(JSON.stringify(recordOf(big)).length).toBeGreaterThan(MAX_MY_PLAN_BYTES);
    api.seed("alice", "myPlans", big.id, t, big);
    const status = await a.sync.syncNow();
    expect(status.state).toBe("synced");
    expect(status.skipped).toBe(8);
    expect(read(a, KEYS.myPlans)).toEqual([good]);
  });

  it("is not loaded from a restore of the account's data that holds a bad plan, and the good ones are", async () => {
    const api = new FakeApi();
    const a = device(api);
    const t = later();
    api.seed("alice", "myPlans", "my-k1aaaaaa", t, mine("my-k1aaaaaa"));
    api.seed("alice", "myPlans", "my-k1bad", t, mine("my-k1bad", ""));
    write(a, KEYS.myPlans, [mine("my-k1local", "Local")]);
    await a.sync.syncNow();
    // "Replace with the account's data" reads the account again and writes only what the store holds.
    expect(loadMyPlans(a.storage).map((plan) => plan.id).sort()).toEqual(["my-k1aaaaaa", "my-k1local"]);
  });

  describe("and an API that does not take the kind yet", () => {
    it("keeps them on the device, syncs the rest, and sends them when Sync now is pressed once the API takes them", async () => {
      const api = new FakeApi();
      api.kinds.delete("myPlans");
      const a = device(api);
      write(a, KEYS.favourites, ["warm-up/siren"]);
      write(a, KEYS.myPlans, [mine("my-k1aaaaaa"), mine("my-k1bbbbbb", "Evening")]);
      write(a, KEYS.planned, [instance("p1k2j3h4g5f", "my-k1aaaaaa")]);
      later();
      const status = await a.sync.syncNow();
      expect(status.state).toBe("synced");
      expect(status.kept.refused).toBe(2);
      expect(api.all("alice").map((item) => item.kind).sort()).toEqual(["favourites", "planned"]);
      expect(loadMyPlans(a.storage)).toHaveLength(2);
      later();
      api.kinds.add("myPlans");
      const again = await a.sync.syncNow();
      expect(again.state).toBe("synced");
      expect(again.kept.refused).toBe(0);
      expect(api.item("alice", "myPlans", "my-k1bbbbbb")?.value).toMatchObject({ title: "Evening" });
      const b = device(api);
      later();
      await b.sync.syncNow();
      expect(loadMyPlans(b.storage).map((plan) => plan.id)).toEqual(["my-k1aaaaaa", "my-k1bbbbbb"]);
    });
  });

  describe("and a device whose record was made by the version before them", () => {
    const oldRecord = (cursor: number) => ({ version: 1, sub: "alice", cursor, items: {}, refused: {}, synced: true, planned: true });

    it("reads the account again from the start, once, so the plans written while it was old reach it", async () => {
      const api = new FakeApi();
      const [a, b] = [device(api), device(api)];
      write(a, KEYS.myPlans, [mine("my-k1aaaaaa")]);
      await a.sync.syncNow();
      // The old version of the device pulls the item, ignores it as a kind it does not know, and moves its cursor past it.
      const cursor = Math.max(...api.all("alice").map((item) => item.cursor));
      write(b, RECORD_KEY, oldRecord(cursor));
      later();
      expect((await b.sync.syncNow()).state).toBe("synced");
      expect(loadMyPlans(b.storage).map((plan) => plan.id)).toEqual(["my-k1aaaaaa"]);
      expect((read(b, RECORD_KEY) as { myPlans?: boolean }).myPlans).toBe(true);
      // Done once: the next run starts from the cursor it has.
      write(b, RECORD_KEY, { ...(read(b, RECORD_KEY) as object), cursor: 7 });
      const calls = api.calls.length;
      later();
      await b.sync.syncNow();
      expect(api.calls.slice(calls).find((call) => call.method === "GET")?.path).toBe("/items?since=7&limit=100");
    });

    it("does not send a plan it has not got, nor delete one: the kind is the account's, and an old device never wrote it", async () => {
      const api = new FakeApi();
      const [a, b] = [device(api), device(api)];
      write(a, KEYS.myPlans, [mine("my-k1aaaaaa")]);
      await a.sync.syncNow();
      write(b, RECORD_KEY, oldRecord(0));
      write(b, KEYS.favourites, ["warm-up/siren"]);
      later();
      await b.sync.syncNow();
      expect(api.item("alice", "myPlans", "my-k1aaaaaa")).toMatchObject({ deleted: false });
    });
  });
});
