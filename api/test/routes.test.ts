import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROUTE_KEYS } from "../src/router.js";
import { setup } from "./harness.js";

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
