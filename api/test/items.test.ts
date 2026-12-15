import { describe, expect, it } from "vitest";
import { MAX_BATCH_ITEMS, MAX_ITEMS_PER_USER, MAX_VALUE_BYTES } from "../src/limits.js";
import { ALICE, BOB, NOW, VEX, putItem, setup } from "./harness.js";

const mine = (id: string, text = VEX) => ({ id, text, title: "Scale up", savedAt: "2026-12-07T10:00:00.000Z" });

describe("PUT /items/{kind}/{id}", () => {
  it("stores an item and hands out the first cursor", async () => {
    const api = setup();
    const response = await putItem(api, ALICE, "range", "_", { low: "C3", high: "G4" }, NOW);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ kind: "range", id: "_", applied: true, updatedAt: NOW, deleted: false, cursor: 1, latest: 1 });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("takes a planned instance under its own id, next to the single plan of older versions, and tells them apart", async () => {
    const api = setup();
    const instance = { id: "p1k2j3h4g5f", plan: "range-builder", start: "2026-12-07", days: [1, 3, 5] };
    const planned = await putItem(api, ALICE, "planned", instance.id, instance, NOW);
    expect(planned.body).toMatchObject({ kind: "planned", id: "p1k2j3h4g5f", applied: true, deleted: false, cursor: 1 });
    const second = await putItem(api, ALICE, "planned", "range-builder", { ...instance, id: "range-builder" }, NOW);
    expect(second.body).toMatchObject({ kind: "planned", id: "range-builder", applied: true, cursor: 2 });
    const single = await putItem(api, ALICE, "plan", "_", { plan: "range-builder", start: "2026-12-07", days: [1] }, NOW);
    expect(single.body).toMatchObject({ kind: "plan", id: "_", applied: true, cursor: 3 });
    const all = await api.call("GET /items", { sub: ALICE });
    expect(all.body.items.map((item: { kind: string; id: string }) => `${item.kind}/${item.id}`)).toEqual(["planned/p1k2j3h4g5f", "planned/range-builder", "plan/_"]);
  });

  it("takes a plan of the singer's own under its id, as a kind of its own, and refuses an id the API cannot hold", async () => {
    const api = setup();
    const plan = { id: "my-k1j2h3g4f5", title: "Morning", content: { sessionsPerWeek: 3, session: [{ kind: "exercise", id: "warm-up/lip-trill" }], rules: { advance: ["easy"], hold: [] } } };
    const stored = await putItem(api, ALICE, "myPlans", plan.id, plan, NOW);
    expect(stored.status).toBe(200);
    expect(stored.body).toMatchObject({ kind: "myPlans", id: "my-k1j2h3g4f5", applied: true, deleted: false, cursor: 1 });
    const all = await api.call("GET /items", { sub: ALICE });
    expect(all.body.items).toHaveLength(1);
    expect(all.body.items[0]).toMatchObject({ kind: "myPlans", id: plan.id, value: plan });
    const kind = await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "myPlans", id: "my plan" }, body: { value: plan, updatedAt: NOW } });
    expect(kind.status).toBe(400);
    expect(kind.body.error.code).toBe("bad_request");
    const long = await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "myPlans", id: `my-${"a".repeat(62)}` }, body: { value: plan, updatedAt: NOW } });
    expect(long.status).toBe(400);
    const deleted = await api.call("DELETE /items/{kind}/{id}", { sub: ALICE, path: { kind: "myPlans", id: plan.id }, query: { updatedAt: String(NOW + 1) } });
    expect(deleted.body).toMatchObject({ kind: "myPlans", id: plan.id, deleted: true });
  });

  it("takes a plan of the singer's own up to the size limit of an item and refuses more with 413", async () => {
    const api = setup();
    const ok = await putItem(api, ALICE, "myPlans", "my-big", { id: "my-big", title: "x".repeat(MAX_VALUE_BYTES - 100) }, NOW);
    expect(ok.status).toBe(200);
    const big = await putItem(api, ALICE, "myPlans", "my-bigger", { id: "my-bigger", title: "x".repeat(MAX_VALUE_BYTES) }, NOW);
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("too_large");
  });

  it("takes the next cursor for each winning change, across kinds", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", { low: "C3" }, NOW);
    await putItem(api, ALICE, "favourites", "_", ["a/b"], NOW);
    const third = await putItem(api, ALICE, "range", "_", { low: "D3" }, NOW + 1);
    expect(third.body.cursor).toBe(3);
    expect(third.body.latest).toBe(3);
  });

  it("keeps the newer of two changes to one item: last change wins", async () => {
    const api = setup();
    await putItem(api, ALICE, "plan", "_", { id: "newer" }, NOW + 10);
    const stale = await putItem(api, ALICE, "plan", "_", { id: "older" }, NOW + 5);
    expect(stale.status).toBe(200);
    expect(stale.body).toMatchObject({ applied: false, updatedAt: NOW + 10, cursor: 1, latest: 1 });
    const changes = await api.call("GET /items", { sub: ALICE });
    expect(changes.body.items).toHaveLength(1);
    expect(changes.body.items[0].value).toEqual({ id: "newer" });
  });

  it("refuses to replace a value with the same time: a retry is not a new change", async () => {
    const api = setup();
    await putItem(api, ALICE, "plan", "_", { id: "first" }, NOW);
    const again = await putItem(api, ALICE, "plan", "_", { id: "second" }, NOW);
    expect(again.body.applied).toBe(false);
    expect(api.table.commits).toBe(1);
  });

  it("gives an update the next cursor and takes the item out of its old place in the changes", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", 1, NOW);
    await putItem(api, ALICE, "mode", "_", "dark", NOW);
    await putItem(api, ALICE, "range", "_", 2, NOW + 1);
    const all = await api.call("GET /items", { sub: ALICE });
    expect(all.body.items.map((item: { kind: string; cursor: number }) => [item.kind, item.cursor])).toEqual([
      ["mode", 2],
      ["range", 3],
    ]);
  });

  it("validates the kind, the id, the time and the value", async () => {
    const api = setup();
    const bad = async (path: Record<string, string>, body: unknown) => (await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path, body })).body.error.code;
    expect(await bad({ kind: "nope", id: "x" }, { value: 1, updatedAt: NOW })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "a b" }, { value: 1, updatedAt: NOW })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "x" }, { value: 1 })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "x" }, { value: 1, updatedAt: "now" })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "x" }, { value: 1, updatedAt: -1 })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "x" }, { value: 1, updatedAt: NOW + 2 * 24 * 3600 * 1000 })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "x" }, { updatedAt: NOW })).toBe("bad_request");
    expect(await bad({ kind: "range", id: "x" }, { value: null, updatedAt: NOW })).toBe("bad_request");
    expect(api.table.dump()).toEqual([]);
  });

  it("rejects a body that is not JSON or not an object", async () => {
    const api = setup();
    const text = await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "range", id: "x" }, rawBody: "{nope" });
    expect(text.status).toBe(400);
    const list = await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "range", id: "x" }, rawBody: "[1]" });
    expect(list.status).toBe(400);
    const none = await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "range", id: "x" } });
    expect(none.status).toBe(400);
  });

  it("rejects a value over the size limit, and a body over the body limit, with 413", async () => {
    const api = setup();
    const big = await putItem(api, ALICE, "routines", "_", { text: "x".repeat(MAX_VALUE_BYTES) }, NOW);
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("too_large");
    const huge = await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "routines", id: "_" }, rawBody: JSON.stringify({ value: "x".repeat(600 * 1024), updatedAt: NOW }) });
    expect(huge.status).toBe(413);
    const ok = await putItem(api, ALICE, "routines", "_", { text: "x".repeat(MAX_VALUE_BYTES - 100) }, NOW);
    expect(ok.status).toBe(200);
  });

  it("accepts a base64 body", async () => {
    const api = setup();
    const event = {
      routeKey: "PUT /items/{kind}/{id}",
      pathParameters: { kind: "mode", id: "_" },
      body: Buffer.from(JSON.stringify({ value: "dark", updatedAt: NOW })).toString("base64"),
      isBase64Encoded: true,
      requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } },
    };
    const { createHandler } = await import("../src/router.js");
    const result = await createHandler({ table: api.table, now: () => NOW })(event);
    expect(result.statusCode).toBe(200);
  });
});

