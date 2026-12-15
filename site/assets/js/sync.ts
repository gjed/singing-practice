import { getAccessToken, getSession, isConfigured, onChange, signOut } from "./auth";
import type { Keeper, Locks } from "./auth";
import { CHANGED } from "./changed";
import { isCheckins, readCheckins } from "./checkin";
import type { CheckinRecord } from "./checkin";
import { OBJECT_STORES, modify, replaceAll } from "./db";
import type { Factory } from "./db";
import { migratePlan } from "./plan-choice";
import { STORES } from "./storage";
import type { Store } from "./storage";
import { KEYS } from "./store-keys";
import { LIBRARY_ID } from "./submit";

/*
 * Sync across devices (docs/sync.md). When the site is built with the sign-in values and the API's address, and a visitor is signed in,
 * their favourites, routines, saved exercises, plans they wrote, planned plans, range and check-ins follow them from one device to the next, through the items API
 * (docs/api.md). Everything else stays where it is: the other stores, the sign-in session and recordings never leave the device.
 *
 * No DOM, and nothing the stores do not already import. `createSync(env)` is the whole thing over a fake `fetch`, token source, clock,
 * storage and IndexedDB, the way `createAuth(env)` is; the page's own instance is at the bottom. Off (no configuration, no API address)
 * it reads nothing, calls nothing and starts nothing. Signed out it does nothing either.
 *
 * How it works, in one paragraph. Each store is cut into items (`ADAPTERS`): one per favourite, routine, saved exercise and plan the singer wrote, one for the
 * range, one for each planned instance, one per check-in. A device-only record (`singing-practice-device.sync`, never in a backup) holds, for each
 * item, when it was last changed and a digest of its value, and the cursor of the last pull. A run compares the stores with the record:
 * what differs is a local change, stamped with the time of the run, and an element that is gone is a delete. It sends those changes in
 * batches, pulls what the account holds after the cursor, and applies each pulled change to the stores by last change wins. A run holds a
 * Web Lock, so two tabs never interleave.
 */

/** Where the record of the last sync is kept. Not a `singing-practice.` key on purpose: those are the backed-up ones (store-keys.ts). */
export const RECORD_KEY = "singing-practice-device.sync";

/** The Web Lock that serialises runs across the tabs of the site. */
/**
 * Where this device remembers that it began deleting an account (delete-account.ts): the `sub` of that account. A deletion that stops
 * halfway leaves it, and a sync that meets the API's refusal for that account knows the refusal is this device's own deletion's.
 * Not a `singing-practice.` key on purpose: those are the backed-up ones (store-keys.ts).
 */
export const DELETING_KEY = "singing-practice-device.deleting";

export const SYNC_LOCK = "singing-practice-device.sync";

/** The id of an item that is the whole of a store (the range). */
export const SINGLE_ID = "_";

export const BATCH = 25;
export const PAGE = 100;
/** The API's limit of one item's value, as JSON text, in bytes. */
export const MAX_VALUE_BYTES = 96 * 1024;
/** The API's limit of items one account keeps, tombstones counted. */
export const ITEM_LIMIT = 5000;
/** Check-ins stop being sent this many items short of the limit, so favourites and routines made later still fit. */
export const ITEM_RESERVE = 300;

export const DEBOUNCE_MS = 2000;
export const START_DELAY_MS = 800;
export const BATCH_PACE_MS = 1000;
export const PAGE_PACE_MS = 500;
export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_CAP_MS = 30_000;
export const RETRY_AFTER_CAP_MS = 60_000;
/** How many times one request is tried before the run gives up and tries again later. */
export const ATTEMPTS = 5;
export const REQUEST_TIMEOUT_MS = 30_000;
/** After a run that could not finish, the next one waits this long, doubling to the cap. */
export const RETRY_RUN_MS = 60_000;
export const RETRY_RUN_CAP_MS = 15 * 60_000;
/** "Synced just now" lasts this long. */
export const JUST_NOW_MS = 90_000;

/** What `range.ts` fires on `document`; a test checks the two are the same. Here as text so this module does not import the engine through range.ts. */
export const RANGE_EVENT = "singing-practice:range";

const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;

// ---- item ids and digests ---------------------------------------------------------------------------------

/**
 * The item id of an exercise id (a favourite): the exercise id with its one `/` written as `_`. An exercise id is lowercase words
 * joined by hyphens, a slash, and another (`range/major-arpeggio`), so it has no `_` of its own and the writing is reversible. The API's
 * ids are letters, numbers, `-` and `_`, 1 to 64 of them: an id that is not an exercise id or is too long for that has no item id.
 */
export function encodeItemId(exerciseId: string): string | undefined {
  if (!LIBRARY_ID.test(exerciseId)) return undefined;
  const id = exerciseId.replace("/", "_");
  return ITEM_ID.test(id) ? id : undefined;
}

/** The exercise id an item id of a favourite stands for, or `undefined` when it is not one `encodeItemId` makes. */
export function decodeItemId(id: string): string | undefined {
  const exerciseId = id.replace("_", "/");
  return encodeItemId(exerciseId) === id ? exerciseId : undefined;
}

/** cyrb53: a small, fast 53-bit hash of text. Not for secrets; for telling two values apart and for naming a record from its fields. */
function cyrb53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const base36 = (number: number): string => number.toString(36).padStart(11, "0");

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON of a value with the keys of every object in order, so two equal values have the same text whoever wrote them. */
export const canonical = (value: unknown): string | undefined =>
  JSON.stringify(value, (_key, inner: unknown) =>
    isObject(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : inner,
  );

/** An 11 character digest of a value, to tell whether it changed. */
export const digest = (value: unknown): string => base36(cyrb53(canonical(value) ?? "", 0));

/**
 * The item id of a check-in. A check-in has no id, and the same one must be the same item on every device, so the id is made from what
 * names it: the time it ended and what was played (22 letters and digits, from two 53-bit hashes: a collision in an account of 5000 is
 * about as likely as a meteor strike). Two sessions that ended in the same millisecond on the same routine are the same session.
 */
export const checkinId = (record: Pick<CheckinRecord, "at" | "played">): string => {
  const text = `${record.at}\n${record.played}`;
  return `${base36(cyrb53(text, 1))}${base36(cyrb53(text, 2))}`;
};

/** The id of the account, read from the access token without checking it (the API does): used to tell whether the same account signed in again, and for nothing else. */
export function subOf(token: string): string | undefined {
  try {
    const payload = token.split(".")[1];
    if (!payload) return undefined;
    const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))) as Record<string, unknown>;
    return typeof claims["sub"] === "string" && claims["sub"] !== "" ? claims["sub"] : undefined;
  } catch {
    return undefined;
  }
}

