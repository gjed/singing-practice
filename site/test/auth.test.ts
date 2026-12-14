import { describe, expect, it } from "vitest";
import {
  EXPIRY_MARGIN_MS,
  PENDING_KEY,
  PENDING_MAX_MS,
  REFRESH_LOCK,
  RETRY_AFTER_MS,
  SESSION_KEY,
  SIGNED_IN_KEY,
  AuthError,
  authorizeUrl,
  base64url,
  challengeOf,
  createAuth,
  emailOf,
  logoutUrl,
  readConfig,
  regionOf,
  safeReturnPath,
  signUpUrl,
} from "../assets/js/auth";
import type { Env, Locks } from "../assets/js/auth";

const ORIGIN = "https://example.test";
const BASE = "/singing-practice/";
const LOGIN = "https://pool.auth.eu-central-1.amazoncognito.com";
const CLIENT = "client123";

const configJson = (lang: string, overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    loginBaseUrl: `${LOGIN}/`,
    clientId: CLIENT,
    lang,
    callbackPath: lang === "en" ? `${BASE}en/auth/callback/` : `${BASE}auth/callback/`,
    homePath: lang === "en" ? `${BASE}en/` : BASE,
    basePath: BASE,
    ...overrides,
  });

const config = (lang = "it") => readConfig({ getElementById: () => ({ textContent: configJson(lang) }) as HTMLElement }, ORIGIN);

function memory(entries: Record<string, string> = {}, failOn?: string) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === failOn) throw new Error("quota");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
  };
}

const jwt = (claims: Record<string, unknown>) => `${base64url(new TextEncoder().encode("{}"))}.${base64url(new TextEncoder().encode(JSON.stringify(claims)))}.signature`;

/** A Web Locks stand-in: one holder per name at a time, the others queue in order. */
function fakeLocks(): Locks & { held: string[] } {
  const queues = new Map<string, Promise<unknown>>();
  const held: string[] = [];
  return {
    held,
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      held.push(name);
      const turn = (queues.get(name) ?? Promise.resolve()).then(callback);
      queues.set(
        name,
        turn.catch(() => undefined),
      );
      return turn;
    },
  };
}

interface TokenCall {
  url: string;
  params: URLSearchParams;
  init: RequestInit;
}

/**
 * A token endpoint that does what Cognito does with this app client: a code is good once, and a refresh token is good once (the
 * rotation; the grace period is not modelled, which is the harder case). `calls` is every request it was sent.
 */
function fakeCognito(now: () => number) {
  const calls: TokenCall[] = [];
  const codes = new Map<string, { verifier: string; redirectUri: string }>();
  const live = new Set<string>();
  let accessN = 0;
  let refreshN = 0;
  const state = { network: false, status: undefined as number | undefined, expiresIn: 3600, rotate: true, email: "singer@example.test" };

  const mint = () => {
    const token = `refresh-${(refreshN += 1)}`;
    live.add(token);
    return token;
  };
  const tokens = (refreshToken: string | undefined) => ({
    id_token: jwt({ email: state.email, aud: CLIENT, exp: Math.floor(now() / 1000) + state.expiresIn }),
    access_token: `access-${(accessN += 1)}`,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
    token_type: "Bearer",
    expires_in: state.expiresIn,
  });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetcher: Env["fetch"] = async (url, init = {}) => {
    const params = new URLSearchParams(String(init.body ?? ""));
    calls.push({ url, params, init });
    if (state.network) throw new TypeError("Failed to fetch");
    if (state.status !== undefined) return json({ error: "server_error" }, state.status);
    if (url === `${LOGIN}/oauth2/revoke`) {
      live.delete(params.get("token") ?? "");
      return new Response("", { status: 200 });
    }
    if (url !== `${LOGIN}/oauth2/token` || init.method !== "POST") return json({ error: "invalid_request" }, 400);
    if (params.get("client_id") !== CLIENT) return json({ error: "invalid_client" }, 400);
    if (params.get("grant_type") === "authorization_code") {
      const code = params.get("code") ?? "";
      const known = codes.get(code);
      codes.delete(code);
      if (!known || known.verifier !== params.get("code_verifier") || known.redirectUri !== params.get("redirect_uri")) return json({ error: "invalid_grant" }, 400);
      return json(tokens(mint()));
    }
    if (params.get("grant_type") === "refresh_token") {
      const spent = params.get("refresh_token") ?? "";
      if (!live.has(spent)) return json({ error: "invalid_grant" }, 400);
      if (!state.rotate) return json(tokens(undefined));
      live.delete(spent);
      return json(tokens(mint()));
    }
    return json({ error: "unsupported_grant_type" }, 400);
  };
  return {
    calls,
    state,
    fetcher,
    live,
    /** A code the endpoint will accept once, for the verifier and redirect the browser used. */
    issueCode: (code: string, verifier: string, redirectUri: string) => void codes.set(code, { verifier, redirectUri }),
  };
}

