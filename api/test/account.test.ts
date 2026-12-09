import { describe, expect, it } from "vitest";
import { deleteAccountData, markDeleted } from "../src/account.js";
import { ACCESS_TOKEN_MS, DELETED_MARKER_MS, RATE_LIMITS } from "../src/limits.js";
import { createHandler } from "../src/router.js";
import { ConditionFailed, DELETED_SK, userPk } from "../src/table.js";
import type { Key, Table } from "../src/table.js";
import { ALICE, BOB, NOW, VEX, dataRows, putItem, setup, vexTitled } from "./harness.js";

type Api = ReturnType<typeof setup>;

async function populate(api: Api, sub: string, name: string, items: number, entries: number) {
  await api.call("PUT /profile", { sub, body: { displayName: name } });
  for (let i = 0; i < items; i++) await putItem(api, sub, "checkins", `c${i}`, { i }, NOW + i);
  await api.call("DELETE /items/{kind}/{id}", { sub, path: { kind: "routines", id: "gone" }, query: { updatedAt: String(NOW) } });
  for (let i = 0; i < entries; i++) {
    // An hour passes whenever the hourly publish allowance is spent.
    api.clock.now += i > 0 && i % RATE_LIMITS.publish.count === 0 ? RATE_LIMITS.publish.windowMs : 1000;
    await api.call("POST /gallery", { sub, body: { text: vexTitled(`${name} ${i}`) } });
  }
}

/** Everything in the table that the user owns, found every way the API could find it. */
function owned(api: Api, sub: string) {
  return dataRows(api.table).filter((row) => row.pk === `USER#${sub}` || row.ownerSub === sub);
}