// ---- what is cut into items -------------------------------------------------------------------------------

export type Kind = "myExercises" | "favourites" | "routines" | "planned" | "myPlans" | "range" | "checkins";

// The kinds that sync are these and no others. The other kinds the API has (`language`, `mode`, `palette`, `noteLabels`, `pitchCheck`) are per device on purpose.
// `plan` is another the API has, and no longer synced: it was the one choice of plan of versions before the planned instances, one item with the id `_`. This
// version neither reads, writes nor deletes it, so a device that still has the old version goes on using it untouched (docs/sync.md); it is the
// reason the planned instances have a kind of their own and not the old one with a new shape, which an old device would take for a plan it can read.

interface Element {
  /** The item id, or `undefined` when this element cannot be an item. */
  id: string | undefined;
  value: unknown;
}

interface Adapter {
  kind: Exclude<Kind, "checkins">;
  store: Store;
  /** The items of a store's value. */
  elements(value: unknown): Element[];
  /** The value with an element put in: replaced where its id is, or added at the end. */
  put(current: unknown, id: string, value: unknown): unknown;
  /** The value without the element of `id`; `undefined` for a single value, which has no element left. */
  remove(current: unknown, id: string): unknown;
  /** Whether a pulled value is one this kind's item can have. The store's own check of the whole value follows. */
  accepts(id: string, value: unknown): boolean;
}

const storeNamed = (name: string): Store => STORES.find((store) => store.name === name) as Store;
const listOf = (current: unknown): unknown[] => (Array.isArray(current) ? current : []);
const idOf = (element: unknown): string | undefined => (isObject(element) && typeof element["id"] === "string" ? element["id"] : undefined);

/** A list of objects with an `id` of their own (routines, saved exercises, planned instances, the singer's plans): one item each, with that id, which the API's alphabet already allows. */
const keyed = (kind: "myExercises" | "routines" | "planned" | "myPlans"): Adapter => ({
  kind,
  store: storeNamed(kind),
  elements: (value) => listOf(value).map((element) => ({ id: ITEM_ID.test(idOf(element) ?? "") ? idOf(element) : undefined, value: element })),
  put(current, id, value) {
    const list = listOf(current);
    return list.some((element) => idOf(element) === id) ? list.map((element) => (idOf(element) === id ? value : element)) : [...list, value];
  },
  remove: (current, id) => listOf(current).filter((element) => idOf(element) !== id),
  accepts: (id, value) => isObject(value) && value["id"] === id,
});

const single = (kind: "range"): Adapter => ({
  kind,
  store: storeNamed(kind),
  elements: (value) => (value === undefined ? [] : [{ id: SINGLE_ID, value }]),
  put: (_current, _id, value) => value,
  remove: () => undefined,
  accepts: (id) => id === SINGLE_ID,
});

const ADAPTERS: readonly Adapter[] = [
  keyed("myExercises"),
  {
    kind: "favourites",
    store: storeNamed("favourites"),
    elements: (value) => listOf(value).map((element) => ({ id: typeof element === "string" ? encodeItemId(element) : undefined, value: element })),
    put: (current, _id, value) => (listOf(current).includes(value) ? listOf(current) : [...listOf(current), value]),
    remove: (current, id) => listOf(current).filter((element) => typeof element !== "string" || encodeItemId(element) !== id),
    accepts: (id, value) => typeof value === "string" && encodeItemId(value) === id,
  },
  keyed("routines"),
  keyed("planned"),
  keyed("myPlans"),
  single("range"),
];

/** The keys of `localStorage` whose change can be a change of something that syncs. */
export const WATCHED_KEYS: readonly string[] = ADAPTERS.map((adapter) => adapter.store.key);

type Read = { ok: true; value: unknown } | { ok: false };

// ---- the record -------------------------------------------------------------------------------------------

/** What an item was when it last synced: `[updatedAt, digest, pending]`. The digest is "" for a deleted item, and a check-in's is CHECKIN_DIGEST. `pending` is 1 for a change not yet sent, 2 for an item the account does not have yet. */
type Entry = [number, string, (1 | 2)?];

const CHECKIN_DIGEST = "c";

interface SyncRecord {
  version: 1;
  /** The account this record is of. */
  sub: string;
  /** The cursor the last pull ended at. */
  cursor: number;
  items: Record<string, Entry>;
  /** Items the account would not take, as `[digest, code]`: kept on this device, and not sent again until the value changes or the visitor presses Sync now. */
  refused: Record<string, [string, string]>;
  /** The account is full: items it does not have yet are not sent. */
  full?: true;
  /** A different account signed in on a device with data: nothing is sent or pulled until the visitor chooses. */
  ask?: true;
  /** The visitor chose to replace this device's data with the account's: done on the next run. */
  replace?: true;
  /** A first run of this record has finished: before it, a single value (the range) this device has yields to the one the account holds. */
  synced?: true;
  /**
   * This record has read the `planned` kind: it was made, or its cursor was taken back to 0 once, by a version that knows it. A record
   * without it is one an older version made, whose cursor went past the `planned` items it did not read, so the first run of this
   * version reads the account again from the start.
   */
  planned?: true;
  /** The same for the `myPlans` kind, which a version before it never read: a record without it has its cursor taken back to 0 once. */
  myPlans?: true;
}

const freshRecord = (sub: string): SyncRecord => ({ version: 1, sub, cursor: 0, items: {}, refused: {}, planned: true, myPlans: true });

const isEntry = (value: unknown): value is Entry =>
  Array.isArray(value) &&
  (value.length === 2 || (value.length === 3 && (value[2] === 1 || value[2] === 2))) &&
  typeof value[0] === "number" &&
  Number.isFinite(value[0]) &&
  typeof value[1] === "string";

function isRecord(value: unknown): value is SyncRecord {
  if (!isObject(value) || value["version"] !== 1 || typeof value["sub"] !== "string" || typeof value["cursor"] !== "number") return false;
  const { items, refused } = value;
  return (
    isObject(items) &&
    Object.values(items).every(isEntry) &&
    isObject(refused) &&
    Object.values(refused).every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string")
  );
}

const keyOf = (kind: string, id: string): string => `${kind}/${id}`;

/** The kind of the planned instances. A tombstone of one is the account's answer for a device that has the instance too: it stays stopped. */
const PLANNED_KIND: Kind = "planned";

/** The items that are the whole of a store. */
const SINGLE_KEYS: readonly string[] = ["range"].map((kind) => keyOf(kind, SINGLE_ID));
const splitKey = (key: string): [string, string] => {
  const at = key.indexOf("/");
  return [key.slice(0, at), key.slice(at + 1)];
};

