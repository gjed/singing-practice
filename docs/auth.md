# Sign-in

The site can sign a visitor in with the Cognito user pool of `infra/cognito.tf`. Signing in is optional: every feature
that exists today works signed out, and the later ones that need an account (sync, the gallery, deleting an account:
[#31](https://github.com/gjed/singing-practice/issues/31), [#32](https://github.com/gjed/singing-practice/issues/32),
[#33](https://github.com/gjed/singing-practice/issues/33)) will ask for it where they need it. The sign-in itself is
the authorization code flow with PKCE against managed login, which offers a passkey, an email one-time code and a
password ([infra.md](infra.md#sign-in-methods)).

The code is in `site/assets/js/auth.ts`. It has no DOM and no engine imports, so any page can import it cheaply, like
`store-keys.ts`. The callback pages and the Account section of the settings page are small scripts on top of it:
`auth-callback.ts` and `account.ts`.

## Build-time values

Two values come from the stack, and the site is built with them. They are the `[params.auth]` table of
`site/hugo.toml`, empty until the stack is applied:

```toml
[params.auth]
  loginBaseUrl = ""   # managed_login_base_url
  clientId = ""       # app_client_id
```

Read them with `tofu -chdir=infra output` ([infra.md](infra.md#after-the-apply-the-sign-in-values)). Neither is secret.

- **Production.** Put the two values in `site/hugo.toml` and merge. The release workflow builds the site with `make site`,
  which reads that file, so nothing in the workflow changes. The next release is the first one with sign-in.

- **Locally.** Hugo reads params from the environment, which leaves the file alone:

  ```sh
  HUGO_PARAMS_AUTH_LOGINBASEURL=https://<prefix>.auth.eu-central-1.amazoncognito.com \
  HUGO_PARAMS_AUTH_CLIENTID=<app client id> make site-serve
  ```

While either value is empty the site has **no sign-in at all**: the build writes no configuration into the pages, the
settings page has no Account section and loads no sign-in script, and `isConfigured()` is `false`. The only trace is
the two callback pages, which nothing links to.

`[params.api] baseUrl` is the address of the API ([#30](https://github.com/gjed/singing-practice/issues/30), `api_url` of
`tofu -chdir=infra output`, with no trailing slash). Sync across devices reads it ([sync.md](sync.md)): the build writes it into
the page configuration next to the two values above, and only with them, and while it is empty the site does not sync.

### The user pool's region

Deleting an account calls the user pool's own API, `https://cognito-idp.<region>.amazonaws.com/`, so the site needs the pool's
region. It is not a value of its own: `readConfig` takes it from `loginBaseUrl`, the managed login address of a prefix domain,
`https://<prefix>.auth.<region>.amazoncognito.com`, and the stack has no custom domain ([cognito.tf](../infra/cognito.tf)). So it
cannot drift from `local.region` in `infra/locals.tf`. It must look like a region (`^[a-z]{2}-[a-z]+-[0-9]$`). An address that carries
none (a custom domain such as `https://auth.example.com`) leaves `region` undefined, and then the Account section has no
**Delete my account** button and is otherwise unchanged. If the pool ever gets a custom domain, add a `region` value to
`[params.auth]` and read it in `readConfig` before deriving one.

### URLs

The build puts the paths of the page's own language, under the site's base path, into every page
(`layouts/_partials/auth-config.html`); the script adds the origin of the page. Cognito rejects any URL that the app
client does not list exactly, and these are the defaults of `cognito_callback_urls` and `cognito_logout_urls` in
`infra/variables.tf`:

| Language | Callback (`redirect_uri`)                                   | Sign-out (`logout_uri`)                       |
| -------- | ----------------------------------------------------------- | --------------------------------------------- |
| Italian  | `https://gjed.github.io/singing-practice/auth/callback/`    | `https://gjed.github.io/singing-practice/`    |
| English  | `https://gjed.github.io/singing-practice/en/auth/callback/` | `https://gjed.github.io/singing-practice/en/` |

`http://localhost:1313/singing-practice/auth/callback/` and `http://localhost:1313/singing-practice/` are listed for
`make site-serve`, which serves the site under the same base path. If the pages move, change the variables in the same
pull request. The sign-out URL is the home page of the page's language on purpose: the home page of the default
language redirects to the stored language ([languages.md](languages.md)), and Cognito's `/logout` leaves no same-site
referrer, so a visitor of the English site signing out lands on the English home page and not on the browser's
guess.

## The flow

1. **Sign in.** `signIn()` makes a random PKCE verifier (32 bytes from `crypto.getRandomValues`, base64url) and its S256
   challenge (WebCrypto, no library), a random `state`, and keeps the verifier, the state, the callback URL and the page to
   come back to in `sessionStorage` (below). It then goes to
   `<loginBaseUrl>/oauth2/authorize` with `response_type=code`, `client_id`, `redirect_uri`, `scope=openid email aws.cognito.signin.user.admin`, `state`, `code_challenge_method=S256`, `code_challenge` and `lang` set to the page's
   language, `it` or `en`, both of which managed login supports.
1. **Create an account.** `signUp()` is the same, to `<loginBaseUrl>/signup` instead: managed login's sign-up page takes "a direct
   link with the same parameters as `/oauth2/authorize`" (the AWS documentation of the [managed login
   endpoints](https://docs.aws.amazon.com/cognito/latest/developerguide/managed-login-endpoints.html)). One private function builds both URLs
   from the same query, so they cannot drift (`signUpUrl` is `authorizeUrl` with another path), and both keep the same pending record in
   `sessionStorage`, so the callback below completes after either. Once the visitor has entered the confirmation code that Cognito sends,
   managed login is expected to finish the sign-in and send the browser to the callback with a code, as after a sign-in. That step, and the
   email, cannot be tried offline: the first real sign-up is its test (see below).
1. **Callback.** Cognito sends the browser to the callback page with `?code=…&state=…`. The page takes the query out of
   the address bar at once, then compares `state` with the one this tab sent, exchanges the code with a `POST` to
   `<loginBaseUrl>/oauth2/token` (`grant_type=authorization_code`, `client_id`, `code`, `redirect_uri`,
   `code_verifier`; a public client sends no secret and the endpoint allows cross-origin requests), stores the session
   and goes back with `location.replace`, so the callback is not in the history. The pending sign-in is deleted before
   the code is sent, so a reload does not exchange it twice.
1. **An error.** `?error=` from Cognito (the user cancelled, a server error), a `state` that does not match, a sign-in
   that took more than ten minutes, a refused code or an unreachable endpoint show one short message in the page's
   language and a link back, either to the page the visitor came from or to the settings page. Nothing on the page
   starts another sign-in, so it cannot loop. Only a short code of letters from `error` is ever shown. `error_description`
   is not, since it is text from the address bar.
1. **Refresh.** `getAccessToken()` returns the stored access token while it has more than two minutes left, and
   otherwise refreshes first (`grant_type=refresh_token`). The access and id tokens last an hour and the refresh token
   30 days (`infra/cognito.tf`). A visitor stays signed in across visits for up to 30 days after signing in: rotation
   does not extend that window, since each new refresh token is valid only for what was left of the first one. After
   that the next call finds the refresh refused and signs out cleanly, and the visitor signs in again.
1. **Sign out.** `signOut()` clears the session on this device, tells the other tabs, sends a best-effort
   `POST /oauth2/revoke` of the refresh token (the app client enables token revocation), and goes to
   `<loginBaseUrl>/logout?client_id=…&logout_uri=<sign-out URL>`, which ends the managed login session in the browser
   and lands on the home page of the language.

### Refresh across tabs

The app client rotates refresh tokens: every refresh returns a new one and retires the old one, with a 10 second grace
(`refresh_token_rotation` in `infra/cognito.tf`). Two tabs refreshing together must not both spend the same token, or the
second would be refused and sign the visitor out on a device that is signed in.

- Refreshes in one tab share one request.
- Across tabs the refresh runs inside a [Web Lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) named
  `singing-practice-device.refresh`. The tab that gets the lock **reads the stored session after it holds it**, so a
  tab that waited finds the tokens the first one stored, sees they are fresh and sends nothing.
- Without `navigator.locks` (a browser older than 2022, or a page that is not in a secure context) the refresh runs
  unlocked. That is safe enough, and not a guess: after its request each tab re-reads the stored session, and if
  another tab stored a new refresh token meanwhile, that is the session and the answer of the request is dropped, so a
  refusal that is only the second spend does not sign anybody out; and Cognito's 10 second grace period lets the two
  requests that did overlap both succeed. The one cost is a request that was not needed.
- A refresh the pool **refuses** (`invalid_grant`, or any 400, 401 or 403: revoked, expired or already spent) signs out on
  this device, once, and `getAccessToken()` answers `undefined` from then on without asking again. A refresh that
  **fails for another reason** (offline, a timeout, a 5xx) keeps the session, answers with the stored token while it is
  still valid and `undefined` after, and does not try again for 30 seconds. Opening a page signed out, offline or with
  a stale token never throws and never waits for the network: `getSession()` reads storage only.

## Where the session lives

The tokens are a **store of their own**: `localStorage`, under `singing-practice-device.session`, as one JSON object
(`idToken`, `accessToken`, `refreshToken`, `expiresAt`). It is **not** in `STORES` or in `KEYS`, so it is never in the
backup file (`createBackup`), a restore can neither write nor clear it (a restore leaves it as it is, signed in or not),
and it is never logged. `storage.test.ts` checks all of that. The key has the prefix of the device-only keys, like the
latency measurement, not the `singing-practice.` of the backed-up ones. The service worker only handles same-origin
`GET`s of pages and assets, so the tokens are never in its cache either.

The sign-in in progress (verifier, state, callback URL, return path) is in `sessionStorage` under
`singing-practice-device.sign-in`: it belongs to the tab that started the sign-in, which is the tab that comes back, and
two tabs signing in at once cannot overwrite each other.

**Why `localStorage`, and the XSS trade-off.** The refresh token has to survive a page load, indeed a browser restart,
for the visitor to stay signed in for 30 days, which rules out memory and `sessionStorage` (each new tab and each
restart would sign in again). An `HttpOnly` cookie would be safer but needs a backend that sets it, and the site is
static pages with no server of its own. So the tokens are readable by any script that runs on the origin. The honest
statement of the risk: **a cross-site scripting hole would let an attacker copy the refresh token and be that visitor
for up to 30 days**, which `signOut()` (revocation) ends early. What keeps that unlikely:

- There is no third-party script. Every script is built from this repository, loaded with a subresource integrity hash,
  and the one inline script (the language and theme init) is built from it too.
- Visitor text is shown with `textContent`. A shared exercise or an imported file is `.vex` text that the parser turns
  into data, and raw Strudel from a link or a file is never evaluated ([AGENTS.md](../AGENTS.md#security)).
- GitHub Pages cannot send response headers, so there is **no Content Security Policy** and the site does not pretend to
  have one: the player evaluates Strudel, which a strict `script-src` would block. If the site moves to a host that sets
  headers, a CSP is the next step.
- The tokens give access to a small thing: the visitor's own synced data and gallery entries, and (with the
  `aws.cognito.signin.user.admin` scope) the user pool API for their own account, including deleting it. There is no
  payment and no data of anybody else's.
- The access and id tokens last an hour, and the refresh token rotates, so a copy that is used is noticed by the next
  refresh of the real tab, which is refused.

The id token is **decoded** to show the address (`emailOf`), without checking its signature, and used for nothing else:
the API verifies tokens, the page does not.

### The way back

`signIn()` remembers the page the visitor was on in the pending record in `sessionStorage`, and the callback goes back
to it. A path is accepted only if it is a **path of this site**: it starts with one `/` and not `//` or `/\`, has no
backslash or control character, parses to the site's own origin, is under the site's base path, and is not a callback
page. It is checked when it is stored and again when it is used, since anything that runs in the page could have
written the record. Anything else becomes the home page of the language. So a crafted link cannot send a visitor
anywhere else, because the return path is never taken from the address of the callback or of the authorize request,
only from the tab's own storage.

## Which token the API gets

**The access token**, as `Authorization: Bearer <token>`. Later lanes (the API, sync, the gallery) must use
`getAccessToken()` and not the id token. The reasons:

- It is the credential for a resource server, and the one the `aws.cognito.signin.user.admin` scope is on: it is also what
  calls the user pool API to delete the account ([#33](https://github.com/gjed/singing-practice/issues/33)), so one token
  serves both.
- It carries no email address and no profile. The id token is for the page, to show who is signed in.
- The HTTP API JWT authorizer of [#30](https://github.com/gjed/singing-practice/issues/30) accepts it with the stack's
  `issuer_url` and `app_client_id` as the audience: API Gateway compares the audience with the `aud` claim of an id token
  and with the `client_id` claim of an access token, so the same two values serve either, and the access token is the
  one that must be sent. A handler gets the user from `sub`.

## What later lanes import

```ts
import { getAccessToken, getSession, isConfigured, onChange, signIn, signOut, signUp } from "./auth";
```

| Export               | What it does                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isConfigured()`     | Whether the site was built with the sign-in values. When it is not, show nothing and call nothing.                                                 |
| `getSession()`       | `{ signedIn, email?, expiresAt? }` from storage: instant, no network, never throws.                                                                |
| `getAccessToken()`   | The access token, refreshed first when it is within two minutes of its end, `undefined` when signed out.                                           |
| `signIn(returnTo?)`  | Goes to managed login, and back to `returnTo` (a path of this site; the current page by default).                                                  |
| `signUp(returnTo?)`  | Goes to managed login's sign-up page with the same parameters, and back to `returnTo` signed in: the same callback and pending record as `signIn`. |
| `signOut(options?)`  | Signs out here, revokes the token and ends the managed login session. `{ stay: true }` does not leave the page for `/logout`.                      |
| `onChange(listener)` | Calls `listener(session)` when the session changes here, in another tab or by a refused refresh. Returns a function that stops it.                 |

A request that needs the account does this:

```ts
const token = await getAccessToken();
if (token === undefined) return; // signed out, or no valid token now: the feature stays off and the page keeps working
await fetch(url, { headers: { authorization: `Bearer ${token}` } });
```

`createAuth(env)` is the same module over a fake token endpoint, clock and storage, which is how `site/test/auth.test.ts`
tests it. A `401` from the API is not the module's business: ask `getAccessToken()` again, and if it answers `undefined`
the feature stays off.

## Trying it against the real pool

After the stack is applied and the two values are known:

```sh
HUGO_PARAMS_AUTH_LOGINBASEURL=<managed_login_base_url> HUGO_PARAMS_AUTH_CLIENTID=<app_client_id> make site-serve
```

Open <http://localhost:1313/singing-practice/settings/>, press **Create an account** in the Account section (or in the shell's account
entry), follow the sign-up page and enter the code that is sent to the address, and you come back to the page you were on, signed
in, with the address shown; or press **Sign in** with an account that exists. Cognito accepts any port on `localhost`. Reload and
open another tab: both stay signed in. **Sign out** ends the session and lands on the home page. Managed login follows
the page's language. The English pages (`/en/`) sign in locally only once
`http://localhost:1313/singing-practice/en/auth/callback/` and `http://localhost:1313/singing-practice/en/` are added to
`cognito_callback_urls` and `cognito_logout_urls`: Cognito ignores the port of a loopback URL but not its path, and the
defaults list only the Italian ones. The sign-in methods are the ones of [infra.md](infra.md#sign-in-methods):
the email-code sign-in works only once the emails go through SES.

The tests need none of this: `npm test --workspace site` runs the PKCE test vector of RFC 7636, the code exchange and the
refresh against a fake token endpoint, and the way back.

## Deleting the account

The Account section can delete the account: the data through `DELETE /me`, and then the Cognito user with the user pool's
`DeleteUser`, called from the browser with the visitor's own **access token** (the scope `aws.cognito.signin.user.admin` the site
asks for allows it; no server credential is involved). `DeleteUser` is a `POST` to `https://cognito-idp.<region>.amazonaws.com/` with
`X-Amz-Target: AWSCognitoIdentityProviderService.DeleteUser`, `Content-Type: application/x-amz-json-1.1` and the body
`{"AccessToken": "…"}`. The order of the steps, the failures and the tests are in [privacy.md](privacy.md#delete-my-account), and what
the site tells a visitor about what it keeps is the privacy page, also described there.

It ends with `signOut({ stay: true })`: the session is cleared and the refresh token revoked as usual, and the other tabs sign out
through the same storage event, but the browser is not sent to `/logout`, so the page can say that the account is deleted. The managed login session in the browser belongs to a user who no longer exists. Whether the pool then asks for a normal sign-in is one of
the two things to try once against the real stack, with the CORS of the `DeleteUser` call.

## What is not here

The gallery is a later issue, and imports the module above, as sync across devices already does ([sync.md](sync.md)). The callback
pages are Hugo content (`site/content/auth-callback.md` with the URL `auth/callback/`) and are in the service worker's
install list like every other page; the worker never handles an address that carries `code`, `state` or `error`
(`decide` in `offline.ts`) and never sees the pool's own requests, which are cross-origin.
