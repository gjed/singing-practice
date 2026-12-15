# Privacy and deleting an account

What the site keeps about a visitor, who can see it and how it is deleted ([#33](https://github.com/gjed/singing-practice/issues/33)).
The visitor reads the privacy page (`/privacy/`, `site/layouts/privacy.html`, its text in `site/i18n/en.toml` and `it.toml` under
the `privacy` prefix); this file is for the maintainer: what the page promises, where each promise comes from, and what to
change when the stack does.

## The page

It is a page to read, with no script: short sections in plain words, in English and Italian, with no legal wording. It says:

- Signing in is optional, and without it nothing leaves the device (the library, the player, recordings, plans and range are in
  the browser). There is no analytics, advertising or tracking code, and the site sets no cookies itself.
- That the first karaoke copy downloads a model of about 67 MB from the site itself and keeps it, and that the song is processed
  in the tab and never sent.
- What an account holds: the email address (kept by the user pool, never by the API, never shown), the synced items, the display
  name (public), the published exercises (public), the reports the visitor made and the counters that limit use, and the short
  request logs.
- Who sees what: the public sees only the display name, title, text and date of a visible entry; a report names nobody.
- Where it runs: AWS in `eu-central-1` (Cognito, DynamoDB, API Gateway, Lambda, SES), and GitHub Pages for the pages.
- How long: until the visitor deletes it, tombstones included.
- That other devices still signed in stop syncing for about an hour and a quarter after a deletion, and that the service keeps a
  small record for that time (the account's number and the time of the deletion only).
- How to delete it, what that removes and leaves, **that the table keeps point-in-time backups for 35 days** so deleted rows can
  survive in the provider's backups for that long, and that closing the page mid-deletion is recovered by signing in and
  pressing Delete again.
- How to take a copy, and how to reach the maintainer: the GitHub issues of the repository. There is no address, no legal
  entity and no claim of compliance with any regulation, because the repository states none. If you add one, add it here and
  to the page together.

It is linked from the footer of every page, from the Account section (above the sign-in button, in its small print, or in one
sentence when the build has no API), from Settings and from the confirmation step of Delete my account.

### Keep it true

Every claim comes from a file. When one of these changes, revise the page in the same pull request.
`site/test/privacy.test.ts` checks the ones marked _test_.

| Claim on the page                                                              | Source                                                                                             |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Signing in is optional; what works without it                                  | [auth.md](auth.md), `site/assets/js/auth.ts`                                                       |
| Which items sync, which stay on the device                                     | `ADAPTERS` in `site/assets/js/sync.ts`; `syncLocalHint` in `site/i18n/en.toml`; [sync.md](sync.md) |
| No analytics, advertising, tracking or cookies (_test_)                        | `site/layouts` and `site/assets/js`: nothing of the kind is in them                                |
| Microphone audio is processed in the browser                                   | `pitchPrivacy` in `site/i18n/en.toml`                                                              |
| Karaoke copy: model from this site, song never leaves the tab (_test_)         | `MODEL_URL` in `site/assets/js/vocal-worker.ts`; [shell.md](shell.md#taking-the-vocal-out)         |
| The email address is kept by the user pool, never by the API                   | [api.md](api.md#profile); `username_attributes` in `infra/cognito.tf`                              |
| Sign-in emails go out through SES                                              | `infra/ses.tf`, `email_configuration` in `infra/cognito.tf`                                        |
| The display name and published exercises are public                            | [api.md](api.md#gallery)                                                                           |
| What a report is, and that it names nobody to the owner                        | [api.md](api.md#moderation)                                                                        |
| Rate-limit counters                                                            | [api.md](api.md#limits)                                                                            |
| Logs: what they hold, 14 days (_test_)                                         | `access_log_settings` in `infra/apigateway.tf`; `api_log_retention_days` in `infra/variables.tf`   |
| Runs in `eu-central-1` on Cognito, DynamoDB, API Gateway, Lambda, SES (_test_) | `region` in `infra/locals.tf`; `infra/*.tf`                                                        |
| Pages are served by GitHub Pages                                               | `baseURL` in `site/hugo.toml`; the release workflow                                                |
| Deleted rows survive in backups for up to 35 days (_test_)                     | `point_in_time_recovery` in `infra/dynamodb.tf`                                                    |
| Other devices stop syncing for an hour and a quarter; the record kept (_test_) | [api.md](api.md#the-deleted-account-marker); `DELETED_MARKER_MS` in `api/src/limits.ts`; its `ttl` |
| What Delete my account removes, in which order                                 | [api.md](api.md#delete-me); `site/assets/js/delete-account.ts`; below                              |
| The backup file's contents; recordings as a zip                                | `createBackup` in `site/assets/js/storage.ts`; [shell.md](shell.md#settings)                       |
| Where to reach the maintainer                                                  | The issues of the repository: `https://github.com/gjed/singing-practice/issues`                    |

If the stack changes where the data is kept, who processes it (a new service, a new log, analytics) or for how long, the
page and the table above change with it. A page that is wrong is worse than none.

## Delete my account

In the Account section of Settings, signed in, when the build has the API's address and the user pool's region
([auth.md](auth.md#build-time-values)): a **Delete my account** button opens an inline confirmation (not `window.confirm`, which
cannot be styled, announced or translated reliably). The step says in plain words what will be deleted and what will not, offers
**Download a backup of this device first** (the same backup as the different-account question of [sync.md](sync.md)), and asks for a
second, explicit action: **Delete everything and my account** next to **Cancel**. Cancel has the focus when the step opens
and gets it back to the button on cancelling; at the end of a deletion the focus goes to the status line. Progress and the result are
one `role="status"` line, the same one the Account section uses for signing in. The buttons use `aria-disabled` while it runs, not
`disabled`, which would drop the focus.

The code is `site/assets/js/delete-account.ts` (no DOM: `createDeleteAccount(env)` over a fake fetch, token source, sync, auth and
clock, as `createAuth` and `createSync` are) and `delete-view.ts` (the button, the step and the line, over parts a test can stand in
for). The steps run in this order, and the order is the point:

1. **`suspend()`** the sync ([sync.md](sync.md#for-deleting-an-account-33)): nothing of this site writes after it, in this tab or
   in another (the lock of the runs is held until the page goes or, after a deletion that went through, until `forget()` releases it
   in step 5, so a tab that signs in again as a new account can sync). It is asked once per page: a second request for the lock would wait
   behind the first for ever, so **Try again** does not suspend again. A success forgets that the data was deleted, so a later run on
   this page, for an account signed in afterwards, starts at its data.
1. **`DELETE /me`** with the access token, repeated until `done` is `true` ([api.md](api.md#delete-me): at most 200 rows a
   call), with a pause of a second between calls (the route is held to one a second). A `429`, a `503` (with its `Retry-After`, up to
   a minute), a `409` and a network failure wait and go on, five in a row at most (a success starts the count again) and 120 requests
   in all; a `401` asks for the token once more; anything else stops. The status line counts the items removed so far.
1. **Only when step 2 is done**, the Cognito user is deleted with the user pool's `DeleteUser`: a `POST` to
   `https://cognito-idp.<region>.amazonaws.com/` with `X-Amz-Target: AWSCognitoIdentityProviderService.DeleteUser`,
   `Content-Type: application/x-amz-json-1.1` and the body `{"AccessToken": "<access token>"}`. The scope
   `aws.cognito.signin.user.admin` that the site asks for at sign-in is what allows it. Doing it before step 2 is over would leave data
   that nobody can reach or delete, so it is never done.
1. **One more `DELETE /me` loop**, the check [api.md](api.md#delete-me) describes: the index that finds the published entries lags the
   table by a moment, so an entry published just before can be missed by the first pass, and the access token still works for an hour
   after the user is gone. Best effort: if it cannot run, the line says so and the deletion still ends.
1. **`signOut({ stay: true })` and `forget()`.** The session ends on the device and the other tabs sign out through the
   session's own broadcast; the sync record goes and the sync lock is released. The page stays, since the managed login session belongs to a user who is gone
   and the page has a sentence to show. Everything stored on the device stays, as after signing out.

### Other devices after a deletion

The user pool's access token works for up to an hour after the Cognito user is gone, and the API's authorizer cannot tell. So the
first call of `DELETE /me` writes a **deleted-account marker** ([api.md](api.md#the-deleted-account-marker)), and from then on every
route that writes answers `403 account_deleted` until the marker expires, which is an hour and a quarter after the last call. A
device that is still signed in is signed out at its next write ([sync.md](sync.md#when-the-account-was-deleted-on-another-device)),
and its stored data stays. Without the marker, such a device could store rows for an account nobody can sign in as again, which
nobody could delete.

The marker is one row in the account's partition with the account's id (a random number the user pool made, not the email address),
the time of the deletion and the time it stops counting. The table's time to live removes it afterwards, within hours and
sometimes a day or two later. It is the only thing the deletion leaves, the privacy page says so, and the point-in-time statement
stays true as written: the marker is a row of the same table, so it too can sit in the 35 days of backups, like the rows deleted before it.
If the deletion did not reach the user pool, the marker blocks the account's writes for up to that hour and a quarter; running the
deletion again finishes it. The device that began the deletion remembers it (`singing-practice-device.deleting`, set before the first
`DELETE /me` and cleared after the sign-out of a deletion that went through), so when its own sync meets the refusal it keeps the session and
says to press Delete my account again, instead of signing out like the other devices: that is what lets the page's "sign in again and
press Delete my account again" work within the hour and a quarter ([sync.md](sync.md#when-the-account-was-deleted-on-another-device)).

### Where the region comes from

The user pool's API is at `cognito-idp.<region>.amazonaws.com`, and the site must know the region. It reads it from the managed login
address it already has (`https://<prefix>.auth.<region>.amazoncognito.com`, `regionOf` in `auth.ts`), so there is no second value to keep
in step with `local.region` in `infra/locals.tf`. The stack uses a prefix domain and no custom one ([auth.md](auth.md)). An address
that does not carry a region (a custom domain) leaves the Delete button out and the rest of the Account section as it is; the
fix then is a `region` value in `[params.auth]` that `readConfig` reads before it derives one.

### When something fails

- **Step 2 fails** (or step 1): the sign-in account is untouched, and the line says so, and that sync stays off in every tab of this
  browser until this page is reloaded (the lock is still held). The same button now reads **Try again** and runs from step 2, which is safe by the API's design.
- **Step 3 fails after step 2**, the worst case: the data is gone and the sign-in account remains. The line says exactly that, never
  that data is still there. **Try again** goes straight to step 3 (a `DELETE /me` that finds nothing answers `done` at once).
- **The user pool says the user is gone** (`UserNotFoundException`, or `NotAuthorizedException` for a token revoked after an earlier
  `DeleteUser` that went through) is success **only after a fresh `DELETE /me` has been answered** for the same token: an expired token
  says `NotAuthorizedException` too. A token that has expired meanwhile is asked for again once (`getAccessToken()` refreshes it);
  a session that has really ended asks the visitor to sign in again and press Delete again.
- **The page closes between steps 2 and 3**: nothing is left that cannot be recovered. Signing in again and pressing Delete again
  does step 2 (which finds nothing) and step 3. The privacy page says so.
- The page shows only a short code of an answer (the API's `error.code`, the user pool's exception name, letters and digits only),
  never text from a response.

### What the tests cover

`site/test/delete-account.test.ts` runs the flow in order against `FakeApi` with a `DELETE /me` that follows [api.md](api.md) (200 rows a
call, `{ deleted, done }`, the owner index lagging) and a fake user pool: the user pool is called only after `done`, with the access
token, the target header and the region; more than 200 rows; `429`, `503` with `Retry-After`, `409` and a network failure retried; a
hard failure never reaching the user pool; a failure in step 3 and **Try again** skipping to it; the token expiring between steps; the
pool saying the user is gone; `suspend()` first and no item write after it in this tab or a second tab sharing the lock (a real
`createSync` in each); `signOut` and `forget` last and only on success. `account.test.ts` covers the confirmation step's focus and Cancel,
and the markup; `auth.test.ts` the region; `privacy.test.ts` the page, its links and the claims above.

What they cannot prove is that nothing is left **in the table**: that is `api/test/account.test.ts` (every item, tombstone, counter,
profile, report and gallery entry of the caller, hidden ones included, found every way, and the marker that stays, with its
expiry, that every write route refuses while it lasts and that no read route does). The `FakeApi` of the site's tests refuses an
account's writes the same way, so the flow is also shown not to be refused by the marker its own first call wrote. And the browser's call to the user pool, which
has to pass CORS, cannot be tried offline: after a release, delete a throwaway account against the real stack.