/** One tab on one device: the storage and the clock are shared by passing the same ones. */
function world(options: { lang?: string; locks?: Locks | undefined } = {}) {
  const clock = { now: 1_700_000_000_000 };
  const local = memory();
  const cognito = fakeCognito(() => clock.now);
  const navigations: string[] = [];
  let counter = 0;
  const tab = (lang = options.lang ?? "it", locks: Locks | undefined = options.locks, session = memory()) => {
    const env: Env = {
      config: config(lang),
      storage: local,
      tab: session,
      fetch: cognito.fetcher,
      now: () => clock.now,
      random: (bytes) => Uint8Array.from({ length: bytes }, () => (counter += 7) % 256),
      locks,
      navigate: (url) => void navigations.push(url),
      here: () => `${BASE}settings/`,
      watchStorage: () => undefined,
    };
    return { env, session, auth: createAuth(env) };
  };
  return { clock, local, cognito, navigations, tab };
}

/** Signs in a tab for real: the authorize URL, the code the pool would send, the callback. */
async function signedIn(w: ReturnType<typeof world>, options: Parameters<ReturnType<typeof world>["tab"]> = []) {
  const t = w.tab(...options);
  const url = new URL(await t.auth.startSignIn(`${BASE}settings/`));
  const pending = JSON.parse(t.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string; state: string };
  w.cognito.issueCode("code-1", pending.verifier, pending.redirectUri);
  const result = await t.auth.completeSignIn(`?code=code-1&state=${url.searchParams.get("state")}`);
  expect(result.ok).toBe(true);
  return t;
}

describe("PKCE", () => {
  // RFC 7636, appendix B.
  const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

  it("makes the challenge of the RFC 7636 test vector", async () => {
    expect(await challengeOf(VERIFIER)).toBe(CHALLENGE);
  });

  it("encodes base64url without padding or the characters of plain base64", () => {
    expect(base64url(Uint8Array.from([251, 255, 254, 250]))).toBe("-__--g");
    expect(base64url(new Uint8Array(32))).toHaveLength(43);
  });

  it("sends the challenge of a verifier of 43 characters, and keeps the verifier in the tab", async () => {
    const w = world();
    const t = w.tab();
    const url = new URL(await t.auth.startSignIn());
    const pending = JSON.parse(t.session.map.get(PENDING_KEY) as string) as { verifier: string; state: string };
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get("code_challenge")).toBe(await challengeOf(pending.verifier));
    expect(url.searchParams.get("state")).toBe(pending.state);
    expect(w.local.map.size).toBe(0);
  });
});

