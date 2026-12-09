import { describe, expect, it } from "vitest";
import { hideEntry, restoreEntry } from "../src/moderation.js";
import { MAX_WRITE_ATTEMPTS, REPORTS_TO_HIDE, REPORT_REASONS } from "../src/limits.js";
import { AFTER_MARKER_MS, ALICE, BOB, CAROL, DAVE, ERIN, NOW, VEX, dataRows, setup, vexTitled } from "./harness.js";

type Api = ReturnType<typeof setup>;

async function named(api: Api, sub: string, displayName: string) {
  expect((await api.call("PUT /profile", { sub, body: { displayName } })).status).toBe(200);
}

async function publish(api: Api, sub: string, text: string) {
  const response = await api.call("POST /gallery", { sub, body: { text } });
  expect([200, 201]).toContain(response.status);
  return response.body.entry as { id: string; publishedAt: string };
}

const report = (api: Api, sub: string, id: string, reason: unknown = "spam") =>
  api.call("POST /gallery/{id}/report", { sub, path: { id }, body: { reason } });

const entryRow = (api: Api, id: string) => api.table.rows.get(`GAL#${id}\u0000ENTRY`)!;
const reportRow = (api: Api, sub: string, id: string) => api.table.rows.get(`USER#${sub}\u0000REPORT#${id}`);
const reports = (api: Api, id: string) => (entryRow(api, id).reports as number | undefined) ?? 0;

/** Alice has published one entry; the others are named and can report. */
async function alicesEntry(api: Api) {
  for (const [sub, name] of [[ALICE, "Alice"], [BOB, "Bob"], [CAROL, "Carol"], [DAVE, "Dave"], [ERIN, "Erin"]] as const) await named(api, sub, name);
  return publish(api, ALICE, VEX);
}

describe("POST /gallery/{id}/report", () => {
  it.each(REPORT_REASONS)("takes the reason %s, answers 204 and stores a row of the reporter's own and a count", async (reason) => {
    const api = setup();
    const entry = await alicesEntry(api);
    const response = await report(api, BOB, entry.id, reason);
    expect(response.status).toBe(204);
    expect(response.body).toBeUndefined();
    expect(reportRow(api, BOB, entry.id)).toEqual({
      pk: `USER#${BOB}`,
      sk: `REPORT#${entry.id}`,
      entryId: entry.id,
      entryAt: entry.publishedAt,
      reason,
      reportedAt: new Date(NOW).toISOString(),
    });
    expect(reports(api, entry.id)).toBe(1);
    expect(entryRow(api, entry.id).status).toBe("visible");
  });

  it.each([
    ["no reason", {}],
    ["a reason that is not on the list", { reason: "rude" }],
    ["free text", { reason: "this is offensive because of what it says" }],
    ["a number", { reason: 1 }],
    ["a list", { reason: ["spam"] }],
    ["another case", { reason: "Spam" }],
  ])("refuses %s with 400 and stores nothing", async (_why, body) => {
    const api = setup();
    const entry = await alicesEntry(api);
    const before = api.table.dump();
    const response = await api.call("POST /gallery/{id}/report", { sub: BOB, path: { id: entry.id }, body });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("bad_request");
    expect(api.table.dump()).toEqual(before);
  });

  it("refuses a body that is not a JSON object", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    expect((await api.call("POST /gallery/{id}/report", { sub: BOB, path: { id: entry.id }, rawBody: "spam" })).status).toBe(400);
    expect((await api.call("POST /gallery/{id}/report", { sub: BOB, path: { id: entry.id } })).status).toBe(400);
  });

  it("answers 404, and stores nothing, for the caller's own entry, a hidden one, an unknown id and a malformed one", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const hidden = await publish(api, ALICE, vexTitled("Hidden"));
    const row = entryRow(api, hidden.id);
    row.status = "hidden";
    delete row.listPK;
    delete row.listSK;
    const before = api.table.dump();
    const answers = [
      await report(api, ALICE, entry.id),
      await report(api, BOB, hidden.id),
      await report(api, BOB, "D".repeat(22)),
      await report(api, BOB, "short"),
      await report(api, BOB, "../x"),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(404);
      expect(answer.body.error.code).toBe("not_found");
    }
    // One answer for all of them, so that none says whether an entry exists or is hidden.
    expect(new Set(answers.map((answer) => JSON.stringify(answer.body))).size).toBe(1);
    expect(api.table.dump()).toEqual(before);
  });

  it("checks the reason before the entry, so a bad reason says nothing about whether an entry exists", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const known = await report(api, BOB, entry.id, "nope");
    const unknown = await report(api, BOB, "D".repeat(22), "nope");
    expect(known.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it("answers 204 for a second report by the same account and changes nothing", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id, "spam");
    api.clock.now += 60_000;
    const before = api.table.dump();
    const again = await report(api, BOB, entry.id, "offensive");
    expect(again.status).toBe(204);
    expect(api.table.dump()).toEqual(before);
    expect(reports(api, entry.id)).toBe(1);
  });

  it("counts a second account, and each only once", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    await report(api, CAROL, entry.id);
    await report(api, CAROL, entry.id);
    expect(reports(api, entry.id)).toBe(2);
    expect(entryRow(api, entry.id).status).toBe("visible");
  });

  it("is never readable: not by the owner, not in a list, not in the reporter's sync feed", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    await report(api, CAROL, entry.id);
    const mine = await api.call("GET /gallery/mine", { sub: ALICE });
    expect(Object.keys(mine.body.entries[0]).sort()).toEqual(["displayName", "id", "publishedAt", "status", "text", "title"]);
    for (const body of [mine.body, (await api.call("GET /gallery")).body, (await api.call("GET /gallery/{id}", { path: { id: entry.id } })).body]) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/report/i);
      expect(text).not.toContain(BOB);
      expect(text).not.toContain(CAROL);
    }
    expect((await api.call("GET /items", { sub: BOB })).body.items).toEqual([]);
    expect((await api.call("GET /profile", { sub: BOB })).body).toEqual({ displayName: "Bob" });
  });

  it("changes nothing about the reporter's own data and keeps reporters apart", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    expect(api.table.dump().filter((row) => row.pk === `USER#${CAROL}`)).toEqual([{ pk: `USER#${CAROL}`, sk: "PROFILE", displayName: "Carol", updatedAt: NOW }]);
  });
});

