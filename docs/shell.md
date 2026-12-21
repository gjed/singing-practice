# App shell

Every page sits in the shell: a sidebar from 900px up and a tab bar below it.
Both come from `site/layouts/_partials/nav.html` and are in the page before
`<main>`, so the Tab order is the navigation and then the content. The
stylesheet shows one of them. The first Tab stop of every page with the shell is a
"Skip to the content" link, seen only while it has focus, that moves the focus to `<main>`
from a script (`nav.ts`) and never follows its `#main`, since that would replace the URL's
fragment, which is the library's filters and the Exercise editor's shared exercise.

## Items

The items are in `site/data/nav.yaml`: an `id`, the `titleKey` of the label in
`site/i18n/<lang>.toml`, a `path` under the language root (empty is the home
page, which is Today), the `d` of a 24 by 24 stroked icon and `in`, which says where
the item is: `sidebar`, `tabbar` or both. A phase that adds a page adds an entry; the
order is the artboards': Today, Library, Plan, Progress, Studio, and those are the
sidebar's items. The sidebar also has "Create an exercise", the My range card and
the language, colour mode and settings buttons, and ends with "made by gjed".

The tab bar of a phone has five items: Today, Library, Plan, Progress and **You**
("Tu"), which is the Settings page under a phone's label (its link says "You:
account and settings" to a screen reader). It is the page of the singer: the Account
card is its first card, and the language, colours, note names, range, backup and
recordings follow. A fifth label fits at 320px in both languages, where seven cut
the Italian "Impostazioni". Studio and Create are not in the bar, and each is two
taps from any page: Library in the bar, then the **Create an exercise** button
(a plus) or the **Studio** link in the Library's intro band. A page of Studio, or the
Exercise editor, marks Library in the bar (`tabAs` in `nav.yaml`), so the bar always shows
where the singer is; the Settings and Privacy pages mark You. The bar has no My range
item: the page is reached from the range card on Today, from the Library's intro band and
from the Settings page, and while the singer is on it no tab is marked current.

A page names its own item in its `nav` front matter, and the item gets
`aria-current="page"`; the home page is Today and `nav.html` marks that item there.
The brand link and the Today item point at the root, so the root always means Today
and never the library. A page below an item, such as an exercise below the
library, sets `navDeep: true` too and the item gets `aria-current="true"`.

## Opting out

A page with `shell: false` in its front matter has neither the sidebar nor the
tab bar, and the body has no `has-shell` class. The footer stays, because it
carries the piano credit. The session player uses this for its focus mode: every
exercise page sets it (`site/content/_content.gotmpl`).

## Focus, announcements and targets

The pages where a singer browses follow the same rules, checked at 390px and 1280px, in
both languages and in every palette and mode:

- Every control is at least 44px by 44px, measured at 390px. The exceptions are a link inside
  a sentence, a tile's title link (its `::after` stretches over the whole tile, so the tile is the
  target), the black keys of the My range piano (30px wide, laid over the white keys; every note
  can also be set in the note pickers below) and the tab bar's items under 380px.
- The boundary of a text field is `ink2`, and so is the border of the selected segment of a
  segmented control (the library tabs, the period switch, language and colour mode), so a field and
  the selected segment reach 3:1 and the state is not the fill alone. A bar of the plan's climb,
  the band of the range and a day ring have the same kind of border.
- Under `forced-colors` the fills of the bars, bands, dots and segments, the current item of both
  navs and the pressed buttons are given system colours, since that mode drops a fill.
- A message is announced once. The library's result count is written only when it changes, so
  starring a tile or pressing "Fits my range" with the same result says nothing; the saved or
  cleared range is said by the form's status alone; the result of a restore is written again, once the page has
  loaded, by the page that follows the reload.
- Help text is one sentence, and the rest sits behind a native `details` whose summary is "How it
  works" (`howItWorks`, "Come funziona"), made by `_partials/help.html` and drawn as the player's
  other folds are, 44px tall with a visible focus. The sentence is the first of the old text, in the
  key it always had; the rest is a key of its own with `More` added (`settingsPitchHintMore`), in
  both languages, so no fact is lost, only folded. A text of two sentences and 22 words or fewer is
  joined into one sentence instead, and a hint a script fills (the plan calendar's, the latency
  line) has its sentence written by the script and its rest in the page. The toggle is described by
  the sentence, a control that names the sentence in `aria-describedby` also names `<id>-more`, and
  the `details` keeps its own open state. A browser leaves the text of a closed `details` out of
  a description, so a screen reader hears the rest of a closed block at its toggle, and in the
  control's description when the toggle is open. A privacy line stays visible as a sentence of its
  own (`pitchPrivacy`, `accountPrivacy`). A status line that announces what has just happened (a
  sync, a backup, a microphone or storage error) is left whole: its live region reads all of it,
  and a cause cut from its fix would be worse than a long line. `site/test/help-blocks.test.ts`
  fails for a template hint of more than one sentence.
- How to type a note (`noteHint`) is written once, in `_partials/note-picker.html`, as a tooltip
  (`role="tooltip"`) that `aria-describedby` of every note input names, so a screen reader says it
  on every picker, and the page body does not repeat it. The tooltip is shown while the picker
  has the focus or a pointer is over it, and it is the focus that opens it, not a button of its
  own: a tap on a phone focuses the input and a Tab on a keyboard does too, the picker keeps its
  one tab stop, and a row of two steps and an input has no room for a 44px info button at 390px.
  The pointer can move onto the tooltip without closing it, and it stays until the focus or the
  pointer leaves. Escape closes it and moves nothing: not the focus, and not the phone's settings
  sheet, which hears no Escape that closed a tooltip (WCAG 1.4.13). It opens over the picker,
  below it when something above would cut it off, and grows leftwards from the right half of a row.
- Escape closes a library dropdown and the plan's schedule and puts the focus back on the button
  that opened it. Clearing the range on My range moves the focus to the lowest note, since the
  Clear button turns off. Choosing a plan moves it to the plan's title.
- The tab bar is fixed over the bottom of the page, so a page with the shell leaves room for it
  when the browser scrolls a focused control into view.
- The sidebar's language, colour mode and Settings buttons have their words beside the icon, always
  visible (no tooltip, which a touch screen cannot show): the language it switches to ("Italiano" on
  the English page), the mode it switches to ("Dark" while the page is light, `modeLabelDark` and
  `modeLabelLight`, shown by the same `data-theme` rule that picks the icon) and "Settings". Language
  and mode share a row and Settings has the row below, because "Impostazioni" does not fit in half of
  the sidebar. The accessible name of each is longer than the words and contains them (WCAG 2.5.3),
  and `theme.ts` still rewrites the mode button's name with its state.
- A hint, or any paragraph that explains something, is at least 14px. That is every `.hint`, the
  sidebar's range label, account line and note, and the made-by line. What stays smaller is not
  a paragraph: the tab bar's labels (12px, 11px below 480px, so the longest Italian label fits at
  320px), the library tabs' counts, the axes, weekday headings and week labels of the charts and
  calendar, and the drawn labels of the grid editor, the session strip and the piano.
- A row of the grid editor is named by its degree and its octave: a comma or an apostrophe is not
  spoken, so `7,` would be read as `7` ("Degree 7, octave 1 down, beat 1"; `spokenRow` in
  `editor-model.ts`, also in the glide list). With the Note names setting on Letters or Solfège a row
  is also named by its note, at the preview's start note and scale (`E3`, `MI3`; `stepName` in
  `labels.ts`), written large with the degree small beside it, and a cell says "E3, degree 3, beat 2".
  The rows are drawn again when the preview's start note changes. With Degrees nothing changes.
- Every page holds at 200% zoom (a 640px viewport at 1280px) and at 320px with no horizontal scroll,
  except inside the grid editor's own scrolling area. The text on a palette's primary button is the
  dark ink in every palette and mode, at least 7.6:1 in dark mode (`vex contrast` checks the pair
  for every palette and both modes).

## Plan