describe("the authorize URL", () => {
  it("has every parameter managed login needs, with the page's language", () => {
    for (const [lang, callback] of [
      ["it", `${ORIGIN}${BASE}auth/callback/`],
      ["en", `${ORIGIN}${BASE}en/auth/callback/`],
    ] as const) {
      const url = new URL(authorizeUrl(config(lang)!, "the-state", "the-challenge"));
      expect(`${url.origin}${url.pathname}`).toBe(`${LOGIN}/oauth2/authorize`);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        response_type: "code",
        client_id: CLIENT,
        redirect_uri: callback,
        scope: "openid email aws.cognito.signin.user.admin",
        state: "the-state",
        code_challenge_method: "S256",
        code_challenge: "the-challenge",
        lang,
      });
    }
  });

  it("is made by signIn, which then goes to it", async () => {
    const w = world({ lang: "en" });
    const t = w.tab();
    await t.auth.signIn();
    expect(w.navigations).toHaveLength(1);
    expect(new URL(w.navigations[0] as string).searchParams.get("lang")).toBe("en");
  });

  it("is the sign-up URL with the path changed and nothing else: the same query, which is what managed login's /signup takes", () => {
    for (const lang of ["it", "en"]) {
      const authorize = new URL(authorizeUrl(config(lang)!, "the-state", "the-challenge"));
      const signUp = new URL(signUpUrl(config(lang)!, "the-state", "the-challenge"));
      expect(`${signUp.origin}${signUp.pathname}`).toBe(`${LOGIN}/signup`);
      expect(signUp.search).toBe(authorize.search);
      expect(Object.fromEntries(signUp.searchParams)).toMatchObject({ response_type: "code", client_id: CLIENT, code_challenge_method: "S256", lang });
    }
  });

  it("is made by signUp, which goes to /signup", async () => {
    const w = world({ lang: "en" });
    const t = w.tab();
    await t.auth.signUp();
    expect(w.navigations).toHaveLength(1);
    const url = new URL(w.navigations[0] as string);
    expect(`${url.origin}${url.pathname}`).toBe(`${LOGIN}/signup`);
    expect(url.searchParams.get("lang")).toBe("en");
  });

  it("keeps the same pending record for a sign-up as for a sign-in: verifier, state, callback and return path", async () => {
    const w = world();
    const up = w.tab();
    const url = new URL(await up.auth.startSignUp(`${BASE}library/?tab=mine`));
    const pending = JSON.parse(up.session.map.get(PENDING_KEY) as string) as Record<string, unknown>;
    expect(Object.keys(pending).sort()).toEqual(["at", "redirectUri", "returnTo", "state", "verifier"]);
    expect(pending).toMatchObject({ state: url.searchParams.get("state"), redirectUri: `${ORIGIN}${BASE}auth/callback/`, returnTo: `${BASE}library/?tab=mine` });
    expect(url.searchParams.get("code_challenge")).toBe(await challengeOf(pending["verifier"] as string));
    const inn = w.tab();
    await inn.auth.startSignIn(`${BASE}library/?tab=mine`);
    const other = JSON.parse(inn.session.map.get(PENDING_KEY) as string) as Record<string, unknown>;
    expect(Object.keys(other).sort()).toEqual(Object.keys(pending).sort());
  });

  it("is not made without the build's values, or when the browser keeps nothing for the return", async () => {
    const w = world();
    const t = w.tab();
    const bare = createAuth({ ...t.env, config: undefined });
    expect(bare.isConfigured()).toBe(false);
    await expect(bare.signIn()).rejects.toMatchObject({ reason: "unconfigured" });
    await expect(bare.signUp()).rejects.toMatchObject({ reason: "unconfigured" });
    const blocked = createAuth({ ...t.env, tab: memory({}, PENDING_KEY) });
    await expect(blocked.signIn()).rejects.toBeInstanceOf(AuthError);
    await expect(blocked.signIn()).rejects.toMatchObject({ reason: "storage" });
    await expect(blocked.signUp()).rejects.toMatchObject({ reason: "storage" });
    expect(w.navigations).toEqual([]);
  });
});

describe("the configuration", () => {
  const read = (json: string | undefined) => readConfig({ getElementById: () => (json === undefined ? null : ({ textContent: json } as HTMLElement)) }, ORIGIN);

  it("is the build's values with the URLs made absolute", () => {
    expect(read(configJson("it"))).toEqual({
      loginBaseUrl: LOGIN,
      clientId: CLIENT,
      lang: "it",
      origin: ORIGIN,
      callbackUrl: `${ORIGIN}${BASE}auth/callback/`,
      signOutUrl: `${ORIGIN}${BASE}`,
      basePath: BASE,
      homePath: BASE,
      region: "eu-central-1",
    });
  });

  it("has the user pool's region from the managed login address, and none from an address that does not carry one", () => {
    expect(regionOf("pool.auth.eu-central-1.amazoncognito.com")).toBe("eu-central-1");
    expect(regionOf("my-pool-2.auth.us-east-2.amazoncognito.com")).toBe("us-east-2");
    expect(read(configJson("it", { loginBaseUrl: "https://pool.auth.us-west-2.amazoncognito.com" }))?.region).toBe("us-west-2");
    for (const host of [
      "auth.example.com",
      "example.invalid",
      "pool.auth.eu-central.amazoncognito.com",
      "pool.auth.EU-CENTRAL-1.amazoncognito.com",
      "pool.auth.eu-central-1.amazoncognito.com.example.com",
      "evil.example/.auth.eu-central-1.amazoncognito.com",
      "pool.auth.eu-1.amazoncognito.com",
      "pool.auth..amazoncognito.com",
      "",
    ])
      expect(regionOf(host), host).toBeUndefined();
  });

  it("keeps the rest of the configuration when the address has no region: only the deletion of the account needs it", () => {
    const custom = read(configJson("it", { loginBaseUrl: "https://auth.example.com" }));
    expect(custom?.clientId).toBe(CLIENT);
    expect(custom?.loginBaseUrl).toBe("https://auth.example.com");
    expect(custom?.region).toBeUndefined();
  });

  it("is none when the page carries none, or when what it carries cannot work", () => {
    expect(read(undefined)).toBeUndefined();
    expect(read("")).toBeUndefined();
    expect(read("{")).toBeUndefined();
    expect(read(configJson("it", { loginBaseUrl: "" }))).toBeUndefined();
    expect(read(configJson("it", { loginBaseUrl: "http://pool.example" }))).toBeUndefined();
    expect(read(configJson("it", { loginBaseUrl: "not a url" }))).toBeUndefined();
    expect(read(configJson("it", { clientId: "" }))).toBeUndefined();
    expect(read(configJson("it", { callbackPath: "auth/callback/" }))).toBeUndefined();
  });
});

