import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import type { Locks } from "../assets/js/auth";
import {
  ATTEMPTS,
  BACKOFF_BASE_MS,
  MAX_REQUESTS,
  PAGE_PACE_MS,
  RETRY_AFTER_CAP_MS,
  createDeleteAccount,
  isAvailable,
  userPoolUrl,
} from "../assets/js/delete-account";
import type { DeleteEnv, Outcome, Progress } from "../assets/js/delete-account";
import { KEYS } from "../assets/js/storage";
import { RECORD_KEY, createSync, subOf } from "../assets/js/sync";
import { FakeApi, network, throttled, tokenFor, unavailable } from "./fake-api";

const BASE = "https://api.test";
const REGION = "eu-central-1";
const POOL = `https://cognito-idp.${REGION}.amazonaws.com/`;
const SUB = "alice";

type Scripted = Response | typeof network | undefined;

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const poolFault = (type: string, status = 400): Response => json(status, { __type: type, message: "text from the pool that is never shown" });

interface Entry {
  /** `me` (a DELETE /me), `pool` (DeleteUser), `items` (any other call to the API) or one of the steps the flow takes in this tab. */
  what: string;
  token?: string;
  method?: string;
  path?: string;
}

/**
 * The other end of the flow: the API of docs/api.md for `DELETE /me` (at most 200 rows a call, `{ deleted, done }`, the published entries
 * found through an index that lags: they show from the call after the first `done`), the items routes through FakeApi, and the user
 * pool's `DeleteUser`. `log` is everything that happened, in order.
 */
class Server {
  readonly api = new FakeApi();
  readonly log: Entry[] = [];
  /** Rows of an account that are not items: the profile, reports, published entries. */
  readonly extras = new Map<string, string[]>();
  /** Published entries the owner index has not caught up with. */
  readonly lagged = new Map<string, string[]>();
  readonly users = new Set<string>([SUB]);
  meScript: ((token: string) => Scripted)[] = [];
  poolScript: ((token: string, headers: Headers, body: unknown) => Scripted)[] = [];
  private lagVisible = false;

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    if (input === POOL) return this.pool(init, headers);
    const url = new URL(input);
    const token = headers.get("authorization")?.slice(7) ?? "";
    if (init.method === "DELETE" && url.pathname === "/me") {
      this.log.push({ what: "me", token });
      const scripted = this.meScript.shift()?.(token);
      if (scripted === network) throw new TypeError("Failed to fetch");
      if (scripted) return scripted;
      const sub = subOf(token);
      if (sub === undefined) return json(401, { message: "Unauthorized" });
      return this.deleteMe(sub);
    }
    this.log.push({ what: "items", method: init.method ?? "GET", path: url.pathname, token });
    return this.api.fetch(input, init);
  };

  private pool(init: RequestInit, headers: Headers): Response {
    const body = JSON.parse(String(init.body)) as { AccessToken?: string };
    const token = body.AccessToken ?? "";
    this.log.push({ what: "pool", token });
    const scripted = this.poolScript.shift()?.(token, headers, body);
    if (scripted === network) throw new TypeError("Failed to fetch");
    if (scripted) return scripted;
    const sub = subOf(token);
    if (init.method !== "POST" || headers.get("x-amz-target") !== "AWSCognitoIdentityProviderService.DeleteUser") return poolFault("UnknownOperationException");
    if (headers.get("content-type") !== "application/x-amz-json-1.1") return poolFault("SerializationException");
    if (sub === undefined || !this.users.has(sub)) return poolFault("UserNotFoundException");
    this.users.delete(sub);
    return json(200, {});
  }

  private rows(sub: string): (() => void)[] {
    const account = this.api.accounts.get(sub);
    const out: (() => void)[] = [...(account?.items.keys() ?? [])].map((key) => () => void account?.items.delete(key));
    const drop = (map: Map<string, string[]>) => (map.get(sub) ?? []).map((row) => () => void map.set(sub, (map.get(sub) ?? []).filter((one) => one !== row)));
    out.push(...drop(this.extras));
    if (this.lagVisible) out.push(...drop(this.lagged));
    return out;
  }

  private deleteMe(sub: string): Response {
    // The API's marker (api/src/account.ts): written by the first call and by every one after it, it refuses the account's writes, never DELETE /me.
    this.api.deleted.add(sub);
    const batch = this.rows(sub).slice(0, 200);
    for (const remove of batch) remove();
    const done = batch.length < 200;
    if (done) this.lagVisible = true;
    return json(200, { deleted: batch.length, done });
  }

  /** Everything the account still has in the table, found every way. */
  left = (sub: string): number => (this.api.accounts.get(sub)?.items.size ?? 0) + (this.extras.get(sub)?.length ?? 0) + (this.lagged.get(sub)?.length ?? 0);

  seedItems(count: number, sub = SUB): void {
    for (let i = 0; i < count; i++) this.api.seed(sub, "checkins", `c${i}`, 1000 + i, { i });
  }

  calls = (what: string): Entry[] => this.log.filter((entry) => entry.what === what);
  order = (): string[] => this.log.map((entry) => entry.what);
}

