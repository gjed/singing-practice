import { createHash } from "node:crypto";
import { parse } from "@singing-practice/engine";

/*
 * An in-memory API that follows docs/api.md for the items routes, as the sync tests' other end: the cursor (strictly growing, with the
 * trailing last page), last change wins with an equal time losing, tombstones, a batch of at most 25 checked whole before anything is
 * stored, the limits, the error shape and codes, and a clock more than a day ahead refused. A test scripts failures with `script`.
 *
 * It also has the profile and the gallery (the gallery tests' other end): publishing under a display name, the public list newest first
 * in cursor pages, `GET /gallery/mine` with the hidden ones flagged and an index that can lag, unpublishing (which keeps a hidden entry),
 * and reports: the one answer for an entry that is the caller's own, hidden or unknown, a repeat that is `204` and counts once, three
 * accounts that hide, and the two allowances (`429 rate_limited` with `Retry-After`).
 */

const KINDS = new Set(["language", "mode", "palette", "noteLabels", "range", "myExercises", "favourites", "routines", "plan", "planned", "myPlans", "pitchCheck", "checkins"]);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 24 * 60 * 60 * 1000;

export interface StoredItem {
  kind: string;
  id: string;
  updatedAt: number;
  deleted: boolean;
  cursor: number;
  value?: unknown;
}

interface Account {
  seq: number;
  items: Map<string, StoredItem>;
}

export interface Call {
  method: string;
  path: string;
  sub: string | undefined;
  /** The items of a batch, `kind/id`, or the item of a single write. */
  keys: string[];
}

const base64url = (text: string): string => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** An access token the fake API reads the account from; the signature is not checked, as a test needs no signature. */
export const tokenFor = (sub: string): string => `${base64url("{}")}.${base64url(JSON.stringify({ sub, client_id: "client" }))}.signature`;

const subOf = (header: string | null): string | undefined => {
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  const payload = token?.split(".")[1];
  if (!payload) return undefined;
  const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: string };
  return claims.sub;
};

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export const fault = (status: number, code: string, message = code, headers: Record<string, string> = {}, extra: Record<string, unknown> = {}): Response =>
  json(status, { error: { code, message, ...extra } }, headers);

/** The handler's `429 rate_limited`: the account did this too often, and `Retry-After` is the seconds left of its window. */
export const rateLimited = (retryAfter = 1800): Response => fault(429, "rate_limited", "too many, try again later", { "retry-after": String(retryAfter) });

/** A page of the public list as the API sends it, for a test that scripts one. */
export const galleryPage = (entries: unknown[], cursor?: string): Response => json(200, cursor === undefined ? { entries } : { entries, cursor });

export const throttled = (): Response => json(429, { message: "Too Many Requests" });
export const unavailable = (retryAfter = "2"): Response => json(503, { error: { code: "unavailable", message: "out of capacity" } }, { "retry-after": retryAfter });
export const conflict = (): Response => fault(409, "conflict", "another change of this account got in first: try again");
export const network = Symbol("network down");

type Scripted = Response | typeof network | undefined;

interface Change {
  kind: string;
  id: string;
  updatedAt: number;
  value?: unknown;
  deleted: boolean;
}

/** One gallery entry as the fake holds it. The owner and the reporters are never sent. */
export interface GalleryRecord {
  id: string;
  ownerSub: string;
  title: string;
  text: string;
  publishedAt: string;
  status: "visible" | "hidden";
  /** The accounts that reported it, and how many reports count towards hiding it. */
  reporters: Set<string>;
  reports: number;
  /** Whether `GET /gallery/mine` already sees it: its index lags the table by a moment. */
  indexed: boolean;
  seq: number;
}

const HOUR = 60 * 60 * 1000;
const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ ._'-][\p{L}\p{M}\p{N}]+)*$/u;
const ENTRY_ID = /^[A-Za-z0-9_-]{22}$/;
export const REASONS = ["offensive", "spam", "broken", "other"];

class Refusal extends Error {
  constructor(readonly response: Response) {
    super("refused");
  }
}