describe("the callback", () => {
  it("exchanges the code and stores the session, and says where to go back to", async () => {
    const w = world();
    const t = w.tab();
    const url = new URL(await t.auth.startSignIn(`${BASE}settings/`));
    const pending = JSON.parse(t.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string };
    w.cognito.issueCode("good", pending.verifier, pending.redirectUri);
    const result = await t.auth.completeSignIn(`?code=good&state=${url.searchParams.get("state")}`);
    expect(result).toEqual({ ok: true, returnTo: `${BASE}settings/` });
    const [call] = w.cognito.calls;
    expect(call?.url).toBe(`${LOGIN}/oauth2/token`);
    expect(call?.init.method).toBe("POST");
    expect(Object.fromEntries(call?.params ?? [])).toEqual({
      client_id: CLIENT,
      grant_type: "authorization_code",
      code: "good",
      redirect_uri: `${ORIGIN}${BASE}auth/callback/`,
      code_verifier: pending.verifier,
    });
    expect(t.auth.getSession()).toEqual({ signedIn: true, email: "singer@example.test", expiresAt: w.clock.now + 3_600_000 });
    expect(await t.auth.getAccessToken()).toBe("access-1");
    expect(t.session.map.has(PENDING_KEY)).toBe(false);
  });

  it("leaves a mark in the tab for the page it sends the visitor back to, which takes it once and says who is signed in", async () => {
    const w = world();
    const t = await signedIn(w);
    expect(t.session.map.get(SIGNED_IN_KEY)).toBe("1");
    expect(t.auth.takeSignedIn()).toBe(true);
    expect(t.auth.takeSignedIn()).toBe(false);
    expect(t.session.map.has(SIGNED_IN_KEY)).toBe(false);
  });

  it("leaves no mark after a sign-in that failed or was cancelled, so no page says someone signed in", async () => {
    const w = world();
    const denied = w.tab();
    await denied.auth.startSignIn();
    expect(await denied.auth.completeSignIn("?error=access_denied")).toMatchObject({ ok: false, reason: "denied" });
    expect(denied.auth.takeSignedIn()).toBe(false);
    const wrong = w.tab();
    await wrong.auth.startSignIn();
    expect(await wrong.auth.completeSignIn("?code=x&state=wrong")).toMatchObject({ ok: false, reason: "state" });
    expect(wrong.auth.takeSignedIn()).toBe(false);
    expect(denied.session.map.has(SIGNED_IN_KEY)).toBe(false);
  });

  it("says nothing when the session is gone by the time the page asks, and when the tab refuses to keep the mark", async () => {
    const w = world();
    const t = await signedIn(w);
    w.local.map.delete(SESSION_KEY);
    expect(t.auth.takeSignedIn()).toBe(false);
    const refusing = w.tab("it", undefined, memory({}, SIGNED_IN_KEY));
    const url = new URL(await refusing.auth.startSignIn(`${BASE}settings/`));
    const pending = JSON.parse(refusing.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string };
    w.cognito.issueCode("code-2", pending.verifier, pending.redirectUri);
    expect((await refusing.auth.completeSignIn(`?code=code-2&state=${url.searchParams.get("state")}`)).ok).toBe(true);
    expect(refusing.auth.takeSignedIn()).toBe(false);
  });

  it("completes after a sign-up exactly as after a sign-in: the code that comes back is exchanged with the verifier of the sign-up", async () => {
    const w = world();
    const t = w.tab();
    await t.auth.signUp(`${BASE}settings/`);
    const url = new URL(w.navigations[0] as string);
    const pending = JSON.parse(t.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string };
    w.cognito.issueCode("after-sign-up", pending.verifier, pending.redirectUri);
    const result = await t.auth.completeSignIn(`?code=after-sign-up&state=${url.searchParams.get("state")}`);
    expect(result).toEqual({ ok: true, returnTo: `${BASE}settings/` });
    expect(t.auth.getSession()).toMatchObject({ signedIn: true, email: "singer@example.test" });
    expect(t.session.map.has(PENDING_KEY)).toBe(false);
  });

  it("refuses the state of a sign-up that is not the one it sent, as for a sign-in", async () => {
    const w = world();
    const t = w.tab();
    await t.auth.startSignUp();
    expect(await t.auth.completeSignIn("?code=x&state=wrong")).toMatchObject({ ok: false, reason: "state" });
    expect(w.cognito.calls).toEqual([]);
  });

  it("refuses a state that is not the one it sent, without calling the token endpoint, and forgets the sign-in", async () => {
    const w = world();
    const t = w.tab();
    await t.auth.startSignIn();
    const result = await t.auth.completeSignIn("?code=anything&state=somebody-elses");
    expect(result).toMatchObject({ ok: false, reason: "state" });
    expect(w.cognito.calls).toEqual([]);
    expect(t.auth.getSession().signedIn).toBe(false);
    expect(t.session.map.has(PENDING_KEY)).toBe(false);
  });

  it("refuses a callback with no sign-in started in this tab, a missing state, or a sign-in that took too long", async () => {
    const w = world();
    const none = w.tab();
    expect(await none.auth.completeSignIn("?code=c&state=s")).toMatchObject({ ok: false, reason: "state" });

    const missing = w.tab();
    await missing.auth.startSignIn();
    expect(await missing.auth.completeSignIn("?code=c")).toMatchObject({ ok: false, reason: "state" });

    const slow = w.tab();
    const url = new URL(await slow.auth.startSignIn());
    w.clock.now += PENDING_MAX_MS + 1;
    expect(await slow.auth.completeSignIn(`?code=c&state=${url.searchParams.get("state")}`)).toMatchObject({ ok: false, reason: "state" });
    expect(w.cognito.calls).toEqual([]);
  });

  it("is used once: a reload of the callback does not exchange the code again", async () => {
    const w = world();
    const t = w.tab();
    const url = new URL(await t.auth.startSignIn());
    const pending = JSON.parse(t.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string };
    w.cognito.issueCode("once", pending.verifier, pending.redirectUri);
    const query = `?code=once&state=${url.searchParams.get("state")}`;
    expect((await t.auth.completeSignIn(query)).ok).toBe(true);
    expect(await t.auth.completeSignIn(query)).toMatchObject({ ok: false, reason: "state" });
    expect(w.cognito.calls).toHaveLength(1);
  });

  it("shows an error of Cognito as a code of letters only, never the text it was sent", async () => {
    const w = world();
    const t = w.tab();
    await t.auth.startSignIn(`${BASE}settings/`);
    expect(await t.auth.completeSignIn("?error=access_denied&error_description=anything")).toEqual({
      ok: false,
      reason: "denied",
      code: undefined,
      returnTo: `${BASE}settings/`,
    });
    expect(await t.auth.completeSignIn("?error=server_error&state=x")).toMatchObject({ ok: false, reason: "refused", code: "server_error" });
    expect(await t.auth.completeSignIn("?error=Call+0800+to+fix+this&error_description=x")).toMatchObject({ ok: false, reason: "refused", code: "unknown" });
    expect(w.cognito.calls).toEqual([]);
  });

  it("says so when the pool refuses the code (`invalid_grant`), when it cannot be reached, and when the browser will not keep the session", async () => {
    const w = world();
    const refused = w.tab();
    const url = new URL(await refused.auth.startSignIn());
    expect(await refused.auth.completeSignIn(`?code=never-issued&state=${url.searchParams.get("state")}`)).toMatchObject({ ok: false, reason: "exchange" });
    expect(refused.auth.getSession().signedIn).toBe(false);

    const offline = w.tab();
    const url2 = new URL(await offline.auth.startSignIn());
    w.cognito.state.network = true;
    expect(await offline.auth.completeSignIn(`?code=c&state=${url2.searchParams.get("state")}`)).toMatchObject({ ok: false, reason: "network" });
    w.cognito.state.status = 503;
    w.cognito.state.network = false;
    const url3 = new URL(await offline.auth.startSignIn());
    expect(await offline.auth.completeSignIn(`?code=c&state=${url3.searchParams.get("state")}`)).toMatchObject({ ok: false, reason: "network" });
    w.cognito.state.status = undefined;

    const full = w.tab();
    const blocked = createAuth({ ...full.env, storage: memory({}, SESSION_KEY) });
    const url4 = new URL(await blocked.startSignIn());
    const pending = JSON.parse(full.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string };
    w.cognito.issueCode("kept", pending.verifier, pending.redirectUri);
    expect(await blocked.completeSignIn(`?code=kept&state=${url4.searchParams.get("state")}`)).toMatchObject({ ok: false, reason: "storage" });
  });

  it("is not done when the site was built without the sign-in values", async () => {
    const w = world();
    const bare = createAuth({ ...w.tab().env, config: undefined });
    expect(await bare.completeSignIn("?code=c&state=s")).toEqual({ ok: false, reason: "unconfigured" });
  });
});

