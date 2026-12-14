/*
 * Sign-in with the Cognito user pool, and the session it leaves on this device. No DOM and no engine: any page, and the later
 * lanes (sync, the gallery, deleting an account), import it for little. docs/auth.md has the flow, the build-time values, where
 * the session lives and why, and what a later lane calls.
 *
 * The flow is the authorization code grant with PKCE (S256) against managed login: `signIn` sends the browser to
 * `/oauth2/authorize` (`signUp`, to the sign-up page `/signup` with the same parameters and the same pending record), Cognito sends it back
 * to the callback page of the site (`completeSignIn`, which exchanges the code at `/oauth2/token`, after either), and `getAccessToken` refreshes the tokens with the refresh token a little before the access token runs out.
 * The refresh token rotates, so two tabs must not spend the same one: the refresh runs under a Web Lock, and re-reads the stored
 * session once it holds it. `signOut` clears the session here, revokes the refresh token and ends the managed login session at `/logout`.
 *
 * Nothing here throws at a page that only looks: with no configuration, no session, no network or a refused refresh, the answer is
 * "not signed in". The session is a store of its own: not a backed-up key (storage.ts), never logged, and never read by the
 * service worker. The id token is decoded for the email address only; the API, not this module, verifies tokens.
 */

/** Where the session is kept, in `localStorage`. Not a `singing-practice.` key on purpose: those are the backed-up ones (store-keys.ts). */
export const SESSION_KEY = "singing-practice-device.session";

/** What a sign-in in progress needs when the browser comes back, in `sessionStorage`: one tab's, and gone when the tab closes. */
export const PENDING_KEY = "singing-practice-device.sign-in";

/** Set in the tab by a sign-in that just succeeded, and taken by the first page that opens after it, which says "Signed in as …" (`takeSignedIn`). Gone when the tab closes. */
export const SIGNED_IN_KEY = "singing-practice-device.signed-in";

/** The Web Lock that serialises a refresh across the tabs of the site. */
export const REFRESH_LOCK = "singing-practice-device.refresh";

export const SCOPES = "openid email aws.cognito.signin.user.admin";

/** An access token this close to its end is refreshed before it is handed out. */
export const EXPIRY_MARGIN_MS = 120_000;

/** How long a sign-in may take between the authorize request and the callback. Cognito itself gives up after five minutes. */
export const PENDING_MAX_MS = 10 * 60_000;

/** After a refresh that failed for a reason that may pass (offline, a server error), the next try waits this long. */
export const RETRY_AFTER_MS = 30_000;

const REQUEST_TIMEOUT_MS = 15_000;

/** The shape of an AWS region name, as the user pool's API address needs it: `eu-central-1`. */
export const REGION = /^[a-z]{2}-[a-z]+-[0-9]$/;

/**
 * The region of the user pool, read from the managed login address `https://<prefix>.auth.<region>.amazoncognito.com` that the stack
 * gives (infra/cognito.tf: a prefix domain, no custom one), or `undefined` for any other address. Deleting the account calls the
 * pool's API at `cognito-idp.<region>.amazonaws.com`, the one thing the site needs the region for (docs/auth.md).
 */
export function regionOf(host: string): string | undefined {
  const region = /^[a-z0-9-]+\.auth\.([a-z0-9-]+)\.amazoncognito\.com$/.exec(host)?.[1];
  return region !== undefined && REGION.test(region) ? region : undefined;
}

