import { describe, expect, it } from "vitest";
import {
  CACHE_PREFIX,
  type CacheSlot,
  type CacheStore,
  type Env,
  NETWORK_WAIT_MS,
  type WorkerConfig,
  activate,
  asset,
  cacheName,
  decide,
  homeOf,
  manifestAssets,
  navigation,
  pageAssets,
  pageKey,
  precache,
  respond,
  storable,
  styleAssets,
  webManifestAssets,
} from "../assets/js/offline";

const ORIGIN = "https://example.test";
const SCOPE = "/singing-practice/";

const config: WorkerConfig = {
  version: "v2",
  scope: SCOPE,
  worker: `${SCOPE}sw.js`,
  homes: [SCOPE, `${SCOPE}en/`],
  pages: [SCOPE, `${SCOPE}en/`, `${SCOPE}library/`, `${SCOPE}range/major-arpeggio/`],
  manifest: `${SCOPE}samples/strudel.json`,
};

const at = (path: string) => `${ORIGIN}${path}`;

function fakeCaches(initial: Record<string, Record<string, string>> = {}) {
  const stores = new Map<string, Map<string, Response>>();
  for (const [name, entries] of Object.entries(initial)) {
    stores.set(name, new Map(Object.entries(entries).map(([key, body]) => [key, new Response(body)])));
  }
  const store: CacheStore = {
    async open(name) {
      let entries = stores.get(name);
      if (!entries) stores.set(name, (entries = new Map()));
      const slot: CacheSlot = {
        async match(url) {
          return entries.get(url)?.clone();
        },
        async put(url, response) {
          entries.set(url, response);
        },
      };
      return slot;
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name) {
      return stores.delete(name);
    },
  };
  const bodyOf = (name: string, key: string) => stores.get(name)?.get(key)?.clone().text();
  const keysOf = (name: string) => [...(stores.get(name)?.keys() ?? [])];
  return { store, bodyOf, keysOf, names: () => [...stores.keys()] };
}

/** A site where every address in `files` answers with its body, a page with a body per address, and anything else 404. */
function fakeNetwork(files: Record<string, string>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = async (input: string | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, init });
    const body = files[url];
    return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
  };
  return { fetcher, calls };
}

function env(overrides: Partial<Env> & Pick<Env, "caches" | "fetch">): { env: Env; kept: Promise<unknown>[] } {
  const kept: Promise<unknown>[] = [];
  return {
    kept,
    env: {
      config,
      origin: ORIGIN,
      wait: () => new Promise(() => undefined),
      keepAlive: (work) => void kept.push(work),
      ...overrides,
    },
  };
}

const page = (assets: string) => `<!DOCTYPE html><html><head>${assets}</head><body></body></html>`;

const request = (path: string, init: { method?: string; mode?: string; headers?: Record<string, string>; cache?: string } = {}) =>
  ({
    method: init.method ?? "GET",
    url: at(path),
    mode: init.mode ?? "navigate",
    cache: init.cache ?? "default",
    headers: new Headers(init.headers),
  }) as Request;

describe("cacheName", () => {
  it("carries the release version under the site's prefix", () => {
    expect(cacheName("v1.2.0")).toBe(`${CACHE_PREFIX}v1.2.0`);
    expect(cacheName("v1.2.0")).not.toBe(cacheName("v1.3.0"));
  });
});

