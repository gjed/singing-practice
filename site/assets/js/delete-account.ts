/*
 * Deleting the account (docs/privacy.md, docs/sync.md "For deleting an account"). No DOM: the Account section of the settings page (account.ts)
 * shows what it reports, and a test runs it with a fake API, a fake user pool, token source, sync, auth and clock.
 *
 * The steps run in this order, and the order is the point:
 *
 * 1. `suspend()` the sync: nothing of this site writes to the API after it, in this tab or another. Once per page: the sync holds its
 *    lock for good, and a second request for it would wait behind the first for ever, so a run that follows a failed one does not ask again.
 * 2. `DELETE /me` until it answers `done` (docs/api.md): every item, the profile, the reports and every published entry of the account.
 * 3. Only then, delete the Cognito user, with the user pool's own `DeleteUser` call and the visitor's access token. Doing it before step 2
 *    is over would leave data that nobody can reach or delete, so it is never done.
 * 4. One more `DELETE /me` loop, as the check that docs/api.md describes: the index that finds the published entries lags the table by a
 *    moment, and the token still works after the user is gone. Best effort: its failure is reported and is not fatal.
 * 5. Sign out on this device and `forget()` the sync record. What is stored on this device stays, as after any sign-out. Only then is the
 *    "deletion under way" mark of this device cleared: it is set before the first `DELETE /me` and stays through a run that stops, so a sync
 *    that meets the API's refusal for this account (the marker of docs/api.md) knows it is this deletion's, and keeps the session for it.
 *
 * A failure stops the run and says where. Running again is always safe: `DELETE /me` can be repeated, and a run that already got
 * through step 2 starts at step 3, since a `DELETE /me` that finds nothing answers `done` at once and the data is not looked for again.
 */

import { REGION, getAccessToken, readConfig, signOut } from "./auth";
import { clearDeleting, forget, markDeleting, readApiBase, suspend } from "./sync";

/** The API's own rules for a wait: a `Retry-After` is honoured up to this long. */
export const RETRY_AFTER_CAP_MS = 60_000;
export const BACKOFF_BASE_MS = 1000;
export const BACKOFF_CAP_MS = 30_000;
/** `DELETE /me` is a heavy route, held to a call a second (docs/api.md, Limits): the next page waits this long. */
export const PAGE_PACE_MS = 1000;
/** Failures in a row, in one step, before the step gives up. A success starts the count again. */
export const ATTEMPTS = 5;
/** Requests to the API in one run, successes and retries together. An account holds at most a few thousand rows, 200 a call. */
export const MAX_REQUESTS = 120;
export const REQUEST_TIMEOUT_MS = 30_000;

export type Step = "suspending" | "data" | "account" | "check" | "signingOut";

/** What the page is told as the run goes: where it is and how many rows the account has lost so far. */
export interface Progress {
  step: Step;
  deleted: number;
}

export type Reason = "signedOut" | "unreachable" | "busy" | "refused" | "badResponse" | "unavailable";

export type Outcome =
  | {
      ok: true;
      deleted: number;
      /** Whether the check of step 4 ran to its end. When it did not, an entry published in the last moment may remain. */
      checked: boolean;
    }
  | {
      ok: false;
      /** Where it stopped: `data` (step 2 and before: the sign-in account was not touched) or `account` (step 3: the data is gone, the sign-in account is not). */
      stage: "data" | "account";
      reason: Reason;
      /** A short machine code, letters only: the API's `error.code` or the user pool's exception name. Never text from a response. */
      code?: string;
      deleted: number;
    };

export interface DeleteEnv {
  /** The API's base URL, with no trailing slash; `undefined` when the site was built without it. */
  baseUrl: string | undefined;
  /** The region of the user pool: `eu-central-1`. `undefined` when it is not known. */
  region: string | undefined;
  getAccessToken: () => Promise<string | undefined>;
  suspend: () => Promise<void>;
  forget: () => void;
  /** Remembers on this device that the deletion of the account of `token` is under way (sync.ts `markDeleting`). Set before the first `DELETE /me`. */
  beginDeleting: (token: string) => void;
  /** Forgets it: the deletion went through. */
  endDeleting: () => void;
  /** Ends the session on this device (auth.ts), without leaving the page: the page has more to say. */
  signOut: () => void;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  progress?: (progress: Progress) => void;
}

