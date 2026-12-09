import { describe, expect, it } from "vitest";
import { deleteAccountData } from "../src/account.js";
import { RATE_LIMITS } from "../src/limits.js";
import { createHandler } from "../src/router.js";
import { ConditionFailed } from "../src/table.js";
import type { Table } from "../src/table.js";
import { ALICE, BOB, NOW, VEX, putItem, setup, vexTitled } from "./harness.js";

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
  return api.table.dump().filter((row) => row.pk === `USER#${sub}` || row.ownerSub === sub);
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
    expect(api.table.dump()).toEqual([]);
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
