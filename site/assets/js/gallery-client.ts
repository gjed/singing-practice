import { getAccessToken, getSession, isConfigured, signOut } from "./auth";
import type { Keeper } from "./auth";

/*
 * The community gallery's client (docs/gallery.md): the calls of docs/api.md's Gallery and Profile sections, and what the page needs
 * to say about each answer. No DOM and no engine. `createGallery(env)` is the whole thing over a fake `fetch`, token source and
 * storage, the way `createAuth(env)` is; the page's own instance is `gallery()` at the bottom.
 *
 * Nothing here throws at a page. Every call answers with a value: what happened, as a small tagged object, and never a message,
 * since the words are the page's (gallery-view.ts). Off (the build has no sign-in values or no API address) it makes no call at all.
 * Reading the gallery needs no session and sends no token; every other call is authenticated, and with no session it is not made.
 *
 * The API's two waits are handled here. A `503` carries a `Retry-After` and is tried again a few times. A `429` of the gateway has
 * none and is the route being called too fast by everyone together: it is answered as `busy`, with no loop. A `429` of the handler
 * (`rate_limited`) is the account's own allowance, with its wait in seconds, and is told to the visitor.
 *
 * A `403` with the code `account_deleted` (the account was deleted on another device, and its token is still valid for a while) is
 * the signed-out state: this device signs out, and this page makes no further authenticated request. No retry, and no wording of its
 * own: the page's signed-out wording applies.
 */

/** Where the entries this device has reported are kept, in `localStorage`. Not a `singing-practice.` key on purpose: those are the backed-up ones (store-keys.ts). */
export const REPORTED_KEY = "singing-practice-device.reported";

/** The most reported ids kept on the device; the oldest go first. It is a convenience for the button, and the API stays the authority. */
export const REPORTED_MAX = 200;

/** The four reasons of a report, and all of them: there is no free text. */
export const REASONS = ["offensive", "spam", "broken", "other"] as const;
export type Reason = (typeof REASONS)[number];

export const PAGE_SIZE = 20;
/** How many pages in a row that come back empty while the API still gives a cursor are followed before the list is taken to be at its end. */
export const EMPTY_PAGES_MAX = 5;
export const EMPTY_PAGE_PACE_MS = 400;
/** How many times a call is made when the table is out of capacity (`503`). */
export const UNAVAILABLE_ATTEMPTS = 3;
export const UNAVAILABLE_WAIT_MS = 2000;
export const RETRY_AFTER_CAP_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 30_000;
/** The API's limits that the page words: published exercises an account keeps, and the text of one in bytes. */
export const PUBLISH_LIMIT = 50;
export const PUBLISH_MAX_BYTES = 16 * 1024;
/** Details of an `invalid_vex` the page lists. The API sends at most 20. */
export const DETAILS_MAX = 20;

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** An entry as the API sends it. `status` is only on the caller's own (`GET /gallery/mine` and the answer of a publish). */
export interface Entry {
  id: string;
  displayName: string;
  title: string;
  text: string;
  /** ISO 8601, UTC. */
  publishedAt: string;
  status?: "visible" | "hidden";
}

export interface Detail {
  line: number;
  column: number;
  message: string;
}

/** Why a call did not get its answer. `off` and `signedOut` mean that no request was made. */
export type Failure =
  | { kind: "off" }
  | { kind: "signedOut" }
  | { kind: "offline" }
  | { kind: "busy" }
  | { kind: "unavailable" }
  | { kind: "rate_limited"; retryAfter: number | undefined }
  | { kind: "failed"; status: number; code: string };

export type Page = { kind: "ok"; entries: Entry[]; cursor: string | undefined };
export type Published = { kind: "published" | "already"; entry: Entry } | { kind: "profile_required" } | { kind: "invalid_vex"; details: Detail[] } | { kind: "limit_reached" } | { kind: "too_large" };
export type Named = { kind: "named"; displayName: string } | { kind: "bad_name"; message: string };
export type Removed = { kind: "removed" } | { kind: "gone" };
export type Reported = { kind: "reported" } | { kind: "gone" };