/** The address of the user pool's API in a region. */
export const userPoolUrl = (region: string): string => `https://cognito-idp.${region}.amazonaws.com/`;

const TARGET = "AWSCognitoIdentityProviderService.DeleteUser";

/** Whether a deletion can be done by this build at all: it needs the API's address and the region of the pool. */
export const isAvailable = (env: Pick<DeleteEnv, "baseUrl" | "region">): boolean =>
  env.baseUrl !== undefined && env.baseUrl !== "" && env.region !== undefined && REGION.test(env.region);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A code of letters, digits, `_` and `.`: the only part of an answer that is ever shown. */
const shortCode = (value: unknown): string | undefined => (typeof value === "string" && /^[A-Za-z0-9_.]{1,60}$/.test(value) ? value : undefined);

/** The API's `error.code`. */
const apiCode = (body: unknown): string | undefined => (isObject(body) && isObject(body["error"]) ? shortCode(body["error"]["code"]) : undefined);

/** The user pool's exception: `__type` is `NotAuthorizedException`, or `com.amazonaws.…#NotAuthorizedException`. */
const poolCode = (body: unknown): string | undefined => {
  const type = isObject(body) && typeof body["__type"] === "string" ? body["__type"] : "";
  return shortCode(type.slice(type.lastIndexOf("#") + 1));
};

class Stop extends Error {
  constructor(
    readonly reason: Reason,
    readonly code?: string,
  ) {
    super(reason);
  }
}

const backoff = (attempt: number): number => Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt);

const retryAfter = (response: Response, attempt: number): number => {
  const header = Number(response.headers.get("retry-after"));
  return Number.isFinite(header) && header > 0 ? Math.min(RETRY_AFTER_CAP_MS, header * 1000) : backoff(attempt);
};

/** The user pool says these when the user is gone, or when the token it was given no longer stands for one. */
const GONE = new Set(["UserNotFoundException", "NotAuthorizedException"]);
/** The user pool says these for a moment's trouble: a wait and another try. */
const TRANSIENT = new Set(["TooManyRequestsException", "LimitExceededException", "InternalErrorException", "ServiceUnavailableException"]);