The Plan page (`site/content/plan.md`, `site/layouts/plan.html`,
`site/assets/js/plan-page.ts`) is where a singer plans the library's plans, as many as they like at once, and
follows them (see [player.md](player.md#plans) for how a plan schedules its
sessions). The page lists the plans of the library and makes none; the singer can
change the content of one they planned. What the singer planned is one small store, `singing-practice.planned` in
`localStorage`: a list of planned instances, each with an id of its own, the plan id,
the start day as `YYYY-MM-DD`, the practice weekdays and, when the singer sets them, a
time of day, the sessions moved to another day, the plan they changed and the level steps and
edits of single sessions
(`site/assets/js/plan-choice.ts`, [player.md](player.md#planned-instances)), and how
far each has got is read from the check-ins in IndexedDB every time the page opens,
so nothing is kept twice. What
the page shows is decided with no DOM and with the time passed in
(`site/assets/js/plan-view.ts`, tested in `site/test/plan-view.test.ts`); the page
carries only the library's plans, the titles of their exercises in the page language
and the text of the exercises, which gives the length of an exercise in a plan the
singer changed and what its settings take.

- **The calendar.** Above the instances, the sessions of every planned instance by
  week or by month, like appointments (`site/assets/js/plan-calendar.ts`; the model is
  `calendarOf` in `plan-view.ts`). The week is the first view, on a phone as well,
  because a week has room for each session's name and a month at 390 px has only a
  marker for each; the month lists the sessions of the selected day under the grid.
  Previous, Next and Today move by a week or a month, and everything is a button, so
  the keyboard is enough. A session that was sung says so with its rating, from the
  check-ins. A session to come is where the projection puts it, on the instance's
  practice days, and opens to its exercises, its pauses and its settings at its level:
  the top note as what the level adds (the range is the singer's own), the tempo as a
  number when the plan sets one, and the direction. It has Start only when it is the
  instance's session for today. The calendar says, in one line, that coming
  sessions assume each is sung on its day and every week goes up a level, and how far
  ahead it shows (twelve weeks). It is drawn again whenever the page is, so a session
  sung in the player is there when the page is shown again, and a missed session moves
  the coming ones to the next practice days. Instances are told apart by their name,
  with the start day when two instances have the same plan, and by a marker, the
  instance's number, in a shape that changes with it, beside an edge style that
  changes too: never by colour alone. A legend names them and says which has not
  started, is finished or has no practice day. Each session's accessible name is its
  date, its plan and its place in the plan ("Monday 14 December 2026: Range builder,
  week 1, session 3, ready to sing today"), and the month's days name their sessions.
  A finished instance shows what it sang and nothing to come; one that has not
  started shows its coming sessions from its start day.

  A session with a time of day says it on its entry (`19:30`, or `7:30 PM` in English,
  as `Intl` writes it) and in its accessible name; the sessions of a day are in order of
  time, those with none last. A session to come opens to its exercises and to
  controls to change it: **Move to another day**, a date field limited to the days
  the session may go to (not before today or the session ahead of it, not past what the
  calendar shows) with a Move button, **Skip**, which puts it on the next practice day,
  and, for a session that was moved, **Back to its usual day**. Every later session
  of that instance follows, at the same level, and the others are not touched. The
  calendar then shows the week the session is in now, with the focus on its entry,
  and the page says where it went. A day that is not possible, or too many moved
  sessions, says so and changes nothing. A session already sung cannot be moved.
  A moved session says "Moved" on its entry and in its name.

  Every session, one sung as well as one to come, also opens to **Easier from here**,
  **Harder from here** and **Edit this session**, in a group of their own with one sentence
  of help. Easier and harder make that session and every later one one level lower or higher
  (never below 0, and a step that would change no session says so and changes nothing); the
  entries and the coming weeks show the new levels at once, and a week whose sessions are not
  all at one level says "Levels 1 to 2". Edit opens the plan's content form (below) with
  only the items of that session, and asks whether the change is for **this session only**
  (not offered for a session already sung) or for **this session and the ones after it**; an
  edit made from a later session takes over from that session on. A session that follows an
  edit says "Edited" on its entry and in its name, and opens to **Remove the edit**, which
  removes the edit it follows. The changes are bound to the session's number, so they stay
  with their session when a missed day or a move shifts the rest, and Today, the player and
  the export of the calendar read the same changes; the instance keeps them in its record and
  syncs them with it ([player.md](player.md#planned-instances)).

  **Export to your calendar** is one button under the calendar, with a sentence next to
  it that the file is a copy: changes made on the page reach the calendar only when the
  singer exports again, and a date can move after a missed session. It downloads
  `singing-practice-plans.ics`, one event for each session to come of every instance, with
  a status message that says the file was saved; the keyboard is enough. It is not shown when
  no instance has a session to come. What the file holds and how a calendar app
  updates it are in [player.md](player.md#exporting-to-a-calendar).

- **My plans.** The plans the singer wrote, in a card of their own between the instances and
  the library's plans: a New plan button, a sentence of help with the rest behind How it works,
  and a card for each plan with its title, its length and sessions a week and its description.
  A card has **Start this plan**, which plans it exactly as a library plan is planned (a new
  instance starting today, with practice days spread through the week), **Edit**, **Copy to my
  plans** and **Delete**, each with a name that says which plan. New plan and Edit open the
  form of Change the plan (below), once for the whole section, with a title and a description
  above the length (the title is 1 to 80 characters and the description, when there is one, up
  to 500) and no Put back to the library's plan, since there is none; a new plan starts with
  six weeks, three sessions a week, the ratings easy and comfortable moving it on, too hard
  holding it and an empty session. Save checks the title, the content with the library and
  the size of the record (32 KiB), lists what is wrong in one list ("Give the plan a title.",
  "Item 1 (Siren): “fast” is not a value of tempo. A whole number, 20 to 300.") and saves nothing;
  saved, the form closes, the card is listed and has the focus and the page says so. When an
  edit changes the sessions a week, and some instance of the plan has no copy of its own and
  still the practice days suggested for the old number, the form also offers, above Save and
  on by default, to move the practice days of the plans followed from this one; it is not
  offered when the number is the same or no instance would change. On, those instances take
  the days suggested for the new number (`followDays`, as Change the plan does), in the same
  write as the rest, and the page says how many moved and to which days. An instance with days
  the singer picked, with a copy of its own, or of another plan is never touched. Whatever the
  option says, the moves and level steps of sessions the plan no longer has go from every
  instance that follows it (`afterPlanEdit`, `plan-choice.ts`). The plan and those instances are
  stored together: if the browser will not store the instances, the plan stays as it was and the
  page says so. Copy opens
  the same form filled, with the title "Copy of" the original's (so a copy is never saved by
  a click): on a library plan it has the plan's content, and on an instance (a **Copy to my
  plans** button beside Change the plan) it has the content the instance follows now, its own copy
  or the library's plan, and not its steps and edits of single sessions, which belong to the
  sessions it has sung. At most 30 plans; the page says so when a 31st is asked for. Delete
  asks first, and says how many plans the singer follows from it: they stay, with their
  sessions and check-ins, each keeping the content the plan had as a copy of its own under the
  title "A plan you deleted" (Un allenamento eliminato in Italian), which the card says in one
  sentence and which cannot be put back to the plan. An instance whose plan was deleted before
  it kept a copy (on another device) is listed apart, under "Plans without sessions", with Stop
  ([player.md](player.md#planned-instances), [plan-format.md](plan-format.md#plans-of-your-own)).
  A plan of the singer's is kept on the device, in the backup and in the account
  ([sync.md](sync.md)). Every control is native with a name, 44 px high, and Escape closes the form
  and gives the focus back to its button.

- **Plan another.** The library's plans, each with its length, its sessions a
  week and its description, and a Start this plan button and a Copy to my plans button, under the instances (or on its
  own, headed "Pick a plan", when none is planned). A plan starts today as a new
  instance with practice days spread through the week for its sessions a week; both
  can be changed after. A plan can be planned again while it is planned, and
  instances overlap on the same days. An instance of a plan the library no longer
  has is not shown.

- **Each planned instance** is a card in the order they were planned, with the parts
  below. Its title, its length, sessions a week and start day, and a line
  that says where today stands: the session is ready, today is not a practice
  day (or its session was moved to another day), a session was sung today and the
  next is on a day, the plan has not started, or it is finished. When the instance has
  a time of day the line ends with it. Today shows the same line on its session card.

- **Change schedule.** Opens the start date and the time of day. The time is optional,
  a native time field with a No time button, saved at once; it is only what the
  calendar and Today say, and never decides which session is due, which is due all of its
  day. A start date earlier or later moves the sessions as before.

- **Change the plan.** Opens a form for the instance's content, drawn by
  `site/assets/js/plan-editor.ts` (the words and the reading of the fields are
  `plan-edit.ts`, the rules are `plan-content.ts`):

  - the length in weeks or Ongoing, and the sessions a week;
  - the session as a list of its exercises and pauses, each with buttons to move it up and
    down and to remove it, the focus staying on the button after a move; an exercise has a
    list of the library's exercises, by category, to swap it for, its settings (a row for
    each, with what it takes under the field, and a list to add another, never `start`,
    `end` or `voice`) and what each level adds to it (the top note in semitones, the
    tempo in bpm, a field left empty adds nothing); a pause has its seconds. Add exercise
    and Add pause put one at the end;
  - for each of the four ratings, whether it moves the plan on, holds the level or does
    neither, so a rating cannot be in both lists.

  Save checks the form against the plan format's rules, with the library, and lists what
  is wrong with the item it is about ("Item 2 (Major arpeggio): “fast” is not a value of
  tempo. A whole number, 20 to 300."), moves the focus to the list and saves nothing.
  Saved, the calendar, the coming weeks, the chart, the week and Today follow, and the page
  says so, and says the practice days too when they followed a new number of sessions a week
  (they do only while they are still the ones suggested for the old number). The card then
  says it was changed by the singer, and Put back to the library's plan appears: it asks
  first and drops the copy, so the instance follows the library again. An exercise of the copy
  that the library no longer has is left out of the plan, and the card says which. The help
  is one sentence, and the rest is behind How it works. Every control is native with a name,
  44 px high, and Escape closes the form and gives the focus back to its button. The same form
  edits one session when the calendar asks (Edit this session): its length and rules are left
  out, its title says the day, and it has the scope choice and, for a session that follows an
  edit, Remove the edit. Changing the whole plan leaves the steps and the edits of single
  sessions as they are, which How it works says in one sentence, and Put back to the library's
  plan removes them too (it is offered for an instance that has only those as well), and its
  confirmation says so.

- **How the plan climbs.** One bar a week from the scheduler's climb: the semitones
  the top note rises (or, for a plan that only changes tempo, the bpm), with the
  tempo under it when both change. The weeks done are in ink, the current week is
  in the accent with an outline, bold and `aria-current="step"`, and the weeks to
  come are grey. The bars are hidden from assistive technology; the list has a
  label and each week a sentence ("Week 2: +1 semitone, +4 bpm (this week)"). A
  line under it says which ratings move the level up and which repeat a session. A
  plan none of whose items has a `progress` never gets harder, so it has no chart
  and says so.

- **Coming weeks.** Under the chart, each instance lists the weeks still to come
  from the projection (see [player.md](player.md#plans)): a line a week with its
  dates, its level and what it adds ("Week 3: 28 December 2026 – 4 January 2027,
  level 2, +2 semitones, +8 bpm"), the week being sung marked by an outline and
  `aria-current="step"`. The dates of the week being sung run from its first session,
  days already sung in it included, to its last coming one; the weeks after it run
  from their first coming session to their last. It is a list next to the chart and not instead of it: the
  chart shows the whole climb at a glance, past weeks included, and the list adds
  the dates. The weeks are those of the projection, so a spoiled week repeats its level
  and the dates move with the sessions sung. A finished instance, or one with no
  practice day, says there are no weeks to come.

- **The week.** One row for each session of the current week: those done, the next
  one with its items, its length and what the level adds, and those to come.
  Start is on the next session's row and plays it in the player at
  `routines/plan/?planned=<instance id>` (see [player.md](player.md#playing-a-plan-session)). It is
  offered when the session is due, and on a day that is not a practice day as
  "Sing it today anyway", because a session sung on any day after the start counts.
  It is not offered once a session was sung today, since a second one does not
  count and the next is not for today, before the start day, or when the plan is
  finished. A session missed on its day is the next one on the next practice day.

- **Practice days.** Seven toggle buttons, Monday first, with `aria-pressed` and the
  weekday as their label. They save at once and are said in a polite live region.
  With none chosen the page says the plan cannot tell when to ask for a session.

- **Change schedule** opens a start date field. Sessions from before that day do
  not count toward the plan.

- **Stop** asks first and removes the instance; its check-ins stay in the history,
  and the Progress page still shows them. A finished instance stays on the page until
  it is stopped, and its plan can be planned again from "Plan another" as a new
  instance, which counts only the sessions sung for it.

- **A browser that cannot read the check-ins** (no IndexedDB, or a private window
  that refuses it) gets a message and nothing else, because the page could not tell
  which session is next.

The page reads the instances again when another tab changes them, and the check-ins
again when the browser brings it back from the back/forward cache, so a session
sung in the player is counted when the singer returns.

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
session of a plan (`played` is `plan/<instance id>`, see
[player.md](player.md#plans)) is labelled "Plan" and named by the title of the plan
its instance was made from, or "A plan you stopped" when the instance is gone.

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

**Recordings card.** Under "Songs", each backing track of the Studio that has
takes, the one with the newest take first: its title, how many takes it has, the
time recorded (the sum of the take lengths) and the stage of its newest take
(`songSummaries` in `site/assets/js/study.ts`; see [Studying a song](#studying-a-song)).
Under "Latest takes", the four latest takes of the Studio (`RECORDINGS_SHOWN`),
newest first: each is a link showing the take's name, the title of its backing
track ("Backing track deleted" when that track is gone), the day it was
recorded, its stage in words and its length. A link opens the Studio at `studio/?take=<id>`, which
chooses the take's track, lists the takes and puts the focus on the take's
Play button (a take with no track is in the list of takes without one, so the
focus goes there). The card has a link to the Studio. It sits below the other
cards, and it is hidden when there are no takes, and when the browser refuses
IndexedDB; the rest of the page is the same then. It is shown even when there
are no check-ins. Only the names, dates, stages and lengths are read (`listTakes` and
`listTracks`), never the audio.

## Studio

The Studio page (`site/content/studio.md`, `site/layouts/studio.html`,
`site/assets/js/studio-page.ts`) keeps backing tracks on the device and records
takes over them. The tracks themselves, with no DOM apart from reading a file's
length, are in `site/assets/js/track.ts`, tested in `site/test/track.test.ts`;
the takes are in `site/assets/js/take.ts`, the latency in
`site/assets/js/latency.ts` and the microphone, recorder and playback over Web
Audio in `site/assets/js/recorder.ts`. The A/B comparison of two takes is scheduled in
`site/assets/js/compare.ts`, tested in `site/test/compare.test.ts` with a fake audio
context. The key shift of a track is in `site/assets/js/transpose.ts` and its shifter
bundle `site/assets/js/transpose-engine.ts`, tested in `site/test/transpose.test.ts`
(see [Key shift of a track](#key-shift-of-a-track)). The vocal remover, which makes a
copy of a track without its lead vocal, is in `site/assets/js/vocal-removal.ts` and
`site/assets/js/vocal-worker.ts`, tested in `site/test/vocal-removal.test.ts` (see
[Taking the vocal out](#taking-the-vocal-out)).

- **Upload.** "Upload a backing track" picks one audio file (`accept="audio/*"`).
  The browser's own media element reads its length from its metadata, so a file
  the page cannot play is refused with a message: a file whose type is not audio,
  one the browser cannot decode, and one with no usable length (a stream of
  unknown length, or more than a day). The file's own tags then give the track its
  title, artist and album (see "Tags of an uploaded file" below); a file with none
  is added as before. The one button is inside the empty Tracks card while the page has
  no track, under "No backing tracks yet.", and at the top right of the page once there is
  one: the script moves it (and keeps the focus on it), so there is never a second one.
- **A track** is a record with the audio as a blob, its MIME type, a title (the
  file name without its extension until it is renamed, or the title tag of the
  file, at most 120 characters), an optional artist and an optional album (free
  text, at most 120 characters each), an optional key (free text such as "G minor",
  at most 40 characters), its length in seconds and when it was added. The artist,
  the album and the key are left out of the record when empty, so a record saved
  before they existed is still valid and needs no upgrade. The records are checked
  when they are read back; one that fails the check is left out of the list.
- **List and player.** The tracks are listed oldest first with the artist and the
  title (`Bill Evans – Autumn Leaves`, the title alone for a track with no artist:
  `trackLabel` in `track.ts` writes it for every list), key and length. Choosing one
  loads its audio into the browser's audio controls and plays it; the details
  beside the player, which also show the album, rename it, set or clear its artist,
  album and key, or delete it after a confirmation. Only the title, artist, album,
  key, length, size and date of each track are held for the list: the audio is read
  when a track is chosen. Today's last recording, the Progress page's songs and
  recent takes, and the headings over the takes name a track the same way.
- **Storage.** When the first track is added (the page has none yet) it asks
  `navigator.storage.persist()` to keep the site's data, and says whether the
  browser agreed. It shows the space the tracks use, the space the takes use and,
  from `navigator.storage.estimate()`, how much of the browser's allowance the site
  uses (takes included, as the estimate covers everything the site keeps). The card is
  hidden until the page has a track (or a take kept after its track was deleted), so a
  new visitor is not shown "0 B". Before an
  upload, or before saving a take, that would take the site past 80% of that
  allowance it asks whether to add the track or save the take anyway (cancelling
  throws a take away): the estimate is approximate and the site's other data shares
  the allowance, so the warning comes with room to spare.
- **Without storage.** A browser with no IndexedDB gets a message and no upload. A
  browser without the Storage API still stores tracks, but cannot show the space or
  warn. A browser that refuses a write (a full disk, blocked storage) says the track
  could not be stored.

### Tags of an uploaded file

When a file is picked, its tags give the track a title, an artist and an album: the
ID3 tags of an MP3, the MP4 tags of an M4A and whatever else
[music-metadata](https://github.com/Borewit/music-metadata) (MIT) reads. The tags are
read in the tab, from slices of the file the browser already holds, and never leave the
device. The reader is `site/assets/js/tag-reader.ts`, built by Hugo as a bundle of its
own, the way the Strudel runtime is (`js/runtime.ts`): its URL is the `data-tag-reader`
attribute of the Studio page and `studio-page.ts` imports it the first time a file is
picked, and never before and never more than once a page. No other page names it. The
bundle comes to about 90 kB gzipped, more than a tag reader needs, because the library
carries the parsers of every format it reads and has no smaller entry.

- A tag that is there fills its field, tidied and cut to the limit of the field; the
  title falls back to the file name when the file has no title tag, and the artist to
  the album artist tag when it has no artist tag.
- A file with no tags, or one the reader cannot read, or one for which loading the
  reader and reading the file take more than five seconds together, gives the file
  name as the title and no artist or album.
- If the bundle does not load (offline for the first time, blocked) the upload goes on
  as if the file had no tags. The failure is kept for the page, so a second file does
  not ask again; a reload does. The service worker saves the bundle the first time it
  loads, so it works offline after that.
- An upload saves the track at once, so there is nothing the singer has typed yet to
  overwrite: each file brings its own tags, and the details form shows what was saved
  and is where any of it is changed.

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
"Saving…") and read out by a live region, once for the start ("Recording started.")
and once for the take that was saved. The take ends when
the singer stops it, when the track ends, or when the microphone goes away. The
microphone stream is stopped as soon as it ends, so the browser's recording
indicator goes off. While a take is being made the page's other buttons are
disabled, and so they are while a [karaoke copy](#the-karaoke-copy) is made. The Record, Upload, Measure again and Delete track buttons are not
`disabled` while they are busy but `aria-disabled`, and ignore a click: a disabled
button gives up the focus, and a keyboard singer who started a take with Space could
not stop it with Space. The focus stays on the button through the whole take. A refused microphone, a missing one, one another app holds, a browser
without `getUserMedia`, `MediaRecorder` or Web Audio (or a page that is not
secure), a recorder that fails and a track too long to decode each give their own
message; nothing is thrown into the page. The track is decoded whole, so a very long
track can fail on a small device.

### Key shift of a track

A singer whose voice does not fit a song's key moves the backing track up or down in
the Record section: **Key shift**, a − button, the value and a + button, a whole
number of semitones from −6 to +6 (`MAX_TRANSPOSE` in `transpose.ts`). A line under
the control says what the number means ("+2 semitones, a whole tone higher", or "No
shift: the track plays in its own key."), and the details above the player show the
shift beside the track's key ("G minor, +2"; "Key shift +2" for a track with no key).
The page never names the new key: the key of a track is free text that nothing reads.

- **Range.** Six semitones reach every key from any other; a larger move only names
  the same keys an octave away. The shifter was checked by measuring test audio
  (pitch, length and timing at ±2 and ±6), not by listening, so the quality of a
  large shift on a real song is not known.
- **How it shifts.** [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/)
  (MIT) renders the shifted copy in an AudioWorklet of an `OfflineAudioContext`, once
  for a track and a value, faster than it plays. Nothing is shifted live, because a live
  shifter adds a delay that the latency measurement (see [Latency](#latency)) does not
  see, and `detune` and `playbackRate` are not used, because they change the speed with
  the pitch (+2 semitones plays 12% faster). The copy has the length of the original to
  the frame, and its sounds fall within 2 ms of the original's, so a take's latency
  `shift` means the same over both.
- **Loaded on demand.** The shifter is `site/assets/js/transpose-engine.ts`, built by
  Hugo as a bundle of its own, the way the tag reader is: its URL is the
  `data-transpose` attribute of the Studio page and `studio-page.ts` imports it (through
  `createShifter` in `transpose.ts`) the first time the key shift changes, and never
  before. No other page names it, and a page that is never shifted never downloads it.
  It is 102 kB as built and about 46 kB gzipped. The service worker saves it the first
  time it loads, so shifting works offline after that.
- **Stepping.** A press of − or + moves the number at once and waits 0.6 s after the
  last press before it renders, so a shift of four semitones is one render, not four.
  Choosing a track starts it at 0; the shift is not remembered between visits, but each
  take remembers its own.
- **Progress and Cancel.** While it renders, a progress bar and a line ("Shifting the
  track to +2: 26%") show how far it is, and the focus moves to a Cancel button, which
  gives it back to the button pressed when the render ends. Cancel stops the render
  and leaves the shift where it was. The render stops at 99 points along the track to
  report progress and to look for a Cancel, so a Cancel takes effect within a fraction
  of a second. A 4-minute stereo track renders in about 6 s on a desktop (Chrome
  158, Intel Core Ultra 7); the spike estimated about 23 s on a core four times slower,
  and a phone has not been tried. While it renders, and for the 0.6 s before, the
  buttons and Record are `aria-disabled`.
- **What is kept.** The original and one shifted copy of the track, decoded: about
  170 MB for 4 minutes of stereo audio at 44.1 kHz, and 21 MB more for each minute
  more. Asking for another value, or choosing another track, drops the old copy
  (`createShifter` in `transpose.ts`, a `SIMPLIFIED:` note names the ceiling); a track
  too long for the device fails to shift and the page says so. The player also holds
  a 16-bit WAV of the copy it shows, half the size of the decoded one, until the copy
  or the track changes.
- **What uses the copy.** The player, Record, playing a take and the A/B comparison.
  Record sings over the track at the shift the page shows; **Record again** does too,
  not at the shift of the take it was pressed on. A take plays at its own shift,
  whatever the control says: playing a take made at another shift renders that copy
  (with progress and Stop, which cancels it) in place of the one held, and leaves the
  control where it was.

### Taking the vocal out

A model that takes the lead vocal out of a track, so a singer can sing over the song
itself, runs in the tab and sends nothing anywhere. The engine of it is
`site/assets/js/vocal-removal.ts` (the page's side) and `site/assets/js/vocal-worker.ts`
(the worker), tested in `site/test/vocal-removal.test.ts` and
`site/test/vocal-assets.test.ts`. `startRemoval` hands back `{ cancel, result }`. What the
singer sees and does is in [The karaoke copy](#the-karaoke-copy) below; its checks and the
record it stores are in `site/assets/js/karaoke.ts`, tested in `site/test/karaoke.test.ts`,
and the button, progress and messages are in `studio-page.ts`.

- **Loaded on demand.** The worker is a module worker built by Hugo as a bundle of its
  own, the way the tag reader and the shifter are. Its URL is the `data-vocal-worker`
  attribute of the Studio page, and nothing else on the page names it: a page that never
  asks for a copy requests no worker, no model and no runtime. The bundle is 500 kB, 142
  kB gzipped (ONNX Runtime Web, [web-audio-separation](https://github.com/incidentist/web-audio-separation)
  and its WebAssembly STFT).
- **WebGPU only.** The worker asks for an adapter first, before it downloads a byte
  (`providersFor`). No adapter is `no-adapter`, and a software one (SwiftShader, or any
  adapter whose `info.isFallbackAdapter` is `true`) is `software-adapter`: it would take
  about five hours for four minutes. The run uses `executionProviders: ['webgpu']` and
  nothing else, because onnxruntime otherwise falls back to WebAssembly without a word
  and takes 16 to 24 minutes. `providersFor` can also be called on the page, to decide
  whether to offer the feature at all.
- **The model.** UVR-MDX-NET Inst HQ 3 in 32 bits, 66.8 MB (63.7 MiB), unchanged from
  the file published on Hugging Face (see
  [`ATTRIBUTION.md`](../site/static/models/vocal-removal/ATTRIBUTION.md) for the
  licence, the maintainer's decision to ship it, the revision and the checksum). fp16
  would halve the download, but it needs `shader-f16` on the adapter and a conversion
  nobody publishes, so a second file and a second code path would serve the devices
  without it; fp32 runs on every adapter.
- **Where the files are served from.** The site's own origin: the model at
  `models/vocal-removal/UVR-MDX-NET-Inst_HQ_3.onnx` and the runtime's WebAssembly
  (`ort-wasm-simd-threaded.jsep.wasm`, 29.5 MB, and its `.mjs` loader) at
  `vendor/onnxruntime-web/`. The worker finds them from its own address (it is at `js/`),
  so the page carries no other setting. The library points onnxruntime at jsDelivr every
  time it loads a model; the worker fixes `env.wasm.wasmPaths` to the site's copy, and
  the library's assignment does nothing. Nothing is requested from a third party.
- **Release.** The files are not in git. `make vocal-assets` (run by the release before
  `make site`) fetches the model from Hugging Face at a pinned revision, copies the
  runtime from the installed `onnxruntime-web` (pinned in `site/package.json`, with
  `web-audio-separation`) and checks all three against the SHA-256 of
  `site/vocal-assets.sha256`. A file that does not match fails the release. `make test`
  checks that the installed runtime still matches the pins, so a version bump fails in a
  pull request and not at the release; the model is checked only by the release. Raising
  the model or the runtime means changing the pins, the checksum, the `MODEL_VERSION` in
  the worker (the cache key) and `ATTRIBUTION.md` together.
- **First download.** The model, about 67 MB, once; the runtime, 29.5 MB (about 6.9 MB
  gzipped); the worker, 142 kB gzipped. The worker reads the model with a reader so the
  page can show `loaded` of `total`, puts it in Cache Storage under `web-demix2-models`
  (the cache the library reads) and drops older models from it. The next run downloads no
  model. The service worker leaves the model alone twice over: it deletes only caches that
  start with `singing-practice:`, and it leaves every request under `models/` to the
  browser, so the 67 MB is not saved a second time and goes with a release. A browser that
  does not keep Cache Storage, or has no room, gives `not-kept`.
- **The run.** The page decodes the track to 44.1 kHz stereo (`decode44`) and hands the
  samples to the worker, which keeps them to itself. It calls the library's `demix`
  (private in its types) and not `separate`, which needs an `OfflineAudioContext` and
  rescales the stems by the mix's peak. The file is padded with one chunk (261,120
  samples) of silence and the result cut back, so it has the input's exact length: without
  it, a file of some lengths comes back with its last seconds silent. The result is the
  instrumental as `[channel][sample]`; the page keeps it as Opus in Ogg where the browser can
  encode it, and as the 16-bit WAV `wavOf` writes where it cannot
  ([The karaoke copy](#the-karaoke-copy)). The page hears
  `download`, `stage` (`session`, `separating`) and `progress` (one step per 4.4 s of
  audio).
- **Cancel.** `cancel()` terminates the worker, because the library has no abort, and
  `result` resolves to nothing. A worker that is terminated mid-download has not stored
  the model yet, so nothing is kept; a run that is cancelled later has kept the model and
  no output.
- **Failures.** A `VocalError` with a `code` and a message in the page language: `no-adapter`,
  `software-adapter`, `download-failed`, `not-kept`, `out-of-memory`, and `failed` for
  anything else. The strings are `vocalNoAdapter` and its siblings in `en.toml` and
  `it.toml`.
- **No COOP and COEP.** WebGPU needs no `SharedArrayBuffer`, and the site, on GitHub Pages,
  cannot send the headers.
- **Measured.** On a desktop (Chrome 159, an Intel Arc integrated GPU with the flags the
  spike used), with a synthesised mix: 75 s in about 21 s (the first run, with the model
  coming from the site) and 240 s in about 68 s. Both results had the input's exact length
  and no silent tail. Memory and a phone have not been measured here: the spike saw 1.4 GB
  for the browser at four minutes, and did not try a phone.

#### The karaoke copy

In the Record section, under the key shift, a **Karaoke copy** group offers
"Make a karaoke copy" for the selected track. The copy is a track of its own that the
singer records over like any other.

- **Who is offered it.** A song that is not itself a copy: a track whose kind is
  `instrumental` has no vocal to take out, and a track with a `from` is already a copy,
  even if its kind was changed back to song, so neither shows the group (`offersCopy`).
- **Where the browser has no WebGPU.** The page asks `providersFor` once, the first time
  a track offers a copy. That asks the browser for an adapter and loads nothing else. With
  no adapter, or a software one, the group says why (`vocalNoAdapter`,
  `vocalSoftwareAdapter`) in place of the button, and there is no other way to make a copy:
  nothing falls back to WebAssembly.
- **Before anything is downloaded.** A track longer than 8 minutes (`MAX_COPY_SECONDS`) is
  refused with its length and the limit in the message. The spike measured the whole browser
  at 1.42 GB for 4 minutes, 1.06 GB of it the model's session, so a minute of track costs
  about 90 MB more, and the recorder decodes a track whole on its own besides; 8 minutes is
  about 1.8 GB, twice the longest run measured. It is an extrapolation, not a measurement,
  and the figure to move when a phone has been tried. A track that already has a copy asks
  whether to make another; the old one is never replaced or deleted, because takes may be
  recorded over it. A copy that would take the site past 80% of the space the browser
  allows (the same level as an upload) asks first, counting the WAV (42.3 MB for 4 minutes,
  `spaceNeeded`), though a browser that can encode keeps about a tenth of that: the question is
  asked before anyone knows whether the copy will be encoded, and the WAV is what is kept when
  it is not, so the larger figure is the one that is safe. Until this browser has kept the model (`caches.has` on the worker's
  cache), the model's 66.8 MB, which Cache Storage counts against the same space. A browser
  that does not say how much it allows is not asked.
- **Progress and Cancel.** While it works the rest of the page is locked as it is for a
  take (the tracks, Record, the key shift, Upload and Delete are busy), the focus is on a
  Cancel button, and a bar and a line say where it is: reading the track, downloading the
  model (`Downloading the model: 9 MB of 67 MB`, a bar with no value if the server sent no
  length), starting the model, taking the vocal out as a percentage, saving the copy as a
  percentage and checking the saved copy. A live region announces the start, the separation,
  each quarter and the saving. The decoded track the recorder holds
  and any shifted copy are dropped when it starts, so they do not add to the memory of the run.
  Cancel, or leaving the page, terminates the worker and keeps nothing: the message says
  that nothing went wrong, and the focus goes back to the button.
- **The copy.** Opus in Ogg where the browser can encode it, a 16-bit stereo WAV at 44.1 kHz
  where it cannot (see [How the copy is stored](#how-the-copy-is-stored)), stored with
  `addTrack` as a track of kind `instrumental` with `from` set to the id of its source
  (`copyRecord`, which takes the type of the audio it is given). Its title is the
  source's followed by " (instrumental)", the same words in every language because the
  title is stored text; a source title too long for 120 characters is shortened so the
  words after it stay. Its key is the source's, when it has one. Its `duration` is the
  frames of the audio over 44,100, which is the source's length to the sample. `track.ts`,
  `take.ts` and `recordings-zip.ts` are as they were: a take over the copy names it as its
  track, and the zip and the sync follow [Recordings as a zip](#recordings-as-a-zip). The
  copy is then selected, which drops the decoded source and its shift, and the focus is on
  Record.
- **Failures.** Each `VocalCode` the worker reports (`no-adapter`, `software-adapter`,
  `download-failed`, `not-kept`, `out-of-memory`, `failed`) has its message in the group;
  so does a track the browser cannot decode again, and a copy it will not store
  (`studioKaraokeNotStored`). Nothing is kept after any of them.

##### How the copy is stored

`site/assets/js/encode.ts` (tested in `site/test/encode.test.ts`) turns the instrumental into a copy
about a tenth the size of the WAV, with no dependency and nothing requested.

- **Size.** Opus at 128 kbit/s in Ogg, type `audio/ogg;codecs=opus`: 3.9 MB for four minutes
  (the WAV is 42.3 MB) and 7.7 MB for the longest copy that is made (8 minutes), against 10 MB.
  Encoding takes about 2.3 s for four minutes in Chromium on a desktop, and the whole stage
  (encoding, decoding the result, comparing) about 4.5 s there, 4.1 s in Firefox and 3.2 s in
  WebKit; it is the last stage of the progress, and Cancel stops it.
- **Which browsers.** The page asks `AudioEncoder.isConfigSupported` for Opus at 44.1 kHz,
  stereo, and `canPlayType` for the result. Chromium, Firefox and WebKit all say yes where
  they have WebCodecs (a secure context, so not over plain `http` off `localhost`). Chromium
  and Firefox have no AAC encoder; WebKit has. AAC is not encoded all the same: it needs an MP4
  container with an edit list to say how many samples of delay to drop, which Ogg Opus says
  in its header. A rejected or missing `isConfigSupported`, no `AudioEncoder`, an encoder
  that fails and a player that could not play Ogg Opus all give nothing, and the copy is the
  WAV, as it was before.
- **The container.** The encoder gives raw Opus packets, so the muxer writes the Ogg
  stream itself (RFC 7845): an `OpusHead` page with the pre-skip, an `OpusTags` page, then
  the packets in pages of about a second with the granule position of each, and the last
  granule cut to the source's length so the encoder's padding is dropped by the decoder. A
  little silence is encoded after the audio so that the encoder's look-ahead is flushed.
- **Does it line up.** A decoder has to give back the source to the sample, because takes
  are lined up with the measured latency and the guide vocal plays the copy against its
  song. The copy is decoded as the page decodes any track (`decodeAudioData` at 44.1
  kHz) and compared with the samples it came from (`linesUp`): the same length, and a lag of
  0 samples, measured by cross-correlation over eight windows spread over the file, within
  ±2048 samples, with the median at 0 and three in four of the windows within a sample of
  it. The search is that wide because a copy that is late by a whole period of its loudest
  note looks aligned to a shorter search. Chromium and Firefox resample 44.1 to 48 kHz inside
  the encoder with a delay the header does not count, 32 samples (0.7 ms) late, and Firefox's decoder
  gives a sample more; the spike's Opus in WebM was 24 samples short in the same way.
  These offsets are measured and corrected by the container, not tolerated: the pre-skip is
  raised by the lag (in samples at 48 kHz) and the end of the stream moved by the
  difference in length, and the copy is decoded and compared again, up to three times. A copy
  that does not line up then, or whose offset is 2048 samples or more, or that decodes to
  another length by more than 64 samples, is not kept, and the WAV is.
- **Copies made before** are WAVs and stay so; there is no migration. Anything that reads a
  track decodes it, so a WAV and an Ogg copy are the same to the player, the recorder, the
  key shift and the guide vocal.
- **The zip** names the file by the type of the track: a copy is `tracks/t2-<title>.ogg`
  (`extensionFor` already knew `audio/ogg`) and an import gives it back its type.
- **Measured** in Chromium 160 on a desktop with a synthesised four-minute song: the copy
  3,883,772 bytes, decoded to the source's 10,584,000 samples with 0 lag against the WAV
  of the same run.

#### The guide vocal

A singer who is learning a song can hear its voice again, quietly, over the copy. In the
Record section, under the key shift, a **Guide vocal** slider goes from 0 (the copy alone,
the default) to 100% (the whole song) in steps of 5%. It is the one gain maths of the
spike, `guide(g) = g · mix + (1 − g) · instrumental`, which is the instrumental plus the
voice at level `g`: the song plays at gain `g` and the copy at gain `1 − g`, so the two
always add up to 1 (`guideGains` in `site/assets/js/guide.ts`, tested in
`site/test/guide.test.ts`). A level outside 0 to 1, or one that is not a number, is kept to
0 to 1.

- **Who has it.** A track with a `from` whose source is still stored (`songOf`), in a
  browser with Web Audio. A song, an instrumental that is not a copy and a copy whose song
  was deleted show no slider, and the copy then plays as it always did: it is a track like
  any other. Deleting the song while the copy is selected (from another tab, say) hides the
  slider at the next redraw, puts the copy back in the player and lets the decoded song go.

- **Where it is heard.** In three places, and only there:

  - the page's player. It is an `<audio>` element, so the page makes the mix in memory
    (`guideBuffer`, the same sum sample for sample) and puts its 16-bit WAV in the player
    with `wavOf`, as the key shift does with a shifted copy. The player keeps its place and
    whether it was playing. The slider is read once it has been still for 300 ms, so a drag
    is one mix, not twenty. Routing the element through Web Audio would have needed the
    song to follow the element's seeking and pausing, and the two would drift;
  - a take played back (`playTogether`), and
  - a comparison of two takes (`compareTogether`).

  The last two take an optional `guide` (`{ source, level }`). With none, or one at 0, the
  backing is the one source connected straight to the volume, as it was; with one,
  `startBacking` starts the song through a gain of `g` and the copy through one of `1 − g`
  at the same `when` and offset. The level is read when the playback starts and the volume
  control still sets the loudness of the whole backing. The song is stopped where the copy
  ends, and one that is shorter is silent after its end.

- **Never in a take.** `record` plays the copy alone whatever the slider says, and a take
  stores nothing about the guide: a take sung with the slider at 50% is the same as one sung
  with it at 0. A take played back later hears the guide at the slider's level of that
  moment.

- **Key shift.** The guide works at key shift 0 only. The copy can be shifted
  ([Key shift of a track](#key-shift-of-a-track)) and the song is not shifted along with it,
  because that would be a second render, with its own progress and Cancel, and a second
  decoded track the shifter cannot hold (it keeps one copy). While the shift is anything
  but 0 the slider is off, with a line that says why, and a shift resets it to 0. A take
  sung at a shifted key plays, and is compared, without the guide, and says so.

- **Memory.** The song is decoded, in the page's audio context like the copy, the first
  time the slider leaves 0 (reading the song and the copy again takes a moment, and a live
  region says so). It is let go when the slider goes back to 0, another track is chosen (or
  the same one chosen again), the key is shifted, the song is deleted or the page is left.
  While it is held the page has the copy and the song decoded, about 85 MB each for four
  minutes of stereo at 44.1 kHz (about 92 MB at 48 kHz), and the 42 MB WAV of the mix in
  the player. This is a different moment from making a copy: that drops the decoded track
  and the shifted copy before the model starts, and the guide cannot run while a copy is made
  (the page is locked), so `MAX_COPY_SECONDS` and the reasoning of the limit are untouched.
  A phone has not been tried (#280).

- **The slider is not kept.** Its value is not stored: choosing a track, the key shift and
  reloading all put it at 0, so a page never opens playing a voice the singer did not ask
  for. It is off while a take is made, a copy is made or the key is being shifted.

- **Alignment.** The song and the copy are decoded in the same context, and the graph and
  the player's mix lay them on the same sample, so the voice has no lag against the
  instrumental. Rendered in an `OfflineAudioContext` in Chromium, with a synthesised song
  and its instrumental, the graph matched `g · mix + (1 − g) · instrumental` sample for
  sample to within 6e-8 at several levels, and the player's mix matched the graph. The unit
  tests run without Web Audio, so they check the gains, the sum and the calls on the nodes,
  not the sound.

- **Strings.** `studioGuide` and its siblings in `en.toml` and `it.toml`, next to the
  `studioKaraoke` ones. The slider has its name and its value as text (`aria-valuetext`,
  "30%" or "Off"), a live region announces what the guide became, and a song that cannot be
  read puts the slider back at 0 and says so.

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
has no dependency on the page. The pitch check by microphone uses the same figure
([player.md](player.md#the-pitch-check)): it reads it with `readLatency` and, when
there is none yet, measures and keeps it when its microphone starts.

### Takes

A take is a record with the audio as a blob, its MIME type, the key of its track, a
name ("Take 1", counted on from the takes the track has; a take can be renamed, at
most 120 characters), when it was recorded, its length and its shift. A take made
over a shifted track also has `transpose`, the key shift in semitones, left out when
it is 0 like `stage` and `section`, so no stored take needs an upgrade; the take's row
shows it ("Key shift +2"). The records
are checked when they are read back; one that fails the check is left out. The
track list shows how many takes each track has, and the takes of the chosen track
are listed under it, newest first, with their date and length. Each can be:

- **Played** over its track, in sync, from one `AudioContext` clock reading and the
  backing volume of the slider, at the key shift the take was recorded at; playing a
  take stops the track's own player. The
  button reads Play or Stop and says nothing more: the label is the state.
- **Renamed**, from a prompt.
- **Exported** as a file named after the take, with the extension of its type
  (`.webm`, `.m4a`, `.ogg`).
- **Deleted**, after a confirmation.

Deleting a track that has takes asks a second question: delete the takes too (OK) or
keep them (Cancel). Kept takes are listed apart under "Takes without a track" and
play on their own, since a track's key is never reused and so they can never end up
under another track. They can be renamed, exported and deleted like the others.

### Studying a song

A backing track is a song to study as the Studio is built: it has a title, a key,
one audio file and its takes, and nothing was added as a separate "song" record.
What a song needs lives on the two records that exist (`track.ts`, `take.ts`):

- **Stage of a take.** A take has a stage from a fixed list in code, `learning`,
  `getting-there` and `memorised` (`STAGES`), shown as "Learning", "Getting there"
  and "Memorised" ("Lo sto imparando", "Ci sono quasi", "A memoria"). They are
  first-person words for how well the singer knows the song at that take, in the
  order a singer goes through them. A take is `learning` when it is recorded,
  without the singer choosing it; the **stage select** in the take's row changes
  it afterwards. The select has a text label ("Stage of Take 2"), is 44 px high,
  works with the keyboard like any select, and each change is announced in a
  polite live region ("“Take 2” is now Memorised."). The list is not editable by
  the singer.
- **Section of a take.** An optional free label such as "Verse" or "Chorus", at
  most 40 characters, tidied like a title (spaces squeezed, cut). The **Section**
  button of a take asks for it in a prompt; leaving it empty removes it. It is shown
  in the take's line and in the timeline.
- **Kind of a track.** The details form has "This track is": "A song base" (the
  default) or "An instrumental". The base is meant to be a voiceless instrumental,
  but the singer loads what they like and **nothing is checked**: the choice only
  changes the wording ("Takes of “X”" or "Takes over the instrumental “X”", "Your
  progress on" or "over", and the label in the track's heading). The stages work the
  same for both.
- **Record again.** A take's **Record again** button records a new take over the
  same track, the same as Record, with the take's section carried over to the new
  one (the stage is not: a new take is `learning`). The old take is **kept**: a take
  is a record of the learning, and the timeline and the counts need the old ones. A
  singer who wants one gone deletes it, with its confirmation. A take without a
  track has no such button.
- **Stored without upgrade.** `stage`, `section` (take) and `kind` (track) are
  left out of the record when they are the default (no `stage` is `learning`, no
  `kind` is `song`, no `section` is none) and are read as the default, so the
  records stored before they existed pass `isTake` and `isTrack` as they are and the
  database stays at the same version: no step was added to `UPGRADES`, because a step
  that rewrites records would rewrite their audio too, and a device or tab on an older
  version keeps reading the takes nobody has changed. A record that does carry a field
  is checked: a stage not in the list, a section that is empty or longer than 40
  characters and a kind that is not `song` or `instrumental` fail the check and are
  left out of the list, as any other bad record is. The exact-fields check of both
  validators is as strict as before.

**Progress on the song.** Under the takes of the chosen track, a card shows the
count of takes and the time recorded for each of the three stages (a stage with no
takes says so), and the takes by date, oldest first, each with a mark, its stage in
words, its date, name and section. The mark is an empty circle for Learning, a
half-filled one for Getting there and a filled one for Memorised, in the accent of the
palette, so the stage is never told by colour alone. The figures come from
`site/assets/js/study.ts`, which has no DOM or IndexedDB (`timeline`, `stageTotals`,
`study` and `songSummaries`, tested in `site/test/study.test.ts`) and works on the
takes as they are listed, so changing a take's stage moves it on the timeline and
between the counts, and deleting a take takes it out of all of them. **The time is the
length of the takes the singer recorded, as each take records it: time recorded, not
time practised.** Progress is what the singer says and what the app counts: nothing
listens to the audio, there is no melody for the song and no score. A take whose
track was deleted keeps its stage, section and the select and is listed under "Takes
without a track" as before; it is in no song's figures.

### Comparing two takes

A track with two or more takes shows a "Compare takes" button above its takes (a
track with fewer offers nothing). It opens a region with two selects, Take A and
Take B (A starts as the take before the newest and B as the newest, and a take
cannot be both), a "Play A and B" button and a two-state control of two buttons,
"A: <name>" and "B: <name>", with `aria-pressed` on the one that is heard.

Play starts the backing track and both takes from one `AudioContext` clock
reading, as playing one take does: the track through the backing volume, each take
`shift` seconds into its audio, so **each take keeps the latency shift it was
recorded with**. Both takes play all the time; each goes through a gain of its own
and one of the gains is 1 and the other 0. Switching ramps the two gains over 10 ms
and starts or stops no source, so the take that becomes audible is at the moment of
the track the other had reached: there is no gap and no jump, at any point. A
shorter ramp clicks; a longer one is heard as a fade. The two ramps run together
and add up linearly, which dips the level by about 3 dB halfway through two
unrelated voices, too briefly to hear as one. There is no seeking, no loop and no
pitch alignment: the comparison starts at the beginning of the track and plays to
its end.

**Only takes at the same key shift are compared.** Both takes play over one copy of
the track, so a take with no other at its shift cannot be chosen (its option is
disabled), and the options carry the shift ("Take 2 · Key shift +2"). Choosing a take
at another shift than the one chosen on the other side moves the other side to the
newest other take at the new take's shift and says so in the region. The other choice
would have been to switch the backing with the take, which cannot be done without a
gap or a jump that A/B exists to avoid. A line under the selects says so while the
takes have more than one shift. A track whose takes were all made at one shift, 0 for
every take stored before this, compares as it did.

- **By button.** The A and B buttons are 44 px wide and high. Before Play, the
  button chosen is the take heard first.
- **By key.** `A` selects take A and `B` take B, in either case. They work only
  while the focus is inside the compare region, which is where it is after Play
  (WCAG 2.1.4: a single-letter shortcut that cannot be turned off must not act on
  the whole page). They do not work with Control, Command, Alt or Shift held, nor
  as the repeat of a held key, nor while a select, a text field or another field
  that reads letters has focus, and Space and Enter keep their job of pressing the
  focused button. The keys are in the hint above the controls (the part behind its
  "How it works" toggle) and in
  `aria-keyshortcuts` of the buttons. A screen reader in browse mode keeps single
  letters for itself: the buttons work there.
- **What is heard.** The pressed button is filled and marked with a dot, and a line
  under the control reads "Playing take A: Take 2" (or B), in a polite live region,
  each time the take that is heard changes. Stopping says "Stopped."
- **Escape** closes the region from inside it, which stops the comparison, and puts
  the focus back on the Compare takes button.
- **Stop** ends both takes and the track and leaves everything ready to play again.
  So do the end of the track, choosing another track, recording, playing a take or
  the track in the player, closing the region and leaving the page. Deleting one of
  the two takes while it plays stops it, picks the takes again and says so in the
  region; renaming one keeps it playing under its new name in the labels.
- **When it cannot play.** A take the browser cannot decode, or a track too long to
  decode, gets a message in the region (the take is named by its letter); a browser
  without Web Audio gets the same message as playing a single take. Nothing is
  thrown into the page.

The tracks and the takes are in the `tracks` and `takes` object stores of the same
IndexedDB database as the check-ins, one record per track or take under the key
IndexedDB gives it, read and written one at a time (`getEntries`, `get`, `update`,
`remove` in `db.ts`) because a record holds audio. They are **not in the JSON
backup**: "Back up my data" does not carry them and "Restore from a file" leaves
them alone. The round-trip latency is not in it either. They leave the device as a
zip of recordings (see [Recordings as a zip](#recordings-as-a-zip)).

The Settings texts say the same: the hint under "Back up and restore" and the
confirmation before a restore (`settingsBackupHint` and `restoreConfirm`) name the
backing tracks and takes as staying on the device, outside the file, say a
restore does not touch them and say they are exported separately as a zip.

### Recordings as a zip

The Recordings section of the settings page
(`site/assets/js/recordings-page.ts`, next to Back up and restore) moves every
backing track and take out of the device and back in as one zip. The zip format and
its index have no DOM and no IndexedDB (`site/assets/js/recordings-zip.ts`, tested
in `site/test/recordings-zip.test.ts`); reading and writing the stores is in
`site/assets/js/recordings.ts` (tested in `site/test/recordings.test.ts`, with
`fake-indexeddb`). The JSON backup is not involved and its format has not changed.

**What the zip holds.** An audio file for every track and take, as the browser
stored it (`tracks/t1-autumn-leaves.mp3`, `takes/k3-take-1.webm`), and an index,
`recordings.json`, as the first entry:

```json
{
  "format": "singing-practice-recordings",
  "version": 1,
  "exportedAt": "2026-12-08T09:30:00.000Z",
  "tracks": [
    { "id": 1, "title": "Autumn Leaves", "artist": "Bill Evans", "album": "Portrait in Jazz",
      "key": "G minor", "kind": "song", "duration": 200.4, "addedAt": "2026-12-07T10:00:00.000Z", "type": "audio/mpeg",
      "file": "tracks/t1-autumn-leaves.mp3" }
  ],
  "takes": [
    { "id": 1, "track": 1, "name": "Take 1", "recordedAt": "2026-12-07T10:00:00.000Z",
      "duration": 62.4, "type": "audio/webm;codecs=opus", "shift": 0.045, "transpose": 2,
      "stage": "learning", "section": "Chorus", "file": "takes/k1-take-1.webm" }
  ]
}
```

A take's `track` is the id of a track in the index, not the key the device gave
it, and is `null` for a take whose track was deleted ("Takes without a track"):
those are exported too. The `key`, `artist` and `album` of a track are left out
when it has none. The latency measured on the device (`latency.ts`) is not in the zip, because it belongs
to the device; each take's own `shift` is.

**Stages in the zip.** Every track carries its `kind` and every take its `stage`
(`learning`, `getting-there` or `memorised`), and a take carries its `section` when it
has one. They were added **without a new `version`**: a field that is added with a
default is read by this reader when it is missing, so a version 1 zip made before
stages (no `kind`, no `stage`) imports as songs and takes in the `learning` stage,
and nothing it says is refused. Bumping the version would have made every older build
refuse a zip it could read except for the stages; an older build instead imports a
newer zip and leaves the stages out. An index with a stage that is not in the list, a
section that is empty or too long or a kind that is not `song` or `instrumental` is
refused with the reason `invalid`, naming the record, and nothing is stored. An import
writes the records the way the Studio does (no `stage` for `learning`, no `kind` for
`song`), and a zip exported and imported by the same build gives back the same stages,
sections and kinds. A take already on the device is not changed by an import: its own
stage stays, as its name does. An entry name is made of an ASCII slug of
the title (`track` or `take` when the title has no Latin letters), the id and the
extension for the MIME type (`extensionFor`), so a title in any script gives a
valid name and two with the same title do not meet.

**Artist and album in the zip.** A track carries its `artist` and `album` when it has
them, added to version 1 the way `kind` was: no new `version`, and a zip made before
them, with neither, imports as it always did. An index with an `artist` or `album` that is
not text, is empty or is longer than the Studio allows (120 characters) is refused
with the reason `invalid`, naming the track, and nothing is stored. A track already on
the device keeps its own artist and album when a zip with the same track is imported.

**Key shift in the zip.** A take carries its `transpose` when it is not 0, added to
version 1 the way `artist` and `album` were: no new `version`, and a zip made before it,
with none, imports as takes at 0. An index with a `transpose` that is not a whole number
or is more than six semitones either way is refused with the reason `invalid`, naming the
take, and nothing is stored. A `transpose` written as 0 imports as none.

**A karaoke copy in the zip.** A track made from another (a karaoke copy, the instrumental of a song) carries `from`,
the key of its source on the device, and a track made from none has no such field. The zip writes it as the `id` of
the source in the index, added to version 1 the way `artist`, `album` and `transpose` were: no new `version`, and a zip
made before it imports as it always did. The copy goes into the zip like any other
track, with its own audio file, and the takes sung over it are under it. That makes a zip
bigger (about 4 MB for four minutes as Opus, 42 MB where the copy is a WAV) but self-contained, and it is the only way the takes over the copy keep
the track they were sung over; a copy left out would turn them into takes without a track. An import stores the
source before the copy, whatever order the index has, and gives the copy the key the device gave the source, or
the key of the track already on the device that the source matched. It does not
write a `from` that leads nowhere: a copy whose source is not in the zip (the source was deleted before the
export, which writes no `from` for it, or the index names an id it does not have) and a link to itself are
imported as a track with no source, a loop keeps every link but the one that would close it, and no copy is refused. An index with a `from` that is not a whole number from 1 is
refused with the reason `invalid`, naming the track, and nothing is stored. A copy already on the device is not
changed by an import, so it keeps the link it has. Nothing else about tracks changes: the source has no field
for its copy.

**The zip itself** is the plain kind: every entry stored (method 0), because audio
is already compressed, with a CRC-32, a central directory and an end record, so
`unzip` and any other tool read it. It is built from `Blob` parts (the headers and
each audio blob as it is) and the CRC-32 is read in slices of a megabyte, so the
audio is not copied into one buffer. There is no ZIP64: a zip of more than 65,535
entries or 4 GiB is refused on export with a message. On import the end record and
the central directory are read from the end of the file and each entry is sliced
out of the `File`, so the whole zip is not loaded.

**Export** ("Export recordings") downloads `singing-practice-recordings-<date>.zip`
and says in the status line how many tracks and takes and how many bytes it holds.
The button is disabled, with a line saying why, while there is nothing to export.

**Import** ("Import recordings") only adds: what is on the device stays, and
nothing is replaced or removed. The file is checked whole before the first write:
that it is a zip this reader can read, has the index, has this format and a version
this site knows, that every entry the index names is in the zip with the CRC-32 the
zip records, and that every record passes the same check the Studio applies when it
reads one (`isTrack`, `isTake`). Then the space is checked with the estimate the
Studio uses (`navigator.storage.estimate()` and `passesThreshold`): an import that
would take the site past 80% of the allowance is refused. Each failure has its own
message and changes nothing. After that every track is written with its takes in
one transaction, the track first so that its takes get the key it was given. A
browser that refuses a write part way (a full disk) leaves the tracks stored before
it, each with all its takes, and nothing of the one it stopped on, and the message
says what was added.

**Importing again.** A track already on the device (the same date added, length and
size) is not added again, and the takes of the zip that were over it go under the
one that is there; a take is not added again when its track already has one with
the same date recorded, length and size. These are the fields the Studio never
edits, so a track or take the singer renamed on the device still matches and is
not brought back as a second copy; the title, key and names on the device win over
the zip's. Two separate uploads of the same file differ in the date added, so they
stay two. Each record on the device answers for one
record of the zip, so two identical tracks stay two. The status line says how many
tracks and takes were added and how many were already there. Importing a zip twice,
or on the device it came from, adds nothing, a zip made after a new take adds just
that take, and an import that stopped part way is finished by importing the same
zip again. A take that had no track is imported with the highest whole number a key
can be as its `track`, which no track ever has, so it is listed under "Takes
without a track" again.

## Settings

The settings page (`site/content/settings.md`) holds what the masthead used to:
language, the accent and the colour mode, plus the note names, the pitch check, the
saved range, back up and restore, and export and import of recordings. It ends with "made by
gjed", but only below 900px, where there is no sidebar: from 900px up the sidebar's mark is
the one on screen. The range line says "Not set", and that
each exercise uses its own start and end, until a range is saved; the same "Not set" is on the sidebar's range card and
on My range (`nav.ts` shows the saved range or "Not set" in every `data-saved-range` element and the sentence in every
`data-range-unset` one, and follows `RANGE_CHANGED` and other tabs). All of it stays on the device unless the visitor
signs in: when the build has the sign-in values it also has an Account section, the first card ([auth.md](auth.md)), which with the API's
address also syncs the favourites, routines, saved exercises, plans, range and check-ins across devices and shows its state
([sync.md](sync.md)); with the API's address and the user pool's region it also has **Delete my account**, an inline confirmation that
deletes the account's data and the sign-in account and leaves what is on the device ([privacy.md](privacy.md#delete-my-account)). A
Privacy section links the privacy page (`site/content/privacy.md`, `layouts/privacy.html`: what the site keeps, who can see it, where
it runs, how to delete or copy it and how to reach the maintainer, in both languages), which the footer of every page links too.
The sign-in session and the sync record are not settings and are not in the backup. The small things are in
`localStorage`, where the pages read them synchronously at start:

| Setting      | `localStorage` key                                                |
| ------------ | ----------------------------------------------------------------- |
| Language     | `singing-practice.language`                                       |
| Colour mode  | `singing-practice.mode`                                           |
| Accent       | `singing-practice.palette`                                        |
| Note names   | `singing-practice.noteLabels` (`letters`, `solfege` or `degrees`) |
| My range     | `singing-practice.range`                                          |
| My exercises | `singing-practice.myExercises` (saved from the Exercise editor)   |
| Favourites   | `singing-practice.favourites` (exercise ids, in starred order)    |
| Routines     | `singing-practice.routines` (your own routines, with their items) |
| Plans        | `singing-practice.planned` (the planned instances, see player.md) |
| Pitch check  | `singing-practice.pitchCheck` (`true` or `false`, off by default) |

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

The player and the Exercise editor start from the saved note names. The chips in the
player change them for that page only.

## Account

When the build has the sign-in values (`[params.auth]` in `site/hugo.toml`, [auth.md](auth.md)) every page with the
shell says that the site has accounts, and who is signed in. There are no artboards for it; this is the design, in the
shape of the sidebar's range card and the phone's cards. Without the values the markup is not written and the script is
not loaded, and the shell is what it was.

One partial, `site/layouts/_partials/account-entry.html`, is written once, in the sidebar's foot above the range card,
as a card of the same kind. The foot is where the other things about the visitor are (the range, language, colour mode,
settings). A phone has no copy of it at the top of its pages: a card above every title cost about 115px of an 844px
screen, signed in or out, and the tab bar has no room for it. It has **You** instead (above): the signed-out entry and
the signed-in address are the Account card of Settings, the first card of the page.

It has two states, which `assets/js/account-entry.ts` chooses from `getSession()`. Both are written hidden: a page that
cannot run the script has no button that does nothing.

| State      | What it shows                                                                                                                                                                                                                                                                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed out | One line, "Sync your devices and publish exercises" (two lines in the narrow column; only when the build has the API's address, since without it an account holds nothing the site uses), then **Sign in**, an outline button, and **Create an account**, a text button: neither is filled, since the filled button of a screen is the page's own action. |
| Signed in  | A person icon, "Signed in" and the address from the id token (`emailOf`), as one link to the Account section of Settings (`settings/#pref-account`). The address is cut by an ellipsis when it does not fit; its accessible name is the whole "Signed in as address".                                                                                     |
| No address | When the id token has no address: "Signed in" alone.                                                                                                                                                                                                                                                                                                      |

Behaviour:

- The state follows `onChange` of `auth.ts`: signing in or out in another tab changes it through the `storage` event, a
  refresh the pool refused signs it out, and nothing reloads. A page restored from the back/forward cache (`pageshow` with
  `persisted`) missed those events, so it reads the stored session again, quietly. The focus on a control that goes away moves to the one that
  takes its place. When a session ends while the page is open it is said once ("You are signed out on this
  device."), in the entry's status region where the entry is shown and otherwise (on a phone, and on a page that
  shows its own prompt) in the line at the head of the page, which also stops saying "Signed in as …". On Settings the
  Account section says it, over that sentence.
- **One prompt per screen.** A page that asks for a sign-in itself says so in its markup: the prompts of Made by me and the
  gallery are `data-account-prompt`, and the Account card of Settings is `data-account-own`. While one of them is shown
  (it and everything around it is not `hidden`, so the Made by me prompt counts only while that tab is open) the shell's
  entry is hidden, signed out; signed in, the address is shown all the same. The script watches the `hidden` attribute for
  the change of a tab, and writes only what changes. There is no list of pages in the script. The suggestion of an account
  (below) is `data-account-own` too, so on a page with the sidebar the entry steps aside while the banner is shown and comes
  back when it is dismissed.
- **Coming back from managed login.** The callback page leaves a mark in the tab (`singing-practice-device.signed-in` in
  `sessionStorage`, gone when the tab closes) and the first page that opens takes it and says "Signed in as address" in its
  status line: the Account card's on Settings, and on every other page the line at the head of the page
  (`data-account-flash`, empty and not shown at any other time). A sign-in that was refused, denied or cancelled leaves
  no mark, so no page says it, and the page the visitor comes back to has "Sign in" and "Create an account" on again (the
  callback's link is a new page; the browser's back button restores the old one, which `pageshow` resets).
- The script only reads the stored session. It starts no sign-in, asks for no token and never refreshes, so a page that
  only looks never leaves the page and never spends the refresh token. It must not throw on any page: a failure leaves the
  entry hidden.
- **Sign in** goes to managed login's sign-in page and **Create an account** to its sign-up page (`signUp` in
  [auth.md](auth.md)); both come back to the page the visitor was on, through the same callback, signed in. A button is
  off while the browser goes there, says what it does ("Opening the sign-in page…" or "Opening the page to create your
  account…"), says why when it could not ([auth.md](auth.md): storage refused, no WebCrypto), and comes back on when the
  browser's back button restores the page.
- Targets are 44px high, focus is the site's ring, the text is `ink` or `ink2` on the card's `surface` (the pairs
  `make contrast` checks), and the state is words, never a colour or an icon alone. The quiet button's border is
  `line-strong`, and `ink2` on the tinted band of the gallery.
- On a short laptop (viewport under about 800px) the sidebar's signed-out card makes the sidebar scroll, as it already
  could. The signed-in card is one row.

**Made by me and the gallery** use the pages' accounts, so each says, signed out, a line with the same two buttons
(`_partials/account-actions.html`, which takes the key of the line, `data-account-prompt`), here with the filled Sign in,
since the prompt is the page's own action: in the note under the tabs while Made by me is open, and in the gallery's intro
band. The gallery says the shell's line. Made by me says its own, one line with the buttons right under it at any width
(`account-prompt-stacked`): "Sign in to publish your exercises and keep them on all your devices". It replaces the
hint that was above it, "Share an exercise you saved with other singers, or look for ones to save:" and the link to the
gallery, which are what a signed-in visitor sees instead (`data-account-signed-in`, shown by the same script). Signed in
the prompt is gone and nothing new is shown. They exist only in a build that has the gallery (the API's address too).

**The suggestion of an account** is a banner at the head of the page, above the content and below the line that says
"Signed in as …": "Keep this on your other devices: sign in or create an account." with **Sign in**, **Create an account**
and a 44px close button (`_partials/account-nudge.html`, `assets/js/account-nudge.ts`). It is the one moment the site
suggests an account on its own: when there is something worth keeping.

- **When.** Once a signed-out visitor has a first favourite, a saved exercise or a check-in. This is read when a page loads,
  from the stores the pages read (favourites and saved exercises in localStorage, check-ins in IndexedDB, and the
  localStorage list older versions kept), so it shows on the next page after the first item and not on the page where the
  item was saved, and an item saved in another tab counts. A visitor who has nothing saved never sees it, a favourite that was starred and
  unstarred is nothing, and a visitor who is signed in or has dismissed it does not even cause the check-ins to be read.
- **Never.** Not when signed in, and being seen signed in ends it for good: signing out later does not bring it back.
  Not on a build without the sign-in values and the API's address (without the API an account keeps nothing, so there is
  nothing to say): the markup is not written and the script is not loaded. Not while the page shows its own signed-out prompt
  (`data-account-prompt`, `data-account-own`, the same rule as the sidebar's entry: Made by me, the gallery and the Account
  card of Settings), and it comes back when the visitor leaves that tab.
- **Dismissing** it ends it for good on this device. The flag is a store of its own, `accountNudge`
  (`singing-practice.accountNudge`, `true` once over), which is in the backup and does not sync: it is the answer of a
  device, like the microphone check, and a restore on a device that has been asked does not ask again.
- **Reading, not starting.** Like the entry it only reads the stored session; showing it starts no sign-in and spends no
  token. The buttons are the entry's (`sign-in-buttons.ts`) and say what they do in the banner's own status line.
- It is a labelled landmark (`aside`, "Account suggestion"), in the Tab order where it is on the page, and the focus is not
  moved to it when it appears. Dismissing it with the focus on the close button moves the focus to the main area
  (`tabindex="-1"`, the skip link's target, no ring), so it does not drop to the top of the page. The close button's name is "Dismiss this suggestion". Focus is the site's ring, and the colours
  are the entry's (`make contrast`). Its Sign in is an outline and Create an account a text button, as in the sidebar: the filled
  button of a screen is the page's own action, and the banner is on every page.

**Settings** has its Sign in button in the Account card, the first card, with **Create an account** beside it, and the same
"Opening…" line and back-button handling (`assets/js/sign-in-buttons.ts` is the one place that does it). The card leads
with what an account gives, then the small print: "Free and optional. With an account you can:", two bullets (keep the
favourites, routines, saved exercises, plans, range and check-ins on all devices, which is the table of
[sync.md](sync.md#what-syncs-and-what-does-not); publish to the community gallery) and the small print (recordings and other settings stay on
the device, the ways to sign in, the privacy page). A build with only the sign-in values has no API, so nothing syncs and
nothing is published: its card says only that signing in is optional and links the privacy page. The page's subtitle says
that most settings stay on the device and some are kept in the account, in a build with the sign-in values and the API's address; any other build says that they are kept on the device. The link of the entry lands on the card, which is
on the first screen, without moving the page (`scroll-margin-top` on `#pref-account`).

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
nothing changes. The reload that follows a restore would lose the "restored" message, so
the page sets a flag in `sessionStorage` first and the page that loads clears the flag and writes
the message a second after it has loaded: text already in a live region at load is shown but,
in most screen readers, not announced.

A backup is never made without a history it could not read: if IndexedDB cannot be
read, the backup carries the list an older version left in `localStorage`, and with
none it is refused with a message instead of reporting success. A browser with no
IndexedDB at all has no history, so its backup is made without one.

The routines are one store, `routines`, in the backup. A backup made before
routines existed has none, and restoring it clears the routines on the device like
any store the file lacks.

The planned instances are one store, `planned`, in the backup, and the check-ins that
say how far each has got travel with it under `checkins`. A backup made before the
Plan page has none and restores as it did, clearing the instances on the device. A
backup made before the planned instances has the single plan as `plan`, and restores
into one instance with the plan's id (see [player.md](player.md#planned-instances)),
so its check-ins still count; the settings page tells the restore which plans the
build has, and a `plan` for one it does not have is left out. A list with a start that is not
a day is left out and the rest is restored, like a language this build does not ship. A
value that is not shaped like one at all refuses the file. A backup made by this
version has `planned`, which a device on the older version refuses by name and
changes nothing for.

The pitch check choice is one store, `pitchCheck`, in the backup: a boolean that
says the singer wants the check ([player.md](player.md#the-pitch-check)), not that the
browser allows the microphone, which it does not carry. A backup made before the
check has none and restores as it did, clearing the choice on the device (off). A
value that is not a boolean is left out and the rest is restored, since it is one
switch and refusing the file would cost the singer more than the switch. The round-trip
latency the check shares with the Studio stays outside the backup.

Whether the suggestion of an account is over (see [Account](#account)) is one store, `accountNudge`, in the backup: a
boolean, `true` once the banner was dismissed or the singer was seen signed in. A value that is not a boolean is left out and
the rest is restored; a backup that has none restores as it did and the banner may show once more.

A feature that keeps something small and new on the device adds its key to `KEYS`
and one entry to `STORES` in `storage.ts`; the backup, the restore and the tests
then cover it. The keys are in `store-keys.ts`, which has no imports, so pages that run
everywhere can use them without the engine's parser.

## Exercise files

The Exercise editor saves the exercise to My exercises (the `.vex` text, an id, the title
it parsed to and the time), exports the text as `<title-slug>.vex` and imports a
`.vex` file. An imported file is only parsed, like any other text in the Exercise editor: one
with errors is refused with the parser's line and column and the Exercise editor keeps
what it had.

## Today

The home page (`site/layouts/home.html`, `site/assets/js/today-page.ts`) says what to
sing now and where the singer stands. It reads the planned instances, the saved range,
the routines and the favourites from `localStorage` and the check-ins, takes and
tracks from IndexedDB when it opens, and again when another tab changes them or
the browser brings the page back from its back/forward cache, so a session just
sung is counted. The page carries only the library's plans, routines and the titles
and categories of its exercises, in the page language, as the Plan page does. The
plan's own logic is the Plan page's, not a second copy: `viewOf` decides the status
and whether Start is offered, and the words are `site/assets/js/plan-text.ts`, shared
with `plan-page.ts`. What only Today needs is in `site/assets/js/today.ts`, tested in
`site/test/today.test.ts`.

- **Header.** The date and a greeting by the hour in the page language (morning from
  5, afternoon from noon, evening from 18 and through the night), and a link to the
  Plan page that names the plan and its week ("Range builder · week 2 of 6") when one
  plan is planned, and counts them ("2 plans") when there are several; shown when any
  is planned.
- **Today's sessions.** One session for each planned instance, those that can be
  sung first, and each with the parts that follow (with several, the plan's name is
  in the label of each Start, so they can be told apart). The plan's title, its exercises and length, the sentence the
  Plan page uses for where today stands, the strip and the items, and Start. The strip is
  one segment for each item, as wide as its seconds and in the colour of the exercise's
  category (`--strip-<category>`); a rest is neutral, and an exercise the library no
  longer has is neutral with its id as its name. It is one image whose text alternative
  names each item and its length. The list says each item's name, what the level does
  to it (the item's tempo moved by the level, or what the level adds to the top note and
  the tempo) and its minutes; the range is the singer's saved one, which the player
  applies, so it is not repeated. Start goes to `routines/plan/?planned=<instance id>`, as on the Plan page,
  and plays the session at the levelled settings (see
  [player.md](player.md#playing-a-plan-session)); on a day off it is "Sing it today
  anyway", and when a session was sung today, the plan has not started or it is
  finished there is no Start and the card links to the Plan page. Check-ins the
  browser cannot read leave the card out and say so, as the Plan page does.
- **Your range.** The saved range as a vertical band on an axis (the Progress page's
  `axisOf` and `offsetOf`), with this week's top note as a solid line and last week's as
  a dashed one. A top note is the highest note of the sessions rated Easy or Comfortable
  in that week, the top of the Progress page's band for it: weeks run Monday to Sunday,
  and a strained note is never called the top. The chart has a text alternative that
  says the range and how the top note moved, and the same sentence is under it. One
  link under the card, in both states, opens the My range page, where the range is
  changed with the piano: "Fine-tune" while no range is saved, "Change my range" once
  one is. There is no second button.
- **This week.** One card for each planned instance that is not finished, named for
  its plan when there are several. Monday to Sunday of the calendar week, one dot for each day: filled
  when a session of the instance counted that day, ringed for a practice day still to
  sing, dashed for a practice day that passed with none, grey for a day off, and the
  current day in bold with a ring. Each day is also named in text. "Sessions done: 3 of
  4" counts the days sung against the practice days of the week from the start of the
  plan on (or the sessions sung, if more), and says when today's session is the one that
  completes the week. This is the week as the singer lives it, not the plan's own week
  (a run of sessions, see [player.md](player.md#plans)). A finished plan asks for
  nothing, so the card is left out.
- **Last recording.** The newest take: the title of its track (or the take's name when
  the track is gone), the take's name and the day, as a link to the Studio. There is no
  play button, because playing a take needs the recorder's Web Audio code and the
  Studio has it. With no takes the card is not drawn.
- **Quick routines.** Up to three ways to sing without the plan, in this order: the
  Favourites routine when something is starred, the newest of the singer's own
  routines, then the library's routines in their order. Each links to its routine page.
  A link to the library is always under them.

### Nothing yet

Today never shows a hole:

- **No plan chosen** (or one the library no longer has): the session card offers
  "Pick a plan", a link to the Plan page, and the library's daily warm-up
  (`collections/daily-warm-up.yaml`), which opens in the player. The week card is
  left out, since there is nothing to count, and the quick routines leave the daily
  warm-up out because it is offered above.
- **No range saved:** the range card says "Not set" and offers the voice presets,
  soprano, alto, tenor and bass, and Fine-tune. A preset is a button
  (`range-presets.ts`, `_partials/range-presets.html`): one tap saves the range of that
  voice, with the notes of the engine's `VOICES` that the Exercise editor's voice setting uses,
  and no note is written in the page. The presets are one grid of equal buttons, two
  columns when the card is narrow and four when it is wide, and Fine-tune is as wide as
  the grid. Saving turns the card into the band and updates the nav's range card and the
  Settings page with no reload, because `saveRange` announces the change
  (`RANGE_CHANGED`); the focus moves to the card title and the status line says "Range
  saved: B2 to G4." to a screen reader. Fine-tune opens the My range page, the one
  place with the piano and the note pickers, so the card has no pickers of its own.
- **No history:** with a plan and no check-ins the week card shows an empty week and the
  range card shows the saved range with a sentence that says how to get a top note.
- **A visitor with nothing at all** is offered a range, a plan, the warm-up and the
  library.

## Library

The library is its own page, at `library/` (`site/content/library.md`,
`site/layouts/library.html`, `site/assets/js/library.ts`): the intro band, the tabs,
the filters, the legend and the tiles of every exercise. The intro band is the title, its
line and the links to My range (filled, the main button), Create an exercise, the Studio and,
in a build that has it, the gallery (outlined); it has no eyebrow over the title. It was the home page until
the home page became Today, so a link every page used to have to "the library"
(the back links of the Exercise editor, My range and the routine page, the links of the
Progress and player empty states, End session) points at `library/`, and the root
means Today. The Library item of the nav is marked on this page.

The community gallery is a page of its own below the Library, linked from its intro
and from Made by me, in builds that have the sign-in values and the API's address:
see [gallery.md](gallery.md).

A bookmark or a shared link from before that, to the root with a tab in the query
(`/?tab=routines`) or filters in the hash (`/#focus=warm-up`), still opens the
library with them: the script in the page head that picks the language
(`site/assets/js/language-init.ts`) sends such a visit on to `library/` of the same
language, keeping the query and the hash, before the page is drawn
(`site/assets/js/old-link.ts`, tested in `site/test/old-link.test.ts`). A bare
root, or one whose hash is no filter, stays where it is. There is no server, so
this is script and not a redirect: with scripts off, an old link shows the home
page.

### Library tabs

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
- **Made by me** lists the exercises saved from the Exercise editor, newest first, with
  title and save time. In a build with the gallery the tab has a note under the
  tabs: signed out it is one line and the two buttons to sign in or create an
  account (see [Account](#account)), signed in it is the way to the gallery. Each one links to the Exercise editor with `?mine=<id>`, which
  loads the saved text on this device; an id nothing saved has is ignored. Save
  then writes over that entry, and over the one just saved on later saves, so
  editing does not add a copy; opening a file or a share link starts afresh.
  Each tile also has one **Share** button, which opens the Share menu: **Copy link**, **Publish to the
  community** (only in a build with the gallery; signed out it asks to sign in) and **Suggest for the official library**
  (it opens GitHub in a new tab). The items are the same ones the Exercise editor has, and what each does is in
  [gallery.md](gallery.md#publishing). A published exercise shows a **Published** mark next to the button.
  The filters do not apply: a saved exercise has no facets.

## Offline

A service worker saves the site on the device, so after one visit online every
page works with the network off: Today, the Library, the player with its piano
samples, Plan, Progress, Studio, My range, the Exercise editor and Settings, in Italian
and in English. Recordings, check-ins, the range and the settings are in
IndexedDB and `localStorage`, which never needed the network.

The worker is `/sw.js` at the site root (`/singing-practice/sw.js` on Pages),
and its scope is the site root, so it never sees anything outside the site. Its
code is `site/assets/js/sw.ts`, with the decisions in `offline.ts` (no DOM, tested
with a fake `caches` and `fetch`). Hugo builds it from `site/layouts/home.sw.js`,
only for the Italian home page, so there is one worker for both languages.
`sw-register.ts` registers it once a page has loaded, on a production build
(`make site`) and only when the browser has service workers; a failure to
register never reaches the page.

### What is saved

- **At install**, the worker fetches every page of the site in both languages,
  then the scripts, stylesheets, font, images and icons those pages name (it reads the
  fingerprinted addresses from the pages, so a layout needs no list), the
  [app's manifest](#installing) with the icons it names, and the piano samples that `samples/strudel.json` names. If any one fails, the new
  release does not install and the singer keeps the last whole one. It is a few
  MiB, mostly the samples.
- **A page** is fetched from the network first, so an online singer always has
  the newest release, and saved again each time. When the network fails, answers
  with a server error or takes more than four seconds, the saved copy is shown.
  A page that is neither reachable nor saved shows the Today page of its language.
  The query and the hash are not part of a page's address when it is saved, so
  `routines/mine/?mine=<id>` is the one saved page.
- **A script, stylesheet, font or sample** comes from the saved copy first. The
  fingerprinted ones have a new address whenever they change, and a release has
  a cache of its own, so a saved copy is never stale.
- Only same-origin `GET` requests under the scope are handled; anything else,
  a range request, the worker itself, the vocal-removal model under `models/`
  ([Taking the vocal out](#taking-the-vocal-out)) and any address that carries a sign-in's `code`, `state` or `error`
  ([auth.md](auth.md)) included, goes to the network untouched.
  A response that is not a plain success, or came through a redirect, is never
  saved.

A page added to `site/content/` or to `site/layouts/` needs no change: Hugo
puts it in the install list, so it works offline after the first visit. The
exception is a page in a sub-folder of `site/content/` that Hugo does not list
(`build: list: never`): it is saved when it is first visited online instead. The
pages of the root of `site/content/` are found by their files.

### New releases

The cache is named `singing-practice:<version>`. The version is
`HUGO_RELEASE_VERSION`, which the release workflow sets, so every release
installs a new cache; a local build has no release version and uses the time of
the build instead, so a rebuild never meets the cache of the one before. The new
worker takes over at once (`skipWaiting` and `clients.claim`) and deletes the
caches of the other versions, and it never touches a cache that is not the
site's, since other sites on the same address share the origin. A tab that is
already open keeps the page it has; the next page it opens comes from the new
release. There is no banner and no prompt.

### While developing

`make site-serve` (`hugo server`) is a development build: it does not register
the worker, and the pages it serves remove one that an earlier production build
left at the same address, with its caches. To look at the worker, build with
`make site` and serve `site/public` under the base path, for example
`HUGO_BASEURL=http://localhost:1433/singing-practice/ make site`, then serve a
copy of `site/public` named `singing-practice` on port 1433. To start over in the
browser, open the Application panel and use **Unregister** under Service
Workers and **Clear storage**. A service worker needs a secure context, which
`localhost` is.

## Installing

The site can be installed as an app, so it opens in its own window with no
address bar and has an icon on the home screen. It is the same site and works
offline the same way ([Offline](#offline)): the browser's menu does the install,
and the site has no install button or prompt of its own.

- **Android, in Chrome**: open the site, then the menu, then **Install app**.
- **iPhone, in Safari**: open the site, then **Share**, then **Add to Home Screen**.

On an iPhone the installed app does not share storage with Safari. The
recordings, check-ins, range and settings made in Safari are not in the app, and
the other way round. To move them, use
[Back up and restore](#back-up-and-restore) or sign in and sync
([sync.md](sync.md)).

Hugo builds the manifest, `manifest.webmanifest` at the site root
(`/singing-practice/manifest.webmanifest` on Pages), from
`site/layouts/home.manifest.webmanifest`, only for the Italian home page like the
worker, so there is one manifest for both languages. A launch from the home screen
opens the bare root, which sends it to the stored or the browser language
([languages.md](languages.md#which-language-a-visitor-gets)), so one manifest is
enough. Every path in it goes through `relURL` and carries the base path. Its `id`
is fixed (`singing-practice`), so a change to the start URL does not make the
browser treat the app as a new one. `background_color` and `theme_color` are the
light page ground from `site/data/themes.yaml`: a manifest has one value, so it
cannot follow the dark mode. Every page has its own `theme-color`, one value for
each mode from the same neutrals, set before the first paint and again when the
singer changes or forces the mode (`theme-init.html` and `theme.ts`).

### The icons

The icon is the gjed mark on a Vellum (`#F4F1EA`) tile, following the gjed brand
kit's Favicon and Palette rules. The icons are gjed's branding and not under the
AGPL, so they are in `brand/`, which Hugo mounts into its assets, and not in
`site/static/`. From the kit:

- `favicon.svg`, the small mark with no tile, imported as it is, and
  `avatar-app.svg`, the mark on Vellum laid out for a circular crop, imported as it
  is. Every PNG is made from one of these two.
- The kit's own `favicon-32.png` and `apple-touch-icon-180.png` are not used: they
  show an older bird on a navy tile, not the faceted mark on Vellum.

`icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and
`apple-touch-icon-180.png` were rendered from `avatar-app.svg` in Chromium at 192,
512, 512 and 180 px, at its own proportions, so the mark is not stretched,
recoloured or cropped. `favicon-32.png` was rendered from `favicon.svg` at 24 px,
centered on a 32 px Vellum tile with 22% rounded corners (the kit's tile radius).
The mark in `avatar-app.svg` already sits inside the central 80% circle that a
maskable icon must keep clear (at most 89% of that radius), so the maskable icon
is the 512 px one without extra margin. The PNGs are committed; there is no build
step for them. The head links `favicon.svg`, `favicon-32.png` and the touch icon in
the kit's order (`site/layouts/_partials/icons.html`), and the manifest names the
other three. The small mark (`gjed-mark-small.svg`) is not imported, because
nothing on the site shows the mark between 16 and 23 px: a browser picks the
favicon's size itself.

The worker saves the manifest and its icons, and the Apple touch icon, at
install, so a launch from the home screen with the network off opens the saved
Today page.
