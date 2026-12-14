# The plan format

A plan is a session a singer follows for some weeks, a little harder each level. The library has plans in `plans/`, one YAML file each, and `vex lint` checks them like exercises and collections. Plans are library-only: the site has no editor for them and no user-made plans. A plan is a template: the site plans it as an instance of its own, so a plan can be followed more than once at the same time ([player.md](player.md#planned-instances)).

A plan is shaped like a collection in `collections/`. A collection is a list the singer plays once; a plan is a session that repeats and climbs.

## A complete file

```yaml
title: Range builder
title.it: Estensione vocale
description: Six weeks to a higher top note. Each week the main arpeggio reaches a semitone higher and runs 4 bpm faster.
description.it: Sei settimane per raggiungere note più alte. Ogni settimana l'arpeggio principale arriva un semitono più in alto e va 4 bpm più veloce.
weeks: 6
sessionsPerWeek: 4
session:
  - warm-up/lip-trill
  - warm-up/siren
  - id: range/major-arpeggio
    tempo: 88
    progress: { end: +1, tempo: +4 }
  - pause: 20s
  - breath/long-tone
rules:
  advance: [easy, comfortable]
  hold: too-hard
```

## File and id

`plans/<id>.yaml`, with a kebab-case `<id>`. The file name minus `.yaml` is the plan id. Any other file directly in `plans/`, such as a `.yml`, is an error, so a plan is never left out of the site by its extension. Plans are a separate namespace from collections, so a plan and a collection may share an id (`range-builder` is both).

## Keys

| Key                  | Required | Value                                                            |
| -------------------- | -------- | ---------------------------------------------------------------- |
| `title`              | yes      | Non-empty text.                                                  |
| `title.<lang>`       | no       | The title in a language of `site/data/languages.yaml`, not `en`. |
| `description`        | no       | Non-empty text.                                                  |
| `description.<lang>` | no       | As `title.<lang>`.                                               |
| `weeks`              | no       | A positive whole number. Left out, the plan is ongoing.          |
| `sessionsPerWeek`    | yes      | A whole number, 1 to 7.                                          |
| `session`            | yes      | A non-empty list of items, below.                                |
| `rules`              | yes      | A map with `advance` and, optionally, `hold`, below.             |

Any other key is an error. A missing `title.it` or `description.it` is a warning, and the site falls back to English, as for a collection.

## Session items

The `session` is the template of one practice session, in the order sung. An item is written exactly like an item of a collection:

- an exercise id, `warm-up/lip-trill`: the exercise at its own settings;
- a map with an `id` and settings, `{ id: range/major-arpeggio, tempo: 88 }`: the exercise with those settings over its own `{defaults}`. The keys are the settings of the [Settings table](vex-format.md#settings) except the range (`tempo`, `step`, `direction`, `flip`, `cue`, `count-in`, `accompaniment`) and the `{param}` names the exercise declares. `vex lint` checks each value against the exercise, so a `tempo: fast` or a parameter the exercise does not have is an error. `start`, `end` and `voice` are an error too: a plan runs in the singer's own saved range, and only `progress` moves its top note;
- a pause, `pause: 20s`: a whole number of seconds. A pause carries nothing else.

Every id must be an exercise of the library.

### `progress`

An exercise item may carry `progress`, what one **level** adds to it:

```yaml
progress: { end: +1, tempo: +4 }
```

| Key     | Unit      | Meaning                            |
| ------- | --------- | ---------------------------------- |
| `end`   | semitones | Moves the highest root of the run. |
| `tempo` | bpm       | Changes the tempo.                 |

Both are signed whole numbers, and at least one is needed. A negative number goes down: `tempo: -2` slows the item a little each level. There is no `start`, and no `end` or `voice` on the item either: the base range is the singer's saved range, and a plan that climbs does so at the top, `end` semitones higher per level than that range.

The plan does not say when a level goes up. That is the job of the scheduler on the site, which reads `rules`.

## Rules

`rules` says how a session rated by the singer moves the plan.

```yaml
rules:
  advance: [easy, comfortable]
  hold: too-hard
```

- `advance` is required: the ratings that move the plan on.
- `hold` is optional: the ratings that keep the next session at the same level.

Each takes one rating or a list. The ratings are `easy`, `comfortable`, `a-bit-hard` and `too-hard`, the same as `RATINGS` in `site/assets/js/checkin.ts`. A rating may not be in both lists. What a rating in neither list does is the scheduler's rule, not the format's.

## What the build makes of it

`vex build-data` writes every plan into `plans` of `site/data/exercises.json`, in file name order:

```ts
interface SitePlan {
  id: string;                      // file name without .yaml
  title: string;
  description?: string;
  translations: Translations;      // translations.title.it, translations.description.it
  weeks?: number;                  // absent: ongoing
  sessionsPerWeek: number;
  session: SitePlanItem[];
  rules: { advance: Rating[]; hold: Rating[] };   // always lists
}

type SitePlanItem =
  | { kind: "exercise"; id: string; settings?: Record<string, string>; progress?: { end?: number; tempo?: number }; seconds: number }
  | { kind: "pause"; seconds: number };
```

`seconds` is worked out as for a collection item: the length of the exercise at the item's own settings, count-in included, at level 0. `settings` holds the values as written (`step: +2` stays `+2`). `progress` is numbers, and is not in `settings`.

## Releases

`vex midi` puts `plans/` in `exercises.zip` with `exercises/` and `collections/`.
