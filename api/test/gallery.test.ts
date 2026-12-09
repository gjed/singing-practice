import { describe, expect, it } from "vitest";
import { MAX_GALLERY_PAGE, MAX_GALLERY_TEXT, MAX_PUBLISHED_PER_USER, RATE_LIMITS } from "../src/limits.js";
import { ALICE, BOB, NOW, VEX, dataRows, setup, vexTitled } from "./harness.js";

type Api = ReturnType<typeof setup>;

async function named(api: Api, sub: string, displayName: string) {
  const response = await api.call("PUT /profile", { sub, body: { displayName } });
  expect(response.status).toBe(200);
}

async function publish(api: Api, sub: string, text: string) {
  const response = await api.call("POST /gallery", { sub, body: { text } });
  expect([200, 201]).toContain(response.status);
  return response.body.entry as { id: string; title: string; publishedAt: string };
}

/** Publishes `count` entries, letting an hour pass whenever the account's hourly allowance is spent. */
async function publishMany(api: Api, sub: string, count: number, first = 0) {
  for (let i = first; i < first + count; i++) {
    if (i > 0 && i % RATE_LIMITS.publish.count === 0) api.clock.now += RATE_LIMITS.publish.windowMs;
    await publish(api, sub, vexTitled(`T${i}`));
  }
}

describe("PUT /profile and GET /profile", () => {
  it("starts with no name, then holds the one set", async () => {
    const api = setup();
    expect((await api.call("GET /profile", { sub: ALICE })).body).toEqual({ displayName: null });
    expect((await api.call("PUT /profile", { sub: ALICE, body: { displayName: "  Alice Rossi " } })).body).toEqual({ displayName: "Alice Rossi" });
    expect((await api.call("GET /profile", { sub: ALICE })).body).toEqual({ displayName: "Alice Rossi" });
    expect((await api.call("GET /profile", { sub: BOB })).body).toEqual({ displayName: null });
  });

  it.each([
    ["too short", "A"],
    ["too long", "A".repeat(33)],
    ["an email address", "alice@example.com"],
    ["markup", "<b>Alice</b>"],
    ["a control character", "Ali\u0007ce"],
    ["two spaces in a row", "Alice  Rossi"],
    ["a leading dot", ".Alice"],
    ["an emoji", "Alice 🎵"],
    ["not a string", 12],
  ])("refuses %s", async (_why, displayName) => {
    const api = setup();
    const response = await api.call("PUT /profile", { sub: ALICE, body: { displayName } });
    expect(response.status).toBe(400);
    expect(api.table.dump()).toEqual([]);
  });

  it.each(["Al", "Marco D'Angelo", "Zoë Müller", "山田 太郎", "j.r.r_tolkien", "Anne-Marie", "A".repeat(32)])("accepts %s", async (displayName) => {
    const api = setup();
    expect((await api.call("PUT /profile", { sub: ALICE, body: { displayName } })).body.displayName).toBe(displayName.normalize("NFC"));
  });

  it("stores the name and a time and nothing else about the user", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    expect(api.table.dump()).toEqual([{ pk: `USER#${ALICE}`, sk: "PROFILE", displayName: "Alice", updatedAt: NOW }]);
  });

  it("shows a new name on the entries already published, hidden ones too", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const shown = await publish(api, ALICE, VEX);
    const hiddenEntry = await publish(api, ALICE, vexTitled("Other"));
    api.table.rows.get(`GAL#${hiddenEntry.id}\u0000ENTRY`)!.status = "hidden";
    await named(api, ALICE, "Alice R");
    expect((await api.call("GET /gallery/{id}", { path: { id: shown.id } })).body.entry.displayName).toBe("Alice R");
    const own = await api.call("GET /gallery/mine", { sub: ALICE });
    expect(own.body.entries.map((entry: { displayName: string }) => entry.displayName)).toEqual(["Alice R", "Alice R"]);
  });

  it("does not touch another user's entries", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    await named(api, BOB, "Bob");
    const bobs = await publish(api, BOB, VEX);
    await named(api, ALICE, "Alice R");
    expect((await api.call("GET /gallery/{id}", { path: { id: bobs.id } })).body.entry.displayName).toBe("Bob");
  });
});

