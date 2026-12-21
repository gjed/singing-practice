/*
 * What the service worker does, apart from the worker itself (sw.ts wires these to its events): which cache a build
 * owns, what is fetched at install, what is deleted on activate, and what a request gets. No DOM and no worker globals,
 * so the tests run it with a fake `caches` and `fetch`. The strategy is in docs/shell.md#offline.
 */

/** Every cache of the site starts with this, so activate deletes the old releases' and nobody else's on the same origin. */
export const CACHE_PREFIX = "singing-practice:";

/** How long a visit with a saved copy waits for the network before it shows the copy. */
export const NETWORK_WAIT_MS = 4000;

const CONCURRENT_FETCHES = 8;

const SIGN_IN_PARAMS = ["code", "state", "error"];

export const cacheName = (version: string) => `${CACHE_PREFIX}${version}`;

/** Written into the worker by the Hugo build (layouts/home.sw.js). Paths include the base path of the deployment. */
export interface WorkerConfig {
  version: string;
  /** The site root, with its trailing slash: `/` or `/singing-practice/`. The worker handles nothing outside it. */
  scope: string;
  /** The worker's own path; it is never served from the cache, so the browser always checks it for a new version. */
  worker: string;
  /** The home page of each language, the saved copy a visit falls back to when the page asked for is not there. */
  homes: string[];
  /** Every page of the site in every language: all fetched at install. */
  pages: string[];
  /** The piano samples manifest the player reads; the files it names are fetched at install too. */
  manifest: string;
}

export interface CacheSlot {
  match(url: string): Promise<Response | undefined>;
  put(url: string, response: Response): Promise<void>;
}

export interface CacheStore {
  open(name: string): Promise<CacheSlot>;
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

export type Fetcher = (input: string | Request, init?: RequestInit) => Promise<Response>;

export interface Env {
  config: WorkerConfig;
  origin: string;
  caches: CacheStore;
  fetch: Fetcher;
  /** Resolves after `ms`; injected so a test does not wait. */
  wait: (ms: number) => Promise<void>;
  /** Keeps the worker alive until the promise settles (`event.waitUntil`). */
  keepAlive: (work: Promise<unknown>) => void;
}

export type Handling = "navigation" | "asset" | "pass";

export type RequestFacts = Pick<Request, "method" | "url" | "mode" | "headers" | "cache">;

/**
 * A request is handled only when it is a same-origin GET under the worker's scope. Navigations go network first;
 * everything else the pages load (scripts, stylesheets, fonts, the samples) goes cache first. A range request is left
 * to the network, since a saved whole file cannot answer it, and so is any address that carries a sign-in's `code`, `state` or `error`, and
 * so are the model files under `models/`.
 */
export function decide(request: RequestFacts, env: Pick<Env, "config" | "origin">): Handling {
  if (request.method !== "GET") return "pass";
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") return "pass";
  if (request.headers.has("range")) return "pass";
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return "pass";
  }
  if (url.origin !== env.origin || !url.pathname.startsWith(env.config.scope)) return "pass";
  if (url.pathname === env.config.worker) return "pass";
  // The vocal-removal model (67 MB) is kept by the page in a cache of its own (vocal-worker.ts); saved here too it would take the space twice and go with each release.
  if (url.pathname.startsWith(`${env.config.scope}models/`)) return "pass";
  // The way back from a sign-in is `?code=…&state=…` (or `?error=…`): one-time values that are never answered from a saved page and never saved.
  // The token, revoke and logout requests go to the user pool's own origin, which the origin check above already leaves to the network.
  if (SIGN_IN_PARAMS.some((name) => url.searchParams.has(name))) return "pass";
  return request.mode === "navigate" ? "navigation" : "asset";
}

/**
 * The key a page is saved under: the address without its query and hash, so `routines/mine/?mine=x` and a link with a
 * hash are the one saved page, and with the trailing slash a page has on the server, so `/library` is `/library/`.
 */
