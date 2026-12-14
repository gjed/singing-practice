# Community gallery

A place to share `.vex` exercises with other singers ([#32](https://github.com/gjed/singing-practice/issues/32)). Anyone can
browse it and take an exercise; a signed-in visitor can publish their own and report what should not be there. The data
goes through the gallery and profile routes of the API ([api.md](api.md#gallery)). The code is
`site/assets/js/gallery-client.ts` (the calls), `gallery-view.ts` (what an entry looks like), `gallery-text.ts` (the words for an
answer), `gallery.ts` (the page), and `gallery-publish.ts` with `gallery-library.ts` and `gallery-editor.ts` (the answer to the Publish
item of the Share menu on Made by me and on the Exercise editor, scripts of their own that only a build with the gallery loads, so
those pages in a build without it are as they were).

An exercise in the gallery is `.vex` text, which is data: it is parsed to be previewed, and never evaluated. Raw Strudel is not
accepted anywhere on the site, and an entry whose text does not parse is listed as one that cannot be opened.

## Turning it on

The gallery needs the same three build-time values as sync ([sync.md](sync.md#turning-it-on)), and is off without them:

```toml
[params.auth]
  loginBaseUrl = ""   # managed_login_base_url
  clientId = ""       # app_client_id

[params.api]
  baseUrl = ""        # api_url, with no trailing slash
```

Until all three are set the site has no gallery: the Library page links to nothing, the Share menus have no Publish item, no script
of the gallery is loaded and no request is made. `gallery/` is still a page, and says that the community gallery is not available
in this build, so an address that someone shared does not lead to an error. It is not an item of `site/data/nav.yaml`: it is below
the Library (the Library item of the navigation is marked on it) and is not in the tab bar of a phone, whose five labels have
no room for a sixth. It is reached from the intro of the Library page and from the Made by me tab.

## What a visitor sees

The page at `gallery/` lists the published exercises, newest first, 20 at a time, with **Load more** for the next page. Nobody
needs to sign in to read it, and the request carries no token even when someone is signed in. Each entry shows:

- its title, "by" its display name, and the day it was published, in the language of the page;
- its text, under **Show the text**, so it can be read before anything is done with it;
- **Open in the Exercise editor**, which opens it through a share link (`share.ts`): the text rides in the address, nothing is stored on
  the device, and nothing plays by itself;
- **Save to Made by me**, which keeps a copy and its title on this device. A saved copy is not published and is not marked as
  published: it is the visitor's own exercise now, and publishing it is a choice (below);
- **Report**, for an entry that is not the visitor's own (below).

The page says what is happening in one live region (`role="status"`), which announces without taking the focus: loading, how
many are shown, that a copy was saved, and what went wrong. A call that fails leaves the list as it was. When the first page
cannot be loaded there is no list yet, so the "Newest first" heading is hidden and the message and **Try again** stand alone; the
heading comes back with the list.

| What happens                                        | What the page says                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Nothing is published                                | "Nothing published yet"                                                                                     |
| No connection                                       | "The gallery needs a connection. The rest of the site works offline." and **Try again**                     |
| The gateway throttles the route (`429`, no wait)    | "The gallery is busy. Try again in a moment." There is no retry loop: the visitor decides                   |
| The table is out of capacity (`503`, `Retry-After`) | The page waits for the time the API gave (at most 10 seconds) and asks again, three times, and then says so |
| A page comes back empty with a cursor still given   | The next page is asked for, up to five in a row, and then the list is taken to be at its end                |

The cursor is opaque and passed back as it came. An entry that does not have the shape of docs/api.md, or whose text does not
parse, is not an error for the others: it is skipped, or listed as one that cannot be opened.

## Publishing

Publishing is one item of the **Share** menu, which the Exercise editor, each saved exercise of Made by me and an exercise's player
page have in place of separate buttons. The menu is `share-menu.ts`, with its markup in `layouts/_partials/share-menu.html`: one
**Share** button that opens a list of up to three items, each doing what the site did before the menu, and a line (`role="status"`) that
says what happened. The items are the ones that make sense for what the page shares:

| Page                 | Copy link                                                                                      | Publish to the community                    | Suggest for the official library                                 |
| -------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| Exercise editor      | A link to the Exercise editor with the text on screen and the preview's settings (`shareLink`) | Publishes the text on screen                | The new-exercise form, or the fix form when opened with `?from=` |
| A tile of Made by me | A link to the Exercise editor with the saved text                                              | Publishes the saved text                    | The new-exercise form                                            |
| An exercise's page   | A link to the Exercise editor with the exercise and the settings in the panel                  | None: the exercise is the library's already | The fix form for that exercise                                   |

Copy link puts the link on the clipboard, and when the browser refuses the clipboard it shows the link in a field to copy by hand.
Suggest opens a prefilled GitHub issue in a new tab (`submit.ts`); the item has an external-link icon and says "opens GitHub in a new tab"
in its name. A text with errors is not shared, suggested or published: the status line says to fix them first.

The menu is a `<button aria-expanded>` and a list of `menuitem` buttons in a popover (the browser's top layer, so the card of a tile does
not cut it). It opens with a click, Enter, Space or the arrow keys; the arrow keys, Home and End move through the items; Escape closes
it and puts the focus back on **Share**; Tab leaves it; a press outside closes it. Every item is a 44 px target.

**Publish to the community** is in the menu only in a build with the gallery, signed out or signed in. Signed out, the item is there,
and pressing it opens the dialog with the sentence "Publishing to the community needs an account" and a **Sign in** button, as the
Report dialog of the gallery page does. Signing in comes back to the page; from the Exercise editor it comes back to a link with the
text in it, so the exercise is still on screen. Signed in, pressing it:

1. The first time after the page is opened, a dialog says in one sentence what becomes public: the exercise's text and title,
   under the display name, to anyone, and that if three other people report it, it is hidden. It is not asked again until the page
   is opened again.
1. If the account has no display name yet, the dialog asks for one (below), and the publish goes on once it is saved.
1. The text is sent to `POST /gallery`, the status line of the menu says what the answer was, and on Made by me the tile is marked
   **Published** (the mark is shown only while signed in).

What publishing makes public is the `.vex` text, its title and the display name, and nothing else: not the email address, which the
API never stores or returns, and not which account it is. What it does not do is make the saved copy different: it stays on the device
and in sync like any other.

| Answer                      | What the page says                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| `201`                       | "Published to the community."                                                                    |
| `200`, the same text again  | "Already published."                                                                             |
| `422 invalid_vex`           | The parser's errors in the editor's words ("Line 4, column 9: …"), the first three and a count   |
| `422 limit_reached`         | The most an account keeps published (50, hidden ones included): unpublish one to publish another |
| `413`                       | A published exercise holds up to 16 KB of text                                                   |
| `429 rate_limited`          | Too many published in the last hour, and how long to wait, in words (about 30 minutes)           |
| `503`, `429` of the gateway | The same words as when reading                                                                   |

The list of what the account has published (`GET /gallery/mine`) lags the table by a moment, so the page never re-reads it to
learn what a publish did: it adds the entry from the answer of the `POST` and merges it with the list when that is read. The list
is read when Made by me is shown, and not on a visit to the Library that never opens it.

### The display name

The name is the only thing about the account that other people see. The API asks for 2 to 32 characters, starting with a letter or a
number: letters, numbers, and single spaces, dots, underscores, apostrophes or hyphens between words, and no `@`, so an address is
never a name ([api.md](api.md#profile)). The dialog says so in plain words next to a labelled field, sends it with `PUT /profile`, and
shows the message of a `400` as the field's error, so the rules are the API's and not a copy of them. Names are not unique.

## Unpublishing

The **Published by me** section of the gallery page, signed in only, lists the account's entries from `GET /gallery/mine`, each with
**Unpublish** (`DELETE /gallery/{id}`). A visible entry leaves both lists.

## Reporting

A signed-in visitor can report any entry that is not their own with **Report**: a dialog with the four fixed reasons
(`offensive`, `spam`, `broken`, `other`) and no free text, so nothing a reporter typed is ever stored. An entry that is the visitor's own
has no button (the page knows them from `GET /gallery/mine`).

| Answer                  | What the page says                                                            |
| ----------------------- | ----------------------------------------------------------------------------- |
| `204`                   | "Thanks. It was reported." The button then says **Reported**                  |
| `404`                   | "This entry is no longer available." The entry leaves the list                |
| `429 rate_limited`      | The day's reports are used up, and how long until the window ends             |
| signed out (no session) | A prompt to sign in, which comes back to the gallery page; no request is made |

A `404` is the one answer for an entry that is the caller's own, hidden, unknown or malformed, so it says nothing about which. The page
**never says whether a report hid an entry**, to the reporter or to anyone: it does not know, and the API does not say.

**Reported** is remembered on this device in `singing-practice-device.reported` (the last 200 ids), only so that the button can say
so. It is a convenience: the API is the authority and takes a repeat as a no-op (`204`, not counted twice). The key is not one of the
`singing-practice.*` keys, is not in `STORES` and is not in a backup file, and a restore leaves it alone; it is shared by the
accounts that sign in on the device.

## Hidden entries

An entry is hidden when three accounts report it or when the maintainer hides it (`vex admin hide`, [infra.md](infra.md)). A hidden
entry is in no list but its owner's, where it is flagged:

> Hidden: this entry is not shown to others. Unpublish will not remove it; only the maintainer can restore it.

Nothing else is said: not how many reports there were, not why, not by whom, and the page makes no claim about the cause, because an
entry can be hidden by a mistake or by the maintainer as well. **Unpublish** on a hidden entry gets `204` and changes nothing, as the
API keeps it hidden so that unpublishing and publishing the same text again cannot undo a hide; the page says "It is still hidden" and
leaves it in the list. The maintainer restores one with `vex admin restore <entry id>`.

## Trying it against the real stack

After the stack is applied and the three values are known:

```sh
HUGO_PARAMS_AUTH_LOGINBASEURL=<managed_login_base_url> HUGO_PARAMS_AUTH_CLIENTID=<app_client_id> \
HUGO_PARAMS_API_BASEURL=<api_url> make site-serve
```

Use two browsers (or a browser and a private window), and two accounts:

1. In the first, sign in as account A from the Account section of Settings. Open the Library, the Made by me tab, and press
   **Share**, then **Publish to the community** on a saved exercise. Read the sentence, publish, and give a display name when asked.
   The tile says **Published**. Do the same from the Exercise editor, with an exercise on screen.
1. In the second, signed out, open `http://localhost:1313/singing-practice/gallery/`. The entry is there, by A's name, and
   **Open in the Exercise editor** and **Save to Made by me** work. **Report** asks to sign in.
1. In the second, sign in as account B and report the entry. It says "Thanks. It was reported." and the button says **Reported**.
   A has no **Report** on its own entry, and sees it under **Published by me**.
1. Three accounts' reports hide an entry; `vex admin hide <entry id>` does it at once. A then sees it flagged as hidden, and nobody
   else sees it. `vex admin restore <entry id>` shows it again.

## Tests

`site/test/gallery.test.ts` runs the client and the view against `site/test/fake-api.ts`, which follows docs/api.md for the profile and
gallery routes: cursor pages that can be empty, `201` and `200`, the `404` of an own, hidden, unknown or malformed id, `204` on a repeat,
`422 invalid_vex` with `details`, `profile_required`, `limit_reached`, `413`, `429 rate_limited` with `Retry-After`, the gateway's
`429` and `503`. It checks that markup in a title, a name or a text is only ever text, that an entry that does not parse offers no Open
or Save, that a build without the values makes no call, and that a signed-out visitor makes no authenticated one.
`site/test/storage.test.ts` checks the reported-ids key like the other device-only keys.
