# Languages

The site is in Italian and English. Italian is the default language.

## URLs

Hugo builds every page once per language: the library, a player page for each
exercise and My range. `defaultContentLanguageInSubdir` is `false`, so Italian is
at the site root and English under `/en/`:

| Page | Italian | English |
| --- | --- | --- |
| Library | `/` | `/en/` |
| An exercise | `/range/major-arpeggio/` | `/en/range/major-arpeggio/` |
| My range | `/my-range/` | `/en/my-range/` |

The root keeps the paths the site had when it was English only, so the
`baseURL` and the GitHub Pages path do not change. Links on a page stay in
its language. `/it/` is an alias that Hugo makes for the root.

The language switcher is two links in the masthead, one per language, each to
the same page in that language, with the filters and the settings kept in the
address. On a phone it moves into the settings sheet, next to the appearance
controls (the player moves the one element). Each page also carries
`rel="alternate" hreflang` links to its translations.

## Which language a visitor gets

The choice is stored on the device, in `localStorage` under the key
`singing-practice.language` (`it` or `en`). It is not sent anywhere.

A script in the page head runs before the first paint:

1. A page under `/en/` never redirects, so a link to an English page stays
   English.
2. A page at the root (Italian) goes to the same page under `/en/` when the
   language is English. The language is the stored one; when nothing is
   stored, it is the first of `navigator.languages` that the site ships
   (`en`, `en-US`, `en-GB` and so on), and anything else stays Italian. That
   first answer is stored, so the browser language is read once.
3. Following a link of the language switcher stores its language, so a
   later visit to a root page goes to the language chosen.

The redirect keeps the query and the hash. Because only a root page can
redirect, and always to `/en/`, it cannot loop.

## UI strings

Every string is in `site/i18n/en.toml` and `site/i18n/it.toml`, as
`[key]` / `other = "text"`. Pages read them with Hugo's `i18n`. The scripts read
the same file: `layouts/_partials/strings.html` writes the strings of the page
language as a JSON bundle into every page, and `assets/js/i18n.ts` reads it.
No script holds user-facing text. A `{name}` in a string is a placeholder that
the page or the script fills in.

`defaultNoteLabels` is the one string that is a setting: the note labels a page
opens with, `solfege` in Italian and `letters` in English. The chips in the
player override it.

`vex lint` fails when a key is missing in any `site/i18n/*.toml`, when a string
is empty, when a translation drops a placeholder of the English text, or when
`site/data/languages.yaml` and the files name different languages. Each finding
is `file:line:column`, so it shows as an annotation on the file that lacks the
key, at the line where the key goes.

## Content

An exercise's `{title.it: …}` and `{description.it: …}`, a collection's
`title.it` and `description.it`, and a category's `name.it` and
`description.it` are used on Italian pages. When a translation is missing the
page falls back to English, and `vex lint` warns about it without failing.
The facet chips take their labels from `site/data/facets.yaml` in the language
of the page.

## Adding a language

Add a `site/i18n/<lang>.toml` with every key, the language to
`site/data/languages.yaml` and `[languages.<lang>]` to `site/hugo.toml`, a label
for it on every facet value, and translations to the library. `vex lint` lists
what is still missing.
