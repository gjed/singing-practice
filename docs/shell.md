# App shell

Every page sits in the shell: a sidebar from 900px up and a tab bar below it.
Both come from `site/layouts/_partials/nav.html` and are in the page before
`<main>`, so the Tab order is the navigation and then the content. The
stylesheet shows one of them.

## Items

The items are in `site/data/nav.yaml`: an `id`, the `titleKey` of the label in
`site/i18n/<lang>.toml`, a `path` under the language root (empty is the home
page) and the `d` of a 24 by 24 stroked icon. A phase that adds a page adds an
entry; the comments in the file hold the icons of Today and Plan, and the order
is the artboards': Today, Library, Plan, Progress, Studio. The items today are
the Library, Progress and Studio. The sidebar also has "Create an
exercise", the My range card and the language, colour mode and settings buttons,
and ends with "made by gjed". The tab bar shows the items, Create, My range and
Settings.

A page names its own item in its `nav` front matter, and the item gets
`aria-current="page"`. A page below an item, such as an exercise below the
library, sets `navDeep: true` too and the item gets `aria-current="true"`.

## Opting out

A page with `shell: false` in its front matter has neither the sidebar nor the
tab bar, and the body has no `has-shell` class. The footer stays, because it
carries the piano credit. The session player uses this for its focus mode: every
exercise page sets it (`site/content/_content.gotmpl`).

## Progress