describe("POST /gallery", () => {
  it("publishes under the display name and answers 201 with the entry", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const response = await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    expect(response.status).toBe(201);
    expect(response.body.entry).toEqual({
      id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      displayName: "Alice",
      title: "Scale up",
      text: VEX,
      publishedAt: new Date(NOW).toISOString(),
      status: "visible",
    });
  });

  it("needs a display name first", async () => {
    const api = setup();
    const response = await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("profile_required");
  });

  it("answers the parser's line and column errors for text with errors, and stores nothing", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const response = await api.call("POST /gallery", { sub: ALICE, body: { text: "{title: Bad}\n[I] 1 2 @\n" } });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("invalid_vex");
    expect(response.body.error.details[0]).toMatchObject({ line: 2, column: expect.any(Number) });
    expect(api.table.dump().filter((row) => String(row.pk).startsWith("GAL#"))).toEqual([]);
  });

  it("refuses text over the gallery's limit and a body without text", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const long = `{title: Long}\n${"[I] 1 2 3 4 5 | ".repeat(Math.ceil(MAX_GALLERY_TEXT / 16) + 1)}\n`;
    expect((await api.call("POST /gallery", { sub: ALICE, body: { text: long } })).status).toBe(413);
    expect((await api.call("POST /gallery", { sub: ALICE, body: {} })).status).toBe(400);
    expect((await api.call("POST /gallery", { sub: ALICE, body: { text: 5 } })).status).toBe(400);
  });

  it("answers 200 and the same entry for the same text again, and does not publish it twice", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const first = await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    api.clock.now += 60_000;
    const second = await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    expect(second.status).toBe(200);
    expect(second.body.entry).toEqual(first.body.entry);
    expect((await api.call("GET /gallery", {})).body.entries).toHaveLength(1);
  });

  it("does not show a hidden entry again when its text is published again", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    const row = api.table.rows.get(`GAL#${entry.id}\u0000ENTRY`)!;
    row.status = "hidden";
    delete row.listPK;
    delete row.listSK;
    const again = await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    expect(again.body.entry.status).toBe("hidden");
    expect((await api.call("GET /gallery", {})).body.entries).toEqual([]);
  });

  it("gives two users who publish the same text two entries", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    await named(api, BOB, "Bob");
    const a = await publish(api, ALICE, VEX);
    const b = await publish(api, BOB, VEX);
    expect(a.id).not.toBe(b.id);
  });

  it("keeps at most MAX_PUBLISHED_PER_USER entries per user", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    await publishMany(api, ALICE, MAX_PUBLISHED_PER_USER);
    const response = await api.call("POST /gallery", { sub: ALICE, body: { text: vexTitled("One more") } });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe("limit_reached");
    await named(api, BOB, "Bob");
    expect((await api.call("POST /gallery", { sub: BOB, body: { text: VEX } })).status).toBe(201);
  });
});