interface Options {
  server?: Server;
  baseUrl?: string | undefined;
  region?: string | undefined;
  token?: () => string | undefined;
  suspend?: () => Promise<void>;
  fetch?: DeleteEnv["fetch"];
}

function setup(options: Options = {}) {
  const server = options.server ?? new Server();
  const sleeps: number[] = [];
  const progress: Progress[] = [];
  const tokens = { current: tokenFor(SUB) as string | undefined };
  /** The device's "deletion under way" mark: whether it is set, and what the flow told it, with the calls to the API and steps so far. */
  const mark = { on: false, events: [] as string[] };
  const env: DeleteEnv = {
    baseUrl: "baseUrl" in options ? options.baseUrl : BASE,
    region: "region" in options ? options.region : REGION,
    getAccessToken: async () => (options.token ? options.token() : tokens.current),
    suspend:
      options.suspend ??
      (async () => {
        server.log.push({ what: "suspend" });
      }),
    forget: () => void server.log.push({ what: "forget" }),
    signOut: () => void server.log.push({ what: "signOut" }),
    beginDeleting: (token) => {
      mark.on = true;
      mark.events.push(`begin ${server.calls("me").length} ${subOf(token)}`);
    },
    endDeleting: () => {
      mark.on = false;
      mark.events.push(`end ${server.order().join(",")}`);
    },
    fetch: options.fetch ?? server.fetch,
    sleep: async (ms) => void sleeps.push(ms),
    progress: (step) => void progress.push(step),
  };
  return { server, env, sleeps, progress, tokens, mark, deletion: createDeleteAccount(env) };
}

const failed = (outcome: Outcome) => {
  if (outcome.ok) throw new Error("expected a failure");
  return outcome;
};