/** A deletion over `env`. The page's own is at the bottom; a test makes one with fakes. One run at a time: call `run` again to try again. */
export function createDeleteAccount(env: DeleteEnv) {
  let deleted = 0;
  /** Step 2 ended with `done`: a run that starts now begins at step 3. */
  let dataGone = false;
  let running = false;
  /** The page's one suspension, kept so that a later run does not ask for the sync's lock again. */
  let suspension: Promise<void> | undefined;

  const tell = (step: Step): void => env.progress?.({ step, deleted });

  /** `DELETE /me` until `done`, reporting `step`. Throws `Stop` for anything that does not pass. */
  async function deleteData(step: Step = "data"): Promise<void> {
    let requests = 0;
    let failures = 0;
    let unauthorized = false;
    for (;;) {
      if (requests++ >= MAX_REQUESTS) throw new Stop("busy", "too_many_requests");
      const token = await env.getAccessToken();
      if (token === undefined) throw new Stop("signedOut");
      env.beginDeleting(token);
      let response: Response;
      try {
        response = await env.fetch(`${env.baseUrl}/me`, {
          method: "DELETE",
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        if (++failures >= ATTEMPTS) throw new Stop("unreachable");
        await env.sleep(backoff(failures - 1));
        continue;
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
      if (response.ok) {
        if (!isObject(body) || typeof body["done"] !== "boolean" || typeof body["deleted"] !== "number") throw new Stop("badResponse");
        failures = 0;
        unauthorized = false;
        deleted += body["deleted"];
        tell(step);
        if (body["done"]) return;
        await env.sleep(PAGE_PACE_MS);
        continue;
      }
      if (response.status === 401 && !unauthorized) {
        unauthorized = true;
        continue;
      }
      if (response.status === 429 || response.status === 409 || response.status >= 500) {
        if (++failures >= ATTEMPTS) throw new Stop("busy", response.status === 429 ? "too_many_requests" : apiCode(body));
        await env.sleep(retryAfter(response, failures - 1));
        continue;
      }
      throw new Stop(response.status === 401 ? "signedOut" : "refused", response.status === 401 ? undefined : apiCode(body));
    }
  }

  /** One `DeleteUser` call. Resolves for success, and with the pool's exception name for a refusal; throws `Stop` when it cannot be answered. */
  async function deleteUser(token: string): Promise<string | undefined> {
    for (let failures = 0; ; ) {
      let response: Response;
      try {
        response = await env.fetch(userPoolUrl(env.region as string), {
          method: "POST",
          headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": TARGET },
          body: JSON.stringify({ AccessToken: token }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch {
        if (++failures >= ATTEMPTS) throw new Stop("unreachable");
        await env.sleep(backoff(failures - 1));
        continue;
      }
      if (response.ok) return undefined;
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
      const code = poolCode(body);
      if ((response.status >= 500 || (code !== undefined && TRANSIENT.has(code))) && ++failures < ATTEMPTS) {
        await env.sleep(retryAfter(response, failures - 1));
        continue;
      }
      return code ?? `http_${response.status}`;
    }
  }

  /**
   * Step 3. The user pool saying the user is gone (`UserNotFoundException`, or `NotAuthorizedException` for a token that is revoked after an
   * earlier `DeleteUser` that did go through) is the answer we want, but it is also what an expired token says. So: with a token that is not
   * the one just refused, once more; otherwise it counts only when `DELETE /me` is still answered for this token, which a session that has
   * really ended would not be.
   */
  async function deleteAccountUser(): Promise<void> {
    let token = await env.getAccessToken();
    if (token === undefined) throw new Stop("signedOut");
    let code = await deleteUser(token);
    if (code === undefined) return;
    if (!GONE.has(code)) throw new Stop("refused", code);
    const fresh = await env.getAccessToken();
    if (fresh !== undefined && fresh !== token) {
      token = fresh;
      code = await deleteUser(token);
      if (code === undefined) return;
      if (!GONE.has(code)) throw new Stop("refused", code);
    }
    try {
      await deleteData("check");
    } catch (error) {
      throw error instanceof Stop && error.reason === "signedOut" ? new Stop("signedOut", code) : new Stop("refused", code);
    }
  }

  return {
    /** Whether the run that failed last got through step 2: the page says so, and `run` then goes straight to step 3. */
    dataGone: (): boolean => dataGone,

    /** Rows the account has lost so far, across the runs of this page. */
    deleted: (): number => deleted,

    /** Runs the steps. Never throws, and a second call while one goes on gets the answer "busy" without doing anything. */
    async run(): Promise<Outcome> {
      if (running) return { ok: false, stage: dataGone ? "account" : "data", reason: "busy", deleted };
      running = true;
      try {
        if (!isAvailable(env)) return { ok: false, stage: "data", reason: "unavailable", deleted };
        let stage: "data" | "account" = "data";
        try {
          tell("suspending");
          try {
            await (suspension ??= env.suspend());
          } catch {
            suspension = undefined;
            throw new Stop("unavailable", "suspend");
          }
          if (!dataGone) {
            tell("data");
            await deleteData();
            dataGone = true;
          }
          stage = "account";
          tell("account");
          await deleteAccountUser();
        } catch (error) {
          const stop = error instanceof Stop ? error : new Stop("refused");
          return { ok: false, stage, reason: stop.reason, code: stop.code, deleted };
        }
        let checked = true;
        try {
          tell("check");
          await deleteData("check");
        } catch {
          checked = false;
        }
        tell("signingOut");
        env.signOut();
        env.forget();
        env.endDeleting();
        // This account is gone: a run after another sign-in, in another tab, is a new account's, and starts at its data.
        const total = deleted;
        dataGone = false;
        deleted = 0;
        return { ok: true, deleted: total, checked };
      } finally {
        running = false;
      }
    },
  };
}

export type DeleteAccount = ReturnType<typeof createDeleteAccount>;

/** The page's own: the API's address and the region the build wrote into the page, the page's sign-in and sync. `undefined` when it is not possible here. */
export function pageDeletion(progress?: DeleteEnv["progress"]): DeleteAccount | undefined {
  if (typeof document === "undefined") return undefined;
  const env: DeleteEnv = {
    baseUrl: readApiBase(document),
    region: readConfig(document, location.origin)?.region,
    getAccessToken,
    suspend,
    forget,
    beginDeleting: markDeleting,
    endDeleting: clearDeleting,
    signOut: () => signOut({ stay: true }),
    fetch: (input, init) => fetch(input, init),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    progress,
  };
  return isAvailable(env) ? createDeleteAccount(env) : undefined;
}
