# Golden fixtures

There are two golden sets, with the same layout and the same rules. `fixtures/` holds the parse fixtures
(`.vex` in, AST or errors out). `expand-fixtures/` holds the expand fixtures (`.vex` and settings in, event
list out); see [Expand fixtures](#expand-fixtures). Each runs in its own test file: `golden.test.ts` and
`expand-golden.test.ts`. Both files also run the exercise library; see [Library fixtures](#library-fixtures).

A parse fixture is a pair of files in `engine/test/fixtures/`:

```text
fixtures/
  major-arpeggio.vex      ← input: a .vex exercise
  major-arpeggio.json     ← expected: what the transform returns for it
  range/
    octave-jump.vex
    octave-jump.json
```

- The pair shares a name: `<name>.vex` and `<name>.json`, side by side. Folders are free; the fixture
  name is the path minus extension (`range/octave-jump`), and it is the test name in the Vitest output.
- The suite runs each `.vex` through the transform in `transform.ts` and compares the result with the
  `.json` as parsed data, so whitespace and key order in the file do not matter. A mismatch fails the
  test named after the fixture and prints a diff.
- A `.json` with no `.vex` beside it fails the suite. A `.vex` with no `.json` fails that fixture.
- With no fixtures the suite passes.

## The transforms

`transform.ts` exports the function each set runs through: `.vex` text in, a JSON-serialisable value out.
`transform` returns the `parse` result, so a parse fixture holds the AST or the errors with their line,
column and message. `expandTransform` is described below. The conformance tables of the spec are in
`parse-conformance.test.ts`, not in fixtures.

## Expand fixtures

An expand fixture is a `.vex`, an optional settings file and the expected output, side by side in
`engine/test/expand-fixtures/`:

```text
expand-fixtures/
  range/
    major-arpeggio.vex             ← input: the exercise
    major-arpeggio.settings.json   ← input, optional: settings to run it with
    major-arpeggio.json            ← expected: { "settings": …, "events": … }
```

- `expandTransform` parses the `.vex` and starts from `defaultSettings` of the exercise: the built-in
  values, then its `{defaults}`, `voice` included. A fixture with no settings file runs on exactly that.
- `<name>.settings.json` overrides fields of that result, standing in for the layers above `{defaults}`
  (saved range, URL, panel), which are not part of the engine yet. It holds some of the `Settings` fields:
  `start`, `end`, `tempo`, `step`, `direction`, `flip`, `cue`, `countIn` (bars, 0 is off), `accompaniment` and `params`, which is
  merged into the parameter values. `start` and `end` take a note name (`"C3"`) or a MIDI number.
  An unknown field fails the fixture.
- The expected `.json` holds the settings that were used and the events, so a reviewer sees both. It leaves
  `flip` out when it is off and `accompaniment` out when it is `block`, so the fixtures of the runs that do not
  flip and play block chords hold no such line.
- A `.settings.json` is never taken for an expected output, and one with no `.vex` beside it is ignored.
- Set `countIn` to 0 and `cue` to false in a fixture that is not about them, to keep its output short.
- `time` and `duration` are in beats, `midi` is a MIDI note number (a list for a chord or a glide) and
  `repetition` is 0-based.
- The `{cue}` chord (`cue: true`) and the `pause` event after it last fixed seconds, 0.6 s for each written
  cue beat and 0.6 s for the pause, so their beats depend on the `tempo` of the fixture: a `[I:2]` cue is 2
  beats at 100 bpm and 1.2 at 60. The count-in and the pattern are in the beats as written.

## Library fixtures

Every `.vex` under `exercises/` is a fixture of its own, so a library file never has a copy that can drift.
Each golden test file runs the library after its own set, and the test is named `library/<id>` in the Vitest
output, where the id is the path minus the extension and the `NN-` prefix (`range/major-arpeggio` for
`exercises/range/01-major-arpeggio.vex`). The expected output sits under `engine/test/library/`:

```text
exercises/range/01-major-arpeggio.vex      ← input: the library file itself
library/
  parse/range/major-arpeggio.json          ← expected: what `transform` returns
  expand/range/major-arpeggio.json         ← expected: `expandTransform` at the file's own {defaults}
```

- A library file has no `.settings.json`, so the expand fixture is exactly what the singer gets from the
  exercise's `{defaults}`. An exercise whose defaults leave no repetition fails the suite.
- A `.json` under `library/` with no exercise behind it fails the suite, so deleting or renaming an
  exercise means deleting or renaming its expected files (`UPDATE_GOLDEN=1` writes the new ones).
- A fixture belongs in `fixtures/` or `expand-fixtures/` only when it tests something the library does not,
  such as a settings override or an error.

## Contour fixtures

`contour.test.ts` also holds golden files for `contourV2`, in `engine/test/contour-fixtures/<id>.json`. They
follow the library rule above: the input is the library exercise itself, and only the six exercises listed in
the test have a file (a plain scale, staccato, two glides, legato and an octave jump). A `.json` there with
no exercise behind it fails the suite.

## Regenerating expected output

```sh
UPDATE_GOLDEN=1 make test
```

With `UPDATE_GOLDEN=1` the suite writes every `.json` from the transform instead of comparing, which is
also how to create the `.json` for a new `.vex`. Review the resulting diff before committing it.