// ---- the environment and what is reported -----------------------------------------------------------------

/** Everything the module takes from the browser, so a test runs it with a fake API, clock, storages and locks. */
export interface SyncEnv {
  /** The API's base URL, with no trailing slash; `undefined` when the site was built without it. */
  baseUrl: string | undefined;
  /** Whether the site was built with the sign-in values (auth.ts). */
  isConfigured: () => boolean;
  /** Whether a session is stored on this device: instant, no network. */
  signedIn: () => boolean;
  /** The access token for the API, or `undefined` when signed out (auth.ts). */
  getAccessToken: () => Promise<string | undefined>;
  /** Ends the session on this device (auth.ts), without leaving the page: for an account that was deleted on another device. */
  signOut: () => void;
  /** The device's `localStorage`. */
  storage: Keeper | undefined;
  /** The site's IndexedDB; the browser's when left out. */
  idb?: Factory;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Calls `callback` after `ms`; returns the function that cancels it. */
  timer: (callback: () => void, ms: number) => () => void;
  locks: Locks | undefined;
  online: () => boolean;
  /** Registers the page's reasons to look again: a store written here or in another tab, the tab shown, the network back, the session changed. */
  watch: (notify: () => void) => void;
  /** Tells the page that these `localStorage` keys were written by a sync, so the pages that show them can read them again. */
  announce: (keys: readonly string[]) => void;
}

export type SyncState = "off" | "idle" | "signedOut" | "syncing" | "synced" | "offline" | "busy" | "error" | "choose" | "suspended" | "finishDeletion";

/** Items kept on this device only, by why. */
export interface Kept {
  tooLarge: number;
  /** The account would not take them (a value it refused, a time it did not believe, an id it could not hold). */
  refused: number;
  /** The account is full. */
  full: number;
}

export interface SyncStatus {
  state: SyncState;
  /** When the last run finished well, in milliseconds since the epoch. */
  syncedAt?: number;
  kept: Kept;
  /** Pulled changes of the last run that were not written because their value is not one the store can hold. */
  skipped: number;
  /** For `error`: the API's code, or `unreachable`, `storage`, `token`. For `signedOut`: `account_deleted` when the account was deleted on another device. */
  code?: string;
}

export type AccountChoice = "merge" | "replace";

const noKept = (): Kept => ({ tooLarge: 0, refused: 0, full: 0 });