describe("decide", () => {
  const e = { config, origin: ORIGIN };

  it("sends a navigation under the scope network first and the files a page loads cache first", () => {
    expect(decide(request(`${SCOPE}library/`), e)).toBe("navigation");
    expect(decide(request(`${SCOPE}js/player.abc.js`, { mode: "cors" }), e)).toBe("asset");
    expect(decide(request(`${SCOPE}samples/piano/C4.mp3`, { mode: "cors" }), e)).toBe("asset");
  });

  it("leaves everything else to the browser", () => {
    expect(decide(request(`${SCOPE}library/`, { method: "POST" }), e)).toBe("pass");
    expect(decide(request("/other-site/", {}), e)).toBe("pass");
    expect(decide(request("/singing-practice-copy/", {}), e)).toBe("pass");
    expect(decide({ ...request(`${SCOPE}library/`), url: "https://elsewhere.test/singing-practice/library/" }, e)).toBe("pass");
    expect(decide(request(`${SCOPE}sw.js`, { mode: "same-origin" }), e)).toBe("pass");
    expect(decide(request(`${SCOPE}samples/piano/C4.mp3`, { mode: "cors", headers: { range: "bytes=0-1" } }), e)).toBe("pass");
    expect(decide(request(`${SCOPE}a.js`, { mode: "no-cors", cache: "only-if-cached" }), e)).toBe("pass");
  });

  it("leaves the vocal-removal model to the browser, which keeps it in a cache of its own", () => {
    expect(decide(request(`${SCOPE}models/vocal-removal/UVR-MDX-NET-Inst_HQ_3.onnx?v=317554b0`, { mode: "cors" }), e)).toBe("pass");
    expect(decide(request(`${SCOPE}vendor/onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm`, { mode: "cors" }), e)).toBe("asset");
  });
});

describe("a sign-in", () => {
  const e = { config, origin: ORIGIN };
  const POOL = "https://pool.auth.eu-central-1.amazoncognito.com";

  it("is never handled by the worker: the way back with a code, a state or an error, and the user pool's own requests", () => {
    for (const path of [
      `${SCOPE}auth/callback/?code=abc&state=xyz`,
      `${SCOPE}en/auth/callback/?code=abc&state=xyz`,
      `${SCOPE}auth/callback/?state=xyz`,
      `${SCOPE}auth/callback/?error=access_denied&error_description=x`,
      `${SCOPE}library/?tab=plans&code=1`,
    ]) {
      expect(decide(request(path), e), path).toBe("pass");
      expect(respond(request(path), env({ caches: fakeCaches().store, fetch: fakeNetwork({}).fetcher }).env), path).toBeUndefined();
    }
    for (const { url, method } of [
      { url: `${POOL}/oauth2/token`, method: "POST" },
      { url: `${POOL}/oauth2/revoke`, method: "POST" },
      { url: `${POOL}/logout?client_id=c&logout_uri=x`, method: "GET" },
      { url: `${POOL}/oauth2/authorize?response_type=code&state=s`, method: "GET" },
    ]) {
      expect(decide({ ...request(SCOPE, { method }), url }, e), url).toBe("pass");
    }
  });

  it("saves nothing and answers nothing from a saved page when the callback is visited, and still handles the page without the query", async () => {
    const caches = fakeCaches({ [cacheName(config.version)]: { [at(`${SCOPE}auth/callback/`)]: "saved callback" } });
    const network = fakeNetwork({});
    const { env: e2, kept } = env({ caches: caches.store, fetch: network.fetcher });
    expect(respond(request(`${SCOPE}auth/callback/?code=abc&state=xyz`), e2)).toBeUndefined();
    await Promise.all(kept);
    expect(network.calls).toEqual([]);
    expect(caches.keysOf(cacheName(config.version))).toEqual([at(`${SCOPE}auth/callback/`)]);
    expect(await caches.bodyOf(cacheName(config.version), at(`${SCOPE}auth/callback/`))).toBe("saved callback");
    expect(decide(request(`${SCOPE}auth/callback/`), e)).toBe("navigation");
  });
});

describe("pageKey", () => {
  it("drops the query and the hash, and gives a page its trailing slash", () => {
    expect(pageKey(new URL(at(`${SCOPE}routines/mine/?mine=3#x`)))).toBe(at(`${SCOPE}routines/mine/`));
    expect(pageKey(new URL(at(`${SCOPE}library`)))).toBe(at(`${SCOPE}library/`));
    expect(pageKey(new URL(at(`${SCOPE}js/app.js?v=1`)))).toBe(at(`${SCOPE}js/app.js`));
  });
});

describe("homeOf", () => {
  it("is the home page of the language of the address", () => {
    expect(homeOf(new URL(at(`${SCOPE}en/library/`)), config.homes)).toBe(`${SCOPE}en/`);
    expect(homeOf(new URL(at(`${SCOPE}library/`)), config.homes)).toBe(SCOPE);
    expect(homeOf(new URL(at("/elsewhere/")), config.homes)).toBeUndefined();
  });
});