export class FakeApi {
  readonly accounts = new Map<string, Account>();
  readonly calls: Call[] = [];
  /** The most items an account keeps, tombstones counted. */
  limit = 5000;
  /** The kinds it takes: a test removes one to be an API that was deployed before the site began to send it. */
  readonly kinds = new Set(KINDS);
  /** What the server's clock says. */
  clock: () => number = () => Date.now();
  /** The display names, by account. */
  readonly profiles = new Map<string, string>();
  /** Every gallery entry, hidden ones too, by id. */
  readonly entries = new Map<string, GalleryRecord>();
  /** The accounts whose deletion began, as the API's marker has it (api/src/account.ts): their writes are refused with `403 account_deleted`, their reads answered. */
  readonly deleted = new Set<string>();
  /** Whether an entry published from now on is missing from `GET /gallery/mine` until `settle`. */
  mineLags = false;
  /** The most entries an account keeps published (hidden ones included), the most it publishes an hour and reports a day. */
  publishedLimit = 50;
  publishPerHour = 20;
  reportsPerDay = 10;
  /** Reports from distinct accounts that hide an entry. */
  reportsToHide = 3;
  private entrySeq = 0;
  private readonly allowance = new Map<string, { start: number; count: number }>();
  /** Answers handed out before the real ones, one per call, in order: a Response, `network` to fail the request, or `undefined` to let it through. */
  script: ((call: Call) => Scripted)[] = [];

  account = (sub: string): Account => {
    let account = this.accounts.get(sub);
    if (!account) {
      account = { seq: 0, items: new Map() };
      this.accounts.set(sub, account);
    }
    return account;
  };

  /** What the server holds for an item, or `undefined`. */
  item = (sub: string, kind: string, id: string): StoredItem | undefined => this.accounts.get(sub)?.items.get(`${kind}/${id}`);

  /** Every item of an account, tombstones included, by cursor. */
  all = (sub: string): StoredItem[] => [...(this.accounts.get(sub)?.items.values() ?? [])].sort((a, b) => a.cursor - b.cursor);