describe("myExercises items are checked with the parser", () => {
  it("stores one whose text parses", async () => {
    const api = setup();
    expect((await putItem(api, ALICE, "myExercises", "x1", mine("x1"), NOW)).status).toBe(200);
  });

  it("answers the parser's line and column errors for text that does not", async () => {
    const api = setup();
    const response = await putItem(api, ALICE, "myExercises", "x1", mine("x1", "{title: Bad}\n[I] 1 2 @ 4\n"), NOW);
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("invalid_vex");
    expect(response.body.error.details.length).toBeGreaterThan(0);
    expect(response.body.error.details[0]).toMatchObject({ line: expect.any(Number), column: expect.any(Number), code: expect.any(String), message: expect.any(String) });
    expect(api.table.dump()).toEqual([]);
  });

  it("rejects text over 64 KiB, and a value without text", async () => {
    const api = setup();
    const long = await putItem(api, ALICE, "myExercises", "x1", mine("x1", `{title: Long}\n${"[I] 1 2 3 4 5 | ".repeat(5000)}\n`), NOW);
    expect(long.status).toBe(413);
    const noText = await putItem(api, ALICE, "myExercises", "x1", { id: "x1" }, NOW);
    expect(noText.status).toBe(400);
    const notObject = await putItem(api, ALICE, "myExercises", "x1", ["a"], NOW);
    expect(notObject.status).toBe(400);
  });

  it("does not check the text of other kinds: their validators live in the site", async () => {
    const api = setup();
    expect((await putItem(api, ALICE, "routines", "_", { text: "[I] 1 2 @" }, NOW)).status).toBe(200);
  });
});

