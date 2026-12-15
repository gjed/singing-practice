# Sync across devices

A visitor who is signed in ([auth.md](auth.md)) finds the same favourites, routines, saved exercises, plans they wrote, planned plans, range and
check-ins on every device they use ([#31](https://github.com/gjed/singing-practice/issues/31)). The data goes through the
items routes of the API ([api.md](api.md)). The code is `site/assets/js/sync.ts`; the Account section of the settings page
(`account.ts`) shows its state. Everything is background work: a page never waits for it, and a page opened offline or
signed out behaves as it did before.

## Turning it on

Sync needs three build-time values, all in `site/hugo.toml`, all from `tofu -chdir=infra output` and none secret:

```toml
[params.auth]
  loginBaseUrl = ""   # managed_login_base_url
  clientId = ""       # app_client_id

[params.api]
  baseUrl = ""        # api_url, with no trailing slash
```

While any of the three is empty the site does not sync: no page loads `sync.js`, the Account section has no sync part, and
nothing is read from storage or sent anywhere. With the two sign-in values only, the site signs in and does not sync. The
API's address is written into the page configuration next to the sign-in values (`layouts/_partials/auth-config.html`) and
is only accepted when it is `https` (or `http` for `localhost`), so a token is never sent in the clear.

Locally, Hugo reads the values from the environment, which leaves the file alone:

```sh
HUGO_PARAMS_AUTH_LOGINBASEURL=<managed_login_base_url> HUGO_PARAMS_AUTH_CLIENTID=<app_client_id> \
HUGO_PARAMS_API_BASEURL=<api_url> make site-serve
```

The gateway allows browser calls from `http://localhost:1313` and from the site's address ([api.md](api.md#auth)), so a
local server can sync with the real stack.

## What syncs, and what does not

| Store (`storage.ts`)                                                | Kind                    | Items                                                    | Syncs |
| ------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------- | ----- |
| `favourites`                                                        | `favourites`            | one per favourite, id is the exercise id with `/` as `_` | yes   |
| `routines`                                                          | `routines`              | one per routine, its own id                              | yes   |
| `myExercises`                                                       | `myExercises`           | one per saved exercise, its own id, the value as stored  | yes   |
| `range`                                                             | `range`                 | one item, id `_`                                         | yes   |
| `planned`                                                           | `planned`               | one per planned instance, its own id                     | yes   |
| `myPlans`                                                           | `myPlans`               | one per plan the singer wrote, its own id                | yes   |
| (the single plan of older versions)                                 | `plan`                  | one item, id `_`; no longer read or written              | no    |
| check-ins (IndexedDB)                                               | `checkins`              | one per check-in, id from the record (below)             | yes   |
| `language`, `mode`, `palette`, `noteLabels`                         | (the API has the kinds) | none                                                     | no    |
| `pitchCheck`                                                        | (the API has the kind)  | none                                                     | no    |
| `accountNudge` (the banner that suggests an account is over)        | none                    | none                                                     | no    |
| recordings, takes, backing tracks, karaoke copies                   | none                    | none                                                     | no    |
| the sign-in session and every other `singing-practice-device.*` key | none                    | none                                                     | no    |

The settings that describe a device stay on it on purpose: a phone and a laptop may have different languages and
appearance, and the microphone check is about one device's microphone. Recordings are large and personal, so they are not
synced (a later opt-in, if ever). A karaoke copy is a backing track whose `from` names its source on the device; it is not
synced either, and only the recordings zip carries it ([shell.md](shell.md#recordings-as-a-zip)). The sign-in session and every `singing-practice-device.*` key (the latency measurement,
the sync record) never enter an item.

### How a store is cut into items

A list whose elements have an identity is cut per element, so that two devices that each added something before they met
end up with both, and not with one overwriting the other:

- **Favourites.** The value of an item is the exercise id (`"range/major-arpeggio"`). The item's id is that exercise id
  with its one `/` written as `_` (`range_major-arpeggio`): an exercise id is lowercase words joined by hyphens, a slash and
  another, so it has no `_` of its own and the writing can be undone. The API's ids are 1 to 64 letters, numbers, `-` and
  `_`: an exercise id too long for that is kept on the device (and counted, below).
- **Routines and saved exercises.** The item's id is the element's own `id`, which already uses the API's alphabet (a
  routine's id is lowercase words, a saved exercise's is letters, numbers, `-` and `_`, up to 64). The value is the element
  as stored: for a saved exercise its `id`, `text`, `title` and `savedAt`.
- **Planned instances.** The item's id is the instance's own `id`, lowercase words joined by hyphens, at most 64
  characters, which is inside the API's alphabet. The value is the instance as stored: `id`, `plan`, `start`, `days`. Two
  devices that each planned something before they met end up with both, and two instances of one plan are two items. An
  instance that arrives from the account is added at the end of the list, so the order the list has can differ from one
  device to the next. Stopping an instance deletes its item, as deleting a routine does.
- **Plans the singer wrote.** The item's id is the plan's own `id`, `my-` and a base 36 number, at most 64 characters, which is inside the API's
  alphabet ([plan-format.md](plan-format.md#plans-of-your-own)). The value is the plan as stored: `id`, `title`, `description` when there is one, and `content`. Two
  devices that each wrote a plan before they met end up with both, a plan edited on one device is the same item changed on the other, and deleting a plan
  deletes its item. A plan an item brings that is not valid (a title of no text, content `problemsOf` refuses, an id that is not the item's or is not a
  `my-` id, a record over 32 KiB) is skipped and counted, never loaded, as for any bad value. The instances of a plan are items of the `planned` kind
  and are not touched by deleting the plan: an instance of a plan that arrives before the plan does (and has no copy of it, below) is listed apart on the Plan page until the plan arrives.
- **Range.** One value, one item with the id `_`.
- **Check-ins.** A check-in has no id and is never changed, so the id is made from what names it: 22 characters from two
  hashes of its `at` and its `played`. The same record on two devices is therefore one item. Two sessions that ended in the
  same millisecond on the same routine are the same session.

The value of an item is at most 96 KiB as JSON and a saved exercise's text at most 64 KiB (`MAX_TEXT`). A value over 96 KiB
is kept on the device, counted in the Account section ("too large") and never sent. A saved exercise whose text the API
cannot parse (a parser that has since changed) is refused with `422 invalid_vex`: it is kept on the device, counted
("refused") and not sent again until it changes or the visitor presses **Sync now**.

### Plans the singer wrote, and a device that has not updated

`myPlans` is a kind of its own, new with the plans a singer writes. What each side does:

- **A device that has not updated** has no adapter for the kind. A pulled item of a kind it does not know is not applied, its cursor
  moves past it, and it has no record of one, so it never sends a change or a delete for it: it does not fail its run, and cannot overwrite or delete a plan
  of the account. The instances of such a plan are `planned` items, which it reads as it reads an instance of a plan the library no longer has: kept in the
  list, not shown ([player.md](player.md#planned-instances)). Their check-ins, `plan/<instance id>`, are ordinary check-ins to it and sync.
- **The first run of this version on a record the version before it made** reads the account again from cursor 0, once (the record's `myPlans` flag marks that
  it has): the old version moved its cursor past the `myPlans` items it did not read, so without it a plan written on another device in the meantime would never
  reach this one. What the record knows is a no-op in that read. Nothing waits for it, as the instances do: a plan's id is made on its device, and no two
  devices ever make the same one.
- **The release** applies the infrastructure before it builds the site, as for `planned` (below), so the API takes the kind before a site that sends it is served.
  A browser that reaches an API that does not take it yet (a site kept by the service worker, an apply that was held back) gets `400 bad_request` for each plan:
  they are refused, kept on the device, counted in the Account section and not sent again until they change or the visitor presses **Sync now**. Nothing else is
  held up, and the instances of those plans are synced as before.

### Planned instances, and a device that has not updated

Before the planned instances a device kept one plan and synced it as the item `plan/_`. The new kind, `planned`, is a kind of
its own on purpose, so that a device on the old version never reads an instance as the plan it knows. What each side does:

- **An updated device** moves its single plan into the list of instances the first time it reads the stores (the sync run
  does it before reading them), so the instance is sent as `planned/<plan id>`: the migrated instance's id is its plan's id,
  which keeps its check-ins ([player.md](player.md#planned-instances)). It never reads, writes or deletes `plan/_` again, and
  a change of that item that arrives is ignored: not applied, not counted as skipped.
- **A device that has not updated** goes on with `plan/_` as before. A pulled item of a kind it does not know is not applied,
  and it has no record of one, so it never sends a change or a delete for it: it does not fail its run, overwrite an instance or
  delete one. The check-ins of an instance, whose `played` is `plan/<instance id>`, are ordinary check-ins to it: they
  sync, and its scheduler counts one only for the plan whose id it names.
- **The first run of this version on a record of the old one** reads the account again from cursor 0, once (the record's `planned` flag
  marks that it has): the old version moved its cursor past the `planned` items it did not read, so without it an instance planned or
  changed on another device in the meantime would never reach this one. What the record knows is a no-op in that read. The instances
  that are new on the device wait for it, as on a first sync (above), so the migrated instance does not revert a later change or
  bring back a stopped one.
- **The two sides do not share a plan** until the old device updates: a plan set on one side after the update is not on the
  other. `plan/_` stays on the account as the old devices last left it; it is one item of the 5000 and goes with the account
  when it is deleted. A device that signs in to an account whose only plan is `plan/_` has no plan until that old device
  updates and sends its instance.

The workflow that releases ([.github/workflows/release.yml](../.github/workflows/release.yml)) applies the infrastructure,
with the API's bundle, before it builds the site, and builds the site only if that apply succeeded or was not needed, so the
API takes `planned` before a site that sends it is served. A browser that still reaches an API that does not take it (a site
kept by the service worker, an apply that was held back) gets `400 bad_request` for each instance: they are refused, kept on the
device, counted in the Account section and not sent again until they change or the visitor presses **Sync now**, as for any
refused item. Nothing else is held up.

## The record of what was synced

Sync keeps one device-only key, `singing-practice-device.sync`, in `localStorage`. It is not in `STORES` or `KEYS`, so it is
never in a backup, a restore neither writes nor clears it, and no store reads it; `storage.test.ts` checks that, as it does
for the session. It holds:

- the `sub` of the account it is of (read from the access token, for this comparison only: no API route returns it);
- the cursor of the last pull;
- for every item, `[updatedAt, digest, pending]`: when it last changed, a digest of its value (empty for a deleted item), and
  whether the change is still to be sent (1) or the account does not have the item yet (2);
- the items the account refused, with the digest they were refused at and the `code`;
- flags: the account is full, a different account is waiting for a choice, a replace is waiting to run, and `planned`: the record has read the
  `planned` kind (below), and `myPlans`: the same for the plans the singer wrote.

It is the answer to "what did this item look like when it last synced". It is not secret, and it is about 100 bytes an
item.

## How a change is noticed

There is no single place the site writes: each page has its own writer. Nothing was rewritten for sync. Instead, on every
run the stores are compared with the record, and **a difference is a local change at the time of the run**. An element that
is gone is a delete (a tombstone). A restore from a backup file is therefore a set of local changes, and syncs as one: what
the file lacks is deleted from the account, what it adds is sent. A store whose text cannot be read is left alone, never read
as "everything deleted", and nothing is written into it.

Check-ins are the exception: they are only ever added. One that is gone from a device (a restore) is not deleted from the
account, and a tombstone for one is ignored, so a restore on one device cannot erase the history on the others.

A run happens:

- **on load**, about 0.8 s after a page opens, when signed in;
- **after the page's own writes**: the writers of the synced stores call `announceChange()` (`changed.ts`) after a successful
  write, and the range page fires its own event; sync looks 2 s later, once for any number of writes in a row. This is a hint,
  not the mechanism: a write that does not announce itself is found by the next run;
- **after a write in another tab** (the `storage` event, for the keys of the synced stores);
- **when the tab is shown again**, **when the network is back** and **when the session changes** (sign-in or sign-out in
  another tab);
- **after a run that could not finish**, after 1 minute, doubling to 15 minutes; the network coming back asks sooner;
- when the visitor presses **Sync now**.

There is no poll. A light poll while visible would cost battery for the one case the hint already covers, the page's own
writes; the hint is why the stores' writers were touched at all. The other side of that: a change made on another device is
fetched at the moments above, so a page left open and visible shows it when the tab is shown again, on the next write, or
when **Sync now** is pressed.

Runs are serialised across tabs with a [Web Lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) named
`singing-practice-device.sync`, and one tab runs at most one at a time (a request that arrives meanwhile asks for one more
run after it, once). Without `navigator.locks` runs go unlocked, which is safe: the same change sent twice is a no-op by last
change wins.

## What a run does

1. `getAccessToken()` (never the id token). `undefined` with no session is signed out: nothing is read or sent. `undefined`
   with a session is a refresh that could not happen (offline): the run ends as offline and tries again.
1. Compare the stores with the record (above). Each difference is a pending change stamped with the time of the run, or with
   one more than the item's last time if that is later, so a change never carries a time older than the account's copy.
   The record is saved before anything is sent. A device that cannot keep it (the browser's storage is full) ends the run with
   an error and sends nothing, because the next run would find no record and send the whole device over what other devices
   changed meanwhile.
1. **Push.** The small stores first, then the check-ins newest first, in `POST /items/batch` of at most 25, one a second (the
   heavy route's rate). The first sign-in of a device is this: everything is new. If a batch is refused for one bad item,
   its items are sent one at a time, so the others get through, and each refused item is reported by its `code`.
1. **Pull.** `GET /items?since=<cursor>&limit=100` until `more` is false. The first sign-in pulls from 0. The cursor kept is
   the one the page returned, which trails the newest change by up to 25 (see [api.md](api.md#get-items)), so the same
   newest changes come twice and the second time does nothing. A page of the answer is applied, then the cursor is saved.
1. Save the record, tell the pages that a store was written (below), and set the status.

### The first sync of a device: the range

The first run of a record (a device's first sign-in, or after "Add this device's data to the account") sends what the device
has before it pulls, which merges the lists: favourites, routines, saved exercises, planned instances and check-ins from both
sides end up on both. The range is different: it is one value, so there is nothing to merge, and an old range on a phone that
signs in after the laptop must not overwrite the account's and then be copied to the laptop. So on a first run it is held back
while the account is read (a pull from the start comes first), and:

- if the account holds a range, the device takes it, whatever the times, and sends nothing for it;
- if the account holds none (it never had one, or its last one was deleted: a tombstone counts as none), the device's is sent
  with the rest.

The instances that are new on a device wait in the same way, and an instance the account has deleted stays deleted, which the range does not
do: the instance migrated from the single plan has the same id on every device and is stamped with the time of the run that sends it, so
sent first it would revert what another device changed or stopped since. A first run also reads the account whole, so nothing is missed.

If the account cannot be read, the device's range stays as it is and is decided at the next run. After the first run
finishes the record is marked, and from then on a range set on the device is a change like any other (last change
wins, below).

### Retries

A request that fails for a reason that passes is tried again after a wait, up to 5 times, and then the run ends and is tried
again later (above). The wait is 1 s, doubling to 30 s, or what `Retry-After` says (capped at a minute) for a `503`:

| Answer                           | What happens                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------- |
| `429`, `503`, any other `5xx`    | Tried again after the wait. When it never stops, the status is "busy".       |
| `409 conflict`                   | Tried again, as the API says.                                                |
| A network failure, a timeout     | Tried again. When it never stops, the status is "offline".                   |
| `401`                            | The token is asked for again, once. Still refused: the status is an error.   |
| `403 account_deleted`            | **Not** tried again: the account was deleted. This device signs out, below.  |
| `400`, `413`, `422` (any `code`) | **Not** tried again. The item is kept on the device and counted by its code. |

### Last change wins

A pulled change is applied when its `updatedAt` is above the item's `updatedAt` in the record, and ignored when it is equal or
below. A change this device sent that the API answers `"applied": false` for is the account's to keep: the run asks for it
again from just before its cursor and adopts it. A delete is a change like another, so a delete after what the device last saw
wins, and an edit made later brings the item back.

Two things worth knowing about the times:

- The time of a change is the time a run **noticed** it, not the time it was made. A change made offline is noticed when the
  page next runs, so it can win over an edit another device made meanwhile. The page's own writes are noticed 2 s later, which
  makes this a small window in practice.
- The times are the device's clock. The API refuses a change more than a day ahead of its own clock (`400`); such items are
  kept on the device and counted as refused until the clock is right and the visitor presses **Sync now**.

A pulled change is never applied over something the visitor changed while the run was going: if the store holds a change the
record has not seen, the pulled change waits for the next run, which finds the visitor's change first.

### What is written into the stores

A pulled value is checked with the store's own validator (`Store.check`: `isFavourites`, `isRoutines`, `isMyExercises`,
the range and the planned instances, and `isCheckins` for a check-in), and for the item's own shape: a favourite's value must be the
exercise id its item id stands for, a routine's, a saved exercise's or an instance's `id` must be the item's id. A value that fails is
**skipped and counted**, never written and never thrown into the page. A list that would pass its bounds (more than 50
routines) skips the change that would. A change that cannot be written (a store whose text cannot be read, a full disk) is
asked for again: the cursor does not move past it.

A pulled change is an ordinary write into the store. Favourites and routines arriving from the account are added at the end
of the list, in the order they reached the account, and a routine that exists keeps its place. Check-ins are merged into the
history and ordered by when they ended.

The pages that show a store find out in one of two ways. After a run writes into the stores, the page gets a `storage` event
for each key, as if another tab had written it, and **Today**, **Settings** and the range card of the shell follow at once.
The other pages (**Library**, **Plan**, **Progress**, the routine page and the Exercise editor's saved exercises) read the stores when
they open, so they show a pulled change on the next visit or reload. Another tab of the same device gets the real `storage`
event, so it follows like any other.

## The limit of the account

An account keeps at most 5000 items, tombstones included. At the limit the API answers `422 limit_reached` and refuses the
whole batch, so the batch is sent again one item at a time: what the account has room for is stored, and then the account is
marked full on this device. While it is full, items the account does not have yet are not sent (those it already has still
are), each one is counted in the Account section ("over the account's limit"), and nothing is deleted or retried in a loop.
**Sync now** clears the mark and tries once more. Because a tombstone counts, deleting does not make room.

Check-ins are the one thing that can grow without bound, so they stop 300 items short of the limit, as far as this device
knows, which keeps room for the favourites and routines made later.

## A different account on the same device

The record remembers which account it is of. When a different account signs in on a device whose record is of another one,
and the device holds data to sync:

1. The device's data is **kept as it is**, and a fresh record is started: nothing is sent to the account and nothing is
   pulled from it.
1. The Account section asks once what to do, in a short question with three buttons:
   - **Add this device's data to the account** (merge): the data goes up as the first sync of a new device does, and the
     account's comes down; where both have the same favourite, routine, saved exercise or instance the later change wins, and the
     range is the account's if it has one ([above](#the-first-sync-of-a-device-the-range));
   - **Download a backup of this device first**: the usual backup file (`createBackup`), available before choosing;
   - **Replace it with the account's data**: after a confirmation, this device's favourites, routines, saved exercises, planned plans,
     range and check-ins become the account's. The account is read in full before anything is written, so a failure leaves
     the device as it was, and the replace runs again at the next run.
1. Until the visitor chooses, the status line says so and no run does anything.

A device with nothing to sync is not asked: the account's data just arrives.

**Signing out** leaves the local data in place, stops the runs and keeps the record. The same account signing in again does
not upload everything a second time: only what changed meanwhile is sent. (The record is not a secret and holds no token.)

## What the Account section shows

Signed out, the section says before the visitor signs in that the synced stores will also be kept in the account. Signed in,
under the address and the sign-out button, one status line (a live region: a change is read out and the focus
does not move), the count of what stays on this device only and why, and a **Sync now** button:

- "Syncing…", "Synced just now" (then "Last synced" with the time), "Not synced: offline", "Not synced: the service is
  busy", "Not synced: something went wrong (`code`)", or "Not synced: choose what to do with the data on this device"; and,
  when the account was deleted on another device, a sentence that says so (below), shown where the sign-in button is since
  the session has ended;
- "Kept on this device only: 2 too large for the account, 1 refused by the account, 4 over the account's limit", and the
  number of changes from the account that could not be used;
- one sentence saying what never leaves the device: the language, appearance, note names, the microphone check and
  recordings.

The button does not use `disabled` (a disabled button that has the focus drops it to the page): while a run is going it is
`aria-disabled`. The strings are in `site/i18n/en.toml` and `it.toml`, under `sync…`.

## When the account was deleted on another device

Deleting an account ([api.md](api.md#the-deleted-account-marker)) leaves the access token of every other device valid for up to an
hour, so the API marks the account and refuses its writes for that time with `403`, code `account_deleted`. `sync.ts` takes that
as the end of the account on this device, and not as an error to retry:

- The run ends. There is no retry, no backoff and no timer, and nothing else is sent from the page: a batch is not split into single
  items, and a later change, the **Sync now** button or the network coming back finds the session gone and makes no request.
- The status is `signedOut` with the code `account_deleted`, set **before** the session ends, so a page that watches the session sees why.
  It is not an `error`. Account section says: "This account was deleted on another device, so this device is now signed out. What is
  stored on this device is kept. If that deletion did not finish, you can sign in again in about an hour and a quarter." (in Italian too).
- The device signs out through the auth module, as `delete-account.ts` does after a deletion (`signOut({ stay: true })`): the managed
  login session is not left, the other tabs sign out through the session's broadcast. Everything stored on the device stays, as after any sign-out.
- The sync record is dropped, as `forget()` does on the device that deleted the account. A visitor who signs up again, or signs
  in as another account, starts as a new device: the device's data goes into that account without the question of
  [A different account on the same device](#a-different-account-on-the-same-device), as it does on the device that did the deletion.
- A read is not refused, so a device with nothing to send keeps showing "Synced" until its next write; what it reads is nothing.

**A deletion that did not finish, on the device that began it.** The API writes the marker on the deletion's first call, before the
Cognito user is deleted. When the deletion then stops (the page is closed, the user pool refuses, the network goes), the account still
exists, empty, and the marker holds for up to an hour and a quarter after the last call. The device that began the deletion is
still signed in, and must be able to press **Delete my account** again, so it is told apart: `delete-account.ts` writes the `sub` of
the account to `singing-practice-device.deleting` in `localStorage` before its first `DELETE /me` (`markDeleting`), keeps it through
a run that stops, and removes it (`clearDeleting`) only after the sign-out and `forget()` of a deletion that went through. It is not a
backed-up key. When the refusal is for the account in that key:

- the runs stop for this page, as `suspend()` does, and nothing more is sent until the page is reloaded (a reload tries once, is refused,
  and stops again);
- the session and the record stay, and the status is `finishDeletion`, which the Account section shows as "Not synced: the deletion of this
  account was not finished. Press Delete my account again to finish it." (in Italian too);
- pressing the button works as it always did: `suspend()` takes over, `DELETE /me` is never refused, and the run finishes the deletion
  and clears the key. This is what the privacy page's "sign in again and press Delete my account again" relies on, also when the session had
  ended: signing in again as that account finds the key and halts instead of signing out.

**A deletion that did not finish, seen from another device.** A device with no key for the account (the key is for another account, or
there is none) cannot tell a deletion that failed from one that went through. It signs out at its next write, as above, and the
sentence says so. That is right either way: the account's data is already gone from the server, so nothing the device could write
would be safe from the next pass of the deletion. The visitor presses **Delete my account** again on the device that began it, or, to
keep the account, signs in again once the marker has expired. The record was dropped, so the device then sends everything it holds, as
a new device, and the account has it all back. Signing in earlier works, and signs out again at the first write, with the same sentence.

A key that is never cleared (a deletion abandoned for good) only makes this device stop its sync, with that status, if the account is
ever deleted from elsewhere; pressing **Delete my account** finishes it, since a user pool that says the user is gone is success
once `DELETE /me` is still answered ([privacy.md](privacy.md#when-something-fails)).

## For deleting an account ([#33](https://github.com/gjed/singing-practice/issues/33))

`sync.ts` exports two functions for the deletion, which `delete-account.ts` calls ([privacy.md](privacy.md#delete-my-account) has the
whole flow, its failures and its tests; the privacy page tells the visitor what a deletion removes and leaves):

- **`suspend()`** stops the runs, cancels what is scheduled, **waits for the run in flight to end**, and from then on refuses
  every request to the API until the page is reloaded (`syncNow()` and the rest answer with the state `suspended`). With Web
  Locks it also takes the lock of the runs and holds it, so no other tab of the device sends anything either; the lock goes when the
  page does, or when `forget()` lets go of it (below). The deletion calls it first, waits for it, and only then calls `DELETE /me` ([api.md](api.md#delete-me)):
  nothing writes after the delete.
- **`forget()`** clears this device's record, so the device is new to sync the next time. The data stays. It also **releases the lock**
  `suspend()` took, so another tab of the browser, signed in again as a new account, can sync; this page stays suspended until it is
  reloaded. The deletion calls it with the sign-out that ends it, and only when the deletion went through: after a failure the lock
  stays held.

```ts
import { forget, suspend } from "./sync";

await suspend(); // no write to the API from this device from here on
// DELETE /me until done, DeleteUser for the Cognito user, a last DELETE /me as the check, signOut({ stay: true })
forget();
```

A page that is suspended stays so until it is reloaded, also when the deletion fails. After a failure the lock is still held too,
so the line of the Account section says that sync stays off in every tab of this browser until this page is reloaded.

## Trying it against the real stack

1. Apply the stack ([infra.md](infra.md)) and put the three values in `site/hugo.toml` (or in the environment, above).
1. Serve the site (`make site-serve`) or deploy it. Open the settings page in a browser and sign in.
1. Star an exercise, make a routine, save an exercise from the Exercise editor.
1. Open the site in a second browser (another profile will do), sign in with the same account, and open the settings page:
   after a moment the status says "Synced just now" and the favourites, routines and saved exercises are there. Change
   something in one and watch it arrive in the other (Today follows at once; the other pages on the next visit).
1. Sign in with a second account on one of the browsers to see the question of what to do with the device's data.

## Tests

`site/test/sync.test.ts` runs two simulated devices (two storages, two IndexedDB fakes, optional second tabs sharing a
fake Web Lock) against `site/test/fake-api.ts`, an in-memory API that follows [api.md](api.md): the cursor with its trailing
last page, last change wins with an equal time losing, tombstones, batches of 25 checked whole, the limits, the error shapes
and the 429, 503 (with `Retry-After`) and 409 answers, and a network that fails. They cover the first sign-in in batches,
the second device receiving everything, two devices that each added something before meeting, deletes, conflicts, what is
skipped, the account limit, the retry rules, signed out and not configured making no call, a different account, the record
not being in the backup, two tabs not interleaving, `suspend()` and `forget()`, an account deleted on another device (one refused
write, no retry, signed out, data kept, no further request, the record dropped), the item ids, the planned instances: two devices, one item for each instance, an instance changed and another stopped, the plan
of older versions moved into the list and `plan/_` left alone on the account, and an API that does not take the kind yet, and the plans the singer wrote: one item for each plan,
a plan created on one device and edited and deleted on the other, two devices that each wrote one, a plan from the account that is not valid, a device whose record is of the version
before, and an API that does not take the kind yet. `account.test.ts` covers
the line the Account section shows. The fake API refuses the writes of an account in its `deleted` set as the real one does.