describe("deleting the account, in order", () => {
  it("suspends the sync, deletes the data, then the user, then checks, then signs out and forgets", async () => {
    const t = setup();
    t.server.seedItems(450);
    t.server.extras.set(SUB, ["PROFILE", "GAL#one", "REPORT#x"]);
    t.server.lagged.set(SUB, ["GAL#late"]);
    const outcome = await t.deletion.run();

    expect(outcome).toEqual({ ok: true, deleted: 450 + 3 + 1, checked: true });
    expect(t.server.order()).toEqual(["suspend", "me", "me", "me", "pool", "me", "signOut", "forget"]);
    expect(t.server.left(SUB)).toBe(0);
    expect(t.server.users.has(SUB)).toBe(false);
    // Heavy route: a pause between pages, and none after the last.
    expect(t.sleeps).toEqual([PAGE_PACE_MS, PAGE_PACE_MS]);
    expect(t.progress.map((p) => p.step)).toEqual(["suspending", "data", "data", "data", "data", "account", "check", "check", "signingOut"]);
    expect(t.progress.filter((p) => p.step === "data").map((p) => p.deleted)).toEqual([0, 200, 400, 453]);
  });

  it("calls the user pool only after DELETE /me answered done, with the access token, the target header and the region", async () => {
    const t = setup();
    t.server.seedItems(250);
    const seen: { headers: Headers; body: unknown; url: string }[] = [];
    t.server.poolScript.push((_token, headers, body) => {
      seen.push({ headers, body, url: POOL });
      return undefined;
    });
    t.tokens.current = tokenFor(SUB);
    await t.deletion.run();
    const firstPool = t.server.order().indexOf("pool");
    const meBefore = t.server.order().slice(0, firstPool).filter((what) => what === "me");
    expect(meBefore).toHaveLength(2);
    expect(t.server.left(SUB)).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers.get("x-amz-target")).toBe("AWSCognitoIdentityProviderService.DeleteUser");
    expect(seen[0]?.headers.get("content-type")).toBe("application/x-amz-json-1.1");
    expect(seen[0]?.body).toEqual({ AccessToken: t.tokens.current });
    expect(userPoolUrl("us-east-2")).toBe("https://cognito-idp.us-east-2.amazonaws.com/");
    // Every call to the API carried the access token, never anything else.
    expect(new Set(t.server.calls("me").map((entry) => entry.token))).toEqual(new Set([t.tokens.current]));
  });

  it("takes an entry published just before, which the index had not caught up with, in the check that follows", async () => {
    const t = setup();
    t.server.seedItems(3);
    t.server.lagged.set(SUB, ["GAL#late-1", "GAL#late-2"]);
    const outcome = await t.deletion.run();
    expect(outcome).toEqual({ ok: true, deleted: 3 + 2, checked: true });
    expect(t.server.left(SUB)).toBe(0);
    expect(t.server.order()).toEqual(["suspend", "me", "pool", "me", "signOut", "forget"]);
  });

  it("is the same with nothing to delete: the user is deleted and the device signed out", async () => {
    const t = setup();
    expect(await t.deletion.run()).toEqual({ ok: true, deleted: 0, checked: true });
    expect(t.server.order()).toEqual(["suspend", "me", "pool", "me", "signOut", "forget"]);
  });

  it("does not start when the build lacks the API's address or the region, and calls nothing", async () => {
    for (const options of [{ baseUrl: undefined }, { baseUrl: "" }, { region: undefined }, { region: "" }, { region: "eu-central" }, { region: "EU-CENTRAL-1" }, { region: "x.evil.test/" }]) {
      const t = setup(options);
      expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "unavailable" });
      expect(t.server.log).toEqual([]);
    }
  });

  it("knows the shape of a region", () => {
    expect(isAvailable({ baseUrl: BASE, region: "eu-central-1" })).toBe(true);
    expect(isAvailable({ baseUrl: BASE, region: "us-east-2" })).toBe(true);
    expect(isAvailable({ baseUrl: BASE, region: "us-gov-west-1" })).toBe(false);
    expect(isAvailable({ baseUrl: BASE, region: "eu-central-1/../x" })).toBe(false);
    expect(isAvailable({ baseUrl: undefined, region: "eu-central-1" })).toBe(false);
  });

  it("answers a second run while one goes on with busy, and does nothing", async () => {
    const t = setup();
    t.server.seedItems(5);
    const first = t.deletion.run();
    const second = await t.deletion.run();
    expect(failed(second).reason).toBe("busy");
    expect((await first).ok).toBe(true);
    expect(t.server.calls("pool")).toHaveLength(1);
  });
});