describe("the way back", () => {
  const safe = (value: unknown) => safeReturnPath(value, ORIGIN, BASE);

  it("is a path of this site, with its query and hash", () => {
    expect(safe(`${BASE}settings/`)).toBe(`${BASE}settings/`);
    expect(safe(`${BASE}en/library/?tab=plans#focus=warm-up`)).toBe(`${BASE}en/library/?tab=plans#focus=warm-up`);
    expect(safe(BASE)).toBe(BASE);
  });

  it("is nothing else: another site, a scheme, a protocol-relative or backslash path, control characters, a path outside the site, the callback itself", () => {
    for (const value of [
      "https://evil.test/",
      `${ORIGIN}${BASE}settings/`,
      "//evil.test/singing-practice/",
      "/\\evil.test/singing-practice/",
      `${BASE}..\\..\\evil`,
      "javascript:alert(1)",
      "data:text/html,x",
      "settings/",
      "",
      `${BASE}x\n/`,
      `${BASE}x\u0000`,
      "/elsewhere/",
      "/",
      `${BASE}auth/callback/`,
      `${BASE}en/auth/callback/`,
      undefined,
      null,
      42,
      {},
    ]) {
      expect(safe(value), String(value)).toBeUndefined();
    }
  });

  it("does not let a path leave the site through the dot segments the browser would resolve", () => {
    expect(safe(`${BASE}../../evil/`)).toBeUndefined();
    expect(safe("/singing-practice/%2e%2e/%2e%2e/")).toBeUndefined();
    expect(safe(`${BASE}en/../library/`)).toBe(`${BASE}library/`);
  });

  it("falls back to the home page of the language when the visitor's path is refused, and the callback never sends the browser off the site", async () => {
    const w = world();
    const t = w.tab("en");
    const url = new URL(await t.auth.startSignIn("//evil.test/"));
    const pending = JSON.parse(t.session.map.get(PENDING_KEY) as string) as { verifier: string; redirectUri: string; returnTo: string };
    expect(pending.returnTo).toBe(`${BASE}en/`);
    w.cognito.issueCode("c", pending.verifier, pending.redirectUri);
    // What the tab holds could have been written by anything that runs in the page: it is checked again on the way out.
    t.session.setItem(PENDING_KEY, JSON.stringify({ ...pending, state: url.searchParams.get("state"), at: w.clock.now, returnTo: "https://evil.test/" }));
    expect(await t.auth.completeSignIn(`?code=c&state=${url.searchParams.get("state")}`)).toEqual({ ok: true, returnTo: `${BASE}en/` });
  });
});