describe("DELETE /items/{kind}/{id}", () => {
  it("leaves a tombstone that the changes list returns, with a cursor", async () => {
    const api = setup();
    await putItem(api, ALICE, "myExercises", "x1", mine("x1"), NOW);
    const response = await api.call("DELETE /items/{kind}/{id}", { sub: ALICE, path: { kind: "myExercises", id: "x1" }, query: { updatedAt: String(NOW + 1) } });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ applied: true, deleted: true, cursor: 2 });
    const changes = await api.call("GET /items", { sub: ALICE, query: { since: "1" } });
    expect(changes.body.items).toEqual([{ kind: "myExercises", id: "x1", updatedAt: NOW + 1, deleted: true, cursor: 2 }]);
    const stored = api.table.dump().find((row) => row.sk === "ITEM#myExercises#x1");
    expect(stored).not.toHaveProperty("value");
  });

  it("is itself subject to last change wins, in both directions", async () => {
    const api = setup();
    await putItem(api, ALICE, "favourites", "_", ["a"], NOW + 10);
    const early = await api.call("DELETE /items/{kind}/{id}", { sub: ALICE, path: { kind: "favourites", id: "_" }, query: { updatedAt: String(NOW + 5) } });
    expect(early.body).toMatchObject({ applied: false, deleted: false });
    await api.call("DELETE /items/{kind}/{id}", { sub: ALICE, path: { kind: "favourites", id: "_" }, query: { updatedAt: String(NOW + 20) } });
    const staleWrite = await putItem(api, ALICE, "favourites", "_", ["b"], NOW + 15);
    expect(staleWrite.body).toMatchObject({ applied: false, deleted: true });
    const revived = await putItem(api, ALICE, "favourites", "_", ["c"], NOW + 30);
    expect(revived.body).toMatchObject({ applied: true, deleted: false, cursor: 3 });
    const changes = await api.call("GET /items", { sub: ALICE });
    expect(changes.body.items).toEqual([{ kind: "favourites", id: "_", updatedAt: NOW + 30, deleted: false, cursor: 3, value: ["c"] }]);
  });

  it("records a deletion of an item this account never stored, for the devices that did", async () => {
    const api = setup();
    const response = await api.call("DELETE /items/{kind}/{id}", { sub: ALICE, path: { kind: "routines", id: "r1" }, query: { updatedAt: String(NOW) } });
    expect(response.body).toMatchObject({ applied: true, deleted: true, cursor: 1 });
  });

  it("needs a valid updatedAt", async () => {
    const api = setup();
    const queries: Record<string, string>[] = [{}, { updatedAt: "abc" }, { updatedAt: "-1" }, { updatedAt: String(NOW * 10) }];
    for (const query of queries) {
      const response = await api.call("DELETE /items/{kind}/{id}", { sub: ALICE, path: { kind: "routines", id: "r1" }, query });
      expect(response.status).toBe(400);
    }
  });
});