describe("step 2 fails or has to wait", () => {
  it("waits and goes on after a 429, a 503 with Retry-After, a 409 and a network failure, and completes", async () => {
    const t = setup();
    t.server.seedItems(10);
    t.server.meScript.push(
      () => throttled(),
      () => unavailable("2"),
      () => json(409, { error: { code: "conflict", message: "again" } }),
      () => network,
    );
    expect((await t.deletion.run()).ok).toBe(true);
    // Four failures in a row: the throttle with no Retry-After backs off, the 503 says 2 seconds, then the growing waits.
    expect(t.sleeps).toEqual([BACKOFF_BASE_MS, 2000, BACKOFF_BASE_MS * 4, BACKOFF_BASE_MS * 8]);
    expect(t.server.left(SUB)).toBe(0);
    expect(t.server.calls("pool")).toHaveLength(1);
  });

  it("honours Retry-After up to a cap", async () => {
    const t = setup();
    t.server.meScript.push(() => unavailable("999"), () => unavailable("0"));
    await t.deletion.run();
    expect(t.sleeps[0]).toBe(RETRY_AFTER_CAP_MS);
    expect(t.sleeps[1]).toBe(BACKOFF_BASE_MS * 2);
  });

  it("counts a success as the end of a run of failures", async () => {
    const t = setup();
    t.server.seedItems(450);
    // Three failures, a page, three failures, a page, and so on: more than ATTEMPTS failures in all, never ATTEMPTS in a row.
    for (let i = 0; i < 3; i++) t.server.meScript.push(() => unavailable("1"), () => unavailable("1"), () => undefined);
    expect((await t.deletion.run()).ok).toBe(true);
    expect(t.server.left(SUB)).toBe(0);
  });

  it("gives up after ATTEMPTS failures in a row, leaves the user alone, signs nothing out, and says where it stopped", async () => {
    const t = setup();
    t.server.seedItems(300);
    t.server.meScript.push(() => undefined);
    for (let i = 0; i < ATTEMPTS; i++) t.server.meScript.push(() => unavailable("1"));
    const outcome = failed(await t.deletion.run());
    expect(outcome).toMatchObject({ stage: "data", reason: "busy", code: "unavailable", deleted: 200 });
    expect(t.server.calls("pool")).toHaveLength(0);
    expect(t.server.users.has(SUB)).toBe(true);
    expect(t.server.order()).not.toContain("signOut");
    expect(t.server.order()).not.toContain("forget");
    expect(t.deletion.dataGone()).toBe(false);
  });

  it("gives up on a network that stays down", async () => {
    const t = setup();
    for (let i = 0; i < ATTEMPTS; i++) t.server.meScript.push(() => network);
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "unreachable" });
    expect(t.server.calls("pool")).toHaveLength(0);
  });

  it("stops at once on an answer that is a refusal, and never calls the user pool", async () => {
    const t = setup();
    t.server.meScript.push(() => json(403, { error: { code: "forbidden", message: "no" } }));
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "refused", code: "forbidden" });
    expect(t.server.calls("pool")).toHaveLength(0);
    expect(t.server.calls("me")).toHaveLength(1);
    expect(t.server.order()).not.toContain("signOut");
  });

  it("shows nothing from an answer but a short code", async () => {
    const t = setup();
    t.server.meScript.push(() => json(400, { error: { code: "<img src=x onerror=alert(1)>", message: "<script>" } }));
    const outcome = failed(await t.deletion.run());
    expect(outcome.code).toBeUndefined();
    expect(JSON.stringify(outcome)).not.toContain("<");
  });

  it("stops on an answer that is not what the API says", async () => {
    const t = setup();
    t.server.meScript.push(() => json(200, { ok: true }));
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "badResponse" });
    expect(t.server.calls("pool")).toHaveLength(0);
  });

  it("stops when there is no token, without calling anything", async () => {
    const t = setup({ token: () => undefined });
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "signedOut" });
    expect(t.server.calls("me")).toHaveLength(0);
    expect(t.server.calls("pool")).toHaveLength(0);
  });

  it("asks for the token once more on a 401, and stops on a second", async () => {
    const t = setup();
    const tokens = [tokenFor(SUB), tokenFor(SUB)];
    let asked = 0;
    const again = setup({ token: () => tokens[Math.min(asked++, 1)] });
    again.server.meScript.push(() => json(401, { message: "Unauthorized" }));
    expect((await again.deletion.run()).ok).toBe(true);
    expect(asked).toBeGreaterThanOrEqual(2);

    t.server.meScript.push(
      () => json(401, { message: "Unauthorized" }),
      () => json(401, { message: "Unauthorized" }),
    );
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "signedOut" });
    expect(t.server.calls("pool")).toHaveLength(0);
  });

  it("is bounded: an API that never says done is given up on", async () => {
    const t = setup();
    t.server.meScript = Array.from({ length: MAX_REQUESTS + 10 }, () => () => json(200, { deleted: 200, done: false }));
    const outcome = failed(await t.deletion.run());
    expect(outcome).toMatchObject({ stage: "data", reason: "busy" });
    expect(t.server.calls("me")).toHaveLength(MAX_REQUESTS);
    expect(t.server.calls("pool")).toHaveLength(0);
  });

  it("goes again from step 2 when the button is pressed again after a failure, and then completes", async () => {
    const t = setup();
    t.server.seedItems(300);
    t.server.meScript.push(() => undefined, () => json(500, { error: { code: "internal", message: "" } }));
    for (let i = 0; i < ATTEMPTS - 1; i++) t.server.meScript.push(() => json(500, { error: { code: "internal", message: "" } }));
    const first = failed(await t.deletion.run());
    expect(first).toMatchObject({ stage: "data", reason: "busy", code: "internal", deleted: 200 });
    expect(t.server.users.has(SUB)).toBe(true);
    const second = await t.deletion.run();
    expect(second).toMatchObject({ ok: true });
    expect(t.server.left(SUB)).toBe(0);
    expect(t.server.users.has(SUB)).toBe(false);
    expect(t.server.order().filter((what) => what === "suspend")).toHaveLength(1);
    expect(t.server.order().slice(-2)).toEqual(["signOut", "forget"]);
  });
});