describe("auto-hide", () => {
  it(`hides at ${REPORTS_TO_HIDE} distinct accounts, and not at ${REPORTS_TO_HIDE - 1}`, async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const reporters = [BOB, CAROL, DAVE, ERIN];
    for (const sub of reporters.slice(0, REPORTS_TO_HIDE - 1)) await report(api, sub, entry.id);
    expect(entryRow(api, entry.id)).toMatchObject({ status: "visible", listPK: "GALLERY", reports: REPORTS_TO_HIDE - 1 });
    expect((await api.call("GET /gallery")).body.entries).toHaveLength(1);

    expect((await report(api, reporters[REPORTS_TO_HIDE - 1] as string, entry.id)).status).toBe(204);
    const row = entryRow(api, entry.id);
    expect(row.status).toBe("hidden");
    expect(row).not.toHaveProperty("listPK");
    expect(row).not.toHaveProperty("listSK");
    expect(row.reports).toBe(REPORTS_TO_HIDE);
  });

  it("drops the entry from every public read and keeps it in the owner's list, flagged", async () => {
    const api = setup();
    for (const [sub, name] of [[ALICE, "Alice"], [BOB, "Bob"], [CAROL, "Carol"], [DAVE, "Dave"], [ERIN, "Erin"]] as const) await named(api, sub, name);
    const older = await publish(api, BOB, vexTitled("Older"));
    api.clock.now += 1000;
    const bad = await publish(api, ALICE, VEX);
    api.clock.now += 1000;
    const newer = await publish(api, BOB, vexTitled("Newer"));
    for (const sub of [CAROL, DAVE, ERIN]) await report(api, sub, bad.id);
    expect(entryRow(api, bad.id).status).toBe("hidden");

    const list = await api.call("GET /gallery");
    expect(list.body.entries.map((entry: { id: string }) => entry.id)).toEqual([newer.id, older.id]);
    expect((await api.call("GET /gallery/{id}", { path: { id: bad.id } })).status).toBe(404);

    // The page cursor goes past the hole.
    const first = await api.call("GET /gallery", { query: { limit: "1" } });
    const second = await api.call("GET /gallery", { query: { limit: "1", cursor: first.body.cursor } });
    expect([first.body.entries[0].id, second.body.entries[0].id]).toEqual([newer.id, older.id]);
    const third = await api.call("GET /gallery", { query: { limit: "1", cursor: second.body.cursor } });
    expect(third.body.entries).toEqual([]);

    const own = await api.call("GET /gallery/mine", { sub: ALICE });
    expect(own.body.entries.map((entry: { id: string; status: string }) => [entry.id, entry.status])).toEqual([[bad.id, "hidden"]]);
  });

  it("tells the owner nothing beyond the hidden flag", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const visible = (await api.call("GET /gallery/mine", { sub: ALICE })).body.entries[0];
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    const hidden = (await api.call("GET /gallery/mine", { sub: ALICE })).body.entries[0];
    expect(hidden).toEqual({ ...visible, status: "hidden" });
  });

  it("does not report an entry that is hidden: the report that comes after is not found, and counts nothing", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    expect((await report(api, ERIN, entry.id)).status).toBe(404);
    expect(reportRow(api, ERIN, entry.id)).toBeUndefined();
    expect(reports(api, entry.id)).toBe(REPORTS_TO_HIDE);
  });

  it("counts reports that arrive together once each, and hides exactly once", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const answers = await Promise.all([BOB, CAROL, DAVE].map((sub) => report(api, sub, entry.id)));
    expect(answers.map((answer) => answer.status)).toEqual([204, 204, 204]);
    expect(reports(api, entry.id)).toBe(3);
    expect(entryRow(api, entry.id).status).toBe("hidden");
    expect(api.table.dump().filter((row) => String(row.sk).startsWith("REPORT#"))).toHaveLength(3);
  });

  it("does not count a report that comes after the hide, however close", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const answers = await Promise.all([BOB, CAROL, DAVE, ERIN].map((sub) => report(api, sub, entry.id)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([204, 204, 204, 404]);
    expect(reports(api, entry.id)).toBe(3);
    expect(api.table.dump().filter((row) => String(row.sk).startsWith("REPORT#"))).toHaveLength(3);
  });

  it("counts the same account twice at once as one", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const answers = await Promise.all([report(api, BOB, entry.id), report(api, BOB, entry.id), report(api, BOB, entry.id)]);
    expect(answers.map((answer) => answer.status)).toEqual([204, 204, 204]);
    expect(reports(api, entry.id)).toBe(1);
  });

  it("reads again when the count moved under it, and counts the report once", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    let moved = false;
    api.table.beforeReport = () => {
      if (moved) return;
      moved = true;
      entryRow(api, entry.id).reports = 1;
    };
    expect((await report(api, BOB, entry.id)).status).toBe(204);
    expect(reports(api, entry.id)).toBe(2);
  });

  it("answers 409 when the count keeps moving", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    let attempts = 0;
    api.table.beforeReport = () => {
      attempts++;
      entryRow(api, entry.id).reports = attempts;
    };
    const response = await report(api, BOB, entry.id);
    expect(response.status).toBe(409);
    expect(attempts).toBe(MAX_WRITE_ATTEMPTS);
    expect(reportRow(api, BOB, entry.id)).toBeUndefined();
  });

  it("does not hide an entry that an admin restored between the read and the write", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (const sub of [BOB, CAROL]) await report(api, sub, entry.id);
    // Dave reads a count of 2; before his write lands the entry is hidden and restored (count back to 0).
    api.table.beforeReport = () => {
      api.table.beforeReport = undefined;
      const row = entryRow(api, entry.id);
      row.reports = 0;
      row.restoredAt = new Date(NOW + 1).toISOString();
    };
    api.clock.now += 5;
    expect((await report(api, DAVE, entry.id)).status).toBe(204);
    expect(entryRow(api, entry.id)).toMatchObject({ status: "visible", reports: 1 });
  });
});