describe("DELETE /me", () => {
  it("deletes every item, tombstone, the counter, the profile and every gallery entry of the caller", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 30, 4);
    expect(owned(api, ALICE).length).toBeGreaterThan(30);
    const response = await api.call("DELETE /me", { sub: ALICE });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deleted: 30 + 1 + 1 + 1 + 1 + 4, done: true });
    expect(owned(api, ALICE)).toEqual([]);
    expect(dataRows(api.table)).toEqual([]);
  });

  it("finds the gallery entries through the owner index: they are not in the caller's partition", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 0, 3);
    const entries = api.table.dump().filter((row) => String(row.pk).startsWith("GAL#"));
    expect(entries).toHaveLength(3);
    expect(entries.every((row) => row.pk !== `USER#${ALICE}`)).toBe(true);
    await api.call("DELETE /me", { sub: ALICE });
    expect(api.table.dump().filter((row) => String(row.pk).startsWith("GAL#"))).toEqual([]);
    expect((await api.call("GET /gallery")).body.entries).toEqual([]);
  });

  it("deletes hidden entries too", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 0, 2);
    const row = api.table.dump().find((r) => String(r.pk).startsWith("GAL#"))!;
    const live = api.table.rows.get(`${row.pk}\u0000ENTRY`)!;
    live.status = "hidden";
    delete live.listPK;
    delete live.listSK;
    await api.call("DELETE /me", { sub: ALICE });
    expect(owned(api, ALICE)).toEqual([]);
  });

  it("never touches another account's data", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 3, 2);
    await populate(api, BOB, "Bob", 3, 2);
    const before = owned(api, BOB);
    await api.call("DELETE /me", { sub: ALICE });
    expect(owned(api, BOB)).toEqual(before);
    expect(owned(api, ALICE)).toEqual([]);
    expect((await api.call("GET /items", { sub: BOB })).body.items).toHaveLength(4);
    expect((await api.call("GET /gallery")).body.entries).toHaveLength(2);
  });

  it("takes the account from the token, never from the request", async () => {
    const api = setup();
    await populate(api, BOB, "Bob", 2, 1);
    const before = owned(api, BOB);
    await api.call("DELETE /me", { sub: ALICE, query: { sub: BOB, owner: BOB }, body: { sub: BOB } });
    expect(owned(api, BOB)).toEqual(before);
  });

  it("is idempotent: a second call deletes nothing and is done", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 3, 1);
    await api.call("DELETE /me", { sub: ALICE });
    const again = await api.call("DELETE /me", { sub: ALICE });
    expect(again.body).toEqual({ deleted: 0, done: true });
    expect((await api.call("DELETE /me", { sub: BOB })).body).toEqual({ deleted: 0, done: true });
  });

  it("stops after its share of rows with done false, and a repeat finishes, whatever the number of calls", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 60, 5);
    let calls = 0;
    let done = false;
    let total = 0;
    while (!done && calls < 20) {
      const result = await deleteAccountData(api.table, ALICE, 25);
      done = result.done;
      total += result.deleted;
      calls += 1;
      if (!done) expect(owned(api, ALICE).length).toBeGreaterThan(0);
    }
    expect(done).toBe(true);
    expect(calls).toBeGreaterThan(1);
    expect(total).toBe(60 + 1 + 1 + 1 + 1 + 5);
    expect(owned(api, ALICE)).toEqual([]);
  });

  it("can be retried after a failure halfway, and leaves nothing", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 40, 3);
    const real = api.table;
    let batches = 0;
    const flaky: Table = Object.create(real) as Table;
    flaky.deleteMany = async (keys) => {
      batches += 1;
      if (batches === 2) throw Object.assign(new Error("slow down"), { name: "ProvisionedThroughputExceededException" });
      return real.deleteMany(keys);
    };
    const handler = createHandler({ table: flaky, now: () => NOW });
    const event = { routeKey: "DELETE /me", requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } };
    const original = console.error;
    console.error = () => undefined;
    const failed = await handler(event).finally(() => {
      console.error = original;
    });
    expect(failed.statusCode).toBe(503);
    expect(failed.headers["retry-after"]).toBe("2");
    expect(owned(api, ALICE).length).toBeGreaterThan(0);
    const retried = await handler(event);
    expect(retried.statusCode).toBe(200);
    expect(JSON.parse(retried.body).done).toBe(true);
    expect(owned(api, ALICE)).toEqual([]);
  });

  it("leaves nothing even when the owner index lags behind the entries just published", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 0, 2);
    // The index still shows entries the table no longer has, as a lagging index does after a delete.
    api.table.lagIndexes = api.table.dump();
    const first = await deleteAccountData(api.table, ALICE);
    expect(first.done).toBe(true);
    expect(owned(api, ALICE)).toEqual([]);
    expect(first.deleted).toBe(6);
  });

  it("pages past index rows that are already deleted, so entries after the first page are not left behind", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 5, 30);
    expect(api.table.dump().filter((row) => row.ownerSub === ALICE)).toHaveLength(30);
    // The index shows what the table had when the call began, and keeps showing it while the call deletes.
    api.table.lagIndexes = api.table.dump();
    let result = await deleteAccountData(api.table, ALICE);
    for (let calls = 1; !result.done && calls < 5; calls++) result = await deleteAccountData(api.table, ALICE);
    expect(result.done).toBe(true);
    expect(owned(api, ALICE)).toEqual([]);
    expect(api.table.dump().filter((row) => String(row.pk).startsWith("GAL#"))).toEqual([]);
  });

  it("answers the caller's own data as gone afterwards, on every route", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 2, 1);
    await api.call("DELETE /me", { sub: ALICE });
    expect((await api.call("GET /items", { sub: ALICE })).body).toEqual({ items: [], cursor: 0, more: false });
    expect((await api.call("GET /profile", { sub: ALICE })).body).toEqual({ displayName: null });
    expect((await api.call("GET /gallery/mine", { sub: ALICE })).body).toEqual({ entries: [] });
  });
});

const markerOf = (api: Api, sub: string) => api.table.rows.get(`USER#${sub}\u0000${DELETED_SK}`);

/** Every write route, with a request that would be good for an account that was not deleted. */
const WRITES: [string, { path?: Record<string, string>; query?: Record<string, string>; body: unknown }][] = [
  ["PUT /items/{kind}/{id}", { path: { kind: "myExercises", id: "x1" }, body: { value: { text: VEX }, updatedAt: NOW } }],
  ["DELETE /items/{kind}/{id}", { path: { kind: "myExercises", id: "x1" }, query: { updatedAt: String(NOW) }, body: {} }],
  ["POST /items/batch", { body: { items: [{ kind: "myExercises", id: "x1", value: { text: VEX }, updatedAt: NOW }] } }],
  ["PUT /profile", { body: { displayName: "Alice" } }],
  ["POST /gallery", { body: { text: VEX } }],
  ["POST /gallery/{id}/report", { path: { id: "A".repeat(22) }, body: { reason: "spam" } }],
];