describe("step 3 fails after step 2", () => {
  it("says the data is gone and the user is not, and the next run goes straight to the user pool", async () => {
    const t = setup();
    t.server.seedItems(300);
    // An exception that is neither a transient one nor "gone".
    t.server.poolScript.push(() => poolFault("InvalidParameterException"));
    const first = failed(await t.deletion.run());
    expect(first).toMatchObject({ stage: "account", reason: "refused", code: "InvalidParameterException", deleted: 300 });
    expect(t.server.left(SUB)).toBe(0);
    expect(t.server.users.has(SUB)).toBe(true);
    expect(t.deletion.dataGone()).toBe(true);
    expect(t.server.order()).not.toContain("signOut");
    expect(t.server.order()).not.toContain("forget");

    const before = t.server.log.length;
    const second = await t.deletion.run();
    expect(second).toMatchObject({ ok: true, deleted: 300 });
    // The user pool, the check: no deletion of the data is asked for again before the user is, and the sync is not suspended twice.
    expect(t.server.log.slice(before).map((entry) => entry.what)).toEqual(["pool", "me", "signOut", "forget"]);
    expect(t.server.users.has(SUB)).toBe(false);
  });

  it("marks the device before its first DELETE /me, keeps the mark through a run that stops, and clears it after the sign-out and forget of a finished one", async () => {
    const t = setup();
    t.server.seedItems(250);
    t.server.poolScript.push(() => poolFault("InvalidParameterException"));
    await t.deletion.run();
    expect(t.mark.on).toBe(true);
    expect(t.mark.events[0]).toBe(`begin 0 ${SUB}`);
    expect(t.mark.events.some((event) => event.startsWith("end"))).toBe(false);
    await t.deletion.run();
    expect(t.mark.on).toBe(false);
    expect(t.mark.events.at(-1)).toMatch(/^end .*signOut,forget$/);
  });

  it("keeps the mark when the data step stops, and never marks a run that cannot start", async () => {
    const stopped = setup();
    stopped.server.meScript.push(() => json(400, { error: { code: "bad_request", message: "no" } }));
    expect(failed(await stopped.deletion.run()).stage).toBe("data");
    expect(stopped.mark.on).toBe(true);
    const unavailable = setup({ baseUrl: undefined });
    await unavailable.deletion.run();
    expect(unavailable.mark.events).toEqual([]);
  });

  it("is never refused by the marker its own first call wrote: every DELETE /me answers, and a run again after a failure too", async () => {
    const t = setup();
    t.server.seedItems(300);
    t.server.poolScript.push(() => poolFault("InvalidParameterException"));
    await t.deletion.run();
    // The API now refuses this account's writes, as it does for a device that is still signed in.
    expect(t.server.api.deleted.has(SUB)).toBe(true);
    const refused = await t.server.fetch("https://api.test/items/checkins/x", { method: "PUT", headers: { authorization: `Bearer ${tokenFor(SUB)}` }, body: JSON.stringify({ value: {}, updatedAt: 1 }) });
    expect(refused.status).toBe(403);
    const second = await t.deletion.run();
    expect(second).toMatchObject({ ok: true, checked: true });
    expect(t.server.calls("me").length).toBeGreaterThan(2);
    expect(t.server.calls("items").filter((entry) => entry.method !== "GET")).toHaveLength(1);
  });

  it("waits and tries again on the pool's moments of trouble, a 500 and a network failure", async () => {
    const t = setup();
    t.server.poolScript.push(
      () => poolFault("TooManyRequestsException"),
      () => poolFault("InternalErrorException", 500),
      () => network,
    );
    expect((await t.deletion.run()).ok).toBe(true);
    expect(t.server.calls("pool")).toHaveLength(4);
    expect(t.sleeps).toEqual([BACKOFF_BASE_MS, BACKOFF_BASE_MS * 2, BACKOFF_BASE_MS * 4]);
  });

  it("gives up on a pool that stays unavailable, and the data is already gone", async () => {
    const t = setup();
    t.server.seedItems(5);
    t.server.poolScript = Array.from({ length: 20 }, () => () => poolFault("InternalErrorException", 500));
    const outcome = failed(await t.deletion.run());
    expect(outcome).toMatchObject({ stage: "account", reason: "refused", code: "InternalErrorException" });
    expect(t.server.calls("pool")).toHaveLength(ATTEMPTS);
    expect(t.server.left(SUB)).toBe(0);
    expect(t.server.users.has(SUB)).toBe(true);
  });

  it("gives up on a pool that cannot be reached", async () => {
    const t = setup();
    t.server.poolScript = Array.from({ length: 20 }, () => () => network);
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "account", reason: "unreachable" });
  });

  it("shows a code for a pool that answers in a way it does not know, and never its text", async () => {
    const t = setup();
    t.server.poolScript.push(() => new Response("<html>nope</html>", { status: 418 }));
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "account", reason: "refused", code: "http_418" });
    const odd = setup();
    odd.server.poolScript.push(() => poolFault("com.amazonaws.cognito#ResourceNotFoundException"));
    expect(failed(await odd.deletion.run())).toMatchObject({ code: "ResourceNotFoundException" });
    const hostile = setup();
    hostile.server.poolScript.push(() => json(400, { __type: "<script>alert(1)</script>" }));
    const outcome = failed(await hostile.deletion.run());
    expect(outcome.code).toBe("http_400");
  });
});