describe("GET /items", () => {
  it("lists the changes after a cursor, oldest first, with the cursor to ask from next", async () => {
    const api = setup();
    for (let i = 1; i <= 5; i++) await putItem(api, ALICE, "checkins", `c${i}`, { n: i }, NOW + i);
    const first = await api.call("GET /items", { sub: ALICE, query: { limit: "2" } });
    expect(first.body.items.map((item: { id: string }) => item.id)).toEqual(["c1", "c2"]);
    expect(first.body).toMatchObject({ cursor: 2, more: true });
    const second = await api.call("GET /items", { sub: ALICE, query: { since: "2", limit: "2" } });
    expect(second.body.items.map((item: { id: string }) => item.id)).toEqual(["c3", "c4"]);
    expect(second.body.more).toBe(true);
    const last = await api.call("GET /items", { sub: ALICE, query: { since: "4", limit: "2" } });
    expect(last.body).toMatchObject({ cursor: 4, more: false });
    expect(last.body.items).toHaveLength(1);
    const none = await api.call("GET /items", { sub: ALICE, query: { since: "5" } });
    expect(none.body).toEqual({ items: [], cursor: 5, more: false });
  });

  it("trails the newest item on the last page, so a batch seen in part is read again whole", async () => {
    const api = setup();
    const items = Array.from({ length: 3 }, (_, i) => ({ kind: "checkins", id: `c${i}`, value: i, updatedAt: NOW }));
    await api.call("POST /items/batch", { sub: ALICE, body: { items } });
    // A query that runs while the batch commits sees the item with cursor 3 and not the ones with 1 and 2.
    const real = api.table.queryCursor.bind(api.table);
    let partial = true;
    api.table.queryCursor = async (pk, after, options) => {
      const page = await real(pk, after, options);
      return partial ? { ...page, items: page.items.filter((item) => item.cursor === 3) } : page;
    };
    const first = await api.call("GET /items", { sub: ALICE });
    expect(first.body.items.map((item: { id: string }) => item.id)).toEqual(["c2"]);
    expect(first.body.cursor).toBeLessThan(1);
    partial = false;
    const second = await api.call("GET /items", { sub: ALICE, query: { since: String(first.body.cursor) } });
    expect(second.body.items.map((item: { id: string }) => item.id)).toEqual(["c0", "c1", "c2"]);
  });

  it("keeps the cursor of a full page, so a reader paging through always moves forward", async () => {
    const api = setup();
    for (let i = 1; i <= 30; i++) await putItem(api, ALICE, "checkins", `c${i}`, i, NOW + i);
    let since = 0;
    let pages = 0;
    for (let more = true; more && pages < 40; pages++) {
      const page = await api.call("GET /items", { sub: ALICE, query: { since: String(since), limit: "1" } });
      expect(page.body.cursor).toBeGreaterThanOrEqual(since);
      since = page.body.cursor;
      more = page.body.more;
    }
    expect(pages).toBeLessThan(40);
  });

  it("answers the values, parsed", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", { low: "C3", high: "G4" }, NOW);
    const response = await api.call("GET /items", { sub: ALICE });
    expect(response.body.items[0].value).toEqual({ low: "C3", high: "G4" });
  });

  it("never lists the counter, the profile or a gallery entry as an item", async () => {
    const api = setup();
    await api.call("PUT /profile", { sub: ALICE, body: { displayName: "Alice" } });
    await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    await putItem(api, ALICE, "mode", "_", "dark", NOW);
    const response = await api.call("GET /items", { sub: ALICE });
    expect(response.body.items.map((item: { kind: string }) => item.kind)).toEqual(["mode"]);
  });

  it("validates since and limit", async () => {
    const api = setup();
    const queries: Record<string, string>[] = [{ since: "-1" }, { since: "x" }, { limit: "0" }, { limit: "101" }, { limit: "1.5" }];
    for (const query of queries) {
      expect((await api.call("GET /items", { sub: ALICE, query })).status).toBe(400);
    }
  });
});