/** What the build writes into every page when the sign-in values are set (layouts/_partials/auth-config.html). */
export interface AuthConfig {
  /** The managed login base URL, `https://<prefix>.auth.<region>.amazoncognito.com`, with no trailing slash. */
  loginBaseUrl: string;
  clientId: string;
  /** The page's language: sent as `lang`, and the language of the pages the sign-out lands on. */
  lang: string;
  origin: string;
  /** The callback page of this language, absolute. It is one of the URLs the app client lists. */
  callbackUrl: string;
  /** The home page of this language, absolute: where Cognito sends the browser after sign-out. It is one of the sign-out URLs the app client lists. */
  signOutUrl: string;
  /** The site root, with its slashes: `/` or `/singing-practice/`. A path to come back to must be under it. */
  basePath: string;
  /** The home page of this language, as a path: where a visit with no return path comes back to. */
  homePath: string;
  /** The region of the user pool, from the managed login address; `undefined` for an address that does not carry one, and then the site cannot delete an account. */
  region?: string | undefined;
}

/** The parts of a page this module reads: the JSON script of the configuration. */
export type ConfigHost = Pick<Document, "getElementById">;

/** The configuration of this page, or `undefined` when the site was built without the sign-in values (or they are not usable). */
export function readConfig(doc: ConfigHost, origin: string): AuthConfig | undefined {
  try {
    const text = doc.getElementById("auth-config")?.textContent;
    if (!text) return undefined;
    const raw = JSON.parse(text) as Record<string, unknown>;
    const field = (key: string): string => (typeof raw[key] === "string" ? (raw[key] as string) : "");
    const base = new URL(field("loginBaseUrl"));
    const clientId = field("clientId");
    const lang = field("lang");
    const callbackPath = field("callbackPath");
    const homePath = field("homePath");
    const basePath = field("basePath");
    if (base.protocol !== "https:" || clientId === "" || lang === "" || !callbackPath.startsWith("/") || !homePath.startsWith("/") || !basePath.startsWith("/")) return undefined;
    return {
      loginBaseUrl: `${base.origin}${base.pathname.replace(/\/+$/, "")}`,
      clientId,
      lang,
      origin,
      callbackUrl: new URL(callbackPath, origin).href,
      signOutUrl: new URL(homePath, origin).href,
      basePath,
      homePath,
      region: regionOf(base.hostname),
    };
  } catch {
    return undefined;
  }
}

/** The part of `localStorage` and `sessionStorage` used here, so a test can hand over its own. */
export interface Keeper {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Locks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/** Everything the module takes from the browser, so the tests run it with a fake token endpoint, clock and storage. */
export interface Env {
  config: AuthConfig | undefined;
  /** The device's: the session. */
  storage: Keeper | undefined;
  /** The tab's: a sign-in in progress. */
  tab: Keeper | undefined;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
  random: (bytes: number) => Uint8Array;
  locks: Locks | undefined;
  navigate: (url: string) => void;
  /** The path of the page the visitor is on, to come back to after a sign-in. */
  here: () => string;
  /** Calls `notify` when another tab changed the stored session. */
  watchStorage: (notify: () => void) => void;
}

export interface Session {
  signedIn: boolean;
  /** Read from the id token without verifying it: for display only. */
  email?: string;
  /** When the current access token ends, in milliseconds since the epoch. */
  expiresAt?: number;
}

interface StoredSession {
  idToken: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

interface Pending {
  state: string;
  verifier: string;
  redirectUri: string;
  returnTo: string;
  at: number;
}

export type SignInProblem = "unconfigured" | "storage" | "unsupported";

/** Why a sign-in could not start. */
export class AuthError extends Error {
  constructor(readonly reason: SignInProblem) {
    super(reason);
  }
}

export type CallbackResult =
  | { ok: true; returnTo: string }
  | { ok: false; reason: "unconfigured" | "denied" | "refused" | "state" | "exchange" | "network" | "storage"; code?: string; returnTo?: string };

/** What Cognito says when the user cancels: managed login has no cancel button, but the browser's back button leads here. */
const DENIED = "access_denied";

export const base64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64url = (text: string): Uint8Array => {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

/** RFC 7636: the challenge of a verifier is the unpadded base64url of its SHA-256. */
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

/** The URL of a managed login page that takes the authorize request: every parameter managed login is given, in the language of the page. */
function managedLoginUrl(path: "/oauth2/authorize" | "/signup", config: AuthConfig, state: string, challenge: string): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    scope: SCOPES,
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
    lang: config.lang,
  });
  return `${config.loginBaseUrl}${path}?${query.toString()}`;
}