describe("the token between the steps", () => {
  it("is fetched again for the user pool, and a fresh one is used once when the pool says the old one expired", async () => {
    const t = setup();
    t.server.seedItems(3);
    const fresh = `${tokenFor(SUB)}-refreshed`;
    const tokens: string[] = [];
    t.server.poolScript.push((token) => {
      tokens.push(token);
      // The session refreshed meanwhile: what the page hands out now is another token.
      t.tokens.current = fresh;
      return poolFault("NotAuthorizedException");
    });
    t.server.poolScript.push((token) => {
      tokens.push(token);
      return undefined;
    });
    const outcome = await t.deletion.run();
    expect(outcome.ok).toBe(true);
    expect(tokens).toEqual([tokenFor(SUB), fresh]);
    expect(t.server.users.has(SUB)).toBe(false);
    // The check after the user is gone used the fresh token too.
    expect(t.server.calls("me").at(-1)?.token).toBe(fresh);
  });

  it("is an unrecoverable session when it is expired for the pool and for the API alike: nothing is signed out, and signing in again is the way", async () => {
    const t = setup();
    t.server.seedItems(3);
    t.server.poolScript.push(() => poolFault("NotAuthorizedException"));
    // The API refuses the same expired token (the gateway's 401), twice: once and the retry.
    t.server.meScript.push(() => undefined, () => json(401, { message: "Unauthorized" }), () => json(401, { message: "Unauthorized" }));
    const outcome = failed(await t.deletion.run());
    expect(outcome).toMatchObject({ stage: "account", reason: "signedOut", code: "NotAuthorizedException" });
    expect(t.server.users.has(SUB)).toBe(true);
    expect(t.server.order()).not.toContain("signOut");
    expect(t.server.order()).not.toContain("forget");
  });
});

describe("the user pool says the user is already gone", () => {
  it.each(["UserNotFoundException", "NotAuthorizedException"])("%s counts as success only after a fresh DELETE /me has been answered", async (type) => {
    const t = setup();
    t.server.seedItems(3);
    t.server.users.clear();
    t.server.poolScript.push(() => poolFault(type));
    const outcome = await t.deletion.run();
    expect(outcome).toMatchObject({ ok: true });
    // The data pass, the pool, the fresh check that proves the token still stands for the account, the final check, then the sign-out.
    expect(t.server.order()).toEqual(["suspend", "me", "pool", "me", "me", "signOut", "forget"]);
  });

  it("is not success when that check is not answered", async () => {
    const t = setup();
    t.server.users.clear();
    t.server.poolScript.push(() => poolFault("UserNotFoundException"));
    // The data pass is answered; the check after the pool says the token is no good: the session is not the account's any more.
    t.server.meScript.push(() => undefined, () => json(401, { message: "Unauthorized" }), () => json(401, { message: "Unauthorized" }));
    const outcome = failed(await t.deletion.run());
    expect(outcome).toMatchObject({ stage: "account", reason: "signedOut", code: "UserNotFoundException" });
    expect(t.server.order()).not.toContain("signOut");
  });

  it("is not success when that check fails for another reason, which is said", async () => {
    const t = setup();
    t.server.users.clear();
    t.server.poolScript.push(() => poolFault("UserNotFoundException"));
    t.server.meScript.push(() => undefined, () => json(403, { error: { code: "forbidden", message: "" } }));
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "account", reason: "refused", code: "UserNotFoundException" });
  });
});