describe("POST /items/batch", () => {
  const entry = (kind: string, id: string, value: unknown, updatedAt: number) => ({ kind, id, value, updatedAt });

  it("writes every item in one transaction with consecutive cursors", async () => {
    const api = setup();
    const response = await api.call("POST /items/batch", {
      sub: ALICE,
      body: { items: [entry("range", "_", 1, NOW), entry("mode", "_", "dark", NOW), { kind: "routines", id: "gone", updatedAt: NOW, deleted: true }] },
    });
    expect(response.status).toBe(200);
    expect(response.body.results.map((r: { cursor: number; applied: boolean }) => [r.cursor, r.applied])).toEqual([[1, true], [2, true], [3, true]]);
    expect(response.body.latest).toBe(3);
    expect(api.table.commits).toBe(1);
  });

  it("decides each item by last change wins and numbers only the winners", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", "server", NOW + 100);
    const response = await api.call("POST /items/batch", {
      sub: ALICE,
      body: { items: [entry("range", "_", "device", NOW), entry("mode", "_", "dark", NOW)] },
    });
    expect(response.body.results).toMatchObject([{ applied: false, cursor: 1 }, { applied: true, cursor: 2 }]);
    expect(response.body.latest).toBe(2);
  });

  it("writes nothing when every item loses", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", "server", NOW + 100);
    const response = await api.call("POST /items/batch", { sub: ALICE, body: { items: [entry("range", "_", "device", NOW)] } });
    expect(response.body).toMatchObject({ latest: 1, results: [{ applied: false }] });
    expect(api.table.commits).toBe(1);
  });

  it("refuses a bad batch whole, whichever item is bad, and stores nothing", async () => {
    const api = setup();
    const bodies = [
      { items: [] },
      { items: "x" },
      {},
      { items: Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, i) => entry("checkins", `c${i}`, i, NOW)) },
      { items: [entry("range", "_", 1, NOW), entry("range", "_", 2, NOW + 1)] },
      { items: [entry("range", "_", 1, NOW), entry("nope", "_", 2, NOW)] },
      { items: [entry("range", "_", 1, NOW), "text"] },
      { items: [entry("range", "_", 1, NOW), entry("myExercises", "x", mine("x", "{title: Bad}\n[I] 1 @\n"), NOW)] },
    ];
    for (const body of bodies) expect((await api.call("POST /items/batch", { sub: ALICE, body })).status).toBeGreaterThanOrEqual(400);
    expect(api.table.dump()).toEqual([]);
  });

  it("takes exactly the most items it allows", async () => {
    const api = setup();
    const items = Array.from({ length: MAX_BATCH_ITEMS }, (_, i) => entry("checkins", `c${i}`, i, NOW));
    expect((await api.call("POST /items/batch", { sub: ALICE, body: { items } })).status).toBe(200);
  });

  it("answers the parser's errors for a myExercises item", async () => {
    const api = setup();
    const response = await api.call("POST /items/batch", { sub: ALICE, body: { items: [entry("myExercises", "x", mine("x", "{title: Bad}\n[I] 1 @\n"), NOW)] } });
    expect(response.status).toBe(422);
    expect(response.body.error.details[0]).toHaveProperty("line");
  });
});

describe("concurrent writes of one account", () => {
  it("reads again and decides again when another device moved the counter first", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", "first", NOW);
    let raced = false;
    api.table.beforeCommit = () => {
      if (raced) return;
      raced = true;
      // Another device's write lands between this one's read and its commit.
      api.table.rows.set("USER#" + ALICE + "\u0000ITEM#mode#_", { pk: `USER#${ALICE}`, sk: "ITEM#mode#_", kind: "mode", id: "_", updatedAt: NOW, deleted: false, value: '"dark"', cursor: 2 });
      api.table.rows.set("USER#" + ALICE + "\u0000META", { pk: `USER#${ALICE}`, sk: "META", seq: 2, items: 2 });
    };
    const response = await putItem(api, ALICE, "range", "_", "second", NOW + 5);
    expect(response.body).toMatchObject({ applied: true, cursor: 3 });
    const changes = await api.call("GET /items", { sub: ALICE });
    expect(changes.body.items.map((item: { cursor: number }) => item.cursor)).toEqual([2, 3]);
  });

  it("decides a race against a newer change the other way: the loser reports it", async () => {
    const api = setup();
    api.table.beforeCommit = () => {
      api.table.beforeCommit = undefined;
      api.table.rows.set("USER#" + ALICE + "\u0000ITEM#range#_", { pk: `USER#${ALICE}`, sk: "ITEM#range#_", kind: "range", id: "_", updatedAt: NOW + 50, deleted: false, value: '"other"', cursor: 1 });
      api.table.rows.set("USER#" + ALICE + "\u0000META", { pk: `USER#${ALICE}`, sk: "META", seq: 1, items: 1 });
    };
    const response = await putItem(api, ALICE, "range", "_", "mine", NOW);
    expect(response.body).toMatchObject({ applied: false, updatedAt: NOW + 50 });
  });

  it("gives up with 409 when the counter keeps moving", async () => {
    const api = setup();
    api.table.beforeCommit = () => {
      const meta = api.table.rows.get(`USER#${ALICE}\u0000META`);
      api.table.rows.set(`USER#${ALICE}\u0000META`, { pk: `USER#${ALICE}`, sk: "META", seq: ((meta?.seq as number | undefined) ?? 0) + 1, items: 0 });
    };
    const response = await putItem(api, ALICE, "range", "_", "x", NOW);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("conflict");
  });
});