/** The URL of the authorize request: managed login opens on its sign-in page. */
export const authorizeUrl = (config: AuthConfig, state: string, challenge: string): string => managedLoginUrl("/oauth2/authorize", config, state, challenge);

/**
 * The URL of managed login's sign-up page, "a direct link with the same parameters as `/oauth2/authorize`" (the AWS documentation of the
 * managed login endpoints): the same query, so after the confirmation code the browser comes back to the callback page signed in, with a code
 * for the same verifier, exactly as after a sign-in.
 */
export const signUpUrl = (config: AuthConfig, state: string, challenge: string): string => managedLoginUrl("/signup", config, state, challenge);

/** The URL that ends the managed login session and sends the browser to the site's sign-out page. */
export function logoutUrl(config: AuthConfig): string {
  const query = new URLSearchParams({ client_id: config.clientId, logout_uri: config.signOutUrl });
  return `${config.loginBaseUrl}/logout?${query.toString()}`;
}

/**
 * A path to come back to after sign-in, or `undefined` for anything else. It must be a path of this site: one slash, then
 * something that is not a second slash or a backslash (`//host` and `/\host` leave the site), no control character, the
 * origin of the site after parsing and the site's base path in front. It is never the callback page itself, which would loop.
 */
export function safeReturnPath(value: unknown, origin: string, basePath: string): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return undefined;
  }
  if (url.origin !== origin || !url.pathname.startsWith(basePath) || url.pathname.endsWith("/auth/callback/")) return undefined;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The email address in an id token's payload, read without checking the signature, or `undefined`. */
