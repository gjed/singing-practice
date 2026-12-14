# The plan format

A plan is a session a singer follows for some weeks, a little harder each level. The library has plans in `plans/`, one YAML file each, and `vex lint` checks them like exercises and collections. The site has no editor for the files and no user-made plans yet. A plan is a template: the site plans it as an instance of its own, so a plan can be followed more than once at the same time ([player.md](player.md#planned-instances)), and the singer can change the content of an instance they planned ([below](#changing-a-planned-plan)).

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

## Changing a planned plan

A singer who planned a plan can change its content on the Plan page: the length in weeks or ongoing, the sessions a week, the items of the session (drop, add, swap and reorder exercises and pauses, and change their settings), the `progress` of each exercise and the `rules`. The instance then keeps its own copy of the content in its record (`content`, [player.md](player.md#planned-instances)), so a later change to the library's plan does not alter it, while an instance the singer never changed follows the plan in the library. The copy has the shape of the content of a plan, which is what a plan of the singer's own would use:

```ts
interface PlanContent {
  weeks?: number;                  // absent: ongoing
  sessionsPerWeek: number;
  session: ContentItem[];          // SitePlanItem without `seconds`
  rules: { advance: Rating[]; hold: Rating[] };   // always lists
}
```

It has no title and no translations: the instance is still named for the plan it was made from. It has no `seconds` either, because the build works them out and a changed tempo or session changes them: the site works them out from the exercise at the item's settings, as the build does, with the exercise's own range.

The content is checked by the rules of this page when it is saved, restored from a backup and synced in: the keys, `weeks` and `sessionsPerWeek`, a pause of whole seconds, every setting of an item against the exercise (`settingProblem` of the engine, which `vex lint` uses too), no `start`, `end` or `voice`, a `progress` of whole numbers, an `advance` that is not empty and no rating in both lists. The check is `problemsOf` in `site/assets/js/plan-content.ts`, written for a value where the lint reads YAML to say where a mistake is, and `site/test/plan-content-lint.test.ts` holds the two together: the library's plans are valid content, and for each plan file of the lint's fixtures the two agree on whether it is valid. A copy has limits the files do not have, which the same test holds the library's plans to:

| What                   | Limit                                        |
| ---------------------- | -------------------------------------------- |
| `weeks`                | 1 to 520                                     |
| Items in the `session` | 1 to 30, pauses included                     |
| A pause                | 1 to 3600 seconds                            |
| Settings of one item   | At most 16, a value of at most 32 characters |
| `progress.end`         | -24 to 24 semitones                          |
| `progress.tempo`       | -60 to 60 bpm                                |

The store and the sync, which never have the library, check the copy without it: an exercise that the library has not (a newer one, or one since removed) is not a reason to refuse content from another device, and the exercise's own parameters are checked for a name and a value only. The Plan page checks with the library when the singer saves, so an unknown exercise and a setting the exercise does not take are refused there with a message. An exercise of a copy that the library no longer has is left out when the plan is read, and the page says which.

### Changing a session of a planned plan

From a session on the calendar the singer can also step the level of that session and every later one (`steps`) and edit the session (`edits`), for that session only or for it and the ones after. An edit holds the items of a session, `ContentItem[]` as above, and replaces the plan's `session` for the sessions it is for; the weeks, the sessions a week and the rules stay the plan's. They are in the instance's record by the session's number ([player.md](player.md#planned-instances)), are checked by the same rules as the content's `session` (`sessionProblemsOf` in `site/assets/js/plan-content.ts`) and have limits of their own: at most 30 edited sessions and 20 KiB of JSON for all of them, at most 100 steps of at most 99 either way. Changing the whole plan keeps them, and Put back to the library's plan removes them.

## Releases

`vex midi` puts `plans/` in `exercises.zip` with `exercises/` and `collections/`.