describe("the deleted-account marker", () => {
  it("is written by DELETE /me before anything is deleted, in the caller's partition, with an expiry in epoch seconds", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 3, 1);
    const real = api.table;
    const order: string[] = [];
    const watched: Table = Object.create(real) as Table;
    watched.put = async (item, options) => {
      order.push(`put ${item.sk as string}`);
      return real.put(item, options);
    };
    watched.deleteMany = async (keys: readonly Key[]) => {
      order.push("deleteMany");
      return real.deleteMany(keys);
    };
    const handler = createHandler({ table: watched, now: () => NOW });
    const result = await handler({ routeKey: "DELETE /me", requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } });
    expect(result.statusCode).toBe(200);
    expect(order[0]).toBe(`put ${DELETED_SK}`);
    expect(order).toContain("deleteMany");
    expect(markerOf(api, ALICE)).toEqual({ pk: userPk(ALICE), sk: DELETED_SK, deletedAt: NOW, expiresAt: Math.ceil((NOW + DELETED_MARKER_MS) / 1000) });
  });

  it("lasts the token's lifetime and a margin", () => {
    expect(DELETED_MARKER_MS).toBeGreaterThan(ACCESS_TOKEN_MS);
    expect(ACCESS_TOKEN_MS).toBe(60 * 60 * 1000);
  });

  it("is kept by every call of DELETE /me, and the expiry moves on with each", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 3, 0);
    await api.call("DELETE /me", { sub: ALICE });
    api.clock.now += 30 * 60 * 1000;
    await api.call("DELETE /me", { sub: ALICE });
    expect(markerOf(api, ALICE)).toMatchObject({ deletedAt: api.clock.now, expiresAt: Math.ceil((api.clock.now + DELETED_MARKER_MS) / 1000) });
  });

  it("is not deleted, not counted and does not keep done false: a second DELETE /me answers deleted 0 and done", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 3, 1);
    const first = await api.call("DELETE /me", { sub: ALICE });
    // 3 items, a tombstone, the counter, the profile, the entry and the publish counter: not the marker.
    expect(first.body).toEqual({ deleted: 3 + 1 + 1 + 1 + 1 + 1, done: true });
    expect(markerOf(api, ALICE)).toBeDefined();
    const again = await api.call("DELETE /me", { sub: ALICE });
    expect(again.body).toEqual({ deleted: 0, done: true });
    expect(markerOf(api, ALICE)).toBeDefined();
    expect(api.table.dump()).toHaveLength(1);
  });

  it("is not deleted or counted by deleteAccountData either, however many calls it takes", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 60, 0);
    await markDeleted(api.table, ALICE, NOW);
    let total = 0;
    let result = { deleted: 0, done: false };
    for (let calls = 0; !result.done && calls < 20; calls++) {
      result = await deleteAccountData(api.table, ALICE, 25);
      total += result.deleted;
    }
    expect(result.done).toBe(true);
    expect(total).toBe(60 + 1 + 1 + 1);
    expect(dataRows(api.table)).toEqual([]);
    expect(markerOf(api, ALICE)).toBeDefined();
  });

  it("is only ever in the caller's own partition: it does not touch another account", async () => {
    const api = setup();
    await api.call("DELETE /me", { sub: ALICE });
    expect(markerOf(api, BOB)).toBeUndefined();
    expect((await putItem(api, BOB, "range", "_", { start: "C3" }, NOW)).status).toBe(200);
    expect((await api.call("PUT /profile", { sub: BOB, body: { displayName: "Bob" } })).status).toBe(200);
  });

  it("is not in GET /items, and has no cursor, so the by-cursor index does not hold it", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", { start: "C3" }, NOW);
    await putItem(api, ALICE, "mode", "_", "dark", NOW);
    await markDeleted(api.table, ALICE, NOW);
    expect(markerOf(api, ALICE)).not.toHaveProperty("cursor");
    const list = await api.call("GET /items", { sub: ALICE });
    expect(list.status).toBe(200);
    expect(list.body.items.map((item: { kind: string }) => item.kind).sort()).toEqual(["mode", "range"]);
    const page = await api.table.queryCursor(userPk(ALICE), 0, { limit: 10, consistent: true });
    expect(page.items.map((item) => item.sk)).not.toContain(DELETED_SK);
    // Even an account with nothing but the marker has an empty change feed.
    await markDeleted(api.table, BOB, NOW);
    expect((await api.call("GET /items", { sub: BOB })).body).toEqual({ items: [], cursor: 0, more: false });
  });
});