describe("the id token's email", () => {
  it("is read from the payload, without a check, and is nothing when it is not there", () => {
    expect(emailOf(jwt({ email: "a@b.test" }))).toBe("a@b.test");
    expect(emailOf(jwt({ email: "è@b.test" }))).toBe("è@b.test");
    expect(emailOf(jwt({ sub: "x" }))).toBeUndefined();
    expect(emailOf(jwt({ email: 5 }))).toBeUndefined();
    expect(emailOf("not-a-token")).toBeUndefined();
    expect(emailOf("a.%%%.c")).toBeUndefined();
  });
});

describe("the access token", () => {
  it("is none when nobody is signed in, and nothing is asked of the network", async () => {
    const w = world();
    const t = w.tab();
    expect(await t.auth.getAccessToken()).toBeUndefined();
    expect(t.auth.getSession()).toEqual({ signedIn: false });
    expect(w.cognito.calls).toEqual([]);
  });

  it("is the stored one until it is within the margin of its end, and a refreshed one after", async () => {
    const w = world();
    const t = await signedIn(w);
    const calls = w.cognito.calls.length;
    w.clock.now += 3_600_000 - EXPIRY_MARGIN_MS - 1;
    expect(await t.auth.getAccessToken()).toBe("access-1");
    expect(w.cognito.calls).toHaveLength(calls);
    w.clock.now += 1;
    expect(await t.auth.getAccessToken()).toBe("access-2");
    expect(w.cognito.calls).toHaveLength(calls + 1);
    const refresh = w.cognito.calls.at(-1);
    expect(Object.fromEntries(refresh?.params ?? [])).toEqual({ client_id: CLIENT, grant_type: "refresh_token", refresh_token: "refresh-1" });
    expect(t.auth.getSession().expiresAt).toBe(w.clock.now + 3_600_000);
    // The new refresh token is the one kept, so the next refresh spends it and not the first.
    w.clock.now += 3_600_000;
    expect(await t.auth.getAccessToken()).toBe("access-3");
    expect(w.cognito.calls.at(-1)?.params.get("refresh_token")).toBe("refresh-2");
  });

  it("keeps the refresh token when the pool does not rotate it", async () => {
    const w = world();
    w.cognito.state.rotate = false;
    const t = await signedIn(w);
    w.clock.now += 3_600_000;
    expect(await t.auth.getAccessToken()).toBe("access-2");
    w.clock.now += 3_600_000;
    expect(await t.auth.getAccessToken()).toBe("access-3");
    expect(w.cognito.calls.at(-1)?.params.get("refresh_token")).toBe("refresh-1");
  });

  it("tells a listener when a refresh changed the session", async () => {
    const w = world();
    const t = await signedIn(w);
    const seen: (number | undefined)[] = [];
    t.auth.onChange((session) => seen.push(session.expiresAt));
    w.clock.now += 3_600_000;
    await t.auth.getAccessToken();
    expect(seen).toEqual([w.clock.now + 3_600_000]);
  });

  it("is the same single refresh for two callers in one tab", async () => {
    const w = world();
    const t = await signedIn(w);
    const before = w.cognito.calls.length;
    w.clock.now += 3_600_000;
    const answers = await Promise.all([t.auth.getAccessToken(), t.auth.getAccessToken(), t.auth.getAccessToken()]);
    expect(new Set(answers).size).toBe(1);
    expect(w.cognito.calls.length - before).toBe(1);
  });

  it("is refreshed once when two tabs ask at the same moment, with the lock", async () => {
    const locks = fakeLocks();
    const w = world({ locks });
    const first = await signedIn(w);
    const second = w.tab();
    w.clock.now += 3_600_000;
    const before = w.cognito.calls.length;
    const [a, b] = await Promise.all([first.auth.getAccessToken(), second.auth.getAccessToken()]);
    expect(a).toBeDefined();
    expect(b).toBe(a);
    expect(w.cognito.calls.length - before).toBe(1);
    expect(locks.held).toEqual([REFRESH_LOCK, REFRESH_LOCK]);
    expect(first.auth.getSession().signedIn).toBe(true);
    expect(second.auth.getSession().signedIn).toBe(true);
  });

  it("does not sign a tab out when another tab has already spent the refresh token, with no lock to wait on", async () => {
    const w = world({ locks: undefined });
    const first = await signedIn(w);
    const second = w.tab();
    w.clock.now += 3_600_000;
    const before = w.cognito.calls.length;
    const [a, b] = await Promise.all([first.auth.getAccessToken(), second.auth.getAccessToken()]);
    // The pool here has no grace period, so the second request is refused; what the first tab stored is adopted.
    expect(w.cognito.calls.length - before).toBe(2);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(first.auth.getSession().signedIn).toBe(true);
    expect(second.auth.getSession().signedIn).toBe(true);
    expect(w.local.map.has(SESSION_KEY)).toBe(true);
  });

  it("signs out on this device when the refresh token is refused, once, and asks nothing more", async () => {
    const w = world();
    const t = await signedIn(w);
    w.cognito.live.clear();
    const changes: boolean[] = [];
    t.auth.onChange((session) => changes.push(session.signedIn));
    w.clock.now += 3_600_000;
    expect(await t.auth.getAccessToken()).toBeUndefined();
    expect(t.auth.getSession()).toEqual({ signedIn: false });
    expect(w.local.map.has(SESSION_KEY)).toBe(false);
    expect(changes).toEqual([false]);
    const calls = w.cognito.calls.length;
    expect(await t.auth.getAccessToken()).toBeUndefined();
    expect(await t.auth.getAccessToken()).toBeUndefined();
    expect(w.cognito.calls).toHaveLength(calls);
    // Signing out locally is not a sign-out at the pool: the browser is not sent anywhere.
    expect(w.navigations).toEqual([]);
  });

  it("keeps the session, and stops asking for a while, when the pool cannot be reached", async () => {
    const w = world();
    const t = await signedIn(w);
    w.clock.now += 3_600_000 - EXPIRY_MARGIN_MS + 1_000;
    w.cognito.state.network = true;
    const before = w.cognito.calls.length;
    // Within the margin but not over: the token still works, so it is handed out.
    expect(await t.auth.getAccessToken()).toBe("access-1");
    expect(await t.auth.getAccessToken()).toBe("access-1");
    expect(w.cognito.calls.length - before).toBe(1);
    expect(t.auth.getSession().signedIn).toBe(true);
    // Over: there is none to hand out, but the session stays for when the network is back.
    w.clock.now += EXPIRY_MARGIN_MS;
    expect(await t.auth.getAccessToken()).toBeUndefined();
    expect(t.auth.getSession().signedIn).toBe(true);
    w.cognito.state.network = false;
    expect(await t.auth.getAccessToken()).toBeUndefined();
    w.clock.now += RETRY_AFTER_MS;
    expect(await t.auth.getAccessToken()).toBeDefined();
  });

  it("keeps the session on a server error, which may pass, and never throws at the page", async () => {
    const w = world();
    const t = await signedIn(w);
    w.clock.now += 3_600_000;
    w.cognito.state.status = 500;
    await expect(t.auth.getAccessToken()).resolves.toBeUndefined();
    expect(t.auth.getSession().signedIn).toBe(true);
    const broken = createAuth({ ...t.env, fetch: () => Promise.reject(new Error("boom")) });
    w.clock.now += RETRY_AFTER_MS;
    await expect(broken.getAccessToken()).resolves.toBeUndefined();
    const noStorage = createAuth({ ...t.env, storage: undefined, tab: undefined });
    expect(noStorage.getSession()).toEqual({ signedIn: false });
    await expect(noStorage.getAccessToken()).resolves.toBeUndefined();
    const lockless = createAuth({ ...t.env, locks: { request: () => Promise.reject(new Error("SecurityError")) } });
    w.cognito.state.status = undefined;
    w.clock.now += RETRY_AFTER_MS;
    await expect(lockless.getAccessToken()).resolves.toBeDefined();
  });

  it("does not bring the session back when a refresh finishes after the visitor signed out", async () => {
    const w = world();
    const t = await signedIn(w);
    w.clock.now += 3_600_000;
    const pending = t.auth.getAccessToken();
    t.auth.signOut();
    expect(await pending).toBeUndefined();
    expect(w.local.map.has(SESSION_KEY)).toBe(false);
  });

  it("reads damaged storage as signed out, never as an error", async () => {
    const w = world();
    const t = w.tab();
    for (const raw of ["", "not json", "null", "[]", JSON.stringify({ accessToken: "a" }), JSON.stringify({ idToken: "i", accessToken: "a", refreshToken: "", expiresAt: 1 }), JSON.stringify({ idToken: "i", accessToken: "a", refreshToken: "r", expiresAt: "soon" })]) {
      w.local.map.set(SESSION_KEY, raw);
      expect(t.auth.getSession(), raw).toEqual({ signedIn: false });
      expect(await t.auth.getAccessToken(), raw).toBeUndefined();
    }
  });
});