  /** Writes an item directly, as another client would have: last change wins as for any write. */
  seed = (sub: string, kind: string, id: string, updatedAt: number, value?: unknown): void => {
    this.apply(this.account(sub), [{ kind, id, updatedAt, value, deleted: value === undefined }]);
  };

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const sub = subOf(headers.get("authorization"));
    const call: Call = { method, path: `${url.pathname}${url.search}`, sub, keys: [] };
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    if (url.pathname === "/items/batch" && body && Array.isArray(body["items"]))
      call.keys = (body["items"] as { kind?: string; id?: string }[]).map((item) => `${item.kind}/${item.id}`);
    else if (url.pathname.startsWith("/items/")) call.keys = [url.pathname.slice("/items/".length)];
    this.calls.push(call);
    // Yields, so that two runs that are not serialised would interleave their calls.
    await Promise.resolve();
    const scripted = this.script.shift()?.(call);
    if (scripted === network) throw new TypeError("Failed to fetch");
    if (scripted) return scripted;
    if (sub !== undefined && this.deleted.has(sub) && this.writes(method, url.pathname)) return fault(403, "account_deleted", "this account was deleted, so nothing more can be written to it");
    const galleryAnswer = this.galleryRoute(method, url, body, sub);
    if (galleryAnswer) return galleryAnswer;
    if (sub === undefined) return json(401, { message: "Unauthorized" });
    try {
      return this.route(method, url, body, this.account(sub));
    } catch (error) {
      if (error instanceof Refusal) return error.response;
      throw error;
    }
  };

  /** The routes that write, which the API refuses for a deleted account; `DELETE /gallery/{id}` and `DELETE /me` are not among them. */
  private writes = (method: string, path: string): boolean =>
    (method === "PUT" || method === "DELETE" ? /^\/items\/[^/]+\/[^/]+$/.test(path) : false) ||
    (method === "POST" && (path === "/items/batch" || path === "/gallery" || /^\/gallery\/[^/]+\/report$/.test(path))) ||
    (method === "PUT" && path === "/profile");

  /** Entries become visible to `GET /gallery/mine`: the index caught up. */
  settle = (): void => {
    for (const entry of this.entries.values()) entry.indexed = true;
  };

  /** Hides an entry as the maintainer does (`vex admin hide`), or shows it again (`restore`), which also resets its reports. */
  hide = (id: string): void => void ((this.entries.get(id) as GalleryRecord).status = "hidden");
  restore = (id: string): void => {
    const entry = this.entries.get(id) as GalleryRecord;
    entry.status = "visible";
    // The reports already made stay with their reporters, so they still cannot report it again; the count starts over.
    entry.reports = 0;
  };

  /** The entry of `text` published by `sub`, or `undefined`. */
  entryOf = (sub: string, text: string): GalleryRecord | undefined => this.entries.get(this.idOf(sub, text));

  private idOf = (sub: string, text: string): string => createHash("sha256").update(`${sub}\n${text}`).digest("base64url").slice(0, 22);

  private count = (key: string, limit: number, window: number): number | undefined => {
    const now = this.clock();
    const held = this.allowance.get(key);
    const current = held && now - held.start < window ? held : { start: now, count: 0 };
    this.allowance.set(key, current);
    return current.count >= limit ? Math.max(1, Math.ceil((current.start + window - now) / 1000)) : undefined;
  };

  private spend = (key: string): void => void (this.allowance.get(key) as { count: number }).count++;

  private publicEntry = (entry: GalleryRecord, withStatus = false) => ({
    id: entry.id,
    displayName: this.profiles.get(entry.ownerSub) ?? "",
    title: entry.title,
    text: entry.text,
    publishedAt: entry.publishedAt,
    ...(withStatus ? { status: entry.status } : {}),
  });

  private galleryRoute(method: string, url: URL, body: Record<string, unknown> | undefined, sub: string | undefined): Response | undefined {
    const path = url.pathname;
    if (path !== "/profile" && path !== "/gallery" && !path.startsWith("/gallery/")) return undefined;
    const open = method === "GET" && path !== "/gallery/mine" && path !== "/profile";
    if (sub === undefined && !open) return json(401, { message: "Unauthorized" });
    if (path === "/profile") return this.profileRoute(method, body, sub as string);
    if (path === "/gallery" && method === "GET") return this.galleryList(url);
    if (path === "/gallery" && method === "POST") return this.publish(body, sub as string);
    if (path === "/gallery/mine" && method === "GET") {
      const own = [...this.entries.values()].filter((entry) => entry.ownerSub === sub && entry.indexed).sort((a, b) => b.seq - a.seq);
      return json(200, { entries: own.map((entry) => this.publicEntry(entry, true)) });
    }
    const match = /^\/gallery\/([^/]+?)(\/report)?$/.exec(path);
    if (!match) return fault(404, "not_found");
    const id = decodeURIComponent(match[1] as string);
    if (match[2] && method === "POST") return this.report(id, body, sub as string);
    if (!match[2] && method === "GET") {
      const entry = this.entries.get(id);
      return entry && entry.status === "visible" ? json(200, { entry: this.publicEntry(entry) }) : fault(404, "not_found");
    }
    if (!match[2] && method === "DELETE") {
      const entry = this.entries.get(id);
      if (!entry || entry.ownerSub !== sub) return fault(404, "not_found");
      // A hidden entry stays, so that unpublishing and publishing the same text again cannot undo a hide.
      if (entry.status === "visible") this.entries.delete(id);
      return new Response(null, { status: 204 });
    }
    return fault(404, "not_found");
  }

  private profileRoute(method: string, body: Record<string, unknown> | undefined, sub: string): Response {
    if (method === "GET") return json(200, { displayName: this.profiles.get(sub) ?? null });
    if (method !== "PUT") return fault(404, "not_found");
    const raw = body?.["displayName"];
    const name = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
    if (name.length < 2 || name.length > 32 || !NAME.test(name))
      return fault(400, "bad_request", "displayName must be 2 to 32 characters: letters, numbers and single spaces, dots, underscores, apostrophes or hyphens, with no @");
    this.profiles.set(sub, name);
    return json(200, { displayName: name });
  }

  private galleryList(url: URL): Response {
    const limit = Number(url.searchParams.get("limit") ?? "20");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) return fault(400, "bad_request", "limit must be 1 to 50");
    const cursor = url.searchParams.get("cursor");
    let from = 0;
    if (cursor !== null) {
      from = Number(atob(cursor.replace(/-/g, "+").replace(/_/g, "/")).replace(/^after:/, ""));
      if (!Number.isInteger(from) || from < 0) return fault(400, "bad_request", "cursor is not one this API gave");
    }
    const visible = [...this.entries.values()].filter((entry) => entry.status === "visible").sort((a, b) => b.seq - a.seq);
    const page = visible.slice(from, from + limit);
    const next = from + limit < visible.length ? base64url(`after:${from + limit}`) : undefined;
    return galleryPage(page.map((entry) => this.publicEntry(entry)), next);
  }

  private publish(body: Record<string, unknown> | undefined, sub: string): Response {
    const text = body?.["text"];
    if (typeof text !== "string") return fault(400, "bad_request", "text must be a string of .vex");
    if (!this.profiles.has(sub)) return fault(422, "profile_required", "set a display name first");
    if (new TextEncoder().encode(text).length > 16 * 1024) return fault(413, "too_large", "the .vex text is at most 16 KiB");
    const parsed = parse(text);
    if (!parsed.ok) return fault(422, "invalid_vex", "the .vex text has errors", {}, { details: parsed.errors.slice(0, 20) });
    const existing = this.entryOf(sub, text);
    if (existing) return json(200, { entry: this.publicEntry(existing, true) });
    const kept = [...this.entries.values()].filter((entry) => entry.ownerSub === sub).length;
    if (kept >= this.publishedLimit) return fault(422, "limit_reached", `an account keeps at most ${this.publishedLimit} published exercises`);
    const wait = this.count(`publish/${sub}`, this.publishPerHour, HOUR);
    if (wait !== undefined) return rateLimited(wait);
    this.spend(`publish/${sub}`);
    const id = this.idOf(sub, text);
    const entry: GalleryRecord = {
      id,
      ownerSub: sub,
      title: parsed.exercise.title,
      text,
      publishedAt: new Date(this.clock()).toISOString(),
      status: "visible",
      reporters: new Set(),
      reports: 0,
      indexed: !this.mineLags,
      seq: ++this.entrySeq,
    };
    this.entries.set(id, entry);
    return json(201, { entry: this.publicEntry(entry, true) });
  }

  private report(id: string, body: Record<string, unknown> | undefined, sub: string): Response {
    const reason = body?.["reason"];
    if (typeof reason !== "string" || !REASONS.includes(reason)) return fault(400, "bad_request", "reason must be one of offensive, spam, broken, other");
    const entry = ENTRY_ID.test(id) ? this.entries.get(id) : undefined;
    // One answer for an entry that is the caller's own, hidden, unknown or malformed, so nothing says which.
    if (!entry || entry.ownerSub === sub || entry.status !== "visible") return fault(404, "not_found");
    if (entry.reporters.has(sub)) return new Response(null, { status: 204 });
    const wait = this.count(`report/${sub}`, this.reportsPerDay, 24 * HOUR);
    if (wait !== undefined) return rateLimited(wait);
    this.spend(`report/${sub}`);
    entry.reporters.add(sub);
    entry.reports += 1;
    if (entry.reports >= this.reportsToHide) entry.status = "hidden";
    return new Response(null, { status: 204 });
  }

  private route(method: string, url: URL, body: Record<string, unknown> | undefined, account: Account): Response {
    if (method === "GET" && url.pathname === "/items") return this.list(url, account);
    if (method === "POST" && url.pathname === "/items/batch") {
      const items = body?.["items"];
      if (!Array.isArray(items) || items.length === 0 || items.length > 25) throw new Refusal(fault(400, "bad_request", "items must be a list of 1 to 25 items"));
      const changes = items.map((item: unknown) => this.change(item));
      if (new Set(changes.map((change) => `${change.kind}/${change.id}`)).size !== changes.length)
        throw new Refusal(fault(400, "bad_request", "an item appears twice in the batch"));
      const { results, latest } = this.apply(account, changes);
      return json(200, { results, latest });
    }
    const match = /^\/items\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (match && (method === "PUT" || method === "DELETE")) {
      const kind = decodeURIComponent(match[1] as string);
      const id = decodeURIComponent(match[2] as string);
      const raw = method === "PUT" ? { ...body, kind, id } : { kind, id, updatedAt: Number(url.searchParams.get("updatedAt")), deleted: true };
      const { results, latest } = this.apply(account, [this.change(raw)]);
      return json(200, { ...(results[0] as object), latest });
    }
    return fault(404, "not_found");
  }

  private list(url: URL, account: Account): Response {
    const since = Number(url.searchParams.get("since") ?? "0");
    const limit = Number(url.searchParams.get("limit") ?? "50");
    if (!Number.isSafeInteger(since) || since < 0) return fault(400, "bad_request", "since must be a whole number from 0 to 9007199254740991");
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return fault(400, "bad_request", "limit must be 1 to 100");
    const after = [...account.items.values()].filter((item) => item.cursor > since).sort((a, b) => a.cursor - b.cursor);
    const items = after.slice(0, limit);
    const more = after.length > limit;
    const last = items.at(-1)?.cursor;
    // The last page trails the newest item by up to a batch, and never goes below `since`.
    const cursor = last === undefined ? since : more ? last : Math.max(since, last - 25);
    return json(200, { items, cursor, more });
  }

  private change(raw: unknown): Change {
    if (typeof raw !== "object" || raw === null) throw new Refusal(fault(400, "bad_request", "each item must be an object"));
    const item = raw as Record<string, unknown>;
    const { kind, id, updatedAt } = item;
    if (typeof kind !== "string" || !this.kinds.has(kind)) throw new Refusal(fault(400, "bad_request", "kind must be one of the kinds"));
    if (typeof id !== "string" || !ID.test(id)) throw new Refusal(fault(400, "bad_request", "id must be 1 to 64 letters, numbers, hyphens or underscores"));
    if (typeof updatedAt !== "number" || !Number.isSafeInteger(updatedAt) || updatedAt < 0)
      throw new Refusal(fault(400, "bad_request", "updatedAt must be a whole number of milliseconds since the epoch"));
    if (updatedAt > this.clock() + DAY) throw new Refusal(fault(400, "bad_request", "updatedAt is in the future: check the clock of the device"));
    if (item["deleted"] === true) return { kind, id, updatedAt, deleted: true };
    const value = item["value"];
    if (value === undefined || value === null) throw new Refusal(fault(400, "bad_request", "value must be present and not null"));
    if (new TextEncoder().encode(JSON.stringify(value)).length > 96 * 1024) throw new Refusal(fault(413, "too_large", "value is at most 96 KiB as JSON"));
    if (kind === "myExercises") {
      if (typeof value !== "object" || Array.isArray(value)) throw new Refusal(fault(400, "bad_request", "a myExercises value must be an object"));
      const text = (value as Record<string, unknown>)["text"];
      if (typeof text !== "string") throw new Refusal(fault(400, "bad_request", "text must be a string of .vex"));
      if (text.length > 64 * 1024) throw new Refusal(fault(413, "too_large", "the .vex text is at most 64 KiB"));
      if (!parse(text).ok) throw new Refusal(fault(422, "invalid_vex", "the .vex text has errors"));
    }
    return { kind, id, updatedAt, value, deleted: false };
  }

  private apply(account: Account, changes: readonly Change[]) {
    let cursor = account.seq;
    let added = 0;
    const puts: StoredItem[] = [];
    const results: { kind: string; id: string; applied: boolean; updatedAt: number; deleted: boolean; cursor: number }[] = [];
    for (const change of changes) {
      const key = `${change.kind}/${change.id}`;
      const current = account.items.get(key);
      if (current && change.updatedAt <= current.updatedAt) {
        results.push({ kind: current.kind, id: current.id, applied: false, updatedAt: current.updatedAt, deleted: current.deleted, cursor: current.cursor });
        continue;
      }
      cursor += 1;
      if (!current) added += 1;
      const item: StoredItem = { kind: change.kind, id: change.id, updatedAt: change.updatedAt, deleted: change.deleted, cursor };
      if (!change.deleted) item.value = change.value;
      puts.push(item);
      results.push({ kind: item.kind, id: item.id, applied: true, updatedAt: item.updatedAt, deleted: item.deleted, cursor });
    }
    if (account.items.size + added > this.limit) throw new Refusal(fault(422, "limit_reached", `an account keeps at most ${this.limit} items, deletions included`));
    for (const item of puts) account.items.set(`${item.kind}/${item.id}`, item);
    account.seq = cursor;
    return { results, latest: cursor };
  }
}