describe("limits per account", () => {
  it("refuses an item that would pass the most an account keeps", async () => {
    const api = setup();
    api.table.rows.set(`USER#${ALICE}\u0000META`, { pk: `USER#${ALICE}`, sk: "META", seq: MAX_ITEMS_PER_USER, items: MAX_ITEMS_PER_USER });
    const response = await putItem(api, ALICE, "checkins", "new", 1, NOW);
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("limit_reached");
  });

  it("still takes a change to an item the account already has", async () => {
    const api = setup();
    await putItem(api, ALICE, "checkins", "c1", 1, NOW);
    api.table.rows.set(`USER#${ALICE}\u0000META`, { pk: `USER#${ALICE}`, sk: "META", seq: 1, items: MAX_ITEMS_PER_USER });
    expect((await putItem(api, ALICE, "checkins", "c1", 2, NOW + 1)).status).toBe(200);
  });
});

describe("isolation between accounts", () => {
  it("keeps each account's items, cursors and changes apart", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", "alice", NOW);
    await putItem(api, BOB, "range", "_", "bob", NOW);
    const bobSecond = await putItem(api, BOB, "mode", "_", "dark", NOW);
    expect(bobSecond.body.cursor).toBe(2);
    const alice = await api.call("GET /items", { sub: ALICE });
    expect(alice.body.items).toHaveLength(1);
    expect(alice.body.items[0].value).toBe("alice");
    const bob = await api.call("GET /items", { sub: BOB });
    expect(bob.body.items.map((item: { value: unknown }) => item.value)).toEqual(["bob", "dark"]);
  });

  it("lets the same id exist for two accounts, and a write of one never touches the other", async () => {
    const api = setup();
    await putItem(api, ALICE, "range", "_", "alice", NOW + 100);
    const bob = await putItem(api, BOB, "range", "_", "bob", NOW);
    expect(bob.body.applied).toBe(true);
    const deleted = await api.call("DELETE /items/{kind}/{id}", { sub: BOB, path: { kind: "range", id: "_" }, query: { updatedAt: String(NOW + 1) } });
    expect(deleted.body.applied).toBe(true);
    const alice = await api.call("GET /items", { sub: ALICE });
    expect(alice.body.items[0]).toMatchObject({ value: "alice", deleted: false });
  });

  it("takes the owner from the token only: a body or path that names another account changes nothing", async () => {
    const api = setup();
    await api.call("PUT /items/{kind}/{id}", { sub: ALICE, path: { kind: "range", id: "_" }, body: { value: 1, updatedAt: NOW, sub: BOB, owner: BOB, pk: `USER#${BOB}` } });
    expect(api.table.dump().every((row) => row.pk === `USER#${ALICE}`)).toBe(true);
    const batch = await api.call("POST /items/batch", { sub: ALICE, body: { items: [{ kind: "mode", id: "_", value: "dark", updatedAt: NOW, sub: BOB }] } });
    expect(batch.status).toBe(200);
    expect(api.table.dump().every((row) => row.pk === `USER#${ALICE}`)).toBe(true);
    const query = await api.call("GET /items", { sub: BOB, query: { sub: ALICE, owner: ALICE } });
    expect(query.body.items).toEqual([]);
  });
});

describe("authentication", () => {
  it("answers 401 on every route that needs a token when the event carries none", async () => {
    const api = setup();
    const routes: [string, Record<string, string>?][] = [
      ["GET /items"],
      ["PUT /items/{kind}/{id}", { kind: "range", id: "_" }],
      ["DELETE /items/{kind}/{id}", { kind: "range", id: "_" }],
      ["POST /items/batch"],
      ["GET /profile"],
      ["PUT /profile"],
      ["POST /gallery"],
      ["GET /gallery/mine"],
      ["DELETE /gallery/{id}", { id: "A".repeat(22) }],
      ["DELETE /me"],
    ];
    for (const [route, path] of routes) {
      const response = await api.call(route, { ...(path ? { path } : {}), body: {} });
      expect(response.status, route).toBe(401);
      expect(response.body.error.code).toBe("unauthorized");
    }
  });

  it("refuses a sub that is not a plain id", async () => {
    const api = setup();
    expect((await api.call("GET /items", { sub: "USER#x/../y" })).status).toBe(401);
  });
});
