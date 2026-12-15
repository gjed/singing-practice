# The player page

How an exercise page behaves: its layout, the settings panel and the practice
view. What each setting means, and the order the layers apply in, is in
[vex-format.md](vex-format.md#settings).

## The session layout

An exercise page is a focus layout. It has no sidebar or tab bar (`shell: false`,
see [shell.md](shell.md)), so nothing but the session is on screen:

- **End session** at the top left goes back to where the visitor came from. On the page
  of a single exercise it says **Back to library** instead, with an arrow: one exercise
  is not a session to end. A routine, the Favourites page and the session of a plan keep
  End session. When
  that is Today (the home page) it returns to Today. When the visitor came from the
  library it returns to the same tab and filters: the library keeps its address for
  the tab in `sessionStorage` (`session.ts`), and End session uses it only when the
  referrer is that same library page. From anywhere else it is the plain library
  (`library/`), or the Plan page for a session of a plan.
- **The session strip** shows the title, the time left and one segment for each
  item of the session, as a `progressbar` for screen readers. An exercise page has
  one item, so one segment; a routine has one for each exercise and each pause
  (see [Routines](#routines)), and the title then adds "exercise 2 of 4".
  Segments before the current one are full, the current one fills as the run goes
  and the rest are empty.
- **Progress and time left** follow the run: the beats sung, over the beats of
  the whole run (count-in included), at the tempo in force. The beats sung are
  the start of the last event that fired plus the time since, held back at the
  next event's start, so they tick through held notes and rests and reach 0:00
  with the last note. The cue chord and the pause after it count for their own
  seconds, whatever the tempo. A live tempo change moves the time left at once. With Loop
  on they are for the pass that plays. In a routine the time left is for the whole
  queue: what is left of the current item plus the length of the items after it,
  each at its own settings. A run that plays to its end leaves the
  strip full, at 0:00, until the next Play or change to the panel.
- **The practice panel** holds the vowel, the note labels, the starting-note
  ladder and the pattern. The Play bar is under it, and the settings are beside
  it from 1000px up.

## The panel

The panel shows From, To, Tempo, Direction and Step, with no disclosure to open.
Under **More options** (a disclosure that keeps its open or closed state while a
run plays and when the phone's sheet closes and opens) are the voice preset,
count-in, Flip, cue, loop and one control for each `{param}` the exercise declares: a
native dropdown for a list, a native slider for a range. The controls keep their ids and `data-setting` attributes, so the layers, the URL and the keyboard work the same whether More options is open or not.

- **Direction** is a row of chip buttons: the one in use is `aria-pressed`, and
  pressing another applies it. Tab, Space and Enter work on the chips as on any
  button. With nothing setting it, a run goes up and then
  back down, without repeating the top root. An exercise or a collection item that
  sets its own direction keeps it.

- **Step** is a native dropdown, `+1` to `+12`: the semitones between one
  repetition's root and the next, `+1` unless the exercise sets another. It is
  always positive; Direction decides which way the roots run.

- **From and to** (start and end in the layers) are note pickers: a note field between a minus and a plus
  button. A button, the up and down arrows or the page keys apply at once, one
  semitone at a time (Page Up and Page Down move an octave), and the pickers
  stop at MIDI 0 and 127. A held arrow key applies when it is released. The
  field is a spinbutton with the note name as its value text, and it still takes
  a typed note name (`C3`, `Bb2`, `F#4`), which applies when you leave the field
  or press Enter. A value that does not fit the syntax, or that would put start
  above end, is ignored: the field goes back to the value in use and a line
  under the panel says so.

- **Flip** (`flip` in the layers) is an Off and On pair of chip buttons, like Direction: the one
  in use is `aria-pressed`, and Tab, Space and Enter work on them as on any button. With On each
  repetition plays upside down inside its own range, so `1 3 5 3 1` is `5 3 1 3 5` from every root, with the
  same roots and the same run length (see [Flip](vex-format.md#flip)). The pattern view and the
  starting-note ladder follow it, the cue and the chords of the pattern are not flipped, and the Exercise editor's preview has the same
  control. Flip is off unless the exercise's `{defaults}`, a collection item or the address turn it on.
  The collapsed sheet's line does not show it. The library's tiles draw the exercise as written, so
  a tile changes only for an exercise whose own `{defaults}` set `flip=on`.

- **Accompaniment** (`accompaniment` in the layers) is a row of three chip buttons under More options, like Flip:
  Chords, Arpeggio and Drone, the one in use `aria-pressed`. Chords plays the chords of the pattern as
  written, which is what every exercise does until it is changed. Arpeggio breaks each of them, the
  notes one after another from the lowest, an eighth note apart. Drone plays instead the tonic of each
  repetition, an octave below its root, for the whole pattern, and it also works for an exercise with no
  chords (see [Accompaniment](vex-format.md#accompaniment)). The cue is always a chord. It is Chords unless the
  exercise's `{defaults}`, a collection or plan item, or the address says otherwise, it goes into share links
  with the other settings, and the Exercise editor's preview has the same control.

- **Voice preset** fills start and end together. It shows a voice only while
  the range is exactly that voice's range.

- **Use my range** (next to the panel's title) sets start and end to the saved
  range through the panel layer, so it wins over the URL. With no saved range the
  button is off, and a line under the title, "Set your range first", is a link to
  the My range page; saving a range in another tab turns the button on.

- **Advanced**, the last fold of the panel, holds what most singers never need:
  today the exercise as Strudel code, for reading and copying.

- Every control applies the same way as any other layer, through
  `resolveSettings` in `engine/src/settings.ts`.

- **Loop** is a checkbox, off by default. It is a setting of the page, not of
  the engine: `loop=1` in the URL turns it on, and the panel writes `loop=1` or
  `loop=0` like any other value.

## Restart, Loop and when a change applies

A change does not interrupt a run in progress, so the roots and notes you see
belong to that run. The one exception is the tempo: moving the tempo slider (or
the up and down arrow keys) while a run plays changes its speed live, without
restarting it. The scheduler has already handed over the notes of the next
quarter of a second, so those keep their length, the next note starts when it was
going to, and the speed changes from there. Every note after that, and the pitch
bend of a glide, follows the new tempo, and the run still ends with its last
note. A glide that is sounding when the tempo changes keeps its length, and the
next note starts when it ends. The tempo changes the pattern only: the cue chord
and the pause after it keep their length in seconds, so a change never stretches
or squeezes one, whether it comes before or during it. While nothing plays, the
roots, the notes and the Strudel code follow the panel at once, and the next Play
uses them.

- **Restart** is a button next to Stop, enabled while a run plays, and the
  `R` key does the same. It stops the run and plays again from the first root
  with the settings now in the panel, count-in included. The screen wake lock
  stays on.
- **A change waiting.** When any setting other than the tempo differs from what
  the run started with, the Restart button is marked (filled in the accent
  colour, with a dot) and the status line reads "New settings: restart to
  apply". The status is a live region, so a screen reader announces it once.
  Undoing the change clears it. A tempo change together with another one goes
  live and leaves the other waiting. Restart and the next pass of a loop use the
  tempo in the panel, the same one the run now has.
- **Loop.** With Loop on, a pass that plays to its end is followed by the next
  one from the first root, until Stop or Space. Each pass uses the settings
  now in the panel, so a change made during a pass is heard on the next one
  with no Restart; the status then says the change starts on the next pass.
  Switching Loop on or off during a pass takes effect at the end of that pass.
  The count-in plays on the first pass only: the singer is already in the
  tempo, and a bar of clicks between passes would be dead time. Restart
  starts a new run, so it brings the count-in back. The screen wake lock stays
  on across passes. If a change leaves no repetition in the range, the loop
  ends and the page says why. The next pass starts after the player has set
  up again, so there can be a brief pause between passes.
- The played range always comes from the same place as for Play: a saved My
  range too narrow for the exercise gives way to the exercise's own range, for
  Restart and every pass.

## The practice view

The view follows the run through the player's `onEvent`:

- **Pattern.** The notes of the repetition being sung are drawn by pitch, one
  block per note. A note's height is its pitch in semitones above the root of
  its repetition, so the root is at the same place whatever the key, and its
  width is its duration. The vertical axis covers the root and its octave at
  least, and grows for a note below the root or above the octave. It has the
  same size for every repetition of a run, with a faint guide line on the root
  and on each octave of it. A flat or sharp degree (`b3`) sits at its own pitch,
  and its label is spelled to match (see Note labels). A glide is a block at
  each end, labelled with its two notes, joined by a slope. The cue chord is its
  own dashed box at the left, shown when the cue is on, named "Starting chord" (the Roman
  numeral of the chord, `I` or `V7`, shows on hover and on focus: the box is a tab stop, and
  a screen reader reads "Starting chord I", and the focus follows the box when the next
  repetition draws a new one; the Exercise editor's preview is the same); it lights while the cue
  sounds, for 1.2 s for a `[I:2]` at any tempo, and goes out when the pause after it
  begins: during the pause nothing is lit and no note is marked. The note sounding is filled with the accent colour, drawn taller with a
  larger label; the notes already sung are a deeper tint of the category colour
  than the ones still to come. A chord under the notes has no block and never
  takes the mark. For a screen reader the list of notes is named "Notes of this
  repetition: Legato, rising then falling": how the repetition is sung and the shape
  of its melody, with the rules and the strings of the name of a library tile
  (`site/layouts/_partials/tile-label.html`) but read from the repetition on the
  screen (`site/assets/js/contour-words.ts`), so a flipped pattern is described as it is
  drawn. A glide reads as one phrase ("Glide from C to G") and its two blocks are hidden
  from assistive technology. The Exercise editor's preview does the same.
- **Starting-note ladder.** The starting notes around the current one, a Step
  apart, highest first: two above, the current one large, two below, named as
  the note labels say (letters, solfège, or letters for degrees). A note the run
  does not sing is left empty, so the current one never moves. On a phone it is a
  row of three, lowest first. A starting note the run has yet to sing, on the side its
  next root lies (above the current one in a run that goes up, below it in one that goes
  down, and the side it is heading to in an up-and-down run), says "Next" beside it, one on
  each of those rows. The ladder is for the eyes (`aria-hidden`); one
  polite live region under it says "Starting note F3, run 6 of 12" for each
  change, once. It is silent while no run plays, so changing the range or the
  labels while idle says nothing, and a text that did not change is not written
  again. The first run is not announced when Play starts; each change after it is.
- **Progress.** One tick per repetition and a position such as `3 / 20`. The
  ticks already sung are dark, the current one is tall and in the category
  colour. The bar is a `progressbar` for screen readers.
- **Vowel.** The syllable of the sounding note (the `{vowel}` unless the
  pattern gives one), or of the first note while nothing sounds yet.
- **Note labels** are three chip buttons (`1 3 5`, `do mi sol`, `C E G`). They
  change what the notes and roots say, never the settings. A page opens with
  the note names saved on the settings page (`singing-practice.noteLabels`),
  or with solfège in Italian and letters in English (see `languages.md`) when
  none is saved. A chip changes them for that page only and saves nothing. The settings keep letter names, because that is what the engine
  reads. In the letter and
  solfège modes a note is spelled following its degree: a flat degree gets a flat
  name and a sharp degree a sharp one (`b3` at C is `Eb` or `MIb`, `b7` at D is
  `C`), and a natural degree is spelled the way its scale is from the root. A
  root with a black key is written as the flat or the sharp that gives its
  scale the fewer accidentals, the sharp when they tie: `Bb`, `Eb`, `Ab` and
  `Db` for a major scale, `C#` for a minor one, so in Bb major the notes are
  `Bb C D Eb F G A`.

### On a phone

At 600px and narrower the Play, Stop and Restart buttons are a bar fixed to the
bottom of the screen, showing only the ones that apply: Play, or Stop and Restart
side by side. Under it the settings are a
bottom sheet: the Settings bar shows the range, the tempo and the direction, and
opens the panel upwards, with Step among the controls and no disclosure to open. The bar is a button with `aria-expanded`, so Enter and
Space open and close it; Escape closes it and returns the focus to the bar, and
so does a click outside it. The session strip wraps under End session, and
the ladder is a row of three.

## Routines

A routine is the same player with a queue of items, not a second player. Each
library collection (`collections/`) has a page at `routines/<id>/` next to the
exercise pages, in each language (`/routines/daily-warm-up/` in Italian,
`/en/routines/daily-warm-up/` in English), made from the collection data by
`site/content/_content.gotmpl`. A card of the library's Routines tab links to it.
The page carries the `.vex` text of the exercises of the routine, and nothing
else is read: the script only ever parses `.vex`, never Strudel text.

- **The queue.** An item is an exercise or a pause. The strip has one segment
  for each, a pause's as long as its rest. The title is the exercise being sung,
  "exercise 2 of 5" (a pause is not counted), and the star, the ladder and the
  pattern are the current exercise's. Next and Previous are buttons on the Play
  bar, shown only on a routine page, and the `N` and `P` keys do the same.
  They go to the next and the previous exercise and skip pauses, so going back
  never lands on a rest; at the first and the last exercise the button is
  disabled. Next also skips a rest that is playing. An item change is announced
  once in a polite live region ("Exercise 2 of 5: Siren", "Rest, 20 seconds").
- **Auto-advance and the count-in.** When an exercise plays to its end the next
  item starts at once, with its own count-in from its settings: the count-in is
  what separates two exercises. A pause is a timed rest, shown as a large
  countdown with what comes next, and ends by itself. After the last item the
  strip is full at 0:00 and Play starts the queue again from the first item.
  Stop stops the item being sung and keeps it as the current one; Restart plays
  the current item again from the start, not the queue. End session works as on
  an exercise page.
- **Settings.** An exercise in a routine plays with the settings its item gives
  it, over its own `{defaults}` and over the saved range: the collection asked
  for that tempo or range for that exercise. The URL and the panel are above the
  item, so the singer's own choices win over the collection (the order is in
  [vex-format.md](vex-format.md#resolution-order)). The panel is the singer's for
  the whole session: a change made while one exercise is current is kept for the
  ones after it, in place of what their items say, and the address carries it
  (`?tempo=90`). The panel shows the current exercise, or the one after a rest
  while a pause plays, so it can be set before it starts. An exercise whose range
  leaves no repetition holds the queue and says why, like a run that cannot
  start; Next goes past it.
- **Loop.** Loop repeats the exercise being sung, so it holds the queue on it
  until Next or Stop; a pause plays once whatever Loop says.
- **Favourites.** A star on the queue's current exercise uses the same
  favourites as the rest of the site. The built-in Favourites routine is at
  `routines/favourites/` and plays the exercises starred on this device, in the
  order they were starred, with no item settings. The stars are on the device,
  so the build cannot know them: that page carries the `.vex` text of the whole
  library in its data (the same text as the exercise pages, so it grows with the
  library) and the script picks the starred ones when it opens. An id the library
  no longer has is skipped, and it stays in the list. With nothing starred, the
  page says so and links to the library, and has no Play bar.
- **Your own routines.** A singer builds a routine from the player and a routine
  page, and it plays here as a queue, not in a second player. They are kept on
  the device (see [shell.md](shell.md#back-up-and-restore)); see
  [User routines](#user-routines).

The queue's decisions are in `site/assets/js/queue.ts`, with no DOM: where
auto-advance, Next and Previous go, the layers an item plays with, the seconds
across the queue, the order of the Favourites routine and the items of a user
routine.

### User routines

A user routine is a title and a list of items, the same items as a library
collection: an exercise with the settings it plays with, or a pause with its
seconds. They are stored under `singing-practice.routines` and carried by the
backup. The logic (create, rename, add an item or a pause, move, remove, delete
and the checks) is `site/assets/js/routines.ts`, with no DOM; it is bounded to 50
routines, 100 items in each, titles of 80 characters and pauses of up to 600
seconds, and a change that would pass a bound is refused with a message, never
trimmed.

- **Adding from the player.** An exercise page has **Add to a routine** in its
  settings. It saves the exercise being shown as the last item of a routine the
  singer picks, or of a new one they name there, with the settings the panel holds
  now: the tempo, the start and the end, the direction, the step, flip and the exercise's
  own `{param}` values. Only the ones away from what the exercise plays with when
  nothing but the saved range is set are kept, so an exercise left as it is has no
  settings and still follows My range. The count-in, the cue and Loop
  are not kept. An item that holds no direction takes the exercise's, so a routine
  saved before the built-in direction became up and down now goes up and back for
  an exercise that sets none. The add is said once in the page's polite live region, shown next
  to the button with a link to the routine, and refused with a reason when a bound
  is passed or the browser will not store it. There is no routine mode in the
  Exercise editor and no add control on the library's tiles.
- **The routine page** (`my-routine/?mine=<id>`) names the routine, with a field
  to rename it, and lists its items with their settings. Each item has Move up,
  Move down and Remove buttons (44px targets, no dragging, each said in a polite
  live region), and a pause is added with its length in seconds. Play routine
  opens the player, and Delete routine asks first. An exercise the library no
  longer has is shown as such and stays until it is removed.
- **Playing.** The player page for a singer's routine is
  `routines/mine/?mine=<id>`, made like the Favourites page: it carries the `.vex`
  text of the whole library, and the script reads the routine from the device
  when it opens. The items play as a library routine's do, so a saved setting is
  the item layer: over `{defaults}` and My range, under the URL and the panel. An
  exercise the library no longer has is skipped and stays in the routine. A
  routine that is not on the device, or has no exercise left to play, says so and
  links to the Routines tab or to the routine page.
- **Plans** come from the library, and the singer may change the content of one they
  planned (see [Planned instances](#planned-instances)); there are no user-made plans
  yet. Their sessions are played from the Plan page (see [Plans](#plans)).

## The check-in

When a session plays to its end the page asks "How did it feel?" with four
answers, in this order: Easy, Comfortable, A bit hard and Too hard. A session is
the queue of the page: an exercise page is a session of one exercise, a routine
page and the Favourites routine are sessions of several. The answer is stored on
the device with the session, for the plan scheduler
([#114](https://github.com/gjed/singing-practice/issues/114)) and the range
history ([#115](https://github.com/gjed/singing-practice/issues/115)) to read.

- **Where it shows.** The question is laid over the practice panel, which keeps
  its size, so nothing under it moves and the Play bar stays where it is. Focus
  goes to the question, so a screen reader reads it and Tab reaches the answers.
  Each answer is a button at least 44 px high. An answer is confirmed in the
  polite live region of the queue ("Saved: Comfortable.").

- **Skipping.** Skip, or Escape, closes the question and stores nothing. So does
  pressing Play, Next or Previous: the singer has moved on. A browser that will not
  store the answer is not told to the singer; the player goes on as before.

- **When it asks.** Only when the queue plays to its end, and only if a note
  sounded in it. Stop, Loop (which never ends) and a range that leaves no
  repetition do not ask. End session does not ask either: it is the way out of the
  page, and a rating for half a session would tell the scheduler something it did
  not plan. A session that was stopped and then played on to its end is one
  session, and its record has what was sung across both runs.

- **The record.** `site/assets/js/checkin.ts`, with no DOM, builds it from the events
  the player heard, and the tests are in `site/test/checkin.test.ts`:

  ```json
  {
    "at": "2026-12-04T16:30:00.000Z",
    "played": "daily-warm-up",
    "rating": "comfortable",
    "seconds": 312,
    "items": [
      { "id": "warm-up/siren", "tempo": 100, "start": "C3", "end": "A4", "direction": "up", "lowest": "C3", "highest": "A4" }
    ]
  }
  ```

  `at` is when the queue ended. `played` is the exercise id on an exercise page,
  the routine id on a routine page, `mine/<id>` for a singer's own routine on
  `routines/mine/` (so it is never taken for a library routine of the same id),
  `favourites` on the Favourites routine and `plan/<instance id>` for a session of a
  planned instance of a plan (see [Plans](#plans)).
  `rating` is `easy`, `comfortable`, `a-bit-hard` or `too-hard`. `seconds` is how
  long the queue was sung, in whole seconds. `items` has one
  entry for each exercise that was sung, in queue order: the settings it was played
  with (the tempo as it was when the exercise last played, the range and the
  direction) and the lowest and highest note that actually sounded. The notes are
  the ones sung, not the configured range, so an exercise left half way records
  what was reached. The range history takes them
  at a rating of Comfortable or easier. An exercise that never sounded a note has no entry.

  `seconds` is optional, and the check accepts a record with or without it (a
  number from 0 to 86400, a day, when present). It is counted from the first note
  of each run to where that run stops or ends, rests of a routine included, so
  time spent stopped between two runs of one session is not in it. Records made
  before it was kept have no `seconds`, and backups made before that restore
  unchanged. The Progress page (see [shell.md](shell.md#progress)) counts such a
  record as a session but leaves it out of the minutes per session and the total
  time, instead of reading it as no time.

- **The store.** The object store `checkins` of the site's IndexedDB database
  (`site/assets/js/db.ts`), one record each, oldest first, with no limit on how
  many. It is called `checkins` in the backup (see
  [shell.md](shell.md#back-up-and-restore)). Reading and adding are asynchronous:
  the player closes the question when a rating is chosen and says the answer was
  kept once the record is stored, and says nothing if the browser would not store it.
  Older versions kept the list in `localStorage` under `singing-practice.checkins`
  (500 records at most); `migrateCheckins` moves it the first time the history is
  read and removes the key only after the write succeeded, so running it twice or in
  two tabs adds no record twice. Text under that key that cannot be read is left
  where it is and not moved.

## Plans

A plan says what to sing each session and how it gets harder from week to week.
A plan, the library's or one the singer wrote ([plan-format.md](plan-format.md#plans-of-your-own)),
is a template: the singer plans it as a **planned instance** (see
[Planned instances](#planned-instances)), and may follow several at once, from
different plans or from the same one. The scheduler (`site/assets/js/schedule.ts`,
tests in `site/test/schedule.test.ts`) works out which session is next and at what
level from four things: a plan, one planned instance of it (its id, the
plan, the day it started, the weekdays the singer practises, the sessions the
singer moved and the level steps and edits the singer made to single sessions), the
check-ins and the time now. It runs once for each instance, with the rules below, and an
instance knows nothing of the others. It has no DOM, no storage and no clock of its
own. The plan it is given is the one the instance follows: the library's plan or a plan of
the singer's, or the singer's own copy of its content when they changed it (see
[Planned instances](#planned-instances)), which one resolver
(`site/assets/js/plan-resolve.ts`) picks for every reader, so the scheduler, the
calendar, the coming weeks, Today, the export to a calendar and the player agree. The scheduler does not know
which it was given, and an instance of a plan of the singer's, with the same content, is scheduled, projected,
exported and played as an instance of a library plan is (`site/test/plan-mine.test.ts`).

- **A session of an instance** is a check-in whose `played` is `plan/<instance id>`
  (so `plan/range-builder` for the instance whose id is `range-builder`), made on
  or after the start day. The player records it; the scheduler reads it. Check-ins
  of another instance, whether of the same plan or of another, of a routine or of
  an exercise never count, and neither does one from before the start day. Days are
  the singer's own local days, not UTC days, and a change of clocks does not move
  a session to another day.
- **One session a day.** A plan asks for one session a day. If there are several
  check-ins of the plan on one day, only the first counts, so a second run, or
  singing twice to catch up, never moves the plan on twice. A session sung on a
  day that is not a practice day counts, and that day's session is done.
- **Weeks are runs of sessions.** A plan week is not a calendar week: it is the
  next `sessionsPerWeek` sessions that count, and it begins when the one before
  ends, on whatever day that is. There is no Monday or start-weekday boundary, and
  a plan started on a Saturday has no short first week. A week with too few
  sessions is not over yet, however many calendar weeks go by: the plan moves at
  the singer's pace. A plan with `weeks` is finished when its last week is done,
  at whatever level it reached; a plan without `weeks` never is, and its climb
  lists the weeks up to the current one.
- **Missed days roll forward.** Which session is next depends only on how many
  have counted, and one is due on a practice day at most. A session not sung on its
  day is due on the next practice day: it is never lost and never doubled. On a
  day that is not a practice day nothing is due, and the next practice day is the
  first one after today. With the start day in the future nothing is due and no
  check-in counts yet; the next practice day is the first on or after the start.
- **Moved and skipped sessions.** The singer may move one session to another day, or
  skip it, from the calendar. A move is kept in the instance by the session's number
  (see [Planned instances](#planned-instances)). The session goes on the day it was
  moved to, which need not be a practice day, and every later session follows it on
  the next practice days, as after a missed session; a skip is a move to the next
  practice day. The level is unchanged, because it depends only on how many sessions
  counted, and no session is lost or doubled. A session is never placed before today
  (or tomorrow, once a session was sung today), before the start day or before the day
  after the session ahead of it: a move that would be is not honoured, and the session
  falls on its practice day as a missed one does. So a session moved away from today
  is not due today, and one moved onto today is due, whether or not today is a
  practice day, and the scheduler and the projection agree on it. The moves of
  sessions already sung are ignored and are dropped when the instance is saved. An
  instance with no moves follows the rules above as they stand. The time of day of
  an instance never changes which session is due: a session is due all of its day.
- **Level steps and edited sessions.** From a session on the calendar, sung or to
  come, the singer may make that session and every later one one level easier or
  harder, and may edit the session. Both are kept in the instance by the session's
  number, as a move is, so they stay with their session when a missed day or a move
  shifts the rest, and the scheduler and the projection are the one place that applies
  them: the calendar, the coming weeks, the chart, Today, the player and the export
  agree. An instance with none of them follows the rules here as they stand.
  - *A step* is a whole number added to the level of the session it is from and of every
    later one, on top of the level the weeks give: steps from different sessions add up,
    the weekly climb of clean weeks goes on underneath, and a session is never played
    below level 0. The sum may go below the level reached so far, and a step moves at
    least one session: one that would change none (every session from there on is at
    level 0 already and the step is down) is not made. The level of a week on the chart
    and in the coming weeks is that of its first session still to sing, and a week that is
    done is drawn at the level its weeks reached, as it was sung, so that a step does not
    rewrite it and saving the instance does not change it. What a level adds to a week is
    the first `progress` in the items of the session the week is drawn at, its edit's when
    it follows one. A week whose sessions are not all at one level says "Levels 1 to 2"
    instead of what a level adds.
  - *An edit* is the items a session plays instead of the plan's: exercises, pauses and
    settings, checked as the content's session is. It is for that session only, or "and
    later", for it and every later session. Of several edits a session follows the one
    from the nearest session at or before it that is for it or for the ones after it
    too: an edit of one session does not end an earlier "and later" edit for the
    sessions after it, and a later "and later" edit takes over from its session on. The
    weeks, the sessions a week, the rules and the whole-plan `content` stay the plan's,
    and the edit replaces only the session: the level adds its offsets to the items of
    the edit, from the `progress` they have, as to any others. An edit whose items say
    what the session would play without it is no edit.
  - *Sessions already sung.* An edit "and later" from a session already sung is for the
    sessions to come, and one for that session only has nothing left to change and is
    not offered. When the instance is saved (`pruneAdjust`) the steps from sessions sung
    become a step from the next session, a sum of 0 goes, the edits of one session
    already sung go, and of the "and later" edits from sessions already sung only the
    nearest stays, since it over-rides the others for every session to come.
- **What a rating does.** The plan lists ratings under `rules.hold` and
  `rules.advance`.
  - A session rated in **hold** (too hard, in the library plans) is sung but does
    not count: the week waits, the next session is the same one at the same level,
    and the week it falls in spoils, so the level does not go up at its end.
  - A session rated in **advance** counts, and keeps the week clean.
  - A session rated in **neither** counts toward the week but spoils it.
  - A rating in both lists is taken as hold.
- **Levels.** Level 0 is the plan as written. When a week is done the level goes
  up by one if the week was clean, that is if every session that counted in it was
  rated in `rules.advance` and none was rated in hold. After a week with a session
  in hold or in neither list the next week is sung at the same level again, so a
  harder rating never climbs sooner than a milder one. The weeks' level never goes down (a level step
  can take a session below it, never below 0). Each level adds
  the `progress` of an exercise once more: `progress.end` semitones on `end` and
  `progress.tempo` bpm on `tempo`, times the level.
- **What it returns.** Whether today is a practice day, whether a session was
  already sung today, whether the next session is due today, and the next day with a session
  (a practice day, or the day a session was moved to). The week (from 1) and the level, and the sessions done this week of
  `sessionsPerWeek`. Whether the plan is finished. The items of the next session:
  each exercise with its own `settings` and the level's `offsets` (`end` in
  semitones and `tempo` in bpm), which the page applies through the settings
  resolution of the engine; the voice range is not resolved here. And for the
  climb chart one entry per week with its level, the offsets of the first item
  that has a `progress`, and whether the week is done, current or to come. The
  level of a week to come assumes every remaining session is rated in advance.
- **The projection.** `project` (same file, tests in `site/test/schedule.test.ts`)
  lays out the sessions of one instance for the Plan page's calendar: those sung
  (the sessions above, with their day and rating) and those still to come, each with
  its day, its week and place in the week, its level and its items with the level's
  offsets. It runs the rules above and cannot know what will be sung, so it assumes
  every coming session is sung on its practice day and every coming week goes up a
  level. Its first coming session is the one the scheduler calls next, at the level
  it gives: today when the session is due, otherwise the next practice day. A
  session that is not sung on its day is not a gap in the projection; the next
  projection, drawn after the day has passed, starts from the next practice day. A
  week that is spoiled, by a session in hold or in neither list, repeats the level
  and the climb resumes after it, as the scheduler's climb says. It stops at the
  plan's last week, or at twelve weeks (84 days) from today or from the start day when
  that is later, whichever comes first, so a plan without `weeks` is shown twelve weeks
  ahead. An instance that is
  finished, or has no practice day, has no coming session, and one that has not
  started has its first on the first practice day on or after the start.
  Each coming week lists the days of its sessions, and the week being sung starts with
  the days already sung in it, a session in hold included since it falls in the week,
  so its dates cover the whole run and not only what is left of it.

### Planned instances

A planned instance is `{ id, plan, start, days }` and, when the singer sets them,
`time`, `moves`, `content`, `steps` and `edits`: the instance's own id, the id of the
plan (a library plan, or one the singer wrote, whose id starts with `my-`), the start day as `YYYY-MM-DD`, the practice weekdays, the time of day, the
moved sessions, the plan the singer changed, and the level steps and edits of single
sessions. The
singer's instances are one list in `localStorage` under `singing-practice.planned`
(`site/assets/js/plan-choice.ts`, tests in `site/test/plan-choice.test.ts`), with a
validator in `site/assets/js/storage.ts` like the other stores, at most 20 of
them. Two instances may overlap on the same days and come from the same plan.

- **The id** is lowercase words joined by hyphens, at most 64 characters, so it is
  also the API's item id ([sync.md](sync.md)) and `plan/<id>` is a valid `played`
  for every version of the site. A new instance gets a generated one, `p` and a
  base 36 number made of the time and a random part, that is none of the ids in
  use and none of the library's plan ids and none of the singer's.
- **The time of day** is `"HH:MM"` on 24 hours, local time, such as `"19:30"`: the
  time the singer plans to sing. It is set in Change schedule and is left out of the
  record when there is none, so an instance that never had one needs no upgrade. The
  calendar shows it, in the page language's way of writing a time, on the sessions
  to come and in their accessible names, and Today and the Plan page say it after
  the session due or the next one. The export to a calendar file
  ([below](#exporting-to-a-calendar)) puts it on the events. It has no time zone: it is
  the singer's own clock, as the days are.
- **Moved sessions** are `moves`, an object from a session number to the day it is on,
  `{"5": "2026-12-20"}`. The number is the count of sessions of the instance, sung
  and to come, from 1, and not the plan week's (session 5 of a plan of four a week is
  the first of week 2). Every day a session was sung counts, one rated in hold
  included, and the next is the number after them, so a number does not change when
  an earlier session is moved. A skip is stored as a move
  to the next practice day, so a skip and a move are one thing, the calendar says
  "Moved" for both and Back to its usual day undoes either, by removing the entry.
  A session may be moved from today up to the end of what the calendar shows (twelve
  weeks) and to no day before the session ahead of it, so it never lands on another
  session of the same instance; it may land on a day another instance has a session
  on. Moving a session to the practice day it falls on anyway is no move: its entry,
  if it had one, is removed. Changing the start day drops the moves (and the steps and edits below), because the
  numbers count the sessions from the start day on and would pin sessions the singer
  never moved. A session already sung cannot be moved, and the entries of sessions sung are
  dropped when the instance is saved. At most 100 entries; a key is a number from 1 to
  9999 and a value a `YYYY-MM-DD` day, and a backup or an item from the account that
  has a bad time or a bad move is refused like any other value the store refuses (a
  value that is only a day not on the calendar is dropped, as a start is). The level
  steps and the edits of single sessions below use the same numbers. When the singer makes the plan shorter, the entries of sessions it no longer
  has (more than the sessions sung plus those left in its weeks) are dropped with the ones
  sung when the instance is saved.
- **Level steps** are `steps`, an object from a session number to a whole number, not 0,
  that is added to the level of that session and of every later one: `{"5": -1}` plays
  session 5 on one level lower, `{"9": 1}` session 9 on one higher. The key is the
  session number of `moves`. A step made from the calendar is the first that changes the
  level of a session from there on, so Easier from a session that is above level 0 lowers
  its level by one, and what the sum holds below 0 is never a step that does nothing.
  At most 100 entries, each of at most 99 either way. The key is left out when no step is
  left, as when two opposite steps from the same session cancel.
- **Edited sessions** are `edits`, an object from a session number to
  `{ "items": [...], "later": true }`: the items the session plays (the content's
  `session` items, with no `seconds`, which the resolver works out as it does for a copy,
  and which leaves out an exercise the library lacks, and an edit with nothing left), and
  `later` when the edit is for the sessions after it too and left out when it is for that
  session only. One edit for each session number: editing it again replaces it. At most
  30 sessions and 20 KiB of JSON for all of them, whatever their items: the largest
  instance, with the largest content, 100 moves, 100 steps and that much of edits, is about
  58 KB against the API's limit of 96 KiB for an item, and a test holds it under three
  quarters of it. The items are checked as the content's session is
  (`sessionProblemsOf`, without the library in the store and the sync, with it when the
  singer saves). Both keys are set from the calendar of the Plan page, kept by the
  session's number, and dropped by `pruneAdjust` for what sessions already sung make
  useless (see [Plans](#plans)).
  - *Whole plan and single sessions.* Changing the whole plan (Change the plan) leaves the
    steps and the edits as they are: a session the singer edited keeps its items, and the
    page says so in the form's How it works. Put back to the library's plan removes the
    copy, the steps and the edits together, so the instance follows the library again.
- **Changed content** is `content`, the singer's own copy of the plan, shaped as a
  plan's content ([plan-format.md](plan-format.md#changing-a-planned-plan)): `weeks`
  (left out for an ongoing plan), `sessionsPerWeek`, the `session` as exercise items
  (`id`, `settings`, `progress`) and pauses, and `rules` with `advance` and `hold`, both
  lists. It has no `seconds`: the site works the length of an item out from the exercise
  at the item's settings, with the engine, as the build does for a library plan (the
  exercise's own range, count-in included), so a slower tempo or another exercise
  changes the minutes the pages show. It is set in Change the plan on the Plan page, and
  is kept only once the singer has changed something: saving content that says what the
  library's plan says, or Put back to the library's plan, removes the key, so an instance
  never changed follows the library's plan, and a later change to the plan in the library
  reaches it, while a changed one keeps its own copy. The copy is the whole content, not a
  list of differences, so what the library later adds to the plan does not reach it either.
  - *Which plan an instance follows* is the copy over the library plan's title and
    translations, or the library plan itself. An exercise in the copy that the
    library no longer has is left out when the plan is read, and the Plan page says
    which; the copy itself is not rewritten, so an exercise a device's library lacks is
    still in what it syncs.
  - *The whole instance.* A change counts for the sessions already sung too: they are
    read again with the new length, sessions a week and rules (a plan made shorter than
    the weeks sung is finished). The check-ins, the `played` name, `time` and `moves`
    keep their meaning. The practice days follow a new number of sessions a week when
    they were still the ones suggested for the old (`defaultDays`) and stay as they are
    otherwise.
  - *Validation.* `problemsOf` in `site/assets/js/plan-content.ts` applies the rules of
    `vex lint` for a plan to the copy: the length, at most 30 items, a pause of 1 to 3600
    seconds, `start`, `end` and `voice` refused on an item, a value each setting takes (the
    engine's `settingProblem`, which the lint uses too), a `progress` of whole numbers (at
    most 24 semitones and 60 bpm), `advance` not empty and no rating in both lists.
    The store and the sync check the copy without the library, which they never have:
    the shape, the limits, the settings every exercise has, and a name and a value for the
    others; the Plan page checks it with the library as well, so an exercise the library
    does not have and a setting the exercise does not take are refused when the singer
    saves. A backup with a copy that is refused is refused whole, as invalid under
    `planned`, and an item with one is skipped by the sync, as for any bad value; the
    instance is not loaded. The largest copy is about 37 KB, with the largest list of moves, well under
    the API's limit of 96 KiB for an item (with the steps and the edits as well, see above).
- **Older versions.** A version before the time, the moves, the content, the steps and the edits reads an
  instance with anything but its four keys as not usable. On the same device, a tab of that version
  that is still open reads the list as no instance at all until it loads the new
  release (it stores nothing by reading, but planning a plan in that tab would write
  a new list over it); a backup with such an instance is refused whole by that version, as
  invalid under `planned`; and a device of that version that syncs skips the item
  and counts it, and keeps its own copy of the instance without the new fields, which
  it sends back if the singer changes that instance there. So the record is written
  with `time`, `moves`, `content`, `steps` and `edits` only once the singer sets one, an instance with none
  is the four keys that every version reads, and a time cleared, a move put back, a step
  cancelled, an edit removed or a plan put back to the library's returns it to them. A version
  that knows the time, the moves and the content but not the steps and the edits does the same with
  an instance whose sessions were stepped or edited: it reads it as no plan until it loads this
  release, and its sync skips the item and keeps its own copy. Nothing in the validator is loosened
  for it: only that release could read it.
  - *An instance of a plan of the singer's, in a version before the plans of the singer's.* Its
    record is ordinary, so the list is read as before, but that version's resolver has no plan of
    that id and treats the instance as one of a plan the library no longer has: it stays in the list,
    counted among the 20, and is not shown, not on the Plan page, not on Today and not in the player,
    where its link plays nothing. Nothing is lost, refused or rewritten: its check-ins, `plan/<id>`, are
    ordinary check-ins that sync and that the new version counts again, and it shows again once the
    device loads this release. That version's sync does not know the kind `myPlans`: it skips
    the items, never sends a change or a delete for them and does not fail ([sync.md](sync.md#plans-the-singer-wrote-and-a-device-that-has-not-updated)),
    and a backup with `myPlans` is refused whole by it as `unknown-key`, naming it, with nothing
    changed. Nothing in the validators is loosened for it.
- **The single plan of older versions** (`singing-practice.plan`, a plan id, a
  start and the weekdays) becomes one instance on the first read after the update:
  `{ id: <plan id>, plan: <plan id>, start, days }`. Its id is the plan's, so its
  check-ins, whose `played` is `plan/<plan id>`, are still the instance's and none
  is rewritten: it is at the same session and level as before. The old key is
  removed once the instance is stored. A backup made by those versions, with its
  `plan`, restores into the same one instance.
- **Stopping** an instance removes it from the list and leaves its check-ins in the
  history, which Progress still shows, under the plan it was made from while the
  instance is there and as "a plan you stopped" after. Planning the same plan again
  is a new instance with a new id, so it starts at its first session.
- **An instance of a plan the library no longer has** stays in the list and is not
  shown, as the single choice did.
- **An instance of a plan of the singer's** is an ordinary instance whose `plan` is the plan's
  id (`my-` and a base 36 number: inside the rule every `plan` follows, so no version of the
  site reads the record as anything but an instance). The resolver looks for the plan among the
  library's and then the singer's, and the ids never meet, so the instance is read as one of a
  library plan with that content is. Its title is the singer's, as the plan has it now: a
  change to the plan reaches an instance that has no copy of its own, as a change to the library
  does, and one that has keeps its copy under the plan's new title. The Progress page names its
  check-ins by the plan's title while the plan is there.
  - *When the plan is deleted.* The Plan page asks first, and leaves every instance of the plan and
    its check-ins as they are, and gives each instance that has no copy of its own the content the plan
    has as its `content` (the steps, the edits, the moves and the time stay). The instance then
    resolves with no plan: it follows its copy, under the title "A plan you deleted" (the page
    language's; the Progress page says it too), is scheduled, shown on the calendar, on Today and in the export, and is
    played as before, with nothing to be put back to (its Put back to the library's plan is not
    offered) and the card says in one sentence that the plan it was made from was deleted. It can be changed
    and stopped like any other. An instance that has no copy and no plan, which happens when the plan
    is deleted on one device before the instance, changed on another, has synced its copy, cannot be played: it is
    not shown on the calendar, on Today or in the player, and the Plan page lists it apart under "Plans without
    sessions", with a Stop button, so it does not sit in the list of 20 unseen. A restore of a backup
    replaces the plans like every store, so a backup made before a plan was written clears it and leaves
    its instances in that state, with or without a copy. An instance of a library plan the library no longer
    has is not listed there: it is as it was.

### Exporting to a calendar

The Export button under the Plan page's calendar downloads the sessions still to come
as one `singing-practice-plans.ics` file, made on the device when it is pressed: no
server, no sign-in and no calendar API, and nothing stored changes. The writer is
`site/assets/js/plan-ics.ts` (tests in `site/test/plan-ics.test.ts`); it takes the
calendar model of the page, so the file holds exactly the sessions the calendar shows, of every
instance, as far as the projection reaches (twelve weeks), a moved session on its moved day.
Each is an event titled with the plan's name in the page language (with the start day
when two instances have the same plan, as on the calendar), at the instance's time of day
for as long as that session lasts (`itemsMinutes` of its items: the plan's, or the
singer's edit of that session), or an all-day event when it
has no time. Its description says the week, the session and the level (with the singer's level
steps), lists the exercises of the session, the edit's when it has one, and ends with the link to the session's player
page (`routines/plan/?planned=<instance id>`, on the site's base address in the page
language), which `URL` carries as well, since some calendars show only one of the two.
The times are floating, with no `Z` and no `TZID`, like the instance's time: a calendar
reads them in its own time zone, which is the singer's, and a 19:30 session stays at
19:30 when the clocks change. The UID is `<instance id>-<session number>@<host of the site>`, with
the number the session has in `moves`, so a second export of the same session has the same UID
and a calendar that matches on UID updates the event, a session moved after a missed one
included: it keeps its UID and has a new date. `SEQUENCE` is the minute of the export, which
only grows. The file is a copy and the page says so next to the button: what changes on the site reaches the calendar
only by exporting again, events of sessions already sung and of instances stopped stay in
the calendar until the singer deletes them, and a calendar that does not match on UID adds
the events again. With no session to come there is no button.

### The base range

A plan item never sets `start`, `end` or `voice` (`vex lint` refuses them), so a
plan session is always sung in **the singer's saved range** (My range), the same
layer an exercise page reads. No plan file and no page code sets a range for a plan
item. The scheduler returns only the level's offsets, and they are applied on top
of that range: the end note goes up by `progress.end` semitones from where the
saved range ends, and the tempo by `progress.tempo` bpm from the item's own tempo,
or the exercise's. The start stays the saved one. A saved range too narrow for the
exercise is dropped for it, as on an exercise page, and the page says so: the `end`
is then not raised and only the tempo climbs. When the singer has no saved
range the base is the exercise's own `{defaults}` range, which is what an exercise
page plays in. Change the saved range and the plan session is played in the new
range from the next time it opens, because the page reads the range then.
`site/assets/js/plan-session.ts` does this with no DOM, and
`site/test/plan-session.test.ts` has the tests.

### Playing a plan session

Start on the Plan page or on Today opens `routines/plan/?planned=<instance id>`, a
player page made like the Favourites page: it carries the `.vex` text of the whole
library and the library's plans, and the script reads the singer's instances
(`singing-practice.planned`) and plans (`singing-practice.myPlans`), the check-ins (IndexedDB) and the saved range when it
opens, resolves the plan the instance follows with the exercises it parsed (its own copy,
without an exercise the library no longer has, or the library's plan, or the singer's) and plays the session
of the instance the address names. A link with no
`?planned=` plays the singer's one instance, and none when they have several. The queue is the items of
the plan's next session (the singer's edit of it when it has one, at the level the steps make), exercises and pauses in order, played as a routine's
are: pauses play out, Next and Previous skip them, and the strip, the settings
panel and the keyboard work as on any routine page.

- **The settings.** The offsets of the level are resolved into the settings of each
  queue item when the page opens: `end` and `tempo` are written as text into the
  item layer, worked out from what the exercise plays with when only the saved
  range and the item's own settings are set. The layer order is unchanged, so the
  URL and the panel still win over the item, and a change made in one exercise holds
  for the rest of the session, as in a routine. Resolving them into the item keeps
  the player and `queue.ts` as they are; the offsets cannot be sent as they are,
  because adding semitones to an end note needs the saved range, which only the
  browser has.
- **The check-in.** At the end of the queue the player asks how it felt, and the
  record says `played: "plan/<instance id>"`, so the scheduler counts it for that
  instance and for no other. Skipping the
  question stores nothing, and the session does not count.
- **Which session.** Always the next one the scheduler gives, whatever the day. The
  Plan page decides when to offer Start (see [shell.md](shell.md#plan)); a session
  sung on a day that is not a practice day counts, and a second one on the same day
  plays but does not count.
- **Nothing to play.** An instance the singer does not have, a finished plan, or
  check-ins the browser cannot read: the page says which and links to the Plan
  page. End session returns
  to Today when the visitor came from it, and to the Plan page otherwise.

## URL parameters

The query string is the URL layer, for example:

```text
/range/major-arpeggio/?tempo=90&start=A2&scale=minor
```

- Any setting name (`start`, `end`, `voice`, `tempo`, `step`, `direction`, `flip`,
  `cue`, `count-in`, `accompaniment`, `loop`) and any parameter the exercise declares can be a key. The
  values use the syntax of the Settings table: `step=%2B2`, `count-in=2bar`,
  `flip=on`, `cue=off`, `accompaniment=drone`, `loop=1`. A `+` in a query string means a space, so a bare `step=+2` is read
  as `+2` for that one setting.
- Unknown keys and values that do not fit are ignored. Nothing from the URL is
  evaluated, and raw Strudel is never accepted from it.
- The panel writes its values back into the query with `history.replaceState`,
  so a reload or a copied address keeps the settings. It adds no history
  entries and leaves other parameters alone. The write waits until the panel has
  been still for 250 ms (and happens at once when the page is hidden or left), so
  a held arrow key or a dragged tempo slider is one write, not dozens: Safari
  stops accepting `replaceState` after about 100 calls in 30 seconds. The panel
  and the playback change immediately; only the address trails.
- `mine=<id>` on `routines/mine/` names the user routine to play, and on
  `my-routine/` the one to edit; it is not a setting, so the engine ignores it,
  and the panel's write-back keeps it.
- The hash is not used here. It is kept for share links of user exercises.

## Saved range

The singer's saved range is the layer between `{defaults}` and the URL. The
page reads it from `localStorage` under the key `singing-practice.range`:

```json
{ "start": "A2", "end": "E4" }
```

It sets only `start` and `end`. Nothing is saved by default, and the pages that show the range
say "Not set" until it is: the player's own start and end are never shown as the singer's range.

### My range page

The singer sets the saved range once on the My range page (`/my-range/`),
linked from the library page and the app shell's navigation. An exercise page has
no navigation, so with nothing saved the Use my range button is off and the
"Set your range first" line under it is a link to it. It has the voice presets
(soprano, alto, tenor and bass, one tap each, the notes of the engine's `VOICES`),
a lowest and a highest comfortable note, set with the same note pickers as the
panel's start and end, and a Save and a Clear button. With nothing saved the page
says "Not set" and the pickers are empty. Above them is a row of piano keys from C2 to C6, each a button that plays
its note with the player's piano, so the singer can find the lowest and highest
comfortable notes by ear. The keys are one tab stop, and the left and right
arrows, Home and End move between them.

- Save refuses a note that does not fit the syntax and a lowest note above the
  highest, says which, and keeps what was saved before.
- The notes are stored as sharps (`Bb2` is saved as `A#2`).
- A preset saves its voice's range in one tap and fills the pickers with it.
- Clear removes the key, so every exercise uses its own start and end again, and
  empties the pickers.
- The player reads it like any other saved range: it fills the panel's start
  and end on every exercise, a collection's range for an item of a routine
  overrides it, a `?start=` or `?end=` in the address overrides both, and the
  panel overrides all of them.
- The range stays on the device and is never sent anywhere.

The page script is `site/assets/js/my-range.ts`; the picker is
`site/assets/js/note-picker.ts` and the keys are
`site/assets/js/note-keyboard.ts`. `site/assets/js/range-presets.ts` has the
presets (`presetNotes`, `savePreset`) and `bindPresets`, which Today's range card uses
too. `site/assets/js/range.ts` has the DOM-free
helpers it uses: `checkRange`, `saveRange`, `clearRange` and `loadRange`, which
returns the stored range with its MIDI notes, or nothing when the stored text is
not a usable range.

## The pitch check

The player can show how far your voice is from the current note. It is off by
default, it needs headphones and it never touches the microphone until you press
a button for it.

- **Turning it on.** The switch "Check my pitch" is at the foot of the practice
  panel, and a checkbox in [Settings](shell.md#settings) keeps the same choice.
  Turning it on shows what it needs: headphones, wired or Bluetooth (without them
  the microphone hears the reference note from the speaker, and what it reads is
  the player, not you). With Bluetooth headphones the singer should use the
  device's built-in microphone, or wired headphones: a Bluetooth headset's own
  microphone makes it switch to the hands-free profile, which drops the piano to
  call quality and changes the latency. It also shows a line saying that the audio is processed in the
  browser and is not stored or sent anywhere. Only then does a "Start the
  microphone" button ask the browser for the microphone, as sung: echo
  cancellation, noise suppression and automatic gain are off. The saved choice
  says "check wanted", not "microphone allowed": on a later visit with it on, the
  player shows the check ready and the browser is still not asked until you press
  Start.
- **What it reads.** While a run plays, the indicator shows the distance in cents
  between your voice and the current note, a word (in tune, sharp or flat) and a
  needle on a short scale (the zone of in tune, then 100 cents either side). A
  distance is folded into one octave around the note, from -600 to +600 cents, so a
  voice an octave or two away from the written note reads as the distance to the
  note's own octave. Nothing is read while you are silent or the sound is not a
  clear pitch (breath, a consonant, the room): the indicator says "Sing the note".
- **In tune.** Within 25 cents either way, the edges included. Half a semitone is
  where you would be nearer the next note; 25 cents is a quarter of a semitone, wide
  enough that the drift and vibrato of a held note do not flicker between states and
  narrow enough that a note a quarter-tone off is called out. The voice preset is
  not used: with the octave folded there is no octave to expect, and the app does
  not ask a singer's sex.
- **Which note.** The voice that reaches the microphone is the answer to a note
  played about one round trip earlier, so it is compared with the note that was
  sounding that long ago, not the one sounding now. The round trip is the device
  measurement of the Studio (see [shell.md](shell.md#latency), the same stored
  figure). With none yet, it is measured when the microphone starts, with the
  stream open, and kept. A device that reports nothing measures 0, and the note
  sounding now is then used. A glide has no single note: the indicator says so and
  reads nothing. A chord and the count-in are not sung and change nothing; after a
  note, in a rest, there is nothing to compare with.
- **Without sight.** One polite live region says "In tune", "Sharp by 18 cents" or
  "Flat by 30 cents" when the state changes, at most every two seconds. The visible
  indicator is hidden from assistive technology so that it does not speak as well.
  The state is a word and a number, not a colour. The switch and Start are buttons
  that Tab reaches and Space or Enter presses. The indicator has a reserved
  row, so it moves nothing in the panel.
- **When it stops.** The microphone is let go (the browser's recording indicator
  goes off) when you turn the switch off, when the queue has played to its end, and
  when you leave the page. Stop and Play again keep it on. A refused microphone, no
  microphone, a browser that cannot (it needs a secure page), a stream that ends
  (a device unplugged) and a failed read each show a message in the panel, and the
  player goes on as it did.

The detection is `site/assets/js/pitch.ts`, with no DOM: YIN with a parabolic
refinement over 60 Hz to 1.2 kHz, chosen over autocorrelation because a voice's
second or third harmonic can be louder than its fundamental, where autocorrelation
picks the wrong peak and YIN's first-dip rule does not. A frame quieter than about
-40 dBFS, or a dip not deep enough to be 85 % periodic, reads nothing. The frames
come from an `AnalyserNode` polled on `requestAnimationFrame`
(`site/assets/js/mic-feed.ts`), not an `AudioWorklet`: a worklet needs a file of its
own, which this site has no build step for, and the analyser behaves the same on
Chrome, Firefox and Safari. The choice of the note is `pitch-target.ts`, the stored
choice `pitch-setting.ts` and the page's part `pitch-panel.ts`.

## Keyboard

| Key                   | Does                                                     |
| --------------------- | -------------------------------------------------------- |
| Space                 | Plays, or stops a run                                    |
| R                     | Restarts a run in progress from the first root           |
| N and P               | Next and previous exercise of a routine                  |
| Up and down arrows    | Tempo up or down by 5 beats per minute, within 20 to 300 |
| Left and right arrows | Moves start and end together down or up by a semitone    |

While a note picker, dropdown, slider or checkbox has the focus, it keeps the key.
Space on a button or a link presses it, as usual. A move that would leave the
range outside MIDI 0 to 127 is ignored. N and P do nothing on an exercise page.

The keys work only while the focus is inside the player (WCAG 2.1.4: single-key
shortcuts that cannot be turned off must not act on the whole page). The player takes
the focus when a part of it that is no control is clicked, and Tab goes into it, so
clicking the page or pressing Tab once is enough; on a page just opened, with the
focus on nothing, Space scrolls the page as the browser does. They never work with
Control, Command, Alt or Shift held (Shift+Space scrolls up, and a screen reader uses
Shift with letters), and a held Space, R, N or P does not repeat (a held arrow does).
Escape closes the check-in wherever the focus is. The rule is `shortcutAllowed` in
`site/assets/js/keys.ts`.

## Accessibility

The player, the Studio and the Exercise editor are checked against WCAG 2.1 AA in every
palette and mode, in English and Italian, at 320, 390 and 1280 px wide and with the
browser's text size at 200 percent.

- **Targets.** Every control the singer presses is at least 44 px tall and wide: the
  chips, the folds' summaries, the link beside the Settings title, the sliders, a
  checkbox row (its label fills it), the back links, the Exercise editor's tabs and cue button, the Share menu's button and items.
  Exempt are a link inside a sentence, the native `<audio>` controls of the Studio and
  the cells of the Exercise editor's grid (28 px tall, above the 24 px floor of WCAG 2.5.8: a
  piano-roll grid of 44 px cells would not fit a phone, and the Text tab edits the same
  exercise).
- **Edges.** A select, a text field and the note picker have a border of the secondary
  ink colour (`--ink2`), 3:1 or more against the card in every palette and mode. The
  hairline colour of the other borders is for things that have a label as well.
- **Focus.** Every control has the 2 px ring of `--accent-strong`. On a phone the page
  scrolls a focused control clear of the fixed dock, and of the open settings sheet.
  A button that is busy (the Studio's Record) stays focusable and is `aria-disabled`.
- **Announcements.** The status line says Playing, a change waiting and a range that
  fits no repetition; one region under the ladder says the starting note of each
  repetition; the pitch check says its state at most every two seconds; the queue region
  says each move to another exercise or a rest; the check-in takes the focus and its
  answer is said once. A text that did not change is never written again.
- **Motion.** Nothing in the player or the Studio is animated except the pitch switch's
  knob, which is inside `prefers-reduced-motion: no-preference`. The screen wake lock
  is kept while a run plays ([below](#screen-wake-lock)).

## Screen wake lock

While a run plays the page asks for a screen wake lock, so the screen does not
sleep. It stays on through a Restart and across the passes of a loop, lets go on
Stop and when the run ends, and asks again when the tab becomes visible while a
run is still on. Browsers without the Wake Lock API, and requests they refuse,
change nothing.
