import { DELETED_MARKER_MS } from "../src/limits.js";
import { createHandler } from "../src/router.js";
import { DELETED_SK } from "../src/table.js";
import type { Item } from "../src/table.js";
import type { ApiEvent } from "../src/http.js";
import { FakeTable } from "./fake-table.js";

export const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

export const ALICE = "11111111-1111-4111-8111-111111111111";
export const BOB = "22222222-2222-4222-8222-222222222222";
export const CAROL = "33333333-3333-4333-8333-333333333333";
export const DAVE = "44444444-4444-4444-8444-444444444444";
export const ERIN = "55555555-5555-4555-8555-555555555555";

/** Long enough after a `DELETE /me` for the deleted-account marker to have expired: an account that writes again after it, as a test of data does. */
export const AFTER_MARKER_MS = DELETED_MARKER_MS + 1000;

/** What is in the table, without the deleted-account markers `DELETE /me` leaves: the rows that hold someone's data. */
export const dataRows = (table: FakeTable): Item[] => table.dump().filter((row) => row.sk !== DELETED_SK);

export const VEX = "{title: Scale up}\n{defaults: start=C3 end=G4 tempo=100 step=+1 direction=up}\n[I] 1 2 3 4 5\n";
export const vexTitled = (title: string): string => VEX.replace("Scale up", title);

export interface Call {
  /** The `sub` of the token the authorizer passed. Leave out for a call with no token. */
  sub?: string;
  path?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  /** Raw body text, for a body that is not JSON. */
  rawBody?: string;
}

export interface Response {
  status: number;
  headers: Record<string, string>;
  // The tests read fields freely.
  body: any;
}

export function setup(table: FakeTable = new FakeTable()) {
  const clock = { now: NOW };
  const handle = createHandler({ table, now: () => clock.now });
  async function call(routeKey: string, options: Call = {}): Promise<Response> {
    const event: ApiEvent = {
      routeKey,
      pathParameters: options.path ?? null,
      queryStringParameters: options.query ?? null,
      body: options.rawBody ?? (options.body === undefined ? null : JSON.stringify(options.body)),
      isBase64Encoded: false,
      requestContext: options.sub ? { authorizer: { jwt: { claims: { sub: options.sub } } } } : {},
    };
    const result = await handle(event);
    return { status: result.statusCode, headers: result.headers, body: result.body === "" ? undefined : JSON.parse(result.body) };
  }
  return { table, clock, call };
}

export const putItem = (api: ReturnType<typeof setup>, sub: string, kind: string, id: string, value: unknown, updatedAt: number) =>
  api.call("PUT /items/{kind}/{id}", { sub, path: { kind, id }, body: { value, updatedAt } });