describe("a write after DELETE /me", () => {
  it.each(WRITES)("%s answers 403 account_deleted and stores nothing", async (route, request) => {
    const api = setup();
    await api.call("DELETE /me", { sub: ALICE });
    const before = api.table.dump();
    const response = await api.call(route, { sub: ALICE, ...request });
    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: { code: "account_deleted", message: expect.any(String) } });
    expect(response.headers["content-type"]).toBe("application/json");
    expect(api.table.dump()).toEqual(before);
  });

  it("is refused before the request is looked at, so a bad body is a 403 too", async () => {
    const api = setup();
    await api.call("DELETE /me", { sub: ALICE });
    expect((await api.call("PUT /profile", { sub: ALICE, body: { displayName: 12 } })).status).toBe(403);
    expect((await api.call("POST /items/batch", { sub: ALICE, rawBody: "not json" })).status).toBe(403);
  });

  it("is refused with a token that was issued before the deletion: the check reads the marker, not the token", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", { start: "C3" }, NOW);
    await api.call("DELETE /me", { sub: ALICE });
    api.clock.now += 59 * 60 * 1000;
    expect((await putItem(api, ALICE, "range", "_", { start: "D3" }, api.clock.now)).status).toBe(403);
    expect(dataRows(api.table)).toEqual([]);
  });

  it("is allowed again once the marker has expired, though the table still holds its row: the expiry is compared, not the row's absence", async () => {
    const api = setup();
    await api.call("DELETE /me", { sub: ALICE });
    const expiresAt = markerOf(api, ALICE)?.expiresAt as number;
    api.clock.now = expiresAt * 1000 - 1;
    expect((await putItem(api, ALICE, "range", "_", { start: "C3" }, NOW)).status).toBe(403);
    api.clock.now = expiresAt * 1000;
    expect(markerOf(api, ALICE)).toBeDefined();
    expect((await putItem(api, ALICE, "range", "_", { start: "C3" }, NOW)).status).toBe(200);
  });

  it("is refused when the marker's expiry is missing or not a number: a marker that cannot be read stays a marker", async () => {
    const api = setup();
    api.table.rows.set(`USER#${ALICE}\u0000${DELETED_SK}`, { pk: userPk(ALICE), sk: DELETED_SK, deletedAt: NOW });
    expect((await api.call("PUT /profile", { sub: ALICE, body: { displayName: "Alice" } })).status).toBe(403);
    api.table.rows.set(`USER#${ALICE}\u0000${DELETED_SK}`, { pk: userPk(ALICE), sk: DELETED_SK, deletedAt: NOW, expiresAt: "soon" });
    expect((await api.call("PUT /profile", { sub: ALICE, body: { displayName: "Alice" } })).status).toBe(403);
  });

  it("reads the marker with a strongly consistent get, since an eventually consistent one could miss it", async () => {
    const api = setup();
    const real: Table = api.table;
    const seen: [string, boolean | undefined][] = [];
    const watched: Table = Object.create(real) as Table;
    watched.get = async (key, consistent) => {
      if (key.sk === DELETED_SK) seen.push([key.pk, consistent]);
      return real.get(key, consistent);
    };
    const handler = createHandler({ table: watched, now: () => NOW });
    const event = (routeKey: string, body: unknown) => ({ routeKey, body: JSON.stringify(body), requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } });
    await handler(event("PUT /profile", { displayName: "Alice" }));
    await handler(event("POST /items/batch", { items: [{ kind: "mode", id: "_", value: "dark", updatedAt: NOW }] }));
    expect(seen).toEqual([`USER#${ALICE}`, `USER#${ALICE}`].map((pk) => [pk, true]));
  });

  it("is refused for the device that raced the deletion: a write after the marker's first put, before the rest is deleted", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 30, 0);
    const real = api.table;
    let raced: number | undefined;
    const watched: Table = Object.create(real) as Table;
    watched.deleteMany = async (keys) => {
      // Another device writes in the middle of the deletion.
      raced ??= (await putItem(api, ALICE, "range", "late", { start: "C3" }, NOW + 10_000)).status;
      return real.deleteMany(keys);
    };
    const handler = createHandler({ table: watched, now: () => NOW });
    const result = await handler({ routeKey: "DELETE /me", requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } });
    expect(JSON.parse(result.body).done).toBe(true);
    expect(raced).toBe(403);
    expect(dataRows(api.table)).toEqual([]);
  });

  it("does not stop the reads, the removal of an entry or DELETE /me", async () => {
    const api = setup();
    await populate(api, ALICE, "Alice", 1, 1);
    const entry = api.table.dump().find((row) => String(row.pk).startsWith("GAL#"))!;
    await markDeleted(api.table, ALICE, NOW);
    expect((await api.call("GET /items", { sub: ALICE })).status).toBe(200);
    expect((await api.call("GET /profile", { sub: ALICE })).status).toBe(200);
    expect((await api.call("GET /gallery/mine", { sub: ALICE })).status).toBe(200);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id as string } })).status).toBe(204);
    expect((await api.call("DELETE /me", { sub: ALICE })).body).toEqual({ deleted: 5, done: true });
  });
});

