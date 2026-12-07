# Languages

The site is in Italian and English. Italian is the default language.

## URLs

Hugo builds every page once per language: the library, a player page for each
exercise and My range. `defaultContentLanguageInSubdir` is `false`, so Italian is
at the site root and English under `/en/`:

| Page        | Italian                  | English                     |
| ----------- | ------------------------ | --------------------------- |
| Library     | `/`                      | `/en/`                      |
| An exercise | `/range/major-arpeggio/` | `/en/range/major-arpeggio/` |
| My range    | `/my-range/`             | `/en/my-range/`             |

The root keeps the paths the site had when it was English only, so the
`baseURL` and the GitHub Pages path do not change. Links on a page stay in
its language. `/it/` is an alias that Hugo makes for the root.

The language switcher is two links on the settings page, one per language, each
to the same page in that language, with the filters and the settings kept in the
address. The sidebar has a button that does the same in one step: it links to the
other language and shows the current one. Each page also carries
`rel="alternate" hreflang` links to its translations.

## Which language a visitor gets

The choice is stored on the device, in `localStorage` under the key
`singing-practice.language` (`it` or `en`). It is not sent anywhere.

A script in the page head (`site/assets/js/language-init.ts`, rules in
`language.ts`) runs before the first paint:

1. Only the home page of the default language, the bare root `/`, can
   redirect, and only to the same page under `/en/`. Every other page, such as
   an Italian exercise link that was shared or bookmarked, stays as linked, and
   so does every page under `/en/`. So there is no loop.
1. The root does not redirect a visit that follows a link inside the site (the
   brand link, the language switcher, "open in a new tab" on either), which
   it recognises by the referrer. Every page asks the browser to send that
   referrer to the same origin only (`<meta name="referrer" content="same-origin">`), so nothing leaves the site.
1. The language wanted is the stored one when the site ships it; otherwise the
   first of `navigator.languages`, in the visitor's order, that is English or
   Italian (`["de-DE", "en-US"]` gives English, `["de-DE", "it-IT"]`
   Italian), and Italian when none is. The root stores that first answer, so
   the browser language is read once.
1. Following a link of the language switcher stores its language, so a later
   visit to the bare root goes to the language chosen.

The redirect keeps the query and the hash. When the browser blocks storage,
nothing is remembered and the root decides from the browser language each
time; a click on the switcher still works, because the page it leads to
sees the site as its referrer. The one case left is opening a bare root address
from outside the site, such as a pasted link, which follows the stored or the
browser language: that is what a visit to the root means.

The same script sends a link from before the library had a page of its own (the
root with `?tab=` in the query or a filter such as `#focus=warm-up` in the hash)
on to `library/`, in the language the rules above give, in one move (see
[shell.md](shell.md#library)).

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

An exercise's `{title.it: …}` and `{description.it: …}`, a collection's or a plan's
`title.it` and `description.it`, and a category's `name.it` and
`description.it` are used on Italian pages. When a translation is missing the
page falls back to English, and `vex lint` warns about it without failing.
The filter dropdowns take their labels from `site/data/facets.yaml` in the language
of the page, the `{param}` controls in the settings panel ("Scale", "Major")
take theirs from `site/data/params.yaml`, and the accent select takes the palette
names from `name.it` in `site/data/themes.yaml`, falling back to `name`. A
parameter or value with no label shows as written, and `vex lint` warns about
it.

## Adding a language

Add a `site/i18n/<lang>.toml` with every key, the language to
`site/data/languages.yaml` and `[languages.<lang>]` to `site/hugo.toml`, a label
for it on every facet value and every parameter label, and translations to the
library. `vex lint` lists what is still missing.
