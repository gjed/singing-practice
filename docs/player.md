# The player page

How the settings panel on an exercise page behaves. What each setting means,
and the order the layers apply in, is in [vex-format.md](vex-format.md#settings).

## The panel

The panel has start, end, voice preset, tempo, step, direction, cue,
count-in and loop, and one control for each `{param}` the exercise declares: a
native dropdown for a list, a native slider for a range. Direction is a row of chip
buttons: the one in use is `aria-pressed`, and pressing another applies it.
Tab, Space and Enter work on them as on any button.

- **Start and end** are note pickers: a note field between a minus and a plus
  button. A button, the up and down arrows or the page keys apply at once, one
  semitone at a time (Page Up and Page Down move an octave), and the pickers
  stop at MIDI 0 and 127. A held arrow key applies when it is released. The
  field is a spinbutton with the note name as its value text, and it still takes
  a typed note name (`C3`, `Bb2`, `F#4`), which applies when you leave the field
  or press Enter. A value that does not fit the syntax, or that would put start
  above end, is ignored: the field goes back to the value in use and a line
  under the panel says so.
- **Voice preset** fills start and end together. It shows a voice only while
  the range is exactly that voice's range.
- **Use my range** (next to the panel's title) sets start and end to the saved
  range through the panel layer, so it wins over the URL. With no saved range it
  says so and points to the My range page.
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
quarter of a second, so those keep their length and the speed changes right
after them: within a beat, up to about 240 beats per minute. Every note after
that, and the pitch bend of a glide, follows the new tempo, and the run still
ends with its last note. A glide that is sounding when the tempo changes keeps
its length, so it can overlap the next one. While nothing plays, the roots, the
notes and the Strudel code follow the panel at once, and the next Play uses
them.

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
  own dashed box at the left, shown when the cue is on; it lights while the cue
  sounds. The note sounding is filled with the accent colour, drawn taller with a
  larger label; the notes already sung are a deeper tint of the category colour
  than the ones still to come. A chord under the notes has no block and never
  takes the mark.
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
opens the panel upwards. The bar is a button with `aria-expanded`, so Enter and
Space open and close it; Escape closes it and returns the focus to the bar, and
so does a click outside it. The tab bar of the app shell (see `shell.md`) stays
under the dock, which sits on top of it.

## URL parameters

The query string is the URL layer, for example:

```text
/range/major-arpeggio/?tempo=90&start=A2&scale=minor
```

- Any setting name (`start`, `end`, `voice`, `tempo`, `step`, `direction`,
  `cue`, `count-in`, `loop`) and any parameter the exercise declares can be a key. The
  values use the syntax of the Settings table: `step=%2B2`, `count-in=2bar`,
  `cue=off`, `loop=1`. A `+` in a query string means a space, so a bare `step=+2` is read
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
- The hash is not used here. It is kept for share links of user exercises.

## Saved range

The singer's saved range is the layer between `{defaults}` and the URL. The
page reads it from `localStorage` under the key `singing-practice.range`:

```json
{ "start": "A2", "end": "E4" }
```

It sets only `start` and `end`. Nothing is saved by default.

### My range page

The singer sets the saved range once on the My range page (`/my-range/`),
linked from the library page and from every exercise page. It has a lowest and
a highest comfortable note, set with the same note pickers as the panel's start
and end, and a Save and a Clear button. With nothing saved they start at C3 and
C4. Above them is a row of piano keys from C2 to C6, each a button that plays
its note with the player's piano, so the singer can find the lowest and highest
comfortable notes by ear. The keys are one tab stop, and the left and right
arrows, Home and End move between them.

- Save refuses a note that does not fit the syntax and a lowest note above the
  highest, says which, and keeps what was saved before.
- The notes are stored as sharps (`Bb2` is saved as `A#2`).
- Clear removes the key, so every exercise uses its own start and end again.
- The player reads it like any other saved range: it fills the panel's start
  and end on every exercise, a `?start=` or `?end=` in the address overrides
  it, and the panel overrides both.
- The range stays on the device and is never sent anywhere.

The page script is `site/assets/js/my-range.ts`; the picker is
`site/assets/js/note-picker.ts` and the keys are
`site/assets/js/note-keyboard.ts`. `site/assets/js/range.ts` has the DOM-free
helpers it uses: `checkRange`, `saveRange`, `clearRange` and `loadRange`, which
returns the stored range with its MIDI notes, or nothing when the stored text is
not a usable range.

## Keyboard

| Key                   | Does                                                     |
| --------------------- | -------------------------------------------------------- |
| Space                 | Plays, or stops a run                                    |
| R                     | Restarts a run in progress from the first root           |
| Up and down arrows    | Tempo up or down by 5 beats per minute, within 20 to 300 |
| Left and right arrows | Moves start and end together down or up by a semitone    |

While a note picker, dropdown, slider or checkbox has the focus, it keeps the key.
Space on a button or a link presses it, as usual. A move that would leave the
range outside MIDI 0 to 127 is ignored.

## Screen wake lock

While a run plays the page asks for a screen wake lock, so the screen does not
sleep. It stays on through a Restart and across the passes of a loop, lets go on
Stop and when the run ends, and asks again when the tab becomes visible while a
run is still on. Browsers without the Wake Lock API, and requests they refuse,
change nothing.
