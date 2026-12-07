import { CACHE_PREFIX } from "./offline";

/*
 * Registers the service worker (assets/js/sw.ts, written to /sw.js by layouts/home.sw.js) once the page has loaded, so it
 * never competes with the page for the network. layouts/baseof.html adds this script to every page: on a production build
 * it registers the worker, with the site root as its scope whatever page the visitor opened first; on a development build
 * (`hugo server`) it removes a worker an earlier production build left on the same address, so the page served is the
 * one being edited.
 */
export interface WorkerHost {
  serviceWorker?: {
    register(url: string, options: { scope: string }): Promise<unknown>;
    getRegistrations(): Promise<readonly { scope: string; unregister(): Promise<boolean> }[]>;
  };
}

export interface CacheHost {
  keys(): Promise<string[]>;
  delete(name: string): Promise<boolean>;
}

/** Whether the worker registered. A browser without service workers, or one that refuses, leaves the page as it is. */
export async function registerWorker(host: WorkerHost, url: string, scope: string): Promise<boolean> {
  if (!host.serviceWorker) return false;
  try {
    await host.serviceWorker.register(url, { scope });
    return true;
  } catch {
    return false;
  }
}

/** Unregisters the worker of this scope and deletes the caches of the site, and nothing else on the origin. */
export async function removeWorker(host: WorkerHost, caches: CacheHost | undefined, scope: string): Promise<void> {
  try {
    for (const registration of (await host.serviceWorker?.getRegistrations()) ?? []) {
      if (registration.scope === scope) await registration.unregister();
    }
    for (const name of (await caches?.keys()) ?? []) {
      if (name.startsWith(CACHE_PREFIX)) await caches?.delete(name);
    }
  } catch {
    // Nothing to remove, or not allowed: the page works either way.
  }
}

if (typeof document !== "undefined") {
  const script = document.currentScript;
  const data = script instanceof HTMLScriptElement ? script.dataset : {};
  const scope = data["scope"] ? new URL(data["scope"], location.href).href : undefined;
  if (scope && data["worker"]) {
    const worker = data["worker"];
    const run = () => {
      if (data["mode"] === "remove") void removeWorker(navigator, typeof caches === "undefined" ? undefined : caches, scope);
      else void registerWorker(navigator, worker, scope);
    };
    if (document.readyState === "complete") run();
    else window.addEventListener("load", run, { once: true });
  }
}