export function emailOf(idToken: string): string | undefined {
  try {
    const payload = idToken.split(".")[1];
    if (!payload) return undefined;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as Record<string, unknown>;
    return typeof claims["email"] === "string" && claims["email"] !== "" ? claims["email"] : undefined;
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isStored = (value: unknown): value is StoredSession =>
  isRecord(value) &&
  typeof value["idToken"] === "string" &&
  typeof value["accessToken"] === "string" &&
  typeof value["refreshToken"] === "string" &&
  value["refreshToken"] !== "" &&
  typeof value["expiresAt"] === "number" &&
  Number.isFinite(value["expiresAt"]);

const isPending = (value: unknown): value is Pending =>
  isRecord(value) &&
  typeof value["state"] === "string" &&
  typeof value["verifier"] === "string" &&
  typeof value["redirectUri"] === "string" &&
  typeof value["returnTo"] === "string" &&
  typeof value["at"] === "number";

type TokenResult =
  | { kind: "ok"; idToken: string; accessToken: string; refreshToken: string | undefined; expiresIn: number }
  | { kind: "refused"; error: string }
  | { kind: "unavailable" };

/**
 * One request to the token endpoint. A 400, 401 or 403 is the endpoint saying no (`invalid_grant`: the code was used or the
 * refresh token is revoked or expired): it will say no again. Anything else, a network failure, a timeout, a 5xx or a reply
 * that is not tokens, may pass.
 */
async function postToken(env: Env, config: AuthConfig, params: Record<string, string>): Promise<TokenResult> {
  let response: Response;
  try {
    response = await env.fetch(`${config.loginBaseUrl}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.clientId, ...params }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { kind: "unavailable" };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (response.ok) {
    if (!isRecord(body)) return { kind: "unavailable" };
    const { id_token: idToken, access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn } = body;
    if (typeof idToken !== "string" || typeof accessToken !== "string" || typeof expiresIn !== "number" || !(expiresIn > 0)) return { kind: "unavailable" };
    return { kind: "ok", idToken, accessToken, refreshToken: typeof refreshToken === "string" && refreshToken !== "" ? refreshToken : undefined, expiresIn };
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    return { kind: "refused", error: isRecord(body) && typeof body["error"] === "string" ? body["error"] : "invalid_request" };
  }
  return { kind: "unavailable" };
}

/** A sign-in module over `env`. The page's own is below; a test makes one with a fake token endpoint. */
export function createAuth(env: Env) {
  const events = new EventTarget();
  let inflight: Promise<StoredSession | undefined> | undefined;
  let retryAt = 0;
  let watching = false;

  const emit = (): void => void events.dispatchEvent(new Event("change"));

  const read = (): StoredSession | undefined => {
    try {
      const raw = env.storage?.getItem(SESSION_KEY);
      if (!raw) return undefined;
      const value: unknown = JSON.parse(raw);
      return isStored(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };

  const write = (session: StoredSession): boolean => {
    try {
      if (!env.storage) return false;
      env.storage.setItem(SESSION_KEY, JSON.stringify(session));
      return true;
    } catch {
      return false;
    }
  };

  const clear = (): void => {
    try {
      env.storage?.removeItem(SESSION_KEY);
    } catch {
      // Nothing was stored that could be removed.
    }
  };

  const sessionOf = (stored: StoredSession | undefined): Session =>
    stored ? { signedIn: true, email: emailOf(stored.idToken), expiresAt: stored.expiresAt } : { signedIn: false };

  const fresh = (stored: StoredSession): boolean => stored.expiresAt - env.now() > EXPIRY_MARGIN_MS;

  /** The one that refreshes holds the lock; whoever gets it next finds the session already refreshed. If the lock itself fails, the refresh runs without it. */
  const withLock = async <T>(work: () => Promise<T>): Promise<T> => {
    const locks = env.locks;
    if (!locks) return work();
    let ran = false;
    try {
      return await locks.request(REFRESH_LOCK, () => {
        ran = true;
        return work();
      });
    } catch (error) {
      if (ran) throw error;
      return work();
    }
  };

  /** Never throws: any failure leaves the stored session as it was. */
  const refreshOnce = async (): Promise<StoredSession | undefined> => {
    // Read after the lock is held, so that a tab that refreshed while this one waited has its tokens used and not spent again.
    const current = read();
    if (!current || !env.config || fresh(current) || env.now() < retryAt) return current;
    const spent = current.refreshToken;
    try {
      const result = await postToken(env, env.config, { grant_type: "refresh_token", refresh_token: spent });
      const stored = read();
      // Signed out, or another tab got a new refresh token meanwhile (a browser without Web Locks): that is the session now.
      if (!stored || stored.refreshToken !== spent) return stored;
      if (result.kind === "ok") {
        const next: StoredSession = {
          idToken: result.idToken,
          accessToken: result.accessToken,
          refreshToken: result.refreshToken ?? spent,
          expiresAt: env.now() + result.expiresIn * 1000,
        };
        write(next);
        emit();
        return next;
      }
      if (result.kind === "refused") {
        clear();
        emit();
        return undefined;
      }
    } catch {
      // Fall through: treated like a failure that may pass.
    }
    retryAt = env.now() + RETRY_AFTER_MS;
    return current;
  };

  const refresh = (): Promise<StoredSession | undefined> => {
    inflight ??= withLock(refreshOnce).finally(() => {
      inflight = undefined;
    });
    return inflight;
  };

  const takePending = (): Pending | undefined => {
    try {
      const raw = env.tab?.getItem(PENDING_KEY);
      env.tab?.removeItem(PENDING_KEY);
      if (!raw) return undefined;
      const value: unknown = JSON.parse(raw);
      return isPending(value) && env.now() - value.at <= PENDING_MAX_MS ? value : undefined;
    } catch {
      return undefined;
    }
  };

  /** The URL of the managed login page that `urlOf` makes, for a visit that comes back to `returnTo`, with what the return needs kept in this tab. Sign-in and sign-up share all of it. */
  const start = async (urlOf: typeof authorizeUrl, returnTo: string): Promise<string> => {
    const config = env.config;
    if (!config) throw new AuthError("unconfigured");
    const verifier = base64url(env.random(32));
    const state = base64url(env.random(16));
    let challenge: string;
    try {
      challenge = await challengeOf(verifier);
    } catch {
      throw new AuthError("unsupported");
    }
    const pending: Pending = {
      state,
      verifier,
      redirectUri: config.callbackUrl,
      returnTo: safeReturnPath(returnTo, config.origin, config.basePath) ?? config.homePath,
      at: env.now(),
    };
    try {
      if (!env.tab) throw new Error("no storage");
      env.tab.setItem(PENDING_KEY, JSON.stringify(pending));
    } catch {
      throw new AuthError("storage");
    }
    return urlOf(config, state, challenge);
  };

  const startSignIn = (returnTo: string = env.here()): Promise<string> => start(authorizeUrl, returnTo);
  const startSignUp = (returnTo: string = env.here()): Promise<string> => start(signUpUrl, returnTo);

  return {
    events,
    startSignIn,
    startSignUp,

    isConfigured: (): boolean => env.config !== undefined,

    /** Whether someone is signed in on this device, from what is stored: no network, and an expired access token still counts, since it can be refreshed. */
    getSession: (): Session => sessionOf(read()),

    /** The access token for the API, refreshed first when it is within EXPIRY_MARGIN_MS of its end; `undefined` when signed out or when no valid one can be had now. */
    async getAccessToken(): Promise<string | undefined> {
      try {
        let stored = read();
        if (!stored) return undefined;
        if (!fresh(stored)) stored = await refresh();
        return stored && stored.expiresAt > env.now() ? stored.accessToken : undefined;
      } catch {
        return undefined;
      }
    },

    /** Sends the browser to managed login. */
    async signIn(returnTo?: string): Promise<void> {
      env.navigate(await startSignIn(returnTo));
    },

    /** Sends the browser to managed login's sign-up page, and back to `returnTo` signed in once the account is made and confirmed: the same callback as `signIn`. */
    async signUp(returnTo?: string): Promise<void> {
      env.navigate(await startSignUp(returnTo));
    },

    /**
     * The callback page's work: checks the query the browser came back with against the sign-in this tab started, exchanges the code, and
     * stores the session. A sign-in is used once: it is gone from the tab before the code is sent, so a reload never repeats it.
     */
    async completeSignIn(search: string): Promise<CallbackResult> {
      const config = env.config;
      if (!config) return { ok: false, reason: "unconfigured" };
      const pending = takePending();
      const returnTo = pending ? safeReturnPath(pending.returnTo, config.origin, config.basePath) : undefined;
      const failure = (reason: Exclude<CallbackResult, { ok: true }>["reason"], code?: string): CallbackResult => ({ ok: false, reason, code, returnTo });
      const query = new URLSearchParams(search);
      const error = query.get("error");
      if (error !== null) {
        // Only a short code of letters is ever shown: the rest of the query is whatever the link that was followed says.
        return error === DENIED ? failure("denied") : failure("refused", /^[a-z_]{1,40}$/.test(error) ? error : "unknown");
      }
      const state = query.get("state");
      if (!pending || state === null || state !== pending.state) return failure("state");
      const code = query.get("code");
      if (!code) return failure("refused", "invalid_request");
      const result = await postToken(env, config, {
        grant_type: "authorization_code",
        code,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.verifier,
      });
      if (result.kind === "unavailable") return failure("network");
      if (result.kind === "refused") return failure("exchange");
      if (!result.refreshToken) return failure("exchange");
      const session: StoredSession = {
        idToken: result.idToken,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        expiresAt: env.now() + result.expiresIn * 1000,
      };
      if (!write(session)) return failure("storage");
      retryAt = 0;
      try {
        env.tab?.setItem(SIGNED_IN_KEY, "1");
      } catch {
        // Only the sentence on the page that follows is lost.
      }
      emit();
      return { ok: true, returnTo: returnTo ?? config.homePath };
    },

    /**
     * Forgets the session on this device, revokes its refresh token (best effort: the request outlives the page) and sends the
     * browser to `/logout`, which ends the managed login session and lands on the site's sign-out page. With `stay` the browser is not
     * sent: for the page that has something to say once the account is deleted (delete-account.ts), where the managed login session
     * belongs to a user who no longer exists.
     */
    signOut(options: SignOutOptions = {}): void {
      const stored = read();
      clear();
      retryAt = 0;
      emit();
      const config = env.config;
      if (!config) return;
      if (stored) {
        try {
          void env
            .fetch(`${config.loginBaseUrl}/oauth2/revoke`, {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({ token: stored.refreshToken, client_id: config.clientId }).toString(),
              keepalive: true,
            })
            .catch(() => undefined);
        } catch {
          // Not revoked: it still ends at its own expiry.
        }
      }
      if (!options.stay) env.navigate(logoutUrl(config));
    },

    /** Whether a sign-in just ended in this tab and nobody has said so yet: true once, and only while the session is there. */
    takeSignedIn(): boolean {
      try {
        const arrived = env.tab?.getItem(SIGNED_IN_KEY) === "1";
        env.tab?.removeItem(SIGNED_IN_KEY);
        return arrived && read() !== undefined;
      } catch {
        return false;
      }
    },

    /** Calls `listener` when the session changes here or, through `localStorage`, in another tab. Returns the function that stops it. */
    onChange(listener: (session: Session) => void): () => void {
      if (!watching) {
        watching = true;
        env.watchStorage(emit);
      }
      const handler = (): void => listener(sessionOf(read()));
      events.addEventListener("change", handler);
      return () => events.removeEventListener("change", handler);
    },
  };
}

export type Auth = ReturnType<typeof createAuth>;

export interface SignOutOptions {
  /** Do not leave the page for the managed login `/logout`. */
  stay?: boolean;
}

const attempt = <T>(get: () => T): T | undefined => {
  try {
    return get();
  } catch {
    return undefined;
  }
};

function pageEnv(): Env {
  const page = typeof window !== "undefined";
  return {
    config: page ? readConfig(document, location.origin) : undefined,
    storage: page ? attempt(() => localStorage) : undefined,
    tab: page ? attempt(() => sessionStorage) : undefined,
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
    random: (bytes) => crypto.getRandomValues(new Uint8Array(bytes)),
    locks: page ? (attempt(() => navigator.locks) as Locks | undefined) : undefined,
    navigate: (url) => location.assign(url),
    here: () => `${location.pathname}${location.search}`,
    watchStorage: (notify) => window.addEventListener("storage", (event) => (event.key === null || event.key === SESSION_KEY) && notify()),
  };
}

let page: Auth | undefined;
const auth = (): Auth => (page ??= createAuth(pageEnv()));

/** Whether the site was built with the sign-in values. When it was not, nothing else here does anything. */
export const isConfigured = (): boolean => auth().isConfigured();
export const getSession = (): Session => auth().getSession();
export const getAccessToken = (): Promise<string | undefined> => auth().getAccessToken();
export const signIn = (returnTo?: string): Promise<void> => auth().signIn(returnTo);
export const signUp = (returnTo?: string): Promise<void> => auth().signUp(returnTo);
export const signOut = (options?: SignOutOptions): void => auth().signOut(options);
export const takeSignedIn = (): boolean => auth().takeSignedIn();
export const completeSignIn = (search: string): Promise<CallbackResult> => auth().completeSignIn(search);
export const onChange = (listener: (session: Session) => void): (() => void) => auth().onChange(listener);