/** The API refused one request for what it holds (a 400, 413 or 422): a thing about an item, reported by its code, and not tried again. */
class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${status} ${code}`);
  }
}
/** Any other answer that is neither well nor passes (a 401 that stays, a 404, a reply that is not what the API says): the run ends. */
class Failed extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
class Unreachable extends Error {}
class Busy extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
class SignedOut extends Error {}
/** The API refused a write with 403 `account_deleted`: the account's deletion has begun (on another device, or on this one and stopped) and its token is still valid for a while. */
class AccountDeleted extends Error {}
class Suspended extends Error {}
class StorageFailure extends Error {}

interface Local {
  key: string;
  kind: Kind;
  id: string;
  value: unknown;
  hash: string;
}

interface Snapshot {
  items: Map<string, Local>;
  /** The kinds that could be read. A kind that could not is left alone: it is not a delete, and nothing is written to it. */
  readable: Set<Kind>;
  kept: Map<string, "tooLarge" | "refused">;
}

interface Payload {
  key: string;
  kind: string;
  id: string;
  updatedAt: number;
  hash: string;
  value?: unknown;
  deleted: boolean;
  pending: 1 | 2;
}

interface Change {
  kind: string;
  id: string;
  updatedAt: number;
  deleted: boolean;
  cursor: number;
  value?: unknown;
}

interface Outcome {
  kind: string;
  id: string;
  applied: boolean;
  updatedAt: number;
  deleted: boolean;
  cursor: number;
}

const isOutcome = (value: unknown): value is Outcome =>
  isObject(value) &&
  typeof value["kind"] === "string" &&
  typeof value["id"] === "string" &&
  typeof value["applied"] === "boolean" &&
  typeof value["updatedAt"] === "number" &&
  typeof value["deleted"] === "boolean" &&
  typeof value["cursor"] === "number";

const isChange = (value: unknown): value is Change =>
  isObject(value) &&
  typeof value["kind"] === "string" &&
  typeof value["id"] === "string" &&
  typeof value["updatedAt"] === "number" &&
  typeof value["deleted"] === "boolean" &&
  typeof value["cursor"] === "number";

const sizeOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

const errorCode = (body: unknown): string => {
  const error = isObject(body) ? body["error"] : undefined;
  return isObject(error) && typeof error["code"] === "string" ? error["code"] : "error";
};

/** A sync over `env`. The page's own is below; a test makes one with a fake API. */
export function createSync(env: SyncEnv) {
  const enabled = env.baseUrl !== undefined && env.baseUrl !== "" && env.storage !== undefined && env.isConfigured();
  const events = new EventTarget();
  let status: SyncStatus = { state: !enabled ? "off" : env.signedIn() ? "syncing" : "signedOut", kept: noKept(), skipped: 0 };
  let inflight: Promise<unknown> | undefined;
  let again = false;
  let forceNext = false;
  let suspended = false;
  /** Lets go of the lock `suspend()` holds; `undefined` when it holds none. */
  let releaseLock: (() => void) | undefined;
  let started = false;
  let cancelDebounce: (() => void) | undefined;
  let cancelRetry: (() => void) | undefined;
  let failures = 0;
  /** The account was deleted on another device and this page signed out for it: the status keeps saying so until the visitor signs in again. */
  let accountDeleted = false;

  const set = (next: Partial<SyncStatus>): void => {
    status = { ...status, ...next };
    events.dispatchEvent(new Event("status"));
  };

  // ---- the record

  const readRecord = (): SyncRecord | undefined => {
    try {
      const raw = env.storage?.getItem(RECORD_KEY);
      if (!raw) return undefined;
      const value: unknown = JSON.parse(raw);
      return isRecord(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };

  /**
   * Whether the record was kept. Most saves are best effort, but a run must not send anything on a record it could not keep: the next
   * run would find none, stamp the whole device as new and push it over what other devices changed since (`runOnce` saves before pushing).
   * SIMPLIFIED: the record is one JSON text of about 100 bytes an item, rewritten after each batch and each page: at the account's 5000
   * items that is about half a megabyte of localStorage. Upgrade path: keep it in IndexedDB, one record per item.
   */
  const saveRecord = (record: SyncRecord): boolean => {
    try {
      env.storage?.setItem(RECORD_KEY, JSON.stringify(record));
      return true;
    } catch {
      return false;
    }
  };

  const dropRecord = (): void => {
    try {
      env.storage?.removeItem(RECORD_KEY);
    } catch {
      // Nothing was kept that could be removed.
    }
  };

  // ---- the stores

  const readStore = (store: Store): Read => {
    try {
      const raw = env.storage?.getItem(store.key);
      if (raw === null || raw === undefined) return { ok: true, value: undefined };
      const value = store.parse(raw);
      return store.check(value, {}) ? { ok: true, value } : { ok: false };
    } catch {
      return { ok: false };
    }
  };

  const writeStore = (store: Store, value: unknown): void => {
    if (!env.storage) throw new StorageFailure("no storage");
    if (value === undefined) env.storage.removeItem(store.key);
    else env.storage.setItem(store.key, store.stringify(value));
  };

  const readHistory = async (): Promise<CheckinRecord[] | undefined> => {
    try {
      return await readCheckins(env.storage, env.idb);
    } catch {
      return undefined;
    }
  };

  /**
   * What this device holds, as items. SIMPLIFIED: every run reads the whole check-in history to find the records the account does not
   * have, and a pull that adds check-ins rewrites it. Fine for thousands of records of a few hundred bytes; upgrade path: look at the
   * newest records first, or keep a count in the record.
   */
  async function snapshot(): Promise<Snapshot> {
    // The plan of older versions is moved into the list first, so it is read, sent and replaced like the rest.
    if (env.storage) migratePlan(env.storage);
    const items = new Map<string, Local>();
    const readable = new Set<Kind>();
    const kept = new Map<string, "tooLarge" | "refused">();
    const add = (kind: Kind, id: string | undefined, value: unknown, hash: string, label: string): void => {
      if (id === undefined) return void kept.set(`${kind}?${label}`, "refused");
      const key = keyOf(kind, id);
      if (items.has(key)) return;
      if (sizeOf(value) > MAX_VALUE_BYTES) return void kept.set(key, "tooLarge");
      items.set(key, { key, kind, id, value, hash });
    };
    for (const adapter of ADAPTERS) {
      const read = readStore(adapter.store);
      if (!read.ok) continue;
      readable.add(adapter.kind);
      adapter.elements(read.value).forEach((element, index) => add(adapter.kind, element.id, element.value, digest(element.value), String(index)));
    }
    const history = await readHistory();
    if (history) {
      readable.add("checkins");
      for (const record of history) add("checkins", checkinId(record), record, CHECKIN_DIGEST, "");
    }
    return { items, readable, kept };
  }

  // ---- the run

  const stamp = (entry: Entry | undefined): number => Math.max(env.now(), (entry?.[0] ?? 0) + 1);

  /** Finds the local changes: what differs from the record is stamped and marked pending; an element that is gone is a delete. */
  function detect(record: SyncRecord, snap: Snapshot): void {
    for (const local of snap.items.values()) {
      const entry = record.items[local.key];
      const refused = record.refused[local.key];
      if (refused && refused[0] !== local.hash) delete record.refused[local.key];
      if (local.kind === "checkins") {
        if (!entry) record.items[local.key] = [stamp(undefined), CHECKIN_DIGEST, 2];
      } else if (!entry) {
        record.items[local.key] = [stamp(undefined), local.hash, 2];
      } else if (entry[1] !== local.hash) {
        record.items[local.key] = [stamp(entry), local.hash, entry[2] === 2 ? 2 : 1];
      }
    }
    for (const [key, entry] of Object.entries(record.items)) {
      const [kind] = splitKey(key);
      // Check-ins are only ever added: one that is gone from this device (a restore) is not deleted from the account.
      if (kind === "checkins" || !snap.readable.has(kind as Kind) || snap.items.has(key) || snap.kept.has(key) || entry[1] === "") continue;
      if (entry[2] === 2) delete record.items[key];
      else record.items[key] = [stamp(entry), "", 1];
      delete record.refused[key];
    }
  }

  const keptOf = (record: SyncRecord, snap: Snapshot): Kept => {
    const kept = noKept();
    for (const reason of snap.kept.values()) kept[reason] += 1;
    for (const [key, [hash, code]] of Object.entries(record.refused)) {
      if (snap.items.get(key)?.hash === hash) kept[code === "limit_reached" ? "full" : "refused"] += 1;
    }
    return kept;
  };

  // ---- requests

  const backoff = (attempt: number): number => Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt);

  const retryAfter = (response: Response, attempt: number): number => {
    const header = Number(response.headers.get("retry-after"));
    return Number.isFinite(header) && header > 0 ? Math.min(RETRY_AFTER_CAP_MS, header * 1000) : backoff(attempt);
  };

  /**
   * One call to the API. A 429, a 503 (which says how long to wait), any other 5xx, a 409 and a network failure are tried again after a
   * growing wait, up to ATTEMPTS times; a 401 once more with a fresh token. Anything else is the API saying no: an `ApiError` with its code.
   */
  async function api(method: string, path: string, body?: unknown): Promise<unknown> {
    let unauthorized = false;
    for (let attempt = 0; ; attempt++) {
      if (suspended) throw new Suspended();
      const token = await env.getAccessToken();
      if (token === undefined) throw new SignedOut();
      let response: Response;
      try {
        response = await env.fetch(`${env.baseUrl}${path}`, {
          method,
          headers: body === undefined ? { authorization: `Bearer ${token}` } : { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        if (attempt + 1 >= ATTEMPTS) throw new Unreachable();
        await env.sleep(backoff(attempt));
        continue;
      }
      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch {
        parsed = undefined;
      }
      if (response.ok) return parsed;
      if (response.status === 401 && !unauthorized) {
        unauthorized = true;
        continue;
      }
      if (response.status === 429 || response.status === 409 || response.status >= 500) {
        const code = response.status === 429 ? "too_many_requests" : errorCode(parsed);
        if (attempt + 1 >= ATTEMPTS) throw new Busy(code);
        await env.sleep(retryAfter(response, attempt));
        continue;
      }
      const code = errorCode(parsed);
      if (response.status === 403 && code === "account_deleted") throw new AccountDeleted();
      if (response.status === 400 || response.status === 413 || response.status === 422) throw new ApiError(response.status, code);
      throw new Failed(response.status === 401 ? "unauthorized" : code);
    }
  }

  const wire = (payload: Payload): Record<string, unknown> =>
    payload.deleted
      ? { kind: payload.kind, id: payload.id, updatedAt: payload.updatedAt, deleted: true }
      : { kind: payload.kind, id: payload.id, updatedAt: payload.updatedAt, value: payload.value };

  const sendOne = async (payload: Payload): Promise<unknown> =>
    payload.deleted
      ? api("DELETE", `/items/${payload.kind}/${encodeURIComponent(payload.id)}?updatedAt=${payload.updatedAt}`)
      : api("PUT", `/items/${payload.kind}/${encodeURIComponent(payload.id)}`, { value: payload.value, updatedAt: payload.updatedAt });

  // ---- push

  const pendingPayloads = (record: SyncRecord, snap: Snapshot): Payload[] => {
    const out: Payload[] = [];
    for (const [key, entry] of Object.entries(record.items)) {
      if (!entry[2]) continue;
      const refused = record.refused[key];
      if (refused && refused[0] === entry[1]) continue;
      const [kind, id] = splitKey(key);
      if (entry[1] === "") {
        out.push({ key, kind, id, updatedAt: entry[0], hash: "", deleted: true, pending: entry[2] });
        continue;
      }
      const local = snap.items.get(key);
      if (!local || local.hash !== entry[1]) continue;
      out.push({ key, kind, id, updatedAt: entry[0], hash: entry[1], value: local.value, deleted: false, pending: entry[2] });
    }
    const timeOf = (payload: Payload): number => Date.parse((payload.value as CheckinRecord).at);
    // The small stores first, so a full account has them; then the check-ins, newest first.
    return [...out.filter((payload) => payload.kind !== "checkins"), ...out.filter((payload) => payload.kind === "checkins").sort((a, b) => timeOf(b) - timeOf(a))];
  };

  /** How many items the account holds as far as this device knows: every item of the record that is not still waiting to be created. */
  const held = (record: SyncRecord): number => Object.values(record.items).filter((entry) => entry[2] !== 2).length;

  async function push(record: SyncRecord, snap: Snapshot, adopt: Set<string>, pullFrom: { at: number }): Promise<void> {
    let queue = pendingPayloads(record, snap);
    const refuse = (payload: Payload, code: string): void => void (record.refused[payload.key] = [payload.hash, code]);
    /** Takes out of the queue what the account has no room for: nothing new when it is full, and no new check-in past the reserve. */
    const dropNew = (): void => {
      let room = ITEM_LIMIT - ITEM_RESERVE - held(record);
      queue = queue.filter((payload) => {
        if (payload.pending !== 2) return true;
        const stop = record.full === true || (payload.kind === "checkins" && room-- <= 0);
        if (stop) refuse(payload, "limit_reached");
        return !stop;
      });
    };
    const ack = (payload: Payload, answer: unknown): void => {
      if (!isOutcome(answer)) throw new Failed("bad_response");
      const entry = record.items[payload.key];
      if (!entry) return;
      record.items[payload.key] = [answer.updatedAt, entry[1]];
      delete record.refused[payload.key];
      // Not applied: the account holds a change at least as late as ours, and that is what this device takes. It comes with the pull.
      if (!answer.applied) {
        adopt.add(payload.key);
        pullFrom.at = Math.min(pullFrom.at, answer.cursor - 1);
      }
    };
    const isolate = async (payload: Payload): Promise<void> => {
      if (record.full && payload.pending === 2) return refuse(payload, "limit_reached");
      try {
        ack(payload, await sendOne(payload));
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.code === "limit_reached") record.full = true;
        refuse(payload, error.code);
      }
    };

    let sent = false;
    dropNew();
    while (queue.length > 0) {
      const chunk = queue.splice(0, BATCH);
      if (sent) await env.sleep(BATCH_PACE_MS);
      sent = true;
      try {
        const answer = await api("POST", "/items/batch", { items: chunk.map(wire) });
        const results = isObject(answer) && Array.isArray(answer["results"]) ? (answer["results"] as unknown[]) : [];
        for (const payload of chunk) {
          const result = results.find((one) => isOutcome(one) && one.kind === payload.kind && one.id === payload.id);
          if (result !== undefined) ack(payload, result);
        }
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (chunk.length === 1) {
          // Nothing to tell apart: this is the item the account would not take.
          if (error.code === "limit_reached") record.full = true;
          refuse(chunk[0] as Payload, error.code);
        } else {
          // One bad item, or one too many for the account, refuses the whole batch and the answer does not say which: send them one at a
          // time, so the rest gets through. Once the account is full, only what it already has is still sent.
          for (const payload of chunk) {
            await env.sleep(PAGE_PACE_MS);
            await isolate(payload);
          }
        }
      }
      dropNew();
      saveRecord(record);
    }
  }

  // ---- pull

  interface Applied {
    applied: number;
    skipped: number;
    deferred: boolean;
    touched: Set<string>;
  }

  const wins = (record: SyncRecord, change: Change, adopt: Set<string>): boolean => {
    const key = keyOf(change.kind, change.id);
    const entry = record.items[key];
    if (!entry) return true;
    return change.updatedAt > entry[0] || (adopt.has(key) && change.updatedAt >= entry[0]);
  };

  /** Whether the store holds a change of this element that the record has not seen yet: made on this device while the run was going. */
  const changedMeanwhile = (adapter: Adapter, current: unknown, id: string, entry: Entry | undefined): boolean => {
    const element = adapter.elements(current).find((one) => one.id === id);
    if (!element) return entry !== undefined && entry[1] !== "";
    return entry === undefined || entry[1] !== digest(element.value);
  };

  /** Writes pulled changes into the stores, each by last change wins, through the store's own check. Never throws. */
  async function applyChanges(record: SyncRecord, changes: readonly Change[], adopt: Set<string>, yielding: ReadonlySet<string>): Promise<Applied> {
    const out: Applied = { applied: 0, skipped: 0, deferred: false, touched: new Set() };
    for (const adapter of ADAPTERS) {
      // A value this device has and the account has too: the account's is taken whatever the times, and an account that deleted a range holds none. An instance it deleted stays deleted.
      const mine = changes.filter(
        (change) => change.kind === adapter.kind && (yielding.has(keyOf(change.kind, change.id)) ? !change.deleted || change.kind === PLANNED_KIND : wins(record, change, adopt)),
      );
      if (mine.length === 0) continue;
      const read = readStore(adapter.store);
      if (!read.ok) {
        out.deferred = true;
        continue;
      }
      let current = read.value;
      let changed = false;
      const done: [Change, string][] = [];
      for (const change of mine) {
        const entry = record.items[keyOf(change.kind, change.id)];
        if (!yielding.has(keyOf(change.kind, change.id)) && changedMeanwhile(adapter, current, change.id, entry)) continue;
        if (change.deleted) {
          if (current !== undefined) {
            const next = adapter.remove(current, change.id);
            if (canonical(next) !== canonical(current)) {
              current = next;
              changed = true;
            }
          }
          done.push([change, ""]);
          continue;
        }
        if (!adapter.accepts(change.id, change.value)) {
          out.skipped += 1;
          continue;
        }
        const next = adapter.put(current, change.id, change.value);
        if (!adapter.store.check(next, {})) {
          out.skipped += 1;
          continue;
        }
        if (canonical(next) !== canonical(current)) {
          current = next;
          changed = true;
        }
        done.push([change, digest(change.value)]);
      }
      if (changed) {
        try {
          writeStore(adapter.store, current);
        } catch {
          out.deferred = true;
          continue;
        }
        out.touched.add(adapter.store.key);
      }
      for (const [change, hash] of done) {
        const key = keyOf(change.kind, change.id);
        record.items[key] = [change.updatedAt, hash];
        delete record.refused[key];
        out.applied += 1;
      }
    }
    const history = changes.filter((change) => change.kind === "checkins" && !change.deleted && wins(record, change, adopt));
    if (history.length > 0) {
      const fresh: Change[] = [];
      for (const change of history) {
        if (isCheckins([change.value]) && checkinId(change.value as CheckinRecord) === change.id) fresh.push(change);
        else out.skipped += 1;
      }
      if (fresh.length > 0) {
        try {
          await modify<CheckinRecord>(
            OBJECT_STORES.checkins,
            (stored) => {
              const present = new Set(stored.filter((record) => isCheckins([record])).map(checkinId));
              const add = fresh.filter((change) => !present.has(change.id)).map((change) => change.value as CheckinRecord);
              if (add.length === 0) return undefined;
              const all = [...stored, ...add];
              return all.every((one) => isCheckins([one])) ? all.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) : all;
            },
            env.idb,
          );
          for (const change of fresh) {
            record.items[keyOf("checkins", change.id)] = [change.updatedAt, CHECKIN_DIGEST];
            out.applied += 1;
          }
        } catch {
          out.deferred = true;
        }
      }
    }
    return out;
  }

  /** One page of the account's changes after `since`. */
  async function page(since: number): Promise<{ items: Change[]; cursor: number; more: boolean }> {
    const answer = await api("GET", `/items?since=${since}&limit=${PAGE}`);
    if (!isObject(answer) || !Array.isArray(answer["items"]) || typeof answer["cursor"] !== "number" || typeof answer["more"] !== "boolean")
      throw new Failed("bad_response");
    return { items: (answer["items"] as unknown[]).filter(isChange), cursor: answer["cursor"], more: answer["more"] };
  }

  async function pull(record: SyncRecord, from: number, adopt: Set<string>, tally: Applied, yielding: ReadonlySet<string> = new Set()): Promise<void> {
    let since = from;
    let blocked = false;
    let empty = 0;
    for (let first = true; ; first = false) {
      if (!first) await env.sleep(PAGE_PACE_MS);
      const got = await page(since);
      const result = await applyChanges(record, got.items, adopt, yielding);
      tally.applied += result.applied;
      tally.skipped += result.skipped;
      result.touched.forEach((key) => tally.touched.add(key));
      // A change that could not be written is asked for again next time, so the cursor stays where it was from the first such page on.
      if (result.deferred) blocked = true;
      if (!blocked) record.cursor = Math.max(record.cursor, got.cursor);
      saveRecord(record);
      if (!got.more) return;
      empty = got.items.length === 0 && got.cursor <= since ? empty + 1 : 0;
      if (empty >= 20) return;
      since = got.cursor;
    }
  }

  /** Replaces this device's synced data with the account's: reads all of it first, so a failure leaves the device as it was. */
  async function replaceFromAccount(record: SyncRecord, tally: Applied): Promise<void> {
    const all = new Map<string, Change>();
    let since = 0;
    let cursor = 0;
    for (let first = true, empty = 0; ; first = false) {
      if (!first) await env.sleep(PAGE_PACE_MS);
      const got = await page(since);
      for (const change of got.items) {
        const key = keyOf(change.kind, change.id);
        const before = all.get(key);
        if (!before || change.updatedAt >= before.updatedAt) all.set(key, change);
      }
      cursor = Math.max(cursor, got.cursor);
      if (!got.more) break;
      empty = got.items.length === 0 && got.cursor <= since ? empty + 1 : 0;
      if (empty >= 20) break;
      since = got.cursor;
    }
    const items: Record<string, Entry> = {};
    const writes: [Store, unknown][] = [];
    for (const adapter of ADAPTERS) {
      let current: unknown = undefined;
      for (const change of all.values()) {
        if (change.kind !== adapter.kind) continue;
        const key = keyOf(change.kind, change.id);
        if (change.deleted) {
          items[key] = [change.updatedAt, ""];
          continue;
        }
        if (!adapter.accepts(change.id, change.value)) {
          tally.skipped += 1;
          continue;
        }
        const next = adapter.put(current, change.id, change.value);
        if (!adapter.store.check(next, {})) {
          tally.skipped += 1;
          continue;
        }
        current = next;
        items[key] = [change.updatedAt, digest(change.value)];
      }
      writes.push([adapter.store, current]);
    }
    const history: CheckinRecord[] = [];
    for (const change of all.values()) {
      if (change.kind !== "checkins" || change.deleted) continue;
      if (isCheckins([change.value]) && checkinId(change.value as CheckinRecord) === change.id) {
        history.push(change.value as CheckinRecord);
        items[keyOf("checkins", change.id)] = [change.updatedAt, CHECKIN_DIGEST];
      } else tally.skipped += 1;
    }
    history.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    try {
      await replaceAll(OBJECT_STORES.checkins, history, env.idb);
      for (const [store, value] of writes) writeStore(store, value);
    } catch {
      throw new StorageFailure("replace");
    }
    record.items = items;
    record.synced = true;
    record.refused = {};
    record.cursor = cursor;
    delete record.full;
    delete record.replace;
    tally.applied += Object.keys(items).length;
    ADAPTERS.forEach((adapter) => tally.touched.add(adapter.store.key));
  }

  // ---- one run

  const locked = async <T>(work: () => Promise<T>): Promise<T> => {
    const locks = env.locks;
    if (!locks) return work();
    let ran = false;
    try {
      return await locks.request(SYNC_LOCK, () => {
        ran = true;
        return work();
      });
    } catch (error) {
      if (ran) throw error;
      return work();
    }
  };

  async function runOnce(): Promise<void> {
    const forced = forceNext;
    forceNext = false;
    if (suspended) return;
    if (!env.signedIn()) return signedOut();
    accountDeleted = false;
    set({ state: "syncing" });
    const token = await env.getAccessToken();
    // A session that is stored but has no usable token is one that could not be refreshed just now (offline): it is tried again.
    if (token === undefined) return env.signedIn() ? fail("offline", "token") : signedOut();
    const sub = subOf(token);
    if (sub === undefined) return set({ state: "error", code: "token" });
    if (!env.online()) return fail("offline", "unreachable");

    const tally: Applied = { applied: 0, skipped: 0, deferred: false, touched: new Set() };
    let record = readRecord();
    try {
      const snap = await snapshot();
      if (record !== undefined && record.sub !== sub) {
        // Another account on a device that has data of the last one's: keep the data, start over, and ask.
        record = freshRecord(sub);
        if (snap.items.size > 0) record.ask = true;
        saveRecord(record);
      }
      record ??= freshRecord(sub);
      if (record.ask) return set({ state: "choose", code: undefined });
      if (forced) {
        record.refused = {};
        delete record.full;
      }
      const adopt = new Set<string>();
      // A record of an older version: its cursor is past `planned` items that it never read, so what other devices planned or changed
      // meanwhile would never reach this one. Read the account again from the start, once; what the record knows is a no-op under `wins`.
      const upgraded = record.planned !== true;
      // The same for the singer's plans (`myPlans`): the ids of those are their own, so nothing of theirs has to wait for the account on the first run.
      if (upgraded || record.myPlans !== true) {
        record.planned = true;
        record.myPlans = true;
        record.cursor = 0;
      }
      if (record.replace) {
        await replaceFromAccount(record, tally);
      } else {
        detect(record, snap);
        if (!saveRecord(record)) throw new StorageFailure("record");
        // A first sync of a device: the range is a single value, so what the device has must not overwrite what the account
        // already holds (an old range on a phone that signs in after the laptop). They wait while the account is read; whatever it holds
        // none of is sent with the rest.
        // The instances that are new on this device wait too, on a first sync and on the first run of this version on an old record
        // (`upgraded`): the one migrated from the single plan has the id it has on every device, and is stamped with the time of this run,
        // so sent first it would win over what another device changed or stopped since. The account's copy is taken, a stop included.
        const waiting = new Map<string, Entry>();
        for (const [key, entry] of Object.entries(record.items)) {
          const held = !record.synced && SINGLE_KEYS.includes(key);
          const migrated = (!record.synced || upgraded) && key.startsWith(`${PLANNED_KIND}/`);
          if (entry[2] === 2 && (held || migrated)) {
            waiting.set(key, entry);
            delete record.items[key];
          }
        }
        if (waiting.size > 0) {
          try {
            await pull(record, record.cursor, adopt, tally, new Set(waiting.keys()));
          } finally {
            for (const [key, entry] of waiting) record.items[key] ??= entry;
          }
        }
        const pullFrom = { at: record.cursor };
        await push(record, snap, adopt, pullFrom);
        await pull(record, Math.max(0, pullFrom.at), adopt, tally);
        record.synced = true;
      }
      saveRecord(record);
      if (tally.touched.size > 0) env.announce([...tally.touched]);
      failures = 0;
      set({ state: "synced", syncedAt: env.now(), kept: keptOf(record, snap), skipped: tally.skipped, code: undefined });
    } catch (error) {
      if (record) saveRecord(record);
      if (tally.touched.size > 0) env.announce([...tally.touched]);
      if (error instanceof Suspended) return set({ state: "suspended" });
      if (error instanceof AccountDeleted) return ownDeletion(sub) ? finishDeletion() : deletedElsewhere();
      if (error instanceof SignedOut) return env.signedIn() ? fail("offline", "token") : signedOut();
      if (error instanceof Unreachable) return fail("offline", "unreachable");
      if (error instanceof Busy) return fail("busy", error.code);
      if (error instanceof ApiError || error instanceof Failed) return fail("error", error.code);
      return fail("error", error instanceof StorageFailure ? "storage" : "internal");
    }
  }

  /** No session: the status says so, and why when the account was deleted on another device. */
  function signedOut(): void {
    set({ state: "signedOut", code: accountDeleted ? "account_deleted" : undefined });
  }

  /** Whether this device began the deletion of the account `sub` and has not finished it (`DELETING_KEY`). */
  function ownDeletion(sub: string): boolean {
    try {
      return env.storage?.getItem(DELETING_KEY) === sub;
    } catch {
      return false;
    }
  }

  /**
   * The refusal is the marker of a deletion this device began and did not finish (the page was closed in the middle, a step failed): the
   * visitor is still signed in, and must be able to press Delete my account again. So the runs stop for this page, as `suspend()` does,
   * the session and the record stay, and the status says what to do. Nothing more is sent until the page is reloaded.
   */
  function finishDeletion(): void {
    suspended = true;
    cancelDebounce?.();
    cancelRetry?.();
    failures = 0;
    again = false;
    set({ state: "finishDeletion", code: undefined });
  }

  /**
   * The API said 403 `account_deleted`: the account's deletion began on another device, and this device's token is still good for the
   * hour or so the API keeps the account refused. No retry, no further request: the runs stop, this device signs out (auth.ts, as after
   * any sign-out: what is stored here stays) and forgets the record, as the device that deleted the account does, so the next sign-in
   * is that of a new device. The status is set first, so a page that watches the session sees why it ended.
   */
  function deletedElsewhere(): void {
    accountDeleted = true;
    cancelDebounce?.();
    cancelRetry?.();
    failures = 0;
    again = false;
    signedOut();
    dropRecord();
    env.signOut();
  }

  /** A run that could not finish: say so, and try again after a wait that grows, unless the network coming back asks sooner. */
  function fail(state: "offline" | "busy" | "error", code: string): void {
    set({ state, code });
    failures += 1;
    cancelRetry?.();
    if (suspended) return;
    cancelRetry = env.timer(() => void request(), Math.min(RETRY_RUN_CAP_MS, RETRY_RUN_MS * 2 ** (failures - 1)));
  }

  /** Runs, or asks the run in flight to run once more when it ends. */
  function request(): Promise<SyncStatus> {
    if (!enabled || suspended) return Promise.resolve(status);
    if (inflight) {
      again = true;
      return inflight.then(() => status);
    }
    cancelDebounce?.();
    cancelRetry?.();
    const loop = async (): Promise<void> => {
      do {
        again = false;
        try {
          await locked(runOnce);
        } catch {
          set({ state: "error", code: "internal" });
        }
      } while (again && !suspended);
    };
    inflight = loop().finally(() => void (inflight = undefined));
    return inflight.then(() => status);
  }

  const notify = (): void => {
    if (!enabled || suspended) return;
    cancelDebounce?.();
    cancelDebounce = env.timer(() => void request(), DEBOUNCE_MS);
  };

  return {
    events,

    /** Whether the site was built to sync (the sign-in values and the API's address). When it was not, nothing here does anything. */
    isEnabled: (): boolean => enabled,

    getStatus: (): SyncStatus => status,

    /** Calls `listener(status)` when the status changes. Returns the function that stops it. */
    onStatus(listener: (next: SyncStatus) => void): () => void {
      const handler = (): void => listener(status);
      events.addEventListener("status", handler);
      return () => events.removeEventListener("status", handler);
    },

    /** Starts watching: a first run soon after load, and a run after the reasons `env.watch` knows. Once. */
    start(): void {
      if (!enabled || started) return;
      started = true;
      env.watch(notify);
      env.timer(() => void request(), START_DELAY_MS);
    },

    /** Looks again after a change: soon, and once for any number of changes in a row. */
    notify,

    /** The "Sync now" button: a run now, which also tries again what the account refused before. */
    syncNow(): Promise<SyncStatus> {
      forceNext = true;
      return request();
    },

    /**
     * What the visitor chose when a different account signed in on a device with data: `merge` sends this device's data to the account,
     * `replace` makes this device hold what the account holds. Does nothing when no choice is waiting.
     */
    async resolveAccount(choice: AccountChoice): Promise<SyncStatus> {
      if (!enabled || suspended) return status;
      await (inflight ?? Promise.resolve());
      await locked(async () => {
        const record = readRecord();
        if (!record?.ask) return;
        delete record.ask;
        if (choice === "replace") record.replace = true;
        saveRecord(record);
      });
      return request();
    },

    /**
     * For deleting the account (#33): stops the runs, waits for the one in flight to end, and refuses every request to the API until the
     * page is reloaded. With Web Locks it also holds the lock of the runs for good, so no other tab writes either. Resolves when no
     * request of this site is in flight.
     */
    async suspend(): Promise<void> {
      if (!enabled) return;
      suspended = true;
      cancelDebounce?.();
      cancelRetry?.();
      await (inflight ?? Promise.resolve());
      set({ state: "suspended" });
      const locks = env.locks;
      if (!locks) return;
      await new Promise<void>((held) => {
        locks
          .request(SYNC_LOCK, () => {
            held();
            return new Promise<void>((release) => void (releaseLock = release));
          })
          .catch(held);
      });
    },

    /**
     * Forgets what this device synced: the record goes, so the next sign-in treats the device as new. The data stays. It also lets go of
     * the lock `suspend()` took, which is for after a deletion that went through: another tab of the browser, signed in again as a new
     * account, can then sync. This page stays suspended until it is reloaded. After a deletion that failed, `forget()` is not called and
     * the lock stays held.
     */
    forget(): void {
      releaseLock?.();
      releaseLock = undefined;
      dropRecord();
      set({ state: !enabled ? "off" : suspended ? "suspended" : env.signedIn() ? "idle" : "signedOut", kept: noKept(), skipped: 0, syncedAt: undefined, code: undefined });
    },
  };
}

export type Sync = ReturnType<typeof createSync>;

// ---- the page's own ---------------------------------------------------------------------------------------

const attempt = <T>(get: () => T): T | undefined => {
  try {
    return get();
  } catch {
    return undefined;
  }
};

/** The API's address the build wrote into the page (layouts/_partials/auth-config.html): https, or http for a server on this machine. */
export function readApiBase(doc: Pick<Document, "getElementById">): string | undefined {
  try {
    const text = doc.getElementById("auth-config")?.textContent;
    if (!text) return undefined;
    const raw = (JSON.parse(text) as Record<string, unknown>)["apiBaseUrl"];
    if (typeof raw !== "string" || raw === "") return undefined;
    const url = new URL(raw);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return undefined;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return undefined;
  }
}

function pageEnv(): SyncEnv {
  const page = typeof window !== "undefined";
  /** True while `announce` fires the events that tell the pages of a pulled change: they are not a reason to look again. */
  let announcing = false;
  return {
    baseUrl: page ? readApiBase(document) : undefined,
    isConfigured,
    signedIn: () => getSession().signedIn,
    getAccessToken,
    signOut: () => signOut({ stay: true }),
    storage: page ? attempt(() => localStorage) : undefined,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    timer: (callback, ms) => {
      const id = setTimeout(callback, ms);
      return () => clearTimeout(id);
    },
    locks: page ? (attempt(() => navigator.locks) as Locks | undefined) : undefined,
    online: () => typeof navigator === "undefined" || navigator.onLine !== false,
    watch(notify) {
      document.addEventListener(CHANGED, notify);
      document.addEventListener(RANGE_EVENT, () => announcing || notify());
      // Only a write by another tab: the ones this module announces itself are not trusted events, and need no run.
      window.addEventListener("storage", (event) => {
        if (event.isTrusted && (event.key === null || WATCHED_KEYS.includes(event.key))) notify();
      });
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && notify());
      window.addEventListener("online", notify);
      window.addEventListener("pageshow", (event) => event.persisted && notify());
      onChange(notify);
    },
    announce(keys) {
      announcing = true;
      try {
        for (const key of keys) {
          window.dispatchEvent(new StorageEvent("storage", { key, storageArea: attempt(() => localStorage) ?? null }));
          if (key === KEYS.range) document.dispatchEvent(new Event(RANGE_EVENT));
        }
      } finally {
        announcing = false;
      }
    },
  };
}

/** A page holds more than one script that imports this module (every page's, and the settings page's), each with its own copy: they share one sync. */
const SHARED = Symbol.for("singing-practice:sync");
const page = (): Sync => {
  const holder = globalThis as { [SHARED]?: Sync };
  return (holder[SHARED] ??= createSync(pageEnv()));
};

export const isEnabled = (): boolean => page().isEnabled();
export const getStatus = (): SyncStatus => page().getStatus();
export const onStatus = (listener: (status: SyncStatus) => void): (() => void) => page().onStatus(listener);
export const syncNow = (): Promise<SyncStatus> => page().syncNow();
export const resolveAccount = (choice: AccountChoice): Promise<SyncStatus> => page().resolveAccount(choice);
export const suspend = (): Promise<void> => page().suspend();
export const forget = (): void => page().forget();

/** For deleting an account: remembers on this device that the deletion of the account of `token` began, until `clearDeleting()`. Best effort. */
export function markDeleting(token: string): void {
  const sub = subOf(token);
  if (sub !== undefined) attempt(() => localStorage.setItem(DELETING_KEY, sub));
}

/** For deleting an account: the deletion went through, so there is nothing to finish. */
export const clearDeleting = (): void => void attempt(() => localStorage.removeItem(DELETING_KEY));

if (typeof window !== "undefined" && typeof document !== "undefined") page().start();