describe("the check after the user is gone", () => {
  it("failing is reported and is not fatal: the device is still signed out and forgotten", async () => {
    const t = setup();
    t.server.seedItems(2);
    t.server.meScript.push(() => undefined);
    for (let i = 0; i < ATTEMPTS; i++) t.server.meScript.push(() => network);
    const outcome = await t.deletion.run();
    expect(outcome).toEqual({ ok: true, deleted: 2, checked: false });
    expect(t.server.users.has(SUB)).toBe(false);
    expect(t.server.order().slice(-2)).toEqual(["signOut", "forget"]);
  });

  it("when the token no longer gets a refresh (the pool revoked it with the user), is not fatal either", async () => {
    let calls = 0;
    const t = setup({ token: () => (calls++ < 2 ? tokenFor(SUB) : undefined) });
    t.server.seedItems(2);
    const outcome = await t.deletion.run();
    expect(outcome).toMatchObject({ ok: true, checked: false });
    expect(t.server.users.has(SUB)).toBe(false);
  });
});

/** A tab of the site with a real sync in it, over one browser's storage, IndexedDB and lock, as sync.test.ts builds it. */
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

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

function tab(server: Server, browser: { storage: ReturnType<typeof memory>; idb: IDBFactory; locks: Locks }) {
  let now = Date.parse("2026-12-09T10:00:00.000Z");
  const timers: { callback: () => void; ms: number; cancelled: boolean }[] = [];
  const sync = createSync({
    baseUrl: BASE,
    isConfigured: () => true,
    signedIn: () => true,
    getAccessToken: async () => tokenFor(SUB),
    signOut: () => undefined,
    storage: browser.storage,
    idb: browser.idb,
    fetch: (input, init) => server.fetch(input, init),
    now: () => now,
    sleep: async (ms) => void (now += ms),
    timer: (callback, ms) => {
      const entry = { callback, ms, cancelled: false };
      timers.push(entry);
      return () => void (entry.cancelled = true);
    },
    locks: browser.locks,
    online: () => true,
    watch: () => undefined,
    announce: () => undefined,
  });
  return { sync, timers };
}

describe("nothing writes after the sync is suspended, in this tab or another", () => {
  it("calls suspend() first, and no call that writes an item reaches the API after it", async () => {
    const server = new Server();
    const browser = { storage: memory(), idb: new IDBFactory(), locks: fakeLocks() };
    const a = tab(server, browser);
    const b = tab(server, browser);
    browser.storage.setItem(KEYS.favourites, JSON.stringify(["warm-up/siren", "range/major-arpeggio"]));
    expect((await a.sync.syncNow()).state).toBe("synced");
    expect(server.api.all(SUB).length).toBeGreaterThan(0);
    expect(browser.storage.map.has(RECORD_KEY)).toBe(true);

    let otherFinished = false;
    // Step 1 is this tab's suspend(). Once it has returned, the page does what a visitor does while the deletion goes on: changes a
    // favourite here and in another tab, which asks for a sync.
    const env = setup({
      server,
      suspend: async () => {
        await a.sync.suspend();
        server.log.push({ what: "suspend" });
        browser.storage.setItem(KEYS.favourites, JSON.stringify(["warm-up/siren", "range/major-arpeggio", "range/new-one"]));
        a.sync.notify();
        b.sync.notify();
        void b.sync.syncNow().then(() => void (otherFinished = true));
      },
    });
    await env.deletion.run();
    expect(await a.sync.syncNow()).toMatchObject({ state: "suspended" });
    for (const timer of [...a.timers, ...b.timers].filter((one) => !one.cancelled && one.ms === 2000)) timer.callback();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const suspended = server.log.findIndex((entry) => entry.what === "suspend");
    expect(suspended).toBeGreaterThan(-1);
    expect(server.log.slice(suspended).filter((entry) => entry.what === "items")).toEqual([]);
    expect(server.log.slice(suspended + 1, suspended + 2)[0]?.what).toBe("me");
    // The other tab never got the lock back: it has not even finished asking.
    expect(otherFinished).toBe(false);
    expect(server.left(SUB)).toBe(0);
    expect(server.api.all(SUB)).toEqual([]);
  });

  it("carries on when suspending has nothing to do, as with a sync that is off", async () => {
    const server = new Server();
    const t = setup({ server, suspend: async () => undefined });
    expect((await t.deletion.run()).ok).toBe(true);
  });

  it("forgets the record of the device as the last step, so a later sign-in treats the device as new", async () => {
    const server = new Server();
    const browser = { storage: memory(), idb: new IDBFactory(), locks: fakeLocks() };
    const a = tab(server, browser);
    browser.storage.setItem(KEYS.favourites, JSON.stringify(["warm-up/siren"]));
    await a.sync.syncNow();
    expect(browser.storage.map.has(RECORD_KEY)).toBe(true);
    const t = setup({ server, suspend: () => a.sync.suspend() });
    t.env.forget = () => {
      server.log.push({ what: "forget" });
      a.sync.forget();
    };
    await t.deletion.run();
    expect(browser.storage.map.has(RECORD_KEY)).toBe(false);
    // What is on the device stays.
    expect(browser.storage.map.get(KEYS.favourites)).toBe(JSON.stringify(["warm-up/siren"]));
  });
});