/** Everything the module takes from the browser, so a test runs it with a fake API, token source and storage. */
export interface GalleryEnv {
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
  /** The device's `localStorage`, for the ids reported here. */
  device: Keeper | undefined;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  online: () => boolean;
}

interface Reply {
  status: number;
  body: unknown;
  code: string;
  message: string;
  details: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** An entry from the API's JSON, or `undefined` for anything that is not one: a list that holds a bad entry shows the others. */
export function asEntry(value: unknown): Entry | undefined {
  if (!isObject(value)) return undefined;
  const { id, displayName, title, text, publishedAt, status } = value;
  if (typeof id !== "string" || !ID.test(id) || typeof displayName !== "string" || typeof title !== "string" || typeof text !== "string") return undefined;
  if (typeof publishedAt !== "string" || !Number.isFinite(Date.parse(publishedAt))) return undefined;
  if (status !== undefined && status !== "visible" && status !== "hidden") return undefined;
  return { id, displayName, title, text, publishedAt, ...(status === undefined ? {} : { status }) };
}

const entriesOf = (value: unknown): Entry[] => (Array.isArray(value) ? value.map(asEntry).filter((entry): entry is Entry => entry !== undefined) : []);

const detailsOf = (value: unknown): Detail[] =>
  (Array.isArray(value) ? value : [])
    .filter((item): item is Detail => isObject(item) && Number.isInteger(item["line"]) && Number.isInteger(item["column"]) && typeof item["message"] === "string")
    .slice(0, DETAILS_MAX)
    .map(({ line, column, message }) => ({ line, column, message }));

/** The ids reported on this device, oldest first, or none when nothing usable is stored. */
export function readReported(storage: Pick<Keeper, "getItem"> | undefined): string[] {
  try {
    const raw = storage?.getItem(REPORTED_KEY);
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && ID.test(id)).slice(-REPORTED_MAX) : [];
  } catch {
    return [];
  }
}