describe("GET /gallery (public)", () => {
  async function seed(api: Api, count: number) {
    await named(api, ALICE, "Alice");
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      api.clock.now += 1000;
      ids.push((await publish(api, ALICE, vexTitled(`T${String(i).padStart(2, "0")}`))).id);
    }
    return ids;
  }

  it("lists newest first, with no token", async () => {
    const api = setup();
    await seed(api, 3);
    const response = await api.call("GET /gallery");
    expect(response.status).toBe(200);
    expect(response.body.entries.map((entry: { title: string }) => entry.title)).toEqual(["T02", "T01", "T00"]);
    expect(response.headers["cache-control"]).toBe("public, max-age=30");
  });

  it("exposes only the display name, title, text, id and publish time", async () => {
    const api = setup();
    await seed(api, 1);
    const response = await api.call("GET /gallery");
    expect(Object.keys(response.body.entries[0]).sort()).toEqual(["displayName", "id", "publishedAt", "text", "title"]);
    const text = JSON.stringify(response.body);
    expect(text).not.toContain(ALICE);
    expect(text).not.toContain("status");
    expect(text).not.toContain("ownerSub");
  });

  it("pages with an opaque cursor until the end, and no entry is skipped or repeated", async () => {
    const api = setup();
    await seed(api, 7);
    const titles: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const response = await api.call("GET /gallery", { query: { limit: "3", ...(cursor ? { cursor } : {}) } });
      expect(response.status).toBe(200);
      titles.push(...response.body.entries.map((entry: { title: string }) => entry.title));
      cursor = response.body.cursor;
      pages++;
    } while (cursor && pages < 10);
    expect(titles).toEqual(["T06", "T05", "T04", "T03", "T02", "T01", "T00"]);
    expect(pages).toBe(3);
  });

  it("gives a cursor that is a string and not a key", async () => {
    const api = setup();
    await seed(api, 3);
    const { cursor } = (await api.call("GET /gallery", { query: { limit: "1" } })).body;
    expect(typeof cursor).toBe("string");
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("refuses a cursor it did not give, and a bad limit", async () => {
    const api = setup();
    await seed(api, 2);
    const forged = (key: unknown) => Buffer.from(JSON.stringify(key)).toString("base64url");
    for (const cursor of [
      "not a cursor",
      forged({}),
      forged({ pk: `USER#${ALICE}`, sk: "META", listPK: "GALLERY", listSK: "x" }),
      forged({ pk: "GAL#" + "A".repeat(22), sk: "ENTRY", listPK: "OTHER", listSK: "2026-12-07T12:00:01.000Z#" + "A".repeat(22) }),
      forged("text"),
    ]) {
      expect((await api.call("GET /gallery", { query: { cursor } })).status, cursor).toBe(400);
    }
    for (const limit of ["0", String(MAX_GALLERY_PAGE + 1), "abc"]) expect((await api.call("GET /gallery", { query: { limit } })).status).toBe(400);
  });

  it("never lists a hidden entry, even one still in the index", async () => {
    const api = setup();
    const ids = await seed(api, 2);
    api.table.rows.get(`GAL#${ids[1]}\u0000ENTRY`)!.status = "hidden";
    const response = await api.call("GET /gallery");
    expect(response.body.entries.map((entry: { id: string }) => entry.id)).toEqual([ids[0]]);
  });

  it("never lists an entry whose keys were taken out of the index", async () => {
    const api = setup();
    const ids = await seed(api, 2);
    const row = api.table.rows.get(`GAL#${ids[1]}\u0000ENTRY`)!;
    row.status = "hidden";
    delete row.listPK;
    delete row.listSK;
    expect((await api.call("GET /gallery")).body.entries).toHaveLength(1);
  });
});

describe("GET /gallery/{id} (public)", () => {
  it("reads one entry with no token", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    const response = await api.call("GET /gallery/{id}", { path: { id: entry.id } });
    expect(response.status).toBe(200);
    expect(response.body.entry).toEqual({ id: entry.id, displayName: "Alice", title: "Scale up", text: VEX, publishedAt: entry.publishedAt });
  });

  it("answers 404 for an unknown id, a malformed one, and a hidden entry", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    api.table.rows.get(`GAL#${entry.id}\u0000ENTRY`)!.status = "hidden";
    for (const id of [entry.id, "B".repeat(22), "short", "../x"]) expect((await api.call("GET /gallery/{id}", { path: { id } })).status, id).toBe(404);
  });
});

