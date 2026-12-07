import { type Env, type WorkerConfig, activate, precache, respond } from "./offline";

/*
 * The service worker the site registers (assets/js/sw-register.ts). It is built into /sw.js by layouts/home.sw.js, which
 * writes the config in as WORKER_CONFIG. Everything it decides is in offline.ts; this file only wires it to the events.
 */
declare const WORKER_CONFIG: WorkerConfig;

interface WorkerEvent extends Event {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchEvent extends WorkerEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface WorkerScope {
  readonly location: Location;
  readonly caches: CacheStorage;
  readonly clients: { claim(): Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: "install" | "activate", listener: (event: WorkerEvent) => void): void;
  addEventListener(type: "fetch", listener: (event: FetchEvent) => void): void;
}

const worker = self as unknown as WorkerScope;

const envFor = (event: WorkerEvent): Env => ({
  config: WORKER_CONFIG,
  origin: worker.location.origin,
  caches: worker.caches,
  fetch: (input, init) => fetch(input, init),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  keepAlive: (work) => event.waitUntil(work),
});

// A new release takes over at once rather than when every tab is closed: the next navigation is served from its cache.
worker.addEventListener("install", (event) => {
  event.waitUntil(precache(envFor(event)).then(() => worker.skipWaiting()));
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(activate(envFor(event)).then(() => worker.clients.claim()));
});

worker.addEventListener("fetch", (event) => {
  const answer = respond(event.request, envFor(event));
  if (answer) event.respondWith(answer);
});