describe("Try again with a sync that holds its lock for good", () => {
  it("does not suspend twice: a second request for the lock would never be answered, so a run after a failed one completes", async () => {
    const server = new Server();
    server.seedItems(5);
    const browser = { storage: memory(), idb: new IDBFactory(), locks: fakeLocks() };
    const a = tab(server, browser);
    browser.storage.setItem(KEYS.favourites, JSON.stringify(["warm-up/siren"]));
    await a.sync.syncNow();
    let suspends = 0;
    const t = setup({
      server,
      suspend: () => {
        suspends++;
        return a.sync.suspend();
      },
    });
    server.poolScript.push(() => poolFault("InvalidParameterException"));
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "account" });
    const second = await t.deletion.run();
    expect(second.ok).toBe(true);
    expect(suspends).toBe(1);
    expect(server.users.has(SUB)).toBe(false);
  });

  it("asks again after a suspend that failed", async () => {
    const server = new Server();
    let calls = 0;
    const t = setup({
      server,
      suspend: async () => {
        if (calls++ === 0) throw new Error("no lock");
      },
    });
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data", reason: "unavailable", code: "suspend" });
    expect((await t.deletion.run()).ok).toBe(true);
    expect(calls).toBe(2);
  });

  it("starts a run after a success at the data of the account it is for: another sign-in on the page is a new account", async () => {
    const t = setup();
    t.server.seedItems(3);
    expect((await t.deletion.run()).ok).toBe(true);
    expect(t.deletion.dataGone()).toBe(false);
    expect(t.deletion.deleted()).toBe(0);
    // Another tab signs in again: a new user, with data of its own.
    t.server.users.add(SUB);
    t.server.seedItems(4);
    const before = t.server.log.length;
    expect(await t.deletion.run()).toMatchObject({ ok: true, deleted: 4 });
    const order = t.server.log.slice(before).map((entry) => entry.what);
    expect(order.indexOf("me")).toBeLessThan(order.indexOf("pool"));
    expect(t.server.left(SUB)).toBe(0);
  });
});

describe("the sync lock after a deletion", () => {
  /** Two tabs of one browser with a real sync each. The second asks for a sync once the first has suspended, as a page does after a sign-in. */
  function twoTabs() {
    const server = new Server();
    server.seedItems(3);
    const browser = { storage: memory(), idb: new IDBFactory(), locks: fakeLocks() };
    const a = tab(server, browser);
    const b = tab(server, browser);
    browser.storage.setItem(KEYS.favourites, JSON.stringify(["warm-up/siren"]));
    const other = { finished: false };
    const t = setup({
      server,
      suspend: async () => {
        await a.sync.suspend();
        void b.sync.syncNow().then(() => void (other.finished = true));
      },
    });
    t.env.forget = () => {
      server.log.push({ what: "forget" });
      a.sync.forget();
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
    return { server, a, b, t, other, settle };
  }

  it("lets another tab sync once the deletion went through, and keeps this page suspended", async () => {
    const { server, a, t, other, settle } = twoTabs();
    expect((await t.deletion.run()).ok).toBe(true);
    await settle();
    expect(other.finished).toBe(true);
    const before = server.log.length;
    expect(await a.sync.syncNow()).toMatchObject({ state: "suspended" });
    expect(server.log).toHaveLength(before);
  });

  it("keeps the lock held after a failure, so the other tab does not sync until the deletion has gone through", async () => {
    const { server, t, other, settle } = twoTabs();
    server.meScript.push(() => json(403, { error: { code: "forbidden", message: "" } }));
    expect(failed(await t.deletion.run())).toMatchObject({ stage: "data" });
    await settle();
    expect(other.finished).toBe(false);
    expect((await t.deletion.run()).ok).toBe(true);
    await settle();
    expect(other.finished).toBe(true);
  });
});
