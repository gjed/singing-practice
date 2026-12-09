import { describe, expect, it } from "vitest";
import { RATE_LIMITS } from "../src/limits.js";
import { ALICE, BOB, CAROL, VEX, dataRows, setup, vexTitled } from "./harness.js";

type Api = ReturnType<typeof setup>;

const { publish: PUBLISH, report: REPORT } = RATE_LIMITS;

const named = (api: Api, sub: string, displayName: string) => api.call("PUT /profile", { sub, body: { displayName } });
const post = (api: Api, sub: string, title: string) => api.call("POST /gallery", { sub, body: { text: vexTitled(title) } });
const report = (api: Api, sub: string, id: string, reason = "spam") => api.call("POST /gallery/{id}/report", { sub, path: { id }, body: { reason } });
const rateRows = (api: Api, sub: string) => api.table.dump().filter((row) => row.pk === `USER#${sub}` && String(row.sk).startsWith("RATE#"));

/** Entries of other accounts to report, one each, published without touching Bob's or Carol's own allowance. */
async function entriesToReport(api: Api, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const sub = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    await named(api, sub, `Author ${i}`);
    ids.push((await post(api, sub, `Entry ${i}`)).body.entry.id);
  }
  return ids;
}

describe("the publish limit", () => {
  it(`lets an account publish ${PUBLISH.count} an hour, and answers 429 with Retry-After after that`, async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    for (let i = 0; i < PUBLISH.count; i++) expect((await post(api, ALICE, `T${i}`)).status).toBe(201);
    const over = await post(api, ALICE, "One too many");
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe("rate_limited");
    expect(over.body.error.message).toEqual(expect.any(String));
    expect(over.headers["retry-after"]).toBe("3600");
    expect(api.table.dump().filter((row) => row.sk === "ENTRY")).toHaveLength(PUBLISH.count);
  });

  it("counts down Retry-After as the window runs", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    for (let i = 0; i < PUBLISH.count; i++) await post(api, ALICE, `T${i}`);
    api.clock.now += 59 * 60 * 1000 + 500;
    expect((await post(api, ALICE, "Soon")).headers["retry-after"]).toBe("60");
  });

  it("allows publishing again when the window has passed, and starts a new one", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    for (let i = 0; i < PUBLISH.count; i++) await post(api, ALICE, `T${i}`);
    api.clock.now += PUBLISH.windowMs - 1;
    expect((await post(api, ALICE, "Almost")).status).toBe(429);
    api.clock.now += 1;
    expect((await post(api, ALICE, "Now")).status).toBe(201);
    expect(rateRows(api, ALICE)).toEqual([expect.objectContaining({ sk: "RATE#publish", count: 1, windowStart: api.clock.now })]);
  });

  it("is kept for each account", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    await named(api, BOB, "Bob");
    for (let i = 0; i < PUBLISH.count; i++) await post(api, ALICE, `T${i}`);
    expect((await post(api, ALICE, "More")).status).toBe(429);
    expect((await post(api, BOB, "Mine")).status).toBe(201);
  });

  it("takes nothing for text already published or a refusal", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } });
    for (let i = 0; i < 5; i++) expect((await api.call("POST /gallery", { sub: ALICE, body: { text: VEX } })).status).toBe(200);
    expect((await api.call("POST /gallery", { sub: ALICE, body: { text: "{title: Bad}\n[I] 1 @\n" } })).status).toBe(422);
    expect((await api.call("POST /gallery", { sub: ALICE, body: {} })).status).toBe(400);
    expect(rateRows(api, ALICE)).toEqual([expect.objectContaining({ count: 1 })]);
  });

  it("is not passed by publishing at once", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    const answers = await Promise.all(Array.from({ length: PUBLISH.count + 10 }, (_, i) => post(api, ALICE, `T${i}`)));
    expect(answers.filter((answer) => answer.status === 201)).toHaveLength(PUBLISH.count);
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(10);
  });

  it("is not got round by unpublishing: a deleted entry's publish is spent", async () => {
    const api = setup();
    await named(api, ALICE, "Alice");
    for (let i = 0; i < PUBLISH.count; i++) {
      const response = await post(api, ALICE, `T${i}`);
      await api.call("DELETE /gallery/{id}", { sub: ALICE, path: { id: response.body.entry.id } });
    }
    expect((await post(api, ALICE, "Again")).status).toBe(429);
  });
});

