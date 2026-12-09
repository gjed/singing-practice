import { parse } from "@singing-practice/engine";

/*
 * An in-memory API that follows docs/api.md for the items routes, as the sync tests' other end: the cursor (strictly growing, with the
 * trailing last page), last change wins with an equal time losing, tombstones, a batch of at most 25 checked whole before anything is
 * stored, the limits, the error shape and codes, and a clock more than a day ahead refused. A test scripts failures with `script`.
 */

const KINDS = new Set(["language", "mode", "palette", "noteLabels", "range", "myExercises", "favourites", "routines", "plan", "pitchCheck", "checkins"]);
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

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const fault = (status: number, code: string, message = code): Response => json(status, { error: { code, message } });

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
  /** What the server's clock says. */
  clock: () => number = () => Date.now();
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
    if (sub === undefined) return json(401, { message: "Unauthorized" });
    try {
      return this.route(method, url, body, this.account(sub));
    } catch (error) {
      if (error instanceof Refusal) return error.response;
      throw error;
    }
  };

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
    if (typeof kind !== "string" || !KINDS.has(kind)) throw new Refusal(fault(400, "bad_request", "kind must be one of the kinds"));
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