describe("storable", () => {
  it("keeps only a plain success", () => {
    expect(storable(new Response("ok"))).toBe(true);
    expect(storable(new Response("no", { status: 404 }))).toBe(false);
    expect(storable(new Response("no", { status: 500 }))).toBe(false);
    const redirected = new Response("ok");
    Object.defineProperty(redirected, "redirected", { value: true });
    expect(storable(redirected)).toBe(false);
    const opaque = new Response("ok");
    Object.defineProperty(opaque, "type", { value: "opaque" });
    expect(storable(opaque)).toBe(false);
  });
});

describe("what a page names", () => {
  const base = at(`${SCOPE}en/range/major-arpeggio/`);

  it("finds the scripts, stylesheets, images and runtime of a page and leaves other origins out", () => {
    const html = page(
      [
        `<link rel="icon" href="data:,">`,
        `<link rel="stylesheet" href="${SCOPE}css/main.abc.css" integrity="sha256-x">`,
        `<link rel="alternate" hreflang="it" href="${at(SCOPE)}">`,
        `<link rel="stylesheet" href="https://fonts.example/x.css">`,
        `<script src="${SCOPE}js/theme.abc.js" integrity="sha256-x" defer></script>`,
        `<script src="https://cdn.example/x.js"></script>`,
        `<script>var x = 1;</script>`,
        `<a href="${SCOPE}library/"><img class="mark" src="${SCOPE}brand/mark.svg" alt="" width="28"></a>`,
        `<img src="https://elsewhere.test/x.png">`,
        `<article data-runtime="${SCOPE}js/runtime.abc.js" data-samples="${SCOPE}samples/strudel.json"></article>`,
      ].join("\n"),
    );
    expect(pageAssets(html, base).sort()).toEqual(
      [at(`${SCOPE}css/main.abc.css`), at(`${SCOPE}js/theme.abc.js`), at(`${SCOPE}js/runtime.abc.js`), at(`${SCOPE}brand/mark.svg`)].sort(),
    );
  });

  it("finds the icons, the Apple touch icon and the manifest a page links", () => {
    const html = page(
      [
        `<link rel="icon" href="${SCOPE}brand/favicon.svg" type="image/svg+xml">`,
        `<link rel="icon" href="${SCOPE}brand/favicon-32.png" sizes="32x32">`,
        `<link rel="apple-touch-icon" href="${SCOPE}brand/apple-touch-icon-180.png">`,
        `<link rel="manifest" href="${SCOPE}manifest.webmanifest">`,
      ].join("\n"),
    );
    expect(pageAssets(html, base).sort()).toEqual(
      [
        at(`${SCOPE}brand/favicon.svg`),
        at(`${SCOPE}brand/favicon-32.png`),
        at(`${SCOPE}brand/apple-touch-icon-180.png`),
        at(`${SCOPE}manifest.webmanifest`),
      ].sort(),
    );
  });

  it("resolves a relative reference against the page", () => {
    expect(pageAssets(`<script src="../app.js"></script>`, base)).toEqual([at(`${SCOPE}en/range/app.js`)]);
  });

  it("finds the font of a stylesheet, quoted or not", () => {
    const css = at(`${SCOPE}css/main.abc.css`);
    expect(styleAssets(`@font-face{src:url("../fonts/a.woff2") format("woff2")}x{background:url(data:image/png;base64,AAAA)}`, css)).toEqual([
      at(`${SCOPE}fonts/a.woff2`),
    ]);
    expect(styleAssets(`@font-face{src:url(../fonts/a.woff2)}`, css)).toEqual([at(`${SCOPE}fonts/a.woff2`)]);
  });

  it("finds the samples of a manifest, relative to it", () => {
    const manifest = at(config.manifest);
    expect(manifestAssets({ piano: { a1: "piano/A1.mp3", c4: "piano/C4.mp3" } }, manifest)).toEqual([
      at(`${SCOPE}samples/piano/A1.mp3`),
      at(`${SCOPE}samples/piano/C4.mp3`),
    ]);
  });
});