The Progress page (`site/content/progress.md`, `site/layouts/progress.html`,
`site/assets/js/progress-page.ts`) shows the check-ins back to the singer. It has
no store of its own: every time it opens it reads the check-ins from IndexedDB
and works out the figures (`site/assets/js/progress.ts`, with no DOM, tested in
`site/test/progress.test.ts`), so a session that is added, restored or deleted
changes the page and nothing is kept twice. The page carries only the titles of
the library's exercises, routines and plans, in the page language; a session of
a singer's own routine is named from `localStorage`, and one whose routine,
exercise or plan is gone is shown as "A routine you deleted" or by its id. A
session of a plan (`played` is `plan/<id>`, see
[player.md](player.md#plans)) is labelled "Plan" and named by the plan's title.

- **Period.** Three buttons (4 weeks, 8 weeks, all time; 8 weeks to start) with
  `aria-pressed`. A period of `n` weeks is the current week and the `n - 1`
  before it, and all time runs from the week of the first session.
- **Weeks start on Monday**, in the singer's own time zone: a session belongs to
  the week its local date falls in.
- **Range chart.** One column per week. Its band runs from the lowest to the
  highest note of the items of that week's sessions rated Easy or Comfortable
  (`COMFORTABLE_OR_EASIER`). A session rated A bit hard or Too hard counts as a
  session and as time sung, but does not move a band. A week with no such
  session is an empty column. Notes are compared as MIDI numbers, not by name.
  Under the chart a sentence says how the top and the bottom moved, from the
  first week of the period that has a band to the last, and a table of the weeks
  holds the same figures. The chart itself is hidden from assistive technology:
  its label (the sentence) and the table are its text alternative.
- **Recent sessions.** The five newest of the period: what was played, the
  rating, the date, the time if known and the highest note sung.
- **Time sung.** Minutes per session and the total, from the records that carry
  their duration (see [player.md](player.md#the-check-in)). A record made before
  the duration was kept is a session, but it is left out of both figures rather
  than counted as no time; the page says so when that applies.
- **Empty state.** With no check-ins the page says that a session finished in
  the player and rated is what fills it, and links to the library.

The Recordings card of the design waits for the takes of the Studio.

## Studio

The Studio page (`site/content/studio.md`, `site/layouts/studio.html`,
`site/assets/js/studio-page.ts`) keeps backing tracks on the device and records
takes over them. The tracks themselves, with no DOM apart from reading a file's
length, are in `site/assets/js/track.ts`, tested in `site/test/track.test.ts`;
the takes are in `site/assets/js/take.ts`, the latency in
`site/assets/js/latency.ts` and the microphone, recorder and playback over Web
Audio in `site/assets/js/recorder.ts`.

- **Upload.** "Upload a backing track" picks one audio file (`accept="audio/*"`).
  The browser's own media element reads its length from its metadata, so a file
  the page cannot play is refused with a message: a file whose type is not audio,
  one the browser cannot decode, and one with no usable length (a stream of
  unknown length, or more than a day).
- **A track** is a record with the audio as a blob, its MIME type, a title (the
  file name without its extension until it is renamed, at most 120 characters),
  an optional key (free text such as "G minor", at most 40 characters), its length
  in seconds and when it was added. The records are checked when they are read
  back; one that fails the check is left out of the list.
- **List and player.** The tracks are listed oldest first with title, key and
  length. Choosing one loads its audio into the browser's audio controls and plays
  it; the details beside the player rename it, set or clear its key, or delete it
  after a confirmation. Only the title, key, length, size and date of each track
  are held for the list: the audio is read when a track is chosen.
- **Storage.** When the first track is added (the page has none yet) it asks
  `navigator.storage.persist()` to keep the site's data, and says whether the
  browser agreed. It shows the space the tracks use, the space the takes use and,
  from `navigator.storage.estimate()`, how much of the browser's allowance the site
  uses (takes included, as the estimate covers everything the site keeps). Before an
  upload, or before saving a take, that would take the site past 80% of that
  allowance it asks whether to add the track or save the take anyway (cancelling
  throws a take away): the estimate is approximate and the site's other data shares
  the allowance, so the warning comes with room to spare.
- **Without storage.** A browser with no IndexedDB gets a message and no upload. A
  browser without the Storage API still stores tracks, but cannot show the space or
  warn. A browser that refuses a write (a full disk, blocked storage) says the track
  could not be stored.

### Recording

Choosing a track shows a Record section above its takes. A headphones hint is
always shown there, so the backing track stays out of the voice. The microphone is
asked for only when the singer presses Record, never when the page loads, and is
opened for the voice as sung: echo cancellation, noise suppression and automatic
gain are off. A `MediaRecorder` records it in the first supported type of Opus in
WebM (Chrome, Firefox), AAC in MP4 (Safari), then plain WebM or Ogg, and the type is
kept with the take. The track is decoded and plays through Web Audio, with a
"Backing volume" slider, and starts when the recorder reports it is recording.

The button reads Record and Stop and has the same effect on a key as a click
(Space or Enter on the focused button). The state is written ("Ready", "Recording",
"Saving…") and read out by a live region, with the elapsed time. The take ends when
the singer stops it, when the track ends, or when the microphone goes away. The
microphone stream is stopped as soon as it ends, so the browser's recording
indicator goes off. While a take is being made the page's other buttons are
disabled. A refused microphone, a missing one, one another app holds, a browser
without `getUserMedia`, `MediaRecorder` or Web Audio (or a page that is not
secure), a recorder that fails and a track too long to decode each give their own
message; nothing is thrown into the page. The track is decoded whole, so a very long
track can fail on a small device.

### Latency

What the singer sings to reaches the ears `outputLatency` (and `baseLatency`) after
the page played it, and the voice reaches the page the input latency after it was
sung, so a take lags the track by the sum. It is **measured once per device**, the
first time the singer records, and kept in `localStorage` under
`singing-practice-device.latency` (`{ "seconds": 0.06, "measuredAt": "…" }`); the
page shows it, and "Measure again" repeats it, for example after changing
headphones.

The measurement is not a loopback click but what the browser reports:
`AudioContext.baseLatency` and `outputLatency` plus the microphone track's
`latency` setting. A click heard through a speaker says nothing about the
headphones the singer wears and cannot go through a headphone cable. What the
browser reports is an estimate good to a few tens of milliseconds: Chrome reports all
three, Safari fewer (a figure that is missing counts as 0, so the shift is then too
small rather than too large), and a Bluetooth headset can add delay the browser does
not know about.

A take stores the shift it was recorded with (`shift`, in seconds), and playback
starts the take that far into its audio while the track starts at its beginning,
both from one `AudioContext` clock reading. Measuring again changes only the takes
recorded after it, not the ones made before: a take recorded with a wrong figure
stays as it was heard. The key is not one of the backed-up keys of `store-keys.ts`
on purpose, because a value measured on one device is wrong on another. The module
has no dependency on the page, so the pitch check by microphone can reuse it through
`readLatency`.

### Takes

A take is a record with the audio as a blob, its MIME type, the key of its track, a
name ("Take 1", counted on from the takes the track has; a take can be renamed, at
most 120 characters), when it was recorded, its length and its shift. The records
are checked when they are read back; one that fails the check is left out. The
track list shows how many takes each track has, and the takes of the chosen track
are listed under it, newest first, with their date and length. Each can be:

- **Played** over its track, in sync, from one `AudioContext` clock reading and the
  backing volume of the slider; playing a take stops the track's own player.
- **Renamed**, from a prompt.
- **Exported** as a file named after the take, with the extension of its type
  (`.webm`, `.m4a`, `.ogg`).
- **Deleted**, after a confirmation.

Deleting a track that has takes asks a second question: delete the takes too (OK) or
keep them (Cancel). Kept takes are listed apart under "Takes without a track" and
play on their own, since a track's key is never reused and so they can never end up
under another track. They can be renamed, exported and deleted like the others.

The tracks and the takes are in the `tracks` and `takes` object stores of the same
IndexedDB database as the check-ins, one record per track or take under the key
IndexedDB gives it, read and written one at a time (`getEntries`, `get`, `update`,
`remove` in `db.ts`) because a record holds audio. They are **not in the JSON
backup**: "Back up my data" does not carry them and "Restore from a file" leaves
them alone. The round-trip latency is not in it either. A zip of recordings will
come later.

The Settings texts say the same: the hint under "Back up and restore" and the
confirmation before a restore (`settingsBackupHint` and `restoreConfirm`) name the
backing tracks and takes as staying on the device, outside the file, and say a
restore does not touch them.

## Settings

The settings page (`site/content/settings.md`) holds what the masthead used to:
language, the accent and the colour mode, plus the note names, the saved range
and back up and restore. All of it stays on the device. The small things are in
`localStorage`, where the pages read them synchronously at start:

| Setting      | `localStorage` key                                                |
| ------------ | ----------------------------------------------------------------- |
| Language     | `singing-practice.language`                                       |
| Colour mode  | `singing-practice.mode`                                           |
| Accent       | `singing-practice.palette`                                        |
| Note names   | `singing-practice.noteLabels` (`letters`, `solfege` or `degrees`) |
| My range     | `singing-practice.range`                                          |
| My exercises | `singing-practice.myExercises` (saved from the editor)            |
| Favourites   | `singing-practice.favourites` (exercise ids, in starred order)    |
| Routines     | `singing-practice.routines` (your own routines, with their items) |

The check-ins, how each session felt, are in the site's IndexedDB database
(`singing-practice`, object store `checkins`, one record per session, no limit on
how many), because the history grows without bound. The Studio's backing tracks
are in the same database, in the object store `tracks`. `site/assets/js/db.ts`
opens the database and is where a feature adds an object store, with one more
upgrade step so that a device with an older version keeps what it has.
Older versions kept the check-ins in `localStorage` under
`singing-practice.checkins`: the first page that reads the history (the player, the
settings page) moves that list into IndexedDB and removes the key once the write
succeeded. Text under that key that cannot be read is left as it is and not moved.
A browser that refuses IndexedDB still plays sessions; the check-in is reported as
not kept.

The player and the editor start from the saved note names. The chips in the
player change them for that page only.

## Back up and restore

`site/assets/js/storage.ts` lists every key above, with a check for each value
and the backup format; the check-ins are read from and written to IndexedDB.
"Back up my data" downloads
`singing-practice-backup-<date>.json`:

```json
{
  "format": "singing-practice-backup",
  "version": 1,
  "exportedAt": "2026-12-01T10:00:00.000Z",
  "data": { "language": "it", "mode": "dark", "range": { "start": "A2", "end": "E4" } }
}
```

The values are under the store's name, not its `localStorage` key, so the file
does not depend on where the data is kept: the check-ins are one list under
`checkins`, as they were when they were in `localStorage`, and a backup made then
restores unchanged. "Restore from a file" checks every
value, asks, then replaces what is stored (a store the file lacks is cleared, and
so are the check-ins, in IndexedDB) and reloads, in the file's language when the
site has it. If the browser refuses a write, what was stored before is put back, in
`localStorage` and in IndexedDB. A browser whose IndexedDB cannot be read
restores a file without check-ins, and refuses one that has them. A language or accent
this build does not ship is left out and the rest is restored. A file that is not
JSON, is not a backup of this site, comes from a newer version, has a name no
store has or has a value its store refuses is refused with a message and
nothing changes.

A backup is never made without a history it could not read: if IndexedDB cannot be
read, the backup carries the list an older version left in `localStorage`, and with
none it is refused with a message instead of reporting success. A browser with no
IndexedDB at all has no history, so its backup is made without one.

The routines are one store, `routines`, in the backup. A backup made before
routines existed has none, and restoring it clears the routines on the device like
any store the file lacks.

A feature that keeps something small and new on the device adds its key to `KEYS`
and one entry to `STORES` in `storage.ts`; the backup, the restore and the tests
then cover it. The keys are in `store-keys.ts`, which has no imports, so pages that run
everywhere can use them without the engine's parser.

## Exercise files

The editor saves the exercise to My exercises (the `.vex` text, an id, the title
it parsed to and the time), exports the text as `<title-slug>.vex` and imports a
`.vex` file. An imported file is only parsed, like any other editor text: one
with errors is refused with the parser's line and column and the editor keeps
what it had.

## Library tabs

The library has four tabs under the intro: Exercises, Routines, Favourites and
Made by me. The tab is in the query of the address (`?tab=routines`,
`?tab=favourites`, `?tab=mine`); the Exercises tab has none. The filters stay in the hash (`#focus=range`), so a
filter link written before the tabs opens the Exercises tab with its filters.
The tabs are a tab list: the arrow keys, Home and End move the focus, and
Enter or Space chooses a tab, which adds a history entry, so Back returns to the
tab before. Without JavaScript the page is the Exercises tab alone.

- **Routines** lists the library's collections from `collections/`, in file
  name order, one card each with its title, how many exercises it has and its
  total length in minutes, rounded (a pause counts in the length, not in the
  count). A card opens the routine's page (`routines/<id>/`), where the session
  queue plays the whole routine (see [player.md](player.md#routines)). The last
  card is the built-in Favourites routine, which plays the exercises starred on
  this device and has no length on the card, since the stars are not known to the
  build. After them come your own routines, marked "Yours", each with how many
  of its exercises the library still has and two links: the card plays it
  (`routines/mine/?mine=<id>`) and Edit opens its page (`my-routine/?mine=<id>`).
  With none saved the tab says how to make one: from an exercise's settings, with
  **Add to a routine** (see [player.md](player.md#user-routines)). The filters do
  not apply.
- **Favourites** shows the starred exercises in the order they were starred, as
  copies of their tiles. A star on a tile or on the player page toggles one. An
  id the library no longer has is skipped, not removed from the list. The
  filters and the search apply to this tab as they do to Exercises.
- **Made by me** lists the exercises saved from the editor, newest first, with
  title and save time. Each one links to the editor with `?mine=<id>`, which
  loads the saved text on this device; an id nothing saved has is ignored. Save
  then writes over that entry, and over the one just saved on later saves, so
  editing does not add a copy; opening a file or a share link starts afresh.
  The filters do not apply: a saved exercise has no facets.
