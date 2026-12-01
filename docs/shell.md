# App shell

Every page sits in the shell: a sidebar from 900px up and a tab bar below it.
Both come from `site/layouts/_partials/nav.html` and are in the page before
`<main>`, so the Tab order is the navigation and then the content. The
stylesheet shows one of them.

## Items

The items are in `site/data/nav.yaml`: an `id`, the `titleKey` of the label in
`site/i18n/<lang>.toml`, a `path` under the language root (empty is the home
page) and the `d` of a 24 by 24 stroked icon. A phase that adds a page adds an
entry; the comments in the file hold the icons of Today, Plan, Progress and
Studio. The sidebar also has "Create an exercise", the My range card and the
language, colour mode and settings buttons, and ends with "made by gjed". The
tab bar shows the items, Create, My range and Settings.

A page names its own item in its `nav` front matter, and the item gets
`aria-current="page"`. A page below an item, such as an exercise below the
library, sets `navDeep: true` too and the item gets `aria-current="true"`.

## Opting out

A page with `shell: false` in its front matter has neither the sidebar nor the
tab bar, and the body has no `has-shell` class. The footer stays, because it
carries the piano credit. The session player will use this for its focus mode.

## Settings

The settings page (`site/content/settings.md`) holds what the masthead used to:
language, the accent and the colour mode, plus the note names, the saved range
and, later, back up and restore. All of it stays on the device:

| Setting | `localStorage` key |
| --- | --- |
| Language | `singing-practice.language` |
| Colour mode | `singing-practice.mode` |
| Accent | `singing-practice.palette` |
| Note names | `singing-practice.noteLabels` (`letters`, `solfege` or `degrees`) |
| My range | `singing-practice.range` |

The player and the editor start from the saved note names. The chips in the
player change them for that page only.