export function pageKey(url: URL): string {
  const key = new URL(url.href);
  key.search = "";
  key.hash = "";
  const last = key.pathname.split("/").pop() ?? "";
  if (last !== "" && !last.includes(".")) key.pathname += "/";
  return key.href;
}

/** The home page of the language of `url`: the longest home path it is under. */
export function homeOf(url: URL, homes: string[]): string | undefined {
  return [...homes].sort((a, b) => b.length - a.length).find((home) => url.pathname.startsWith(home));
}

/**
 * A response worth keeping: a success of this origin (`basic`, or the `default` of a response a script made) that did not
 * come through a redirect. An error, an opaque response and a cross-origin one are never saved.
 */
export function storable(response: Response): boolean {
  return response.ok && (response.type === "basic" || response.type === "default") && !response.redirected;
}

function decodeAttribute(value: string): string {
  return value.replace(/&amp;/g, "&");
}

/**
 * The scripts, stylesheets, images and runtime bundle a page loads, as absolute URLs on the page's origin. The fingerprinted
 * names exist only in the rendered pages, so the worker reads them from the pages it fetches rather than being given
 * a list that every new layout would have to join.
 */
export function pageAssets(html: string, base: string): string[] {
  const found: string[] = [];
  for (const match of html.matchAll(/<(?:script|img|source|audio|video)\b[^>]*?\bsrc=(["'])(.*?)\1/g)) found.push(match[2] ?? "");
  for (const tag of html.matchAll(/<link\b[^>]*>/g)) {
    if (!/\brel=(["'])(?:stylesheet|modulepreload|preload|icon|apple-touch-icon|manifest)\1/.test(tag[0])) continue;
    const href = /\bhref=(["'])(.*?)\1/.exec(tag[0]);
    if (href) found.push(href[2] ?? "");
  }
  for (const match of html.matchAll(/\bdata-runtime=(["'])(.*?)\1/g)) found.push(match[2] ?? "");
  return resolveAll(found.map(decodeAttribute), base);
}

/** The icons of a web app manifest (`{ "icons": [{ "src": "icon-192.png" }] }`), resolved against the manifest. The page names only the favicons; the home screen's icons are named here. */
export function webManifestAssets(manifest: unknown, base: string): string[] {
  const icons = (manifest as { icons?: unknown } | null)?.icons;
  if (!Array.isArray(icons)) return [];
  const found = icons.map((icon: unknown) => (icon as { src?: unknown } | null)?.src).filter((src): src is string => typeof src === "string");
  return resolveAll(found, base);
}

/** The files a stylesheet loads (`url(...)`: the font), as absolute URLs. */
export function styleAssets(css: string, base: string): string[] {
  const found: string[] = [];
  for (const match of css.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/g)) found.push(match[2] ?? "");
  return resolveAll(found, base);
}

/** The files of a Strudel samples manifest (`{ "piano": { "c4": "piano/C4.mp3" } }`), resolved against the manifest. */
export function manifestAssets(manifest: unknown, base: string): string[] {
  const found: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === "string") found.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) if (key !== "_base") walk(value);
    }
  };
  walk(manifest);
  return resolveAll(found, base);
}

function resolveAll(references: string[], base: string): string[] {
  const origin = new URL(base).origin;
  const urls = new Set<string>();
  for (const reference of references) {
    let url: URL;
    try {
      url = new URL(reference, base);
    } catch {
      continue;
    }
    if (url.origin !== origin) continue;
    url.hash = "";
    urls.add(url.href);
  }
  return [...urls];
}

async function fetchStorable(env: Env, url: string): Promise<Response> {
  // Past the browser's HTTP cache: GitHub Pages lets it keep a file for ten minutes, and a release must not install a mix.
  const response = await env.fetch(url, { cache: "reload" });
  if (!storable(response)) throw new Error(`${url}: ${response.status}`);
  return response;
}

async function inPool<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(CONCURRENT_FETCHES, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  });
  await Promise.all(workers);
}

/**
 * Install: fetch every page, then every script, stylesheet, font and sample they name, into this release's cache.
 * It throws if any one fails, so a release that is half there never activates and the singer keeps the last whole one.
 */
export async function precache(env: Env): Promise<void> {
  const { config, origin } = env;
  const cache = await env.caches.open(cacheName(config.version));
  const done = new Set<string>();

  const pages = [...new Set(config.pages.map((page) => pageKey(new URL(page, origin))))];
  const assets = new Set<string>([new URL(config.manifest, origin).href]);
  await inPool(pages, async (page) => {
    done.add(page);
    const response = await fetchStorable(env, page);
    const html = await response.clone().text();
    await cache.put(page, response);
    for (const asset of pageAssets(html, page)) assets.add(asset);
  });

  const manifest = new URL(config.manifest, origin).href;
  // Stylesheets and the manifests name more files, so those are read as they arrive and what they name joins the queue.
  const queue = [...assets];
  await inPool(queue, async function fetchAsset(asset): Promise<void> {
    if (done.has(asset)) return;
    done.add(asset);
    const response = await fetchStorable(env, asset);
    const path = new URL(asset).pathname;
    let more: string[] = [];
    if (asset === manifest) more = manifestAssets(await response.clone().json(), asset);
    else if (path.endsWith(".webmanifest")) more = webManifestAssets(await response.clone().json(), asset);
    else if (path.endsWith(".css")) more = styleAssets(await response.clone().text(), asset);
    await cache.put(asset, response);
    await Promise.all(more.map(fetchAsset));
  });
}

/** Activate: delete the caches of the other releases of this site. */
export async function activate(env: Env): Promise<void> {
  const own = cacheName(env.config.version);
  for (const name of await env.caches.keys()) {
    if (name.startsWith(CACHE_PREFIX) && name !== own) await env.caches.delete(name);
  }
}

function offline(): Response {
  return new Response("Offline", { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/**
 * A page: the network first, so an online singer always gets the newest release, and the saved copy when the network
 * fails, answers with a server error or takes longer than NETWORK_WAIT_MS. A page that is neither saved nor reachable
 * shows the home page of its language.
 */
export async function navigation(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const key = pageKey(url);
  const cache = await env.caches.open(cacheName(env.config.version));
  const saved = await cache.match(key);

  const fresh = env
    .fetch(request, { cache: "no-cache" })
    .then(async (response) => {
      // A copy that cannot be saved (the origin's storage is full) must not cost the singer the page the server just sent.
      if (storable(response)) await cache.put(key, response.clone()).catch(() => undefined);
      return response;
    })
    .then((response) => (response.status >= 500 && saved ? undefined : response));
  // Kept alive after the answer is given, so a slow response still renews the copy.
  env.keepAlive(fresh.catch(() => undefined));

  const settled = fresh.catch(() => undefined);
  const answer = saved ? await Promise.race([settled, env.wait(NETWORK_WAIT_MS).then(() => undefined)]) : await settled;
  if (answer) return answer;
  if (saved) return saved;

  const home = homeOf(url, env.config.homes);
  const fallback = home ? await cache.match(pageKey(new URL(home, env.origin))) : undefined;
  return fallback ?? offline();
}

/** A script, stylesheet, font or sample: the saved copy, and the network, saved for next time, when there is none. */
export async function asset(request: Request, env: Env): Promise<Response> {
  const cache = await env.caches.open(cacheName(env.config.version));
  const saved = await cache.match(request.url);
  if (saved) return saved;
  const response = await env.fetch(request);
  if (storable(response)) env.keepAlive(cache.put(request.url, response.clone()));
  return response;
}

/** The answer to a request, or `undefined` for one the worker leaves to the browser. */
export function respond(request: Request, env: Env): Promise<Response> | undefined {
  const handling = decide(request, env);
  if (handling === "navigation") return navigation(request, env);
  if (handling === "asset") return asset(request, env);
  return undefined;
}
