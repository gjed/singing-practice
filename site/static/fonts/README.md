# Fonts

The site serves its own fonts, so a page never asks a third-party host for them. Only the Latin subset is kept. It
covers the Italian UI strings, which use no character outside Latin-1 and general punctuation.

- **Unbounded** (variable, weights 500 to 700 used), copyright 2022 The Unbounded Project Authors
  (<https://github.com/googlefonts/unbounded>). Licence: SIL Open Font License 1.1, in `LICENSE-unbounded.txt`.
  File: `unbounded-latin-wght-normal.woff2`.
- **Figtree** (variable, weights 400 to 700 used), copyright 2022 The Figtree Project Authors
  (<https://github.com/erikdkennedy/figtree>). Licence: SIL Open Font License 1.1, in `LICENSE-figtree.txt`.
  File: `figtree-latin-wght-normal.woff2`.
- **Source of these files:** the `@fontsource-variable/unbounded` and `@fontsource-variable/figtree` npm packages,
  version 5.3.0, copied unmodified.

The code in this repository is licensed under AGPL-3.0. These fonts are not covered by it: they stay under the
licences above.