describe("GET /gallery/mine", () => {
  it("lists the caller's entries, hidden ones flagged, and no one else's", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    await named(api, BOB, "Bob");
    const shown = await publish(api, ALICE, VEX);
    api.clock.now += 1000;
    const hidden = await publish(api, ALICE, vexTitled("Hidden"));
    await publish(api, BOB, vexTitled("Bob's"));
    api.table.rows.get(`GAL#${hidden.id}\u0000ENTRY`)!.status = "hidden";
    const response = await api.call("GET /gallery/mine", { sub: ALICE });
    expect(response.body.entries.map((entry: { id: string; status: string }) => [entry.id, entry.status])).toEqual([
      [hidden.id, "hidden"],
      [shown.id, "visible"],
    ]);
    expect((await api.call("GET /gallery/mine", { sub: BOB })).body.entries).toHaveLength(1);
  });
});

describe("DELETE /gallery/{id}", () => {
  it("unpublishes the caller's own entry", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    const response = await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } });
    expect(response.status).toBe(204);
    expect((await api.call("GET /gallery")).body.entries).toEqual([]);
    expect((await api.call("GET /gallery/{id}", { path: { id: entry.id } })).status).toBe(404);
  });

  it("answers 404, and deletes nothing, for someone else's entry, an unknown one and a repeat", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    expect((await api.call("DELETE /gallery/{id}", { sub: BOB, path: { id: entry.id } })).status).toBe(404);
    expect((await api.call("GET /gallery/{id}", { path: { id: entry.id } })).status).toBe(200);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: "C".repeat(22) } })).status).toBe(404);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } })).status).toBe(204);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } })).status).toBe(404);
  });

  it("answers 204 for a hidden entry and leaves it where it is", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    const key = `GAL#${entry.id}\u0000ENTRY`;
    const row = api.table.rows.get(key)!;
    row.status = "hidden";
    delete row.listPK;
    delete row.listSK;
    const before = structuredClone(row);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } })).status).toBe(204);
    expect(api.table.rows.get(key)).toEqual(before);
    expect((await api.call("DELETE /gallery/{id}", { sub: BOB, path: { id: entry.id } })).status).toBe(404);
  });

  it("keeps a hidden entry hidden through unpublish and republish, and delete-my-data still removes it", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    const row = api.table.rows.get(`GAL#${entry.id}\u0000ENTRY`)!;
    row.status = "hidden";
    delete row.listPK;
    delete row.listSK;

    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } })).status).toBe(204);
    const again = await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    expect(again.status).toBe(200);
    expect(again.body.entry).toMatchObject({ id: entry.id, status: "hidden" });

    expect((await api.call("GET /gallery")).body.entries).toEqual([]);
    expect((await api.call("GET /gallery/{id}", { path: { id: entry.id } })).status).toBe(404);
    const own = await api.call("GET /gallery/mine", { sub: ALICE });
    expect(own.body.entries.map((e: { id: string; status: string }) => [e.id, e.status])).toEqual([[entry.id, "hidden"]]);

    expect((await api.call("DELETE /me", { sub: ALICE })).body.done).toBe(true);
    expect(dataRows(api.table)).toEqual([]);
  });

  it("counts a hidden entry among the published ones, which it keeps until the account's data is deleted", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const first = await publish(api, ALICE, vexTitled("T0"));
    const row = api.table.rows.get(`GAL#${first.id}\u0000ENTRY`)!;
    row.status = "hidden";
    delete row.listPK;
    delete row.listSK;
    await publishMany(api, ALICE, MAX_PUBLISHED_PER_USER - 1, 1);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: first.id } })).status).toBe(204);
    const response = await api.call("POST /gallery", { sub: ALICE, body: { text: vexTitled("One more") } });
    expect(response.body.error.code).toBe("limit_reached");
  });

  it("does not delete an entry that is hidden between the read and the delete", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const entry = await publish(api, ALICE, VEX);
    const row = api.table.rows.get(`GAL#${entry.id}\u0000ENTRY`)!;
    api.table.beforeDelete = () => {
      row.status = "hidden";
      delete row.listPK;
      delete row.listSK;
    };
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } })).status).toBe(204);
    expect(api.table.rows.get(`GAL#${entry.id}\u0000ENTRY`)).toMatchObject({ status: "hidden" });
  });
});
