# API

The HTTP API behind sign-in: synced items for [#31](https://github.com/gjed/singing-practice/issues/31), the community
gallery for [#32](https://github.com/gjed/singing-practice/issues/32) and delete my data for
[#33](https://github.com/gjed/singing-practice/issues/33). The code is in `api/`, the infrastructure in
[infra/](../infra/README.md), and how to build and deploy it is in [docs/infra.md](infra.md). The site's side of the gallery is
described in [docs/gallery.md](gallery.md).

Examples use `$API` for the base URL (the `api_url` output, with no trailing slash) and `$TOKEN` for an access token.

## Auth

Every route needs a Cognito token except the two public gallery reads, `GET /gallery` and `GET /gallery/{id}`. Send the
**access token** of the site's app client:

```http
Authorization: Bearer <access token>
```

An HTTP API JWT authorizer checks the signature, the expiry, `iss` (the user pool) and the audience. The audience is the
site's app client: the id token carries it as `aud`, the access token as `client_id`, and the authorizer accepts either. Send
the access token, because it holds no email address, and the site holds it already (`aws.cognito.signin.user.admin`, for
the call that deletes the Cognito user; [docs/auth.md](auth.md) says the same). A missing, expired or wrong token is answered by the gateway with `401` and the
body `{"message":"Unauthorized"}`, not by the format below.

The owner of everything a call reads or writes is the token's `sub`. No route takes an owner from the path, the query or
the body, so a call cannot name another account's data; the tests in `api/test` check it.
A gallery entry or item that is not the caller's is answered as `404`, as one that does not exist.

The gateway allows browser calls from the site (`https://gjed.github.io`) and the local Hugo server
(`http://localhost:1313`) only, with the headers `Authorization` and `Content-Type`.

## Format

Bodies and answers are JSON, UTF-8. A request body is at most 512 KiB. Times are milliseconds since the epoch (`updatedAt`)
or ISO 8601 UTC (`publishedAt`).

An error is one shape, with a machine-readable `code`:

```json
{ "error": { "code": "bad_request", "message": "since must be a whole number from 0 to 9007199254740991" } }
```

| Status | `code`             | When                                                                                                                                   |
| ------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `bad_request`      | A malformed body, parameter, kind, id, time or cursor, or a display name that is not allowed.                                          |
| 401    | `unauthorized`     | No token (the gateway answers `{"message":"Unauthorized"}` before the handler is reached).                                             |
| 403    | `account_deleted`  | The account's deletion has begun, and this write is one of the routes listed under [Delete my data](#delete-my-data).                  |
| 404    | `not_found`        | No such entry, or it is not yours, or it is hidden and you are not its owner. A report of an entry that is yours, hidden or not there. |
| 409    | `conflict`         | Another write of the same account kept getting in first (5 tries). Try again.                                                          |
| 413    | `too_large`        | The body, a value or a `.vex` text is over its limit.                                                                                  |
| 422    | `invalid_vex`      | The `.vex` text has errors. `details` lists them, see below.                                                                           |
| 422    | `profile_required` | Publishing needs a display name first.                                                                                                 |
| 422    | `limit_reached`    | The account has the most items or published exercises it may keep.                                                                     |
| 429    | `rate_limited`     | The account did this too often: too many published in an hour or reports in a day. `Retry-After`.                                      |
| 429    | none               | Throttled by the gateway: `{"message":"Too Many Requests"}`. Wait and try again.                                                       |
| 503    | `unavailable`      | The table is out of capacity. Has `Retry-After: 2`. Try again shortly.                                                                 |
| 500    | `internal`         | Anything else. The message says nothing about the cause.                                                                               |

A `.vex` text that does not parse is `422`, with the parser's errors in `details`, each with a line and a column (1-based,
as `vex lint` reports them) and at most 20 of them:

```json
{
  "error": {
    "code": "invalid_vex",
    "message": "the .vex text has errors",
    "details": [{ "code": "unexpected-character", "line": 2, "column": 9, "message": "unexpected \"@\"" }]
  }
}
```

A `429` or a `503` is not a failure of the request: the site retries after a wait. The `429` of the handler (`rate_limited`) has
the error shape above and a `Retry-After` in seconds: how long until the account's window ends. The gateway's own `429` has
neither, and is the route being called too fast by everyone together.

## Limits

| What                                         | Limit                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| Request body                                 | 512 KiB                                                                  |
| One item's `value`, as JSON                  | 96 KiB                                                                   |
| `.vex` text of a `myExercises` item          | 64 KiB (the site's `MAX_TEXT`), and it must parse                        |
| Items in one batch                           | 25                                                                       |
| Items one account keeps (tombstones counted) | 5000                                                                     |
| `.vex` text of a published exercise          | 16 KiB, and it must parse                                                |
| Exercises one account keeps published        | 50, hidden ones included                                                 |
| Exercises one account publishes an hour      | 20 (`429 rate_limited`)                                                  |
| Reports one account makes a day              | 10 (`429 rate_limited`)                                                  |
| Reports from distinct accounts that hide     | 3                                                                        |
| Display name                                 | 2 to 32 characters                                                       |
| A page of changes                            | 1 to 100, default 50                                                     |
| A page of the gallery                        | 1 to 50, default 20                                                      |
| Request rate                                 | 2 a second a route, burst 5; 1 and 2 on the heavy ones (set in `infra/`) |

The heavy routes, held to 1 a second, are `POST /items/batch`, `PUT /profile`, `POST /gallery`, `POST /gallery/{id}/report`
and `DELETE /me`. The rate is for the route as a whole, not per user: the gateway cannot tell callers apart, and many users
share it. What one account may do is limited by the handler, not the gateway: 20 exercises published an hour and 10
reports a day. Each is counted in a **fixed window** that starts at the account's first call after the last window ended, so
at the turn of a window an account can spend two windows' worth in quick succession. A call that is over answers `429 rate_limited` with `Retry-After` set to the seconds left of the window. A call that changes nothing costs nothing: publishing
text that is already published, a refused request, a report that is repeated or of an entry that cannot be reported. Unpublishing does not
give an allowance back, so publishing and unpublishing in a loop is held to 20 an hour as well. The counts are one small row
for each account and limit, overwritten when the next window starts, and deleted with the rest of the account's data.

## Items: sync

An item is one value of the site, named `(kind, id)`, for the account. The `kind` is one of `language`, `mode`, `palette`,
`noteLabels`, `range`, `myExercises`, `favourites`, `routines`, `planned`, `myPlans`, `plan`, `pitchCheck` and `checkins`: the stores of
`site/assets/js/storage.ts` and the check-ins of the site's IndexedDB. `planned` is the planned instances of library plans, one item
each, with the instance's id; `myPlans` is the plans the singer wrote, one item each, with the plan's id; `plan` is the single choice of plan, item `_`, that versions before the planned instances synced, and a
device still on one of them does. An `id` is 1 to 64 letters, numbers, hyphens or
underscores. How the site cuts a store into items (one item per saved exercise, one item for a setting, with an id such as
`_`) is the site's choice, in [#31](https://github.com/gjed/singing-practice/issues/31).

The `value` is any JSON except `null`. **Only `myExercises` values are checked beyond their size and being JSON**: one
must be an object with the `.vex` in its `text`, and that text is parsed. The validators of the other kinds live in the
site, and a value this API cannot judge is not made up here. The `title`, `savedAt` and the rest of a `myExercises` value
are stored as sent.

**Last change wins.** Each change carries the client's `updatedAt`. It wins when it is above the stored item's `updatedAt`,
and loses when it is equal or below: a retry of the same change is not applied twice. A change that loses is not an
error, it answers `"applied": false` with what the server holds, and the client adopts that. A client clock more than a day
ahead of the server is refused (`400`), because its change would win every conflict afterwards.

**Deleting is a change.** `DELETE` leaves a tombstone (`"deleted": true`, no value) with its own `updatedAt` and cursor, so
other devices learn of the delete, and a later change with a higher `updatedAt` brings the item back. Tombstones are kept.

**The cursor.** Each change that wins gets the account's next cursor, a whole number that only grows, in the order the
writes happened. A reader that has seen cursor N has seen every change up to N: nothing is skipped, even when two devices
write at the same time. `GET /items?since=N` returns the changes after N. A device keeps the `cursor` the last page gave it,
which trails the newest change by up to 25 (see `GET /items`), so a device sees the same newest changes again on its next
call and applies them again, which is harmless.

### `GET /items`

The changes after a cursor, oldest first. Query: `since` (default 0, the whole account), `limit` (1 to 100, default 50).

```sh
curl -H "Authorization: Bearer $TOKEN" "$API/items?since=41&limit=2"
```

```json
{
  "items": [
    { "kind": "favourites", "id": "_", "updatedAt": 1796644800000, "deleted": false, "cursor": 42, "value": ["range/major-arpeggio"] },
    { "kind": "myExercises", "id": "x1", "updatedAt": 1796644801000, "deleted": true, "cursor": 43 }
  ],
  "cursor": 41,
  "more": false
}
```

`cursor` is the one to ask from next. While `more` is true it is the last item's. On the last page (`more` false) it trails
the last item by 25, the most a batch holds, and never goes below `since`; it is `since` when there is no item. The reason
is that DynamoDB can show a query some of the items of a transaction that is committing and not the others, so the newest
batch may be seen in part, and the next call must ask for it again. The device applies each change by last change wins, so a
change that comes twice does nothing the second time. `more` is true when there may be more after this page, and a page can
then come back empty: ask again from `cursor` until `more` is false. The read is strongly consistent, so a change a device
wrote is in the next read of any device.

### `PUT /items/{kind}/{id}`

Stores one value. Body: `{ "value": <JSON>, "updatedAt": <ms> }`.

```sh
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"value":{"low":"C3","high":"G4"},"updatedAt":1796644800000}' "$API/items/range/_"
```

```json
{ "kind": "range", "id": "_", "applied": true, "updatedAt": 1796644800000, "deleted": false, "cursor": 44, "latest": 44 }
```

The fields are the server's item after the call, whether the change `applied`, and the account's `latest` cursor. A `myExercises`
value whose `.vex` does not parse is `422 invalid_vex`.

### `DELETE /items/{kind}/{id}`

Deletes one item, leaving a tombstone. Query: `updatedAt` (required, ms), because a delete is a change like another.

```sh
curl -X DELETE -H "Authorization: Bearer $TOKEN" "$API/items/myExercises/x1?updatedAt=1796644801000"
```

The answer is as for `PUT`, with `"deleted": true`. Deleting an item the account never stored records a tombstone too.

### `POST /items/batch`

Up to 25 changes in one call, for the first sign-in (the device's data, in the backup format's stores, cut into items) and for
catching up. Body: `{ "items": [ { "kind", "id", "updatedAt", "value" } or { "kind", "id", "updatedAt", "deleted": true } ] }`.

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"items":[{"kind":"mode","id":"_","value":"dark","updatedAt":1796644800000},{"kind":"routines","id":"r1","updatedAt":1796644800000,"deleted":true}]}' \
  "$API/items/batch"
```

```json
{
  "results": [
    { "kind": "mode", "id": "_", "applied": true, "updatedAt": 1796644800000, "deleted": false, "cursor": 45 },
    { "kind": "routines", "id": "r1", "applied": true, "updatedAt": 1796644800000, "deleted": true, "cursor": 46 }
  ],
  "latest": 46
}
```

Every item is checked first and one bad item refuses the whole batch, with nothing stored. Each item is then decided by last
change wins, and the winners are written together in one transaction with consecutive cursors. An item that appears twice
in a batch is refused. A first sign-in with more than 25 items sends several batches, then pulls with `GET /items?since=0`
to receive what the server held.

## Profile

The public display name, the only thing about the account that other people see. The sign-in email address is never stored
by this API and never returned.

### `GET /profile`

```json
{ "displayName": "Alice Rossi" }
```

`displayName` is `null` until one is set.

### `PUT /profile`

Body: `{ "displayName": "Alice Rossi" }`. The name is normalised (Unicode NFC) and trimmed, 2 to 32 characters: letters,
combining marks and numbers, with single spaces, dots, underscores, apostrophes or hyphens between words, and starting with a
letter or a number. No `@`, so an address is never a name. The answer is `{ "displayName": "Alice Rossi" }`. The new name
is shown on every entry the account already published.

```sh
curl -X PUT -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"displayName":"Alice Rossi"}' "$API/profile"
```

Names are not unique. This API does not look for names that imitate another's.

## Gallery

An entry is a published `.vex` exercise. Its `status` is `visible` or `hidden`. A hidden entry is in no list and cannot be
read by anyone but its owner, who sees it flagged `hidden` in `GET /gallery/mine`. An entry is hidden by reports (see
[Moderation](#moderation)) or by the maintainer; a hidden entry has no `listPK`, so the public index does not hold it.

The id of an entry is a hash of its owner and its text. Publishing the same text again finds the entry, so a retry does not
duplicate it, and a hidden entry is not shown again by publishing it again: unpublishing a hidden entry leaves it in place
(see `DELETE /gallery/{id}`), so publishing the same text finds it, still hidden.

### `GET /gallery` (public)

The visible entries, newest first. No token. Query: `limit` (1 to 50, default 20), `cursor` (from the last page).

```sh
curl "$API/gallery?limit=2"
```

```json
{
  "entries": [
    {
      "id": "Zr3mK0p2VbQw9xYhL4tNcA",
      "displayName": "Alice Rossi",
      "title": "Scale up",
      "text": "{title: Scale up}\n{defaults: start=C3 end=G4 tempo=100 step=+1 direction=up}\n[I] 1 2 3 4 5\n",
      "publishedAt": "2026-12-07T12:00:00.000Z"
    }
  ],
  "cursor": "eyJwayI6IkdBTCNacjNtSzBwMlZiUXc5eFloTDR0TmNBIiwic2siOiJFTlRSWSJ9"
}
```

An entry shows the display name, the title, the `.vex` text and the publish time, and the id to read it by. Nothing that
identifies the account. `cursor` is opaque: pass it back as it came. It is present when there may be more, and the page after
it can be empty. The answer may be cached by the browser for 30 seconds.

### `GET /gallery/{id}` (public)

One visible entry: `{ "entry": { "id", "displayName", "title", "text", "publishedAt" } }`. `404` for an unknown, a malformed
or a hidden id.

### `POST /gallery`

Publishes `.vex` under the caller's display name. Body: `{ "text": "<.vex>" }`.

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"text":"{title: Scale up}\n[I] 1 2 3 4 5\n"}' "$API/gallery"
```

Answers `201` with `{ "entry": { "id", "displayName", "title", "text", "publishedAt", "status": "visible" } }`, or `200` and the
entry that exists when the same text is already published. `422 profile_required` without a display name, `422 invalid_vex`
for text with errors (with `details`), `413` over 16 KiB, `422 limit_reached` at 50 published.

### `GET /gallery/mine`

The caller's entries, newest first, hidden ones included and flagged: `{ "entries": [ { ..., "status": "hidden" } ] }`. This is
the only read that returns a hidden entry. The list is read from an index that lags the table by a moment, so an entry just
published may be missing for an instant: use the answer of `POST /gallery`.

### `POST /gallery/{id}/report`

Reports an entry. Body: `{ "reason": "offensive" }`, the reason one of `offensive`, `spam`, `broken` and `other`: there is no
free text, so the table never holds text from a reporter. Answers `204` with no body. Needs a token.

```sh
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"reason":"spam"}' "$API/gallery/Zr3mK0p2VbQw9xYhL4tNcA/report"
```

A visible entry of someone else is reported. `404` for an entry that is the caller's own, one that is hidden, one that does
not exist and an id that is malformed, with one answer for all of them, so nothing says whether an entry exists or is hidden. `400` for
a reason that is not on the list (checked before the entry is looked up). A second report of the same entry by the same
account is `204` and changes nothing: it does not count twice, and does not use up the day's allowance. `429 rate_limited`
after 10 reports in a day. A report that arrives as the entry is hidden by others is `404`, as the hidden entry is.

### `DELETE /gallery/{id}`

Unpublishes the caller's own entry: `204` with no body. `404` for an entry that is not the caller's, one that does not exist and
one already deleted, so nothing says whether another account's entry is there.

On a hidden entry it answers `204` and changes nothing: the entry stays, hidden, so that unpublishing and publishing the same
text again cannot undo a hide. It still counts among the 50 an account keeps published, and `GET /gallery/mine` still lists
it as `hidden`. Only [`DELETE /me`](#delete-me) removes it.

## Moderation

How an entry leaves the gallery, end to end:

1. A signed-in account reports a visible entry that is not its own, with a reason (`POST /gallery/{id}/report`). A report is
   a row in the **reporter's own** data, `REPORT#<entry id>`, with the reason, the time and when the entry was published. No
   route reads it: not the owner, not the reporter, not a list. The entry holds only a number, `reports`, that names nobody.
1. The write that records a report also moves that count by one, from the value it read, in one transaction. When the
   count reaches **3**, the same write sets the entry `hidden` and takes `listPK` and `listSK` away, so the public index no
   longer holds it. Two reports that arrive together cannot both count the same place: the one that finds the count moved reads
   again and decides again, so the entry is hidden once, by the third, and a report that comes after it is `404`.
1. A hidden entry is in no public list, read, page of the cursor or count. Its owner sees it in `GET /gallery/mine` with
   `status: "hidden"` and nothing else: not how many reports, not why, not by whom. The owner cannot bring it back:
   unpublishing it changes nothing (`204`), and publishing the same text again finds the hidden entry.
1. The maintainer restores a wrong hide with `vex admin restore <entry id>` ([docs/infra.md](infra.md)), and hides an entry
   without waiting for reports with `vex admin hide <entry id>`. Restoring shows the entry again at its own place in the
   publish order (not at the top) and sets its count to 0. The reports already made stay with their reporters, so **those
   accounts cannot report that entry again**: it takes three other accounts to hide it again, and a few accounts cannot
   hide an entry again and again by reporting it each time it is restored.

Three is the number because a single account, two that agree, or a mistake cannot take anyone's work out of the gallery, a hide
takes three sign-ups (each needs a verified email address) and a report allowance of 10 a day, while a small gallery
that waited for more would leave an offensive entry up. It is a constant, `REPORTS_TO_HIDE` in `api/src/limits.ts`.

Delete-my-data ([below](#delete-me)) leaves no report of the account behind: it takes each report the account made off the
count of its entry first, and deletes its row. Deleting the data is therefore not a way to report an entry twice: the count
stays the number of rows that exist. The reports on the account's own entries are only a count on the entries, deleted with
them. A report taken back from an entry that is already hidden does not show it again.

## Delete my data

### `DELETE /me`

Deletes every item (tombstones included), the profile, the rate-limit counts, the reports the caller made on other entries
(each taken off the count of its entry) and every gallery entry of the caller, hidden ones too. It does **not**
delete the Cognito user: the site does that afterwards, with the user's own access token and the scope
`aws.cognito.signin.user.admin` ([#33](https://github.com/gjed/singing-practice/issues/33)).

```sh
curl -X DELETE -H "Authorization: Bearer $TOKEN" "$API/me"
```

```json
{ "deleted": 200, "done": false }
```

A call removes at most 200 rows. `done: false` means it stopped there: call again, until `done` is `true`. It is safe to
repeat, and safe to retry after any failure halfway (a `503`, a closed tab): what is deleted stays deleted and nothing is
looked for twice, so no call needs undoing. The last call answers `{ "deleted": 0, "done": true }` when there was nothing left.

The gallery entries are not stored with the account's other data, and are found through the index by owner. That index lags
the table by a moment: an entry published in the instant before the call can be missed by it, and a call made after finds
it. The site calls until `done`, deletes the Cognito user, and treats a call that follows as the check.

### The deleted-account marker

The user pool's access token stays valid until it expires (an hour), and the gateway's JWT authorizer cannot know the Cognito
user is gone. A device that is still signed in could write after the deletion, and the rows would sit under a `sub` nobody can
sign in as, so nobody could delete them. So the first thing `DELETE /me` does, before it deletes anything, is write a marker
row in the account's partition (sort key `DELETED`): `deletedAt` (milliseconds) and `expiresAt` (epoch **seconds**, the table's
time-to-live attribute). Every call of `DELETE /me` writes it again, so a deletion of many calls stays marked. It lasts the
token's lifetime plus 15 minutes after the last call (`DELETED_MARKER_MS` in `api/src/limits.ts`), and the table's time to live
then removes it: DynamoDB does that some hours later and sometimes a day or two later, so the API compares `expiresAt` with the
time itself and does not take the row's presence for a marker once it has expired. The marker holds only the account's id and
those two times. It is not a synced item: it has no cursor, so `GET /items` never lists it, and `DELETE /me` leaves it and
does not count it, so a second call that finds nothing else still answers `{ "deleted": 0, "done": true }`.

While the marker has not expired, the routes that **write** answer `403` with the code `account_deleted`, before they look at
the request, and store nothing:

- `PUT /items/{kind}/{id}`, `DELETE /items/{kind}/{id}` (it writes a tombstone) and `POST /items/batch`
- `PUT /profile`
- `POST /gallery` and `POST /gallery/{id}/report`

```json
{ "error": { "code": "account_deleted", "message": "this account was deleted, so nothing more can be written to it" } }
```

Not refused: the reads (`GET /items`, `GET /profile`, `GET /gallery/mine`, which answer what is left, which is nothing),
`DELETE /gallery/{id}` (it only removes) and `DELETE /me` itself. A client takes the `403` as the end of the account: no retry.
The site signs the device out, see [docs/sync.md](sync.md#when-the-account-was-deleted-on-another-device). `router.ts` says for
each route whether it refuses, and `api/test/routes.test.ts` lists the rule of every route, so a new route has to decide.

The check is one more strongly consistent read of the marker (1 read unit, 4 KB or less) in each write call. An eventually
consistent read costs half but can miss a marker written an instant before, which is the write this stops, so it is not used.

One race remains, and it is small. The check and the write are two calls, and the table's transaction cannot also check the
marker's absence without a permission the API's role does not have (`dynamodb:ConditionCheckItem`: both the role in
`infra/lambda.tf` and the permissions boundary in homelab-aws would need it).
A write that passed the check a few milliseconds before the marker landed can still be stored after the deletion's last pass.
It is bounded by the requests in flight at the instant of the deletion. The site narrows it: after it deletes the Cognito user it
calls `DELETE /me` once more as a check, which finds and deletes such a row, so only a request still in flight after that
check can leave one. The way to close it is that condition in the transaction.

## Where the data is kept

One DynamoDB table, key `pk` + `sk`. Everything an account owns shares the partition `USER#<sub>`: its counter (`META`), its
profile (`PROFILE`), its items (`ITEM#<kind>#<id>`), the reports it made (`REPORT#<entry id>`), its rate-limit counts
(`RATE#publish`, `RATE#report`) and, for about an hour after a deletion, its deleted-account marker (`DELETED`), so one query finds all of it. A gallery entry is its own partition, `GAL#<id>`, so that anyone can
read it by id. The table's indexes serve the access patterns, which are the reason for the layout:

| Access pattern                      | How                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------ |
| An account's changes since a cursor | Local index `by-cursor`: the partition, sorted by cursor, a strongly consistent read |
| One entry by id                     | `GetItem` on `GAL#<id>`                                                              |
| Published entries, newest first     | Global index `gallery` (listPK, listSK), present only while an entry is visible      |
| An account's own entries            | Global index `owner` (ownerSub, publishedAt)                                         |
| Everything one account owns         | Its partition (consistent), plus the `owner` index for the gallery entries           |

The code that reads and writes it is `api/src/table.ts` (the layout, as an interface) and `api/src/dynamo.ts`.
The capacity, the indexes' sparseness and the cost are explained in `infra/dynamodb.tf`.
