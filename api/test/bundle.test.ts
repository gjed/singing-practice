import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildApi } from "../build.js";
import type { ApiEvent, ApiResult } from "../src/index.js";
import { FakeTable } from "./fake-table.js";
import { ALICE, NOW, VEX, dataRows } from "./harness.js";

const scratch = path.join(path.dirname(fileURLToPath(import.meta.url)), ".tmp-scratch", "bundle");
const outfile = path.join(scratch, "index.mjs");

interface Bundle {
  createHandler(deps: { table: FakeTable; now(): number }): (event: ApiEvent) => Promise<ApiResult>;
  handler: unknown;
}

let metafile: Awaited<ReturnType<typeof buildApi>>["metafile"];
let bundle: Bundle;

beforeAll(async () => {
  mkdirSync(scratch, { recursive: true });
  ({ metafile } = await buildApi({ outfile }));
  bundle = (await import(pathToFileURL(outfile).href)) as Bundle;
}, 60_000);

describe("the Lambda bundle", () => {
  it("has no Strudel in it: not among its inputs, and not in its text", () => {
    const inputs = Object.keys(metafile.inputs);
    expect(inputs.filter((input) => /strudel|kabelsalat|webaudio/i.test(input))).toEqual([]);
    expect(readFileSync(outfile, "utf8")).not.toMatch(/strudel|kabelsalat/i);
  });

  it("takes the parser from the engine and nothing else of it", () => {
    const engine = Object.keys(metafile.inputs).filter((input) => input.includes("engine/src/"));
    expect(engine.length).toBeGreaterThan(0);
    expect(engine.filter((input) => /\/(index|strudel|strudel-web|midi|expand|contour|print)\.ts$/.test(input))).toEqual([]);
  });

  it("is one file that exports the handler the function runs", () => {
    expect(Object.keys(metafile.outputs)).toHaveLength(1);
    expect(typeof bundle.handler).toBe("function");
    expect(typeof bundle.createHandler).toBe("function");
  });

  it("runs: serves requests against a table, validating .vex with the bundled parser", async () => {
    const table = new FakeTable();
    const handle = bundle.createHandler({ table, now: () => NOW });
    const claims = { requestContext: { authorizer: { jwt: { claims: { sub: ALICE } } } } };
    const body = (value: unknown) => JSON.stringify(value);

    const bad = await handle({ routeKey: "PUT /items/{kind}/{id}", pathParameters: { kind: "myExercises", id: "x1" }, body: body({ value: { text: "{title: Bad}\n[I] 1 @\n" }, updatedAt: NOW }), ...claims });
    expect(bad.statusCode).toBe(422);
    expect(JSON.parse(bad.body).error.details[0]).toHaveProperty("line");

    const put = await handle({ routeKey: "PUT /items/{kind}/{id}", pathParameters: { kind: "myExercises", id: "x1" }, body: body({ value: { text: VEX }, updatedAt: NOW }), ...claims });
    expect(put.statusCode).toBe(200);

    await handle({ routeKey: "PUT /profile", body: body({ displayName: "Alice" }), ...claims });
    const published = await handle({ routeKey: "POST /gallery", body: body({ text: VEX }), ...claims });
    expect(published.statusCode).toBe(201);

    const list = await handle({ routeKey: "GET /gallery" });
    expect(JSON.parse(list.body).entries).toHaveLength(1);
    const changes = await handle({ routeKey: "GET /items", ...claims });
    expect(JSON.parse(changes.body).items).toHaveLength(1);
    const gone = await handle({ routeKey: "DELETE /me", ...claims });
    expect(JSON.parse(gone.body).done).toBe(true);
    expect(dataRows(table)).toEqual([]);
  });

  it("runs a report and the hide of the third: through the bundle, not only the TypeScript", async () => {
    const table = new FakeTable();
    const handle = bundle.createHandler({ table, now: () => NOW });
    const as = (sub: string) => ({ requestContext: { authorizer: { jwt: { claims: { sub } } } } });
    const body = (value: unknown) => JSON.stringify(value);
    const reporters = ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];

    await handle({ routeKey: "PUT /profile", body: body({ displayName: "Alice" }), ...as(ALICE) });
    const published = await handle({ routeKey: "POST /gallery", body: body({ text: VEX }), ...as(ALICE) });
    const id = (JSON.parse(published.body) as { entry: { id: string } }).entry.id;
    const report = (sub: string, reason: unknown = "spam") => handle({ routeKey: "POST /gallery/{id}/report", pathParameters: { id }, body: body({ reason }), ...as(sub) });

    expect((await report(ALICE)).statusCode).toBe(404);
    expect((await report(reporters[0] as string, "rude")).statusCode).toBe(400);
    for (const sub of reporters.slice(0, 2)) expect((await report(sub)).statusCode).toBe(204);
    expect((await report(reporters[1] as string)).statusCode).toBe(204);
    expect(JSON.parse((await handle({ routeKey: "GET /gallery" })).body).entries).toHaveLength(1);

    expect((await report(reporters[2] as string)).statusCode).toBe(204);
    expect(JSON.parse((await handle({ routeKey: "GET /gallery" })).body).entries).toEqual([]);
    expect((await handle({ routeKey: "GET /gallery/{id}", pathParameters: { id } })).statusCode).toBe(404);
    expect(JSON.parse((await handle({ routeKey: "GET /gallery/mine", ...as(ALICE) })).body).entries[0].status).toBe("hidden");
    expect((await handle({ routeKey: "DELETE /gallery/{id}", pathParameters: { id }, ...as(ALICE) })).statusCode).toBe(204);
    expect(JSON.parse((await handle({ routeKey: "GET /gallery/mine", ...as(ALICE) })).body).entries).toHaveLength(1);

    for (const sub of [ALICE, ...reporters]) await handle({ routeKey: "DELETE /me", ...as(sub) });
    expect(dataRows(table)).toEqual([]);
  });
});