describe("errors", () => {
  it("answers 404 for a route it does not have, including prototype names", async () => {
    const api = setup();
    for (const routeKey of ["GET /nothing", "constructor", "__proto__", "toString"]) expect((await api.call(routeKey, { sub: ALICE })).status, routeKey).toBe(404);
  });

  it("answers 500 with no detail, and logs the error's name only, for a failure it does not know", async () => {
    const api = setup();
    const broken: Table = Object.create(api.table) as Table;
    broken.queryCursor = async () => {
      throw new Error(`secret ${ALICE}`);
    };
    const logged: string[] = [];
    const original = console.error;
    console.error = (line: string) => void logged.push(line);
    try {
      const result = await createHandler({ table: broken, now: () => NOW })({ routeKey: "GET /items", requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } });
      expect(result.statusCode).toBe(500);
      expect(result.body).not.toContain("secret");
      expect(JSON.parse(result.body).error.code).toBe("internal");
    } finally {
      console.error = original;
    }
    expect(logged).toEqual([JSON.stringify({ route: "GET /items", error: "Error" })]);
  });

  it("answers 503 with Retry-After when the table's capacity is used up", async () => {
    const api = setup();
    const busy: Table = Object.create(api.table) as Table;
    busy.queryGallery = async () => {
      const error = new Error("slow down");
      error.name = "ProvisionedThroughputExceededException";
      throw error;
    };
    const original = console.error;
    console.error = () => undefined;
    try {
      const result = await createHandler({ table: busy, now: () => NOW })({ routeKey: "GET /gallery" });
      expect(result.statusCode).toBe(503);
      expect(result.headers["retry-after"]).toBe("2");
    } finally {
      console.error = original;
    }
  });

  it("uses one error shape: { error: { code, message } }", async () => {
    const api = setup();
    const response = await api.call("GET /items", { sub: ALICE, query: { since: "x" } });
    expect(response.body).toEqual({ error: { code: "bad_request", message: expect.any(String) } });
    expect(response.headers["content-type"]).toBe("application/json");
  });

  it("answers a condition that fails outside a retry as 409", async () => {
    const api = setup();
    const failing: Table = Object.create(api.table) as Table;
    failing.put = async () => {
      throw new ConditionFailed();
    };
    const result = await createHandler({ table: failing, now: () => NOW })({ routeKey: "PUT /profile", body: JSON.stringify({ displayName: "Alice" }), requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } });
    expect(result.statusCode).toBe(409);
  });
});