describe("the report limit", () => {
  it(`lets an account report ${REPORT.count} a day, and answers 429 with Retry-After after that`, async () => {
    const api = setup();
    const ids = await entriesToReport(api, REPORT.count + 1);
    await named(api, BOB, "Bob");
    for (const id of ids.slice(0, REPORT.count)) expect((await report(api, BOB, id)).status).toBe(204);
    const over = await report(api, BOB, ids[REPORT.count] as string);
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe("rate_limited");
    expect(over.headers["retry-after"]).toBe("86400");
    expect(api.table.dump().filter((row) => row.pk === `USER#${BOB}` && String(row.sk).startsWith("REPORT#"))).toHaveLength(REPORT.count);
  });

  it("allows reporting again when the day has passed", async () => {
    const api = setup();
    const ids = await entriesToReport(api, REPORT.count + 1);
    for (const id of ids.slice(0, REPORT.count)) await report(api, BOB, id);
    api.clock.now += REPORT.windowMs;
    expect((await report(api, BOB, ids[REPORT.count] as string)).status).toBe(204);
  });

  it("is kept for each account, apart from the publish limit", async () => {
    const api = setup();
    const ids = await entriesToReport(api, REPORT.count + 1);
    for (const id of ids.slice(0, REPORT.count)) await report(api, BOB, id);
    expect((await report(api, BOB, ids[REPORT.count] as string)).status).toBe(429);
    expect((await report(api, CAROL, ids[REPORT.count] as string)).status).toBe(204);
    await named(api, BOB, "Bob");
    expect((await post(api, BOB, "Mine")).status).toBe(201);
  });

  it("takes nothing for a repeat of a report, or for an entry that cannot be reported", async () => {
    const api = setup();
    const [id] = await entriesToReport(api, 1);
    await report(api, BOB, id as string);
    for (let i = 0; i < REPORT.count + 5; i++) expect((await report(api, BOB, id as string)).status).toBe(204);
    for (let i = 0; i < REPORT.count + 5; i++) expect((await report(api, BOB, "D".repeat(22))).status).toBe(404);
    expect((await report(api, BOB, id as string, "rude")).status).toBe(400);
    expect(rateRows(api, BOB)).toEqual([expect.objectContaining({ sk: "RATE#report", count: 1 })]);
  });

  it("stores no report that was refused", async () => {
    const api = setup();
    const ids = await entriesToReport(api, REPORT.count + 1);
    for (const id of ids.slice(0, REPORT.count)) await report(api, BOB, id);
    const last = ids[REPORT.count] as string;
    await report(api, BOB, last);
    expect(api.table.rows.get(`USER#${BOB}\u0000REPORT#${last}`)).toBeUndefined();
    expect(api.table.rows.get(`GAL#${last}\u0000ENTRY`)?.reports).toBeUndefined();
  });

  it("is not passed by reporting at once", async () => {
    const api = setup();
    const ids = await entriesToReport(api, REPORT.count + 5);
    const answers = await Promise.all(ids.map((id) => report(api, BOB, id)));
    expect(answers.filter((answer) => answer.status === 204)).toHaveLength(REPORT.count);
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(5);
  });
});

describe("delete-my-data and the limits", () => {
  it("removes the counters with the rest of the account", async () => {
    const api = setup();
    const [id] = await entriesToReport(api, 1);
    await named(api, BOB, "Bob");
    await post(api, BOB, "Mine");
    await report(api, BOB, id as string);
    expect(rateRows(api, BOB)).toHaveLength(2);
    expect((await api.call("DELETE /me", { sub: BOB })).body.done).toBe(true);
    expect(rateRows(api, BOB)).toEqual([]);
    expect(dataRows(api.table).filter((row) => JSON.stringify(row).includes(BOB))).toEqual([]);
  });

  it("leaves nothing of an account that published, reported and was reported", async () => {
    const api = setup();
    const [id] = await entriesToReport(api, 1);
    for (const sub of [ALICE, BOB, CAROL]) await named(api, sub, "Someone");
    const mine = (await post(api, ALICE, "Alice's")).body.entry.id as string;
    await report(api, ALICE, id as string);
    await report(api, BOB, mine);
    await report(api, CAROL, mine);
    expect((await api.call("DELETE /me", { sub: ALICE })).body.done).toBe(true);
    expect(dataRows(api.table).filter((row) => JSON.stringify(row).includes(ALICE))).toEqual([]);
    expect(api.table.rows.get(`GAL#${id}\u0000ENTRY`)?.reports).toBe(0);
  });
});