describe("webManifestAssets", () => {
  const manifest = at(`${SCOPE}manifest.webmanifest`);

  it("finds the icons of a web app manifest, relative to it, and leaves other origins out", () => {
    expect(
      webManifestAssets(
        { icons: [{ src: `${SCOPE}brand/icon-192.png` }, { src: "brand/icon-512.png" }, { src: "https://elsewhere.test/x.png" }, { sizes: "1x1" }] },
        manifest,
      ),
    ).toEqual([at(`${SCOPE}brand/icon-192.png`), at(`${SCOPE}brand/icon-512.png`)]);
  });

  it("finds nothing in a manifest with no icons, or in one that is not an object", () => {
    expect(webManifestAssets({ name: "x" }, manifest)).toEqual([]);
    expect(webManifestAssets({ icons: "x" }, manifest)).toEqual([]);
    expect(webManifestAssets(null, manifest)).toEqual([]);
  });
});

describe("precache", () => {
  const files = {
    [at(SCOPE)]: page(
      `<script src="${SCOPE}js/nav.1.js"></script><link rel="stylesheet" href="${SCOPE}css/main.1.css"><link rel="apple-touch-icon" href="${SCOPE}brand/touch.png"><link rel="manifest" href="${SCOPE}manifest.webmanifest">`,
    ),
    [at(`${SCOPE}en/`)]: page(`<script src="${SCOPE}js/nav.1.js"></script>`),
    [at(`${SCOPE}library/`)]: page(`<script src="${SCOPE}js/library.1.js"></script>`),
    [at(`${SCOPE}range/major-arpeggio/`)]: page(`<article data-runtime="${SCOPE}js/runtime.1.js"></article>`),
    [at(`${SCOPE}js/nav.1.js`)]: "nav",
    [at(`${SCOPE}js/library.1.js`)]: "library",
    [at(`${SCOPE}js/runtime.1.js`)]: "runtime",
    [at(`${SCOPE}css/main.1.css`)]: `@font-face{src:url("../fonts/f.woff2")}`,
    [at(`${SCOPE}fonts/f.woff2`)]: "font",
    [at(config.manifest)]: JSON.stringify({ piano: { c4: "piano/C4.mp3", a4: "piano/A4.mp3" } }),
    [at(`${SCOPE}samples/piano/C4.mp3`)]: "c4",
    [at(`${SCOPE}samples/piano/A4.mp3`)]: "a4",
    [at(`${SCOPE}brand/touch.png`)]: "touch",
    [at(`${SCOPE}manifest.webmanifest`)]: JSON.stringify({ icons: [{ src: `${SCOPE}brand/icon-192.png` }] }),
    [at(`${SCOPE}brand/icon-192.png`)]: "icon",
  };

  it("saves every page and everything the pages, the stylesheet and the manifests name, in this release's cache", async () => {
    const caches = fakeCaches();
    const network = fakeNetwork(files);
    await precache(env({ caches: caches.store, fetch: network.fetcher }).env);
    expect(caches.names()).toEqual(["singing-practice:v2"]);
    expect(caches.keysOf("singing-practice:v2").sort()).toEqual(Object.keys(files).sort());
    expect(await caches.bodyOf("singing-practice:v2", at(`${SCOPE}samples/piano/C4.mp3`))).toBe("c4");
  });

  it("fetches each file once, past the browser's HTTP cache", async () => {
    const network = fakeNetwork(files);
    await precache(env({ caches: fakeCaches().store, fetch: network.fetcher }).env);
    const urls = network.calls.map((call) => call.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(network.calls.every((call) => call.init?.cache === "reload")).toBe(true);
  });

  it("fails, and so installs nothing, when one file is missing", async () => {
    const { [at(`${SCOPE}samples/piano/A4.mp3`)]: _gone, ...without } = files;
    const network = fakeNetwork(without);
    await expect(precache(env({ caches: fakeCaches().store, fetch: network.fetcher }).env)).rejects.toThrow(/A4\.mp3: 404/);
  });

  it("fails on a server error rather than saving it", async () => {
    const fetcher = async () => new Response("down", { status: 503 });
    await expect(precache(env({ caches: fakeCaches().store, fetch: fetcher }).env)).rejects.toThrow(/503/);
  });
});

describe("activate", () => {
  it("deletes the caches of the other releases of the site and nobody else's", async () => {
    const caches = fakeCaches({ "singing-practice:v1": {}, "singing-practice:v2": {}, "singing-practice:v0": {}, "other-app": {} });
    await activate(env({ caches: caches.store, fetch: fakeNetwork({}).fetcher }).env);
    expect(caches.names().sort()).toEqual(["other-app", "singing-practice:v2"]);
  });

  it("leaves the vocal-removal model's cache alone", async () => {
    const caches = fakeCaches({ "singing-practice:v1": {}, "singing-practice:v2": {}, "web-demix2-models": {} });
    await activate(env({ caches: caches.store, fetch: fakeNetwork({}).fetcher }).env);
    expect(caches.names().sort()).toEqual(["singing-practice:v2", "web-demix2-models"]);
  });
});

describe("navigation", () => {
  const library = at(`${SCOPE}library/`);

  it("serves the network and renews the saved copy when online", async () => {
    const caches = fakeCaches({ "singing-practice:v2": { [library]: "old" } });
    const network = fakeNetwork({ [library]: "new" });
    const e = env({ caches: caches.store, fetch: network.fetcher });
    const response = await navigation(request(`${SCOPE}library/`), e.env);
    expect(await response.text()).toBe("new");
    await Promise.all(e.kept);
    expect(await caches.bodyOf("singing-practice:v2", library)).toBe("new");
    expect(network.calls[0]?.init?.cache).toBe("no-cache");
  });

  it("still serves the network page when the copy cannot be saved", async () => {
    const caches = fakeCaches();
    const full: CacheStore = {
      ...caches.store,
      open: async (name) => ({
        ...(await caches.store.open(name)),
        put: async () => {
          throw new DOMException("full", "QuotaExceededError");
        },
      }),
    };
    const e = env({ caches: full, fetch: fakeNetwork({ [library]: "new" }).fetcher });
    expect(await (await navigation(request(`${SCOPE}library/`), e.env)).text()).toBe("new");
    await Promise.all(e.kept);
  });

  it("saves the page under one key whatever the query", async () => {
    const caches = fakeCaches();
    const mine = at(`${SCOPE}routines/mine/`);
    const network = fakeNetwork({ [at(`${SCOPE}routines/mine/?mine=3`)]: "mine" });
    const e = env({ caches: caches.store, fetch: network.fetcher });
    await navigation(request(`${SCOPE}routines/mine/?mine=3`), e.env);
    await Promise.all(e.kept);
    expect(caches.keysOf("singing-practice:v2")).toEqual([mine]);
  });

  it("serves the saved copy when the network fails", async () => {
    const caches = fakeCaches({ "singing-practice:v2": { [library]: "saved" } });
    const fetcher = async () => {
      throw new TypeError("offline");
    };
    const response = await navigation(request(`${SCOPE}library`), env({ caches: caches.store, fetch: fetcher }).env);
    expect(await response.text()).toBe("saved");
  });

  it("serves the saved copy when the network answers with a server error, and does not save the error", async () => {
    const caches = fakeCaches({ "singing-practice:v2": { [library]: "saved" } });
    const fetcher = async () => new Response("down", { status: 502 });
    const e = env({ caches: caches.store, fetch: fetcher });
    expect(await (await navigation(request(`${SCOPE}library/`), e.env)).text()).toBe("saved");
    await Promise.all(e.kept);
    expect(await caches.bodyOf("singing-practice:v2", library)).toBe("saved");
  });

  it("serves the saved copy when the network is slower than the wait, and still renews it later", async () => {
    const caches = fakeCaches({ "singing-practice:v2": { [library]: "saved" } });
    let arrive: (response: Response) => void = () => undefined;
    const fetcher = () => new Promise<Response>((resolve) => (arrive = resolve));
    const waited: number[] = [];
    const e = env({
      caches: caches.store,
      fetch: fetcher,
      wait: async (ms) => void waited.push(ms),
    });
    expect(await (await navigation(request(`${SCOPE}library/`), e.env)).text()).toBe("saved");
    expect(waited).toEqual([NETWORK_WAIT_MS]);
    arrive(new Response("late"));
    await Promise.all(e.kept);
    expect(await caches.bodyOf("singing-practice:v2", library)).toBe("late");
  });

  it("waits as long as it takes for the network when there is no saved copy", async () => {
    const caches = fakeCaches();
    const fetcher = async () => new Response("first visit");
    const e = env({ caches: caches.store, fetch: fetcher, wait: async () => undefined });
    expect(await (await navigation(request(`${SCOPE}library/`), e.env)).text()).toBe("first visit");
  });

  it("answers a page that is neither saved nor reachable with the home page of its language", async () => {
    const caches = fakeCaches({ "singing-practice:v2": { [at(SCOPE)]: "it home", [at(`${SCOPE}en/`)]: "en home" } });
    const fetcher = async () => {
      throw new TypeError("offline");
    };
    const e = env({ caches: caches.store, fetch: fetcher });
    expect(await (await navigation(request(`${SCOPE}en/never-seen/`), e.env)).text()).toBe("en home");
    expect(await (await navigation(request(`${SCOPE}never-seen/`), e.env)).text()).toBe("it home");
  });

  it("is a plain 503 when there is nothing saved at all", async () => {
    const fetcher = async () => {
      throw new TypeError("offline");
    };
    const response = await navigation(request(`${SCOPE}library/`), env({ caches: fakeCaches().store, fetch: fetcher }).env);
    expect(response.status).toBe(503);
  });

  it("passes a 404 from the network on and does not save it", async () => {
    const caches = fakeCaches();
    const e = env({ caches: caches.store, fetch: fakeNetwork({}).fetcher });
    const response = await navigation(request(`${SCOPE}nothing/`), e.env);
    expect(response.status).toBe(404);
    await Promise.all(e.kept);
    expect(caches.keysOf("singing-practice:v2")).toEqual([]);
  });

  it("does not save a response that came through a redirect", async () => {
    const caches = fakeCaches();
    const fetcher = async () => {
      const response = new Response("elsewhere");
      Object.defineProperty(response, "redirected", { value: true });
      return response;
    };
    const e = env({ caches: caches.store, fetch: fetcher });
    await navigation(request(`${SCOPE}library/`), e.env);
    await Promise.all(e.kept);
    expect(caches.keysOf("singing-practice:v2")).toEqual([]);
  });
});

describe("asset", () => {
  const script = at(`${SCOPE}js/player.abc.js`);

  it("serves the saved copy without asking the network", async () => {
    const caches = fakeCaches({ "singing-practice:v2": { [script]: "saved" } });
    const network = fakeNetwork({ [script]: "other" });
    const response = await asset(request(`${SCOPE}js/player.abc.js`, { mode: "cors" }), env({ caches: caches.store, fetch: network.fetcher }).env);
    expect(await response.text()).toBe("saved");
    expect(network.calls).toEqual([]);
  });

  it("fetches what is not saved, and saves it for next time", async () => {
    const caches = fakeCaches();
    const e = env({ caches: caches.store, fetch: fakeNetwork({ [script]: "fresh" }).fetcher });
    expect(await (await asset(request(`${SCOPE}js/player.abc.js`, { mode: "cors" }), e.env)).text()).toBe("fresh");
    await Promise.all(e.kept);
    expect(await caches.bodyOf("singing-practice:v2", script)).toBe("fresh");
  });

  it("does not save an error", async () => {
    const caches = fakeCaches();
    const e = env({ caches: caches.store, fetch: fakeNetwork({}).fetcher });
    expect((await asset(request(`${SCOPE}js/gone.js`, { mode: "cors" }), e.env)).status).toBe(404);
    await Promise.all(e.kept);
    expect(caches.keysOf("singing-practice:v2")).toEqual([]);
  });

  it("fails like the network does when it is off and nothing is saved", async () => {
    const fetcher = async () => {
      throw new TypeError("offline");
    };
    await expect(asset(request(`${SCOPE}js/x.js`, { mode: "cors" }), env({ caches: fakeCaches().store, fetch: fetcher }).env)).rejects.toThrow("offline");
  });
});

describe("respond", () => {
  it("answers what it handles and returns nothing for the rest", () => {
    const e = env({ caches: fakeCaches().store, fetch: fakeNetwork({}).fetcher }).env;
    expect(respond(request("/elsewhere/"), e)).toBeUndefined();
    expect(respond(request(`${SCOPE}library/`, { method: "POST" }), e)).toBeUndefined();
    expect(respond(request(`${SCOPE}library/`), e)).toBeInstanceOf(Promise);
  });
});