describe("delete-my-data after reports", () => {
  const everything = (api: Api, sub: string) => JSON.stringify(dataRows(api.table).filter((row) => JSON.stringify(row).includes(sub)));

  it("leaves nothing of an account that reported and was reported", async () => {
    const api = setup();
    for (const [sub, name] of [[ALICE, "Alice"], [BOB, "Bob"], [CAROL, "Carol"], [DAVE, "Dave"]] as const) await named(api, sub, name);
    const alices = await publish(api, ALICE, VEX);
    const bobs = await publish(api, BOB, vexTitled("Bob's"));
    await report(api, BOB, alices.id);
    await report(api, CAROL, alices.id);
    await report(api, ALICE, bobs.id);
    await report(api, DAVE, bobs.id);
    expect(reports(api, bobs.id)).toBe(2);

    const gone = await api.call("DELETE /me", { sub: ALICE });
    expect(gone.body.done).toBe(true);
    expect(everything(api, ALICE)).toBe("[]");
    // Alice's report on Bob's entry is taken back, so Bob's entry holds only what Dave reported.
    expect(reports(api, bobs.id)).toBe(1);
    expect(entryRow(api, bobs.id).status).toBe("visible");
    expect((await api.call("DELETE /me", { sub: ALICE })).body).toEqual({ deleted: 0, done: true });

    // What Bob and Carol reported about Alice's entry goes when they delete theirs, and nothing of them is left.
    for (const sub of [BOB, CAROL, DAVE]) expect((await api.call("DELETE /me", { sub })).body.done).toBe(true);
    expect(dataRows(api.table)).toEqual([]);
  });

  it("counts the rows it deletes, reports included", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    expect((await api.call("DELETE /me", { sub: BOB })).body).toEqual({ deleted: 3, done: true });
  });

  it("does not let an account report the same entry twice by deleting its data in between", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (let i = 0; i < REPORTS_TO_HIDE; i++) {
      expect((await report(api, BOB, entry.id)).status).toBe(204);
      await api.call("DELETE /me", { sub: BOB });
      api.clock.now += AFTER_MARKER_MS;
      await named(api, BOB, "Bob");
    }
    expect(reports(api, entry.id)).toBe(0);
    expect(entryRow(api, entry.id).status).toBe("visible");
  });

  it("takes a report back from an entry that is already hidden, which stays hidden", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    await api.call("DELETE /me", { sub: DAVE });
    expect(entryRow(api, entry.id)).toMatchObject({ status: "hidden", reports: 2 });
  });

  it("deletes the report of an entry that is gone, and takes nothing off a later entry of the same text", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    await report(api, CAROL, entry.id);
    await api.call("DELETE /me", { sub: ALICE });
    // Alice comes back and publishes the same text: the same id, a new entry with no reports.
    api.clock.now += AFTER_MARKER_MS;
    await named(api, ALICE, "Alice");
    const again = await publish(api, ALICE, VEX);
    expect(again.id).toBe(entry.id);
    expect(reports(api, entry.id)).toBe(0);
    await report(api, DAVE, entry.id);
    expect(reports(api, entry.id)).toBe(1);

    // Bob's report was made on the earlier entry: deleting his data takes nothing off this one.
    await api.call("DELETE /me", { sub: BOB });
    expect(reports(api, entry.id)).toBe(1);
    expect(everything(api, BOB)).toBe("[]");
  });

  it("lets an account report the entry again that was published again", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    await api.call("DELETE /me", { sub: ALICE });
    api.clock.now += AFTER_MARKER_MS;
    await named(api, ALICE, "Alice");
    await publish(api, ALICE, VEX);
    expect((await report(api, BOB, entry.id)).status).toBe(204);
    expect(reports(api, entry.id)).toBe(1);
    expect(reportRow(api, BOB, entry.id)?.entryAt).toBe(new Date(NOW + AFTER_MARKER_MS).toISOString());
  });

  it("never touches another account's reports", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    await report(api, CAROL, entry.id);
    const carols = api.table.dump().filter((row) => row.pk === `USER#${CAROL}`);
    await api.call("DELETE /me", { sub: BOB });
    expect(api.table.dump().filter((row) => row.pk === `USER#${CAROL}`)).toEqual(carols);
    expect(reports(api, entry.id)).toBe(1);
  });
});

