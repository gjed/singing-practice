import { describe, expect, it } from "vitest";
import { registerWorker, removeWorker } from "../assets/js/sw-register";

describe("registerWorker", () => {
  it("registers the worker with the scope of the site", async () => {
    const calls: unknown[][] = [];
    const host = {
      serviceWorker: {
        register: async (...args: unknown[]) => void calls.push(args),
        getRegistrations: async () => [],
      },
    };
    expect(await registerWorker(host, "/singing-practice/sw.js", "https://example.test/singing-practice/")).toBe(true);
    expect(calls).toEqual([["/singing-practice/sw.js", { scope: "https://example.test/singing-practice/" }]]);
  });

  it("does nothing in a browser without service workers", async () => {
    expect(await registerWorker({}, "/sw.js", "/")).toBe(false);
  });

  it("does not throw when the browser refuses", async () => {
    const host = {
      serviceWorker: {
        register: async () => {
          throw new Error("SecurityError");
        },
        getRegistrations: async () => [],
      },
    };
    expect(await registerWorker(host, "/sw.js", "/")).toBe(false);
  });
});

describe("removeWorker", () => {
  const scope = "http://localhost:1313/singing-practice/";

  it("unregisters the worker of this scope and deletes the site's caches, and leaves the rest", async () => {
    const unregistered: string[] = [];
    const registration = (registered: string) => ({
      scope: registered,
      unregister: async () => (unregistered.push(registered), true),
    });
    const host = {
      serviceWorker: {
        register: async () => undefined,
        getRegistrations: async () => [registration(scope), registration("http://localhost:1313/other/")],
      },
    };
    const names = new Set(["singing-practice:v1", "singing-practice:dev-5", "other-app"]);
    const caches = { keys: async () => [...names], delete: async (name: string) => names.delete(name) };
    await removeWorker(host, caches, scope);
    expect(unregistered).toEqual([scope]);
    expect([...names]).toEqual(["other-app"]);
  });

  it("does not throw when there is nothing to remove or the browser refuses", async () => {
    await expect(removeWorker({}, undefined, scope)).resolves.toBeUndefined();
    const host = {
      serviceWorker: {
        register: async () => undefined,
        getRegistrations: async () => {
          throw new Error("refused");
        },
      },
    };
    await expect(removeWorker(host, undefined, scope)).resolves.toBeUndefined();
  });
});