/** A gallery client over `env`. The page's own is `gallery()` below; a test makes one with a fake API. */
export function createGallery(env: GalleryEnv) {
  const enabled = (): boolean => env.isConfigured() && env.baseUrl !== undefined;
  /** The API said the account was deleted: nothing more is sent for it from this page. */
  let accountDeleted = false;

  const retryAfterOf = (response: Response): number | undefined => {
    const header = Number(response.headers.get("retry-after"));
    return Number.isFinite(header) && header > 0 ? header : undefined;
  };

  /**
   * One call to the API: a reply (an answer that says something about the request: a `2xx`, or a `400`, `404`, `413` or `422` the
   * caller words), or the reason there is none. A `503` is tried again after its `Retry-After`; a `401` once more with a fresh token.
   */
  async function call(method: string, path: string, options: { body?: unknown; auth: boolean }): Promise<Reply | Failure> {
    if (!enabled()) return { kind: "off" };
    if (options.auth && (accountDeleted || !env.signedIn())) return { kind: "signedOut" };
    if (!env.online()) return { kind: "offline" };
    let unauthorized = false;
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = {};
      if (options.auth) {
        const token = await env.getAccessToken();
        if (token === undefined) return { kind: "signedOut" };
        headers["authorization"] = `Bearer ${token}`;
      }
      if (options.body !== undefined) headers["content-type"] = "application/json";
      let response: Response;
      try {
        response = await env.fetch(`${env.baseUrl}${path}`, {
          method,
          headers,
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        return { kind: "offline" };
      }
      let body: unknown;
      try {
        body = response.status === 204 ? undefined : await response.json();
      } catch {
        body = undefined;
      }
      const error = isObject(body) && isObject(body["error"]) ? body["error"] : undefined;
      const code = typeof error?.["code"] === "string" ? error["code"] : "";
      if (response.ok) return { status: response.status, body, code, message: "", details: undefined };
      if (response.status === 401) {
        if (!options.auth) return { kind: "failed", status: 401, code: "unauthorized" };
        if (unauthorized) return { kind: "signedOut" };
        unauthorized = true;
        continue;
      }
      if (response.status === 403 && code === "account_deleted" && options.auth) {
        accountDeleted = true;
        env.signOut();
        return { kind: "signedOut" };
      }
      if (response.status === 429) return code === "rate_limited" ? { kind: "rate_limited", retryAfter: retryAfterOf(response) } : { kind: "busy" };
      if (response.status === 503) {
        if (attempt + 1 >= UNAVAILABLE_ATTEMPTS) return { kind: "unavailable" };
        await env.sleep(Math.min(RETRY_AFTER_CAP_MS, (retryAfterOf(response) ?? UNAVAILABLE_WAIT_MS / 1000) * 1000));
        continue;
      }
      if ([400, 404, 413, 422].includes(response.status)) {
        return { status: response.status, body, code, message: typeof error?.["message"] === "string" ? error["message"] : "", details: error?.["details"] };
      }
      return { kind: "failed", status: response.status, code: code || "error" };
    }
  }

  const isReply = (value: Reply | Failure): value is Reply => "status" in value;
  const unexpected = (reply: Reply): Failure => ({ kind: "failed", status: reply.status, code: reply.code || "unexpected" });

  /** One page of the public list, newest first. It needs no session and sends no token. */
  async function list(cursor?: string): Promise<Page | Failure> {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (cursor !== undefined) query.set("cursor", cursor);
    const reply = await call("GET", `/gallery?${query.toString()}`, { auth: false });
    if (!isReply(reply)) return reply;
    if (reply.status !== 200 || !isObject(reply.body)) return unexpected(reply);
    const next = reply.body["cursor"];
    return { kind: "ok", entries: entriesOf(reply.body["entries"]), cursor: typeof next === "string" && next !== "" ? next : undefined };
  }

  const remember = (id: string): void => {
    try {
      const next = [...readReported(env.device).filter((known) => known !== id), id].slice(-REPORTED_MAX);
      env.device?.setItem(REPORTED_KEY, JSON.stringify(next));
    } catch {
      // The button then says "Report" again on the next visit; the API ignores a repeat.
    }
  };

  return {
    /** Whether the build has the sign-in values and the API's address. When it does not, every call answers `off` and makes no request. */
    enabled,
    signedIn: (): boolean => enabled() && env.signedIn(),

    /**
     * The next page of the gallery after `cursor` (the first with none). A page can come back empty while the API still gives a cursor:
     * the next is asked for, up to EMPTY_PAGES_MAX pages in a row, and then the list is taken to be at its end. An answer with entries,
     * or with no cursor, is returned as it is.
     */
    async page(cursor?: string): Promise<Page | Failure> {
      let from = cursor;
      for (let empty = 0; ; empty++) {
        const result = await list(from);
        if (result.kind !== "ok" || result.entries.length > 0 || result.cursor === undefined) return result;
        if (empty + 1 >= EMPTY_PAGES_MAX) return { kind: "ok", entries: [], cursor: undefined };
        from = result.cursor;
        await env.sleep(EMPTY_PAGE_PACE_MS);
      }
    },

    /** The caller's own entries, newest first, hidden ones flagged. The index lags the table by a moment: an entry just published is added from the answer of `publish`. */
    async mine(): Promise<{ kind: "ok"; entries: Entry[] } | Failure> {
      const reply = await call("GET", "/gallery/mine", { auth: true });
      if (!isReply(reply)) return reply;
      if (reply.status !== 200 || !isObject(reply.body)) return unexpected(reply);
      return { kind: "ok", entries: entriesOf(reply.body["entries"]) };
    },

    /** Publishes `.vex` text under the caller's display name. `201` is `published`, `200` is `already` (the same text is there). */
    async publish(text: string): Promise<Published | Failure> {
      const reply = await call("POST", "/gallery", { body: { text }, auth: true });
      if (!isReply(reply)) return reply;
      if (reply.status === 201 || reply.status === 200) {
        const entry = isObject(reply.body) ? asEntry(reply.body["entry"]) : undefined;
        return entry ? { kind: reply.status === 201 ? "published" : "already", entry } : unexpected(reply);
      }
      if (reply.status === 413) return { kind: "too_large" };
      if (reply.status === 422 && reply.code === "profile_required") return { kind: "profile_required" };
      if (reply.status === 422 && reply.code === "invalid_vex") return { kind: "invalid_vex", details: detailsOf(reply.details) };
      if (reply.status === 422 && reply.code === "limit_reached") return { kind: "limit_reached" };
      return unexpected(reply);
    },

    /** Sets the display name. A name the API refuses is `bad_name` with its message, for the field. */
    async setName(displayName: string): Promise<Named | Failure> {
      const reply = await call("PUT", "/profile", { body: { displayName }, auth: true });
      if (!isReply(reply)) return reply;
      if (reply.status === 200 && isObject(reply.body) && typeof reply.body["displayName"] === "string") return { kind: "named", displayName: reply.body["displayName"] };
      if (reply.status === 400) return { kind: "bad_name", message: reply.message };
      return unexpected(reply);
    },

    /**
     * Unpublishes the caller's own entry. `removed` is `204`; the API answers the same for an entry that is hidden and keeps it, so the
     * page decides from the entry's status what it now shows. `gone` is `404`: nothing of the caller's has that id.
     */
    async unpublish(id: string): Promise<Removed | Failure> {
      const reply = await call("DELETE", `/gallery/${encodeURIComponent(id)}`, { auth: true });
      if (!isReply(reply)) return reply;
      if (reply.status === 204) return { kind: "removed" };
      if (reply.status === 404) return { kind: "gone" };
      return unexpected(reply);
    },

    /** Reports an entry for one of the four reasons. `204` is `reported` (a repeat too), and the id is kept on this device; `404` is `gone`. */
    async report(id: string, reason: Reason): Promise<Reported | Failure> {
      if (!REASONS.includes(reason)) return { kind: "failed", status: 400, code: "bad_request" };
      const reply = await call("POST", `/gallery/${encodeURIComponent(id)}/report`, { body: { reason }, auth: true });
      if (!isReply(reply)) return reply;
      if (reply.status === 204) {
        remember(id);
        return { kind: "reported" };
      }
      if (reply.status === 404) return { kind: "gone" };
      return unexpected(reply);
    },

    /** The ids reported on this device, a convenience for the button: whether the API has a report is for the API to say. */
    reported: (): ReadonlySet<string> => new Set(readReported(env.device)),
  };
}

export type Gallery = ReturnType<typeof createGallery>;

// ---- the page's own ---------------------------------------------------------------------------------------

const attempt = <T>(get: () => T): T | undefined => {
  try {
    return get();
  } catch {
    return undefined;
  }
};

/**
 * The API's address the build wrote into the page (layouts/_partials/auth-config.html): https, or http for a server on this machine.
 * Read here and not imported from sync.ts, which starts a sync run when it is loaded and this page has no use for one.
 */
export function apiBaseOf(doc: Pick<Document, "getElementById">): string | undefined {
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

function pageEnv(): GalleryEnv {
  const page = typeof window !== "undefined";
  return {
    baseUrl: page ? apiBaseOf(document) : undefined,
    isConfigured,
    signedIn: () => getSession().signedIn,
    getAccessToken,
    signOut: () => signOut({ stay: true }),
    device: page ? attempt(() => localStorage) : undefined,
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    online: () => typeof navigator === "undefined" || navigator.onLine !== false,
  };
}

let page: Gallery | undefined;

/** The page's gallery client, made on first use. */
export const gallery = (): Gallery => (page ??= createGallery(pageEnv()));
