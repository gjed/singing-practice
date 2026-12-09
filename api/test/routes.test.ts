import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { markDeleted } from "../src/account.js";
import { DELETED_RULES, ROUTE_KEYS } from "../src/router.js";
import { ALICE, NOW, setup } from "./harness.js";

// The gateway's routes, as infra/apigateway.tf lists them: `"GET /items" = { public = false, heavy = false }`.
const gateway = readFileSync(new URL("../../infra/apigateway.tf", import.meta.url), "utf8");
const routes = [...gateway.matchAll(/^\s+"((?:GET|PUT|POST|DELETE) [^"]+)"\s+=\s+\{ public = (true|false),/gm)].map((match) => ({
  key: match[1] as string,
  isPublic: match[2] === "true",
}));

describe("the routes of the handler and of the gateway", () => {
  it("are the same list", () => {
    expect(routes.length).toBeGreaterThan(0);
    expect(routes.map((route) => route.key).sort()).toEqual([...ROUTE_KEYS].sort());
  });

  it("have no token on the two public gallery reads and on nothing else", async () => {
    expect(routes.filter((route) => route.isPublic).map((route) => route.key).sort()).toEqual(["GET /gallery", "GET /gallery/{id}"]);
    const api = setup();
    for (const route of routes) {
      const response = await api.call(route.key, { path: { kind: "range", id: "A".repeat(22) }, body: {} });
      // A route the gateway leaves open answers for anyone; one it guards would answer 401 here if the gateway ever let it through.
      expect(response.status === 401, route.key).toBe(!route.isPublic);
    }
  });
});

// What each route does for an account that was deleted (account.ts, markDeleted): the writes are refused, the reads and the
// removals are answered. A new route is added here too, or the first test fails: that is the decision it has to make.
const WHEN_DELETED: Record<string, "refuse" | "allow"> = {
  "GET /items": "allow",
  "PUT /items/{kind}/{id}": "refuse",
  "DELETE /items/{kind}/{id}": "refuse",
  "POST /items/batch": "refuse",
  "GET /profile": "allow",
  "PUT /profile": "refuse",
  "POST /gallery": "refuse",
  "GET /gallery/mine": "allow",
  "POST /gallery/{id}/report": "refuse",
  "DELETE /gallery/{id}": "allow",
  "DELETE /me": "allow",
  "GET /gallery": "allow",
  "GET /gallery/{id}": "allow",
};

describe("the routes and a deleted account", () => {
  it("have a rule for every route, and no rule for a route that is not there", () => {
    expect(DELETED_RULES).toEqual(WHEN_DELETED);
    expect(Object.keys(WHEN_DELETED).sort()).toEqual(routes.map((route) => route.key).sort());
  });

  it("refuse with 403 account_deleted the routes that write, whatever the request says, and answer the others", async () => {
    const api = setup();
    await markDeleted(api.table, ALICE, NOW);
    for (const [key, rule] of Object.entries(WHEN_DELETED)) {
      const response = await api.call(key, { sub: ALICE, path: { kind: "range", id: "A".repeat(22) }, body: {} });
      if (rule === "refuse") {
        expect(response.status, key).toBe(403);
        expect(response.body.error.code, key).toBe("account_deleted");
      } else {
        expect(response.body?.error?.code, key).not.toBe("account_deleted");
      }
    }
  });

  it("answer every route as before when the account has no marker", async () => {
    const api = setup();
    for (const [key, rule] of Object.entries(WHEN_DELETED)) {
      const response = await api.call(key, { sub: ALICE, path: { kind: "range", id: "A".repeat(22) }, body: {} });
      expect(response.body?.error?.code, `${key} (${rule})`).not.toBe("account_deleted");
    }
  });
});