describe("hide and restore", () => {
  it("hides an entry, whatever its reports, out of every public read and flagged for its owner", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const other = await publish(api, BOB, vexTitled("Bob's"));
    expect(await hideEntry(api.table, entry.id)).toBe("changed");
    const row = entryRow(api, entry.id);
    expect(row.status).toBe("hidden");
    expect(row).not.toHaveProperty("listPK");
    expect(row).not.toHaveProperty("listSK");
    expect((await api.call("GET /gallery")).body.entries.map((e: { id: string }) => e.id)).toEqual([other.id]);
    expect((await api.call("GET /gallery/{id}", { path: { id: entry.id } })).status).toBe(404);
    expect((await api.call("GET /gallery/mine", { sub: ALICE })).body.entries[0]).toMatchObject({ id: entry.id, status: "hidden" });
    expect(entryRow(api, other.id).status).toBe("visible");
  });

  it("is idempotent, and says when there is no such entry", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    expect(await hideEntry(api.table, entry.id)).toBe("changed");
    const before = api.table.dump();
    expect(await hideEntry(api.table, entry.id)).toBe("unchanged");
    expect(api.table.dump()).toEqual(before);
    expect(await hideEntry(api.table, "D".repeat(22))).toBe("missing");
    expect(await hideEntry(api.table, "not an id")).toBe("missing");
    expect(api.table.dump()).toEqual(before);
  });

  it("keeps an entry hidden by an admin hidden when its owner unpublishes and publishes it again", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await hideEntry(api.table, entry.id);
    expect((await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: entry.id } })).status).toBe(204);
    expect((await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } })).body.entry.status).toBe("hidden");
    expect((await api.call("GET /gallery")).body.entries).toEqual([]);
  });

  it("restores an entry at its own place in the publish order, and clears its count", async () => {
    const api = setup();
    for (const [sub, name] of [[ALICE, "Alice"], [BOB, "Bob"], [CAROL, "Carol"], [DAVE, "Dave"], [ERIN, "Erin"]] as const) await named(api, sub, name);
    const first = await publish(api, ALICE, VEX);
    api.clock.now += 1000;
    const second = await publish(api, BOB, vexTitled("Second"));
    for (const sub of [CAROL, DAVE, ERIN]) await report(api, sub, first.id);
    expect(entryRow(api, first.id).status).toBe("hidden");

    api.clock.now += 60_000;
    expect(await restoreEntry(api.table, first.id, api.clock.now)).toBe("changed");
    expect(entryRow(api, first.id)).toMatchObject({
      status: "visible",
      listPK: "GALLERY",
      listSK: `${first.publishedAt}#${first.id}`,
      reports: 0,
      restoredAt: new Date(api.clock.now).toISOString(),
    });
    expect((await api.call("GET /gallery")).body.entries.map((e: { id: string }) => e.id)).toEqual([second.id, first.id]);
    expect((await api.call("GET /gallery/{id}", { path: { id: first.id } })).status).toBe(200);
    expect((await api.call("GET /gallery/mine", { sub: ALICE })).body.entries[0].status).toBe("visible");
  });

  it("is idempotent, and does not touch a visible entry or one that is not there", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    await report(api, BOB, entry.id);
    const before = api.table.dump();
    expect(await restoreEntry(api.table, entry.id, NOW)).toBe("unchanged");
    expect(api.table.dump()).toEqual(before);
    await hideEntry(api.table, entry.id);
    expect(await restoreEntry(api.table, entry.id, NOW)).toBe("changed");
    const restored = api.table.dump();
    expect(await restoreEntry(api.table, entry.id, NOW + 5000)).toBe("unchanged");
    expect(api.table.dump()).toEqual(restored);
    expect(await restoreEntry(api.table, "D".repeat(22), NOW)).toBe("missing");
    expect(await restoreEntry(api.table, "../x", NOW)).toBe("missing");
  });

  it("is not hidden again by one report, and the earlier reporters cannot report it again", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    api.clock.now += 1000;
    await restoreEntry(api.table, entry.id, api.clock.now);

    // The earlier reporters' rows stay: they are answered 204 and change nothing.
    for (const sub of [BOB, CAROL, DAVE]) expect((await report(api, sub, entry.id)).status).toBe(204);
    expect(reports(api, entry.id)).toBe(0);

    api.clock.now += 1000;
    expect((await report(api, ERIN, entry.id)).status).toBe(204);
    expect(entryRow(api, entry.id)).toMatchObject({ status: "visible", reports: 1 });
  });

  it("is hidden again by three other accounts", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    const others = ["66666666-6666-4666-8666-666666666666", "77777777-7777-4777-8777-777777777777", "88888888-8888-4888-8888-888888888888"];
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    api.clock.now += 1000;
    await restoreEntry(api.table, entry.id, api.clock.now);
    api.clock.now += 1000;
    for (const sub of others) {
      await named(api, sub, "Other");
      await report(api, sub, entry.id);
    }
    expect(entryRow(api, entry.id).status).toBe("hidden");
  });

  it("does not take a report made before the restore off the new count when its account deletes its data", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    api.clock.now += 1000;
    await restoreEntry(api.table, entry.id, api.clock.now);
    api.clock.now += 1000;
    await report(api, ERIN, entry.id);
    await api.call("DELETE /me", { sub: BOB });
    expect(reports(api, entry.id)).toBe(1);
    // A report made after the restore is taken off.
    await api.call("DELETE /me", { sub: ERIN });
    expect(reports(api, entry.id)).toBe(0);
    expect(JSON.stringify(dataRows(api.table).filter((row) => row.pk === `USER#${BOB}`))).toBe("[]");
  });

  it("leaves nothing of an account whose entry was hidden and restored, when the account is deleted", async () => {
    const api = setup();
    const entry = await alicesEntry(api);
    for (const sub of [BOB, CAROL, DAVE]) await report(api, sub, entry.id);
    await restoreEntry(api.table, entry.id, NOW + 1000);
    await hideEntry(api.table, entry.id);
    expect((await api.call("DELETE /me", { sub: ALICE })).body.done).toBe(true);
    for (const sub of [BOB, CAROL, DAVE, ERIN]) await api.call("DELETE /me", { sub });
    expect(dataRows(api.table)).toEqual([]);
  });
});