describe("signing out", () => {
  it("clears the session, revokes the refresh token, tells listeners, and goes to the pool's /logout with the site's sign-out URL", async () => {
    const w = world({ lang: "en" });
    const t = await signedIn(w);
    const changes: boolean[] = [];
    t.auth.onChange((session) => changes.push(session.signedIn));
    t.auth.signOut();
    expect(w.local.map.has(SESSION_KEY)).toBe(false);
    expect(t.auth.getSession()).toEqual({ signedIn: false });
    expect(await t.auth.getAccessToken()).toBeUndefined();
    expect(changes).toEqual([false]);

    const revoke = w.cognito.calls.at(-1);
    expect(revoke?.url).toBe(`${LOGIN}/oauth2/revoke`);
    expect(revoke?.init.keepalive).toBe(true);
    expect(Object.fromEntries(revoke?.params ?? [])).toEqual({ token: "refresh-1", client_id: CLIENT });
    expect(w.cognito.live.has("refresh-1")).toBe(false);

    expect(w.navigations).toEqual([`${LOGIN}/logout?client_id=${CLIENT}&logout_uri=${encodeURIComponent(`${ORIGIN}${BASE}en/`)}`]);
  });

  it("can stay on the page: the session ends here and is revoked, and the browser is not sent to /logout", async () => {
    const w = world();
    const t = await signedIn(w);
    t.auth.signOut({ stay: true });
    expect(t.auth.getSession()).toEqual({ signedIn: false });
    expect(w.cognito.live.has("refresh-1")).toBe(false);
    expect(w.navigations).toEqual([]);
  });

  it("lands on the home page of the page's language, the exact URLs the app client lists", () => {
    expect(logoutUrl(config("it")!)).toContain(`logout_uri=${encodeURIComponent("https://example.test/singing-practice/")}`);
    expect(logoutUrl(config("en")!)).toContain(`logout_uri=${encodeURIComponent("https://example.test/singing-practice/en/")}`);
  });

  it("still signs out here when the revocation cannot be sent", async () => {
    const w = world();
    const t = await signedIn(w);
    w.cognito.state.network = true;
    t.auth.signOut();
    expect(t.auth.getSession().signedIn).toBe(false);
    expect(w.navigations).toHaveLength(1);
  });

  it("signs out another tab too: it sees the change through the storage", async () => {
    const w = world();
    const first = await signedIn(w);
    let watch: (() => void) | undefined;
    const second = createAuth({ ...w.tab().env, watchStorage: (notify) => void (watch = notify) });
    const changes: boolean[] = [];
    second.onChange((session) => changes.push(session.signedIn));
    expect(second.getSession().signedIn).toBe(true);
    first.auth.signOut();
    watch?.();
    expect(changes).toEqual([false]);
  });
});
