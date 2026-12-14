# Contributing

How to add or fix a vocal exercise, and how PRs are handled in this repo.

The engine, CLI and site are still being built. Run `make all` before you open
a PR: it type-checks, lints every exercise, collection and plan, checks the theme
contrast and runs the tests.
Other commands are documented by the changes that introduce them.

## Checking your changes

`make lint` checks every exercise, collection and plan. It needs Node 24 or later and
installs the npm dependencies the first time.

```sh
make lint FILES="exercises/range/01-major-arpeggio.vex collections/daily-warm-up.yaml"
make lint
```

The first form checks only the files you name. Each problem is one line,
`file:line:column: error: message` or `file:line:column: warning: message`. The
command fails when there is any error. Warnings, such as a missing Italian
title, do not fail it, but fix them where you can. The facet values it accepts
are listed in `site/data/facets.yaml` and the languages in
`site/data/languages.yaml`. A `{param}` you add needs a label for its name, and
for each of its values, in `site/data/params.yaml`; lint warns until it has
one. `make lint` also checks the site's UI strings: it
fails when a key of `site/i18n/en.toml` is missing in `site/i18n/it.toml` or the
other way round (see `docs/languages.md`).

## Checking palette contrast

`make contrast` checks `site/data/themes.yaml`: the neutrals, the category
colours and every accent palette, light and dark, at the WCAG ratios. Text needs
4.5:1: `ink` and `ink2` on the ground and the surfaces, `accent-ink` (always
dark ink, never white) on the accent fill, and `accent-strong` on the ground,
the surfaces and the tint, because it also colours links. `ink` and `ink2` also
need 4.5:1 on `line`, the track of a segmented control, and `ink2` on the accent
tint, where a chip puts its count. `ink2` is the border of a text field and of the
selected segment, so its 4.5:1 as text on the ground, the surfaces and the track
covers the 3:1 a boundary needs. A category's `stroke`
needs 3:1 on its `tint`. The pairs are one table in `cli/contrast.ts`, so a new
palette needs no code change. A finding is `file:line:column: message` at the
token to change. A category folder under `exercises/` also needs its colours
under `categories:` in `themes.yaml`, and the check fails without them.

## Checking the infrastructure

`make infra-check` checks the OpenTofu stack in `infra/`: format, validation without a backend, and the tests with a
mock provider. It needs [OpenTofu](https://opentofu.org/docs/intro/install/) (the version in `.opentofu-version`
or later) but no AWS credentials, and it is not part of `make all`. Run it before a PR that changes `infra/` or `api/`; the
PR check runs it too, and comments the plan of the pull request. A push to `main` applies it from CI; the maintainer's
workstation is for recovery: see [docs/infra.md](docs/infra.md).

`make api-build` bundles the API's Lambda handler (`api/`, described in [docs/api.md](docs/api.md)) into `api/dist/index.mjs`.
`make infra-check` runs it first, and so does the maintainer before a plan. `make all` type-checks and tests `api/` with the
rest and does not need OpenTofu.

`npm run --silent vex -- admin hide|restore <entry id>` hides or restores a gallery entry. It is the maintainer's tool, for
the real table with their own AWS credentials (it needs none for the tests, which use an in-memory table): see
[docs/infra.md](docs/infra.md).

## Building and previewing the site

`make site` builds the Hugo site into `site/public`. `make site-serve` serves it at
<http://localhost:1313/singing-practice/>, or on another port with `HUGO_PORT=8080`.
Both need [Hugo](https://gohugo.io/installation/) 0.161 or later and run
`vex build-data` first. It lints the library and writes `site/data/exercises.json`,
the exercise data the pages and the player read. That file is generated and not
committed. It is rebuilt on every run, so restart `make site-serve` to see an edit
to an exercise.

The footer shows the release version when the `HUGO_RELEASE_VERSION` environment
variable is set, for example `HUGO_RELEASE_VERSION=v1.2.0 make site`. It is unset
locally, so a local build shows no version. The release workflow sets it.

A production build (`make site`) registers a service worker that saves the site for offline use; `make site-serve`
does not, and clears one an earlier build left behind. It is described in
[docs/shell.md](docs/shell.md#offline), with how to clear it in the browser.

Sync across devices needs the three build-time values of [docs/sync.md](docs/sync.md#turning-it-on) and is off without them;
the page also says how to try it against the real stack.

The community gallery needs the same three values and is off without them; [docs/gallery.md](docs/gallery.md) says what a
visitor sees, what publishing makes public, how reporting works, and how to try it against the real stack with two accounts.

Deleting an account and the privacy page are described in [docs/privacy.md](docs/privacy.md), with the facts the page states and
the files they come from: change one, revise the page.

## Where exercises live

Each exercise is one `.vex` file in a category folder:

```text
exercises/
  <category>/
    NN-exercise-slug.vex
```

- `<category>` is a kebab-case folder, such as `warm-up`, `range` or `agility`.
- The two-digit prefix (`01-`, `02-`, …) sets the order inside the category.
- The slug is kebab-case.
- The file path minus the extension is the exercise id, for example
  `range/major-arpeggio` for `exercises/range/01-major-arpeggio.vex`. The id is
  used in URLs, so renaming a file changes its link.

The `.vex` syntax (directives, scale-degree patterns, settings and parameters)
is specified in [docs/vex-format.md](docs/vex-format.md). Look at the existing
files under `exercises/` for working examples.

## Adding an exercise

1. Create `exercises/<category>/NN-exercise-slug.vex`.
1. Write the metadata directives (`title`, `focus`, `level`, `technique`, and
   so on) and the pattern, following [docs/vex-format.md](docs/vex-format.md).
1. Run `UPDATE_GOLDEN=1 make test` to write the expected output of the new
   exercise under `engine/test/library/`, and commit those files with it.
1. Commit: `feat(exercises): add <exercise title>`.
1. Open a PR (see below).

## Fixing an exercise

1. Edit the `.vex` file.
1. Run `UPDATE_GOLDEN=1 make test` and review the diff of the expected output
   under `engine/test/library/`.
1. Commit: `fix(exercises): <what was wrong>`.
1. Open a PR.

## Adding a plan

A plan is a session a singer repeats for some weeks, getting a little harder
each level. Plans are library-only: there is no editor for them.

1. Create `plans/<id>.yaml`, with a kebab-case id. The id may match a
   collection's, because plans are a separate namespace.
1. Write `title`, `title.it`, `description`, `description.it`, `weeks` (leave it
   out for an ongoing plan), `sessionsPerWeek`, the `session` items and the
   `rules`, following [docs/plan-format.md](docs/plan-format.md). Items are
   written like a collection's: an exercise id, an `{ id: …, tempo: 88 }` map or
   `pause: 20s`. Add `progress: { end: +1, tempo: +4 }` to an item that should
   climb each level.
1. Run `make lint FILES="plans/<id>.yaml"`. It reports an unknown exercise id,
   a setting the exercise does not take, a bad `progress` and a rating in both
   `advance` and `hold`, each at its line and column.
1. Commit: `feat(exercises): add the <plan title> plan`.
1. Open a PR (see below).

## Sending an exercise without a PR

**Suggest for the official library**, in the **Share** menu of the site's Exercise editor,
opens a prefilled GitHub issue (in a new tab) with the exercise's `.vex` text, for a maintainer to review. It
opens the *Exercise fix* form (`.github/ISSUE_TEMPLATE/01-exercise-fix.yml`)
when the Exercise editor was opened with `?from=<exercise id>`, which the *Open in the Exercise
editor* link on every exercise page does and which loads that exercise's text,
and the *New exercise* form (`02-new-exercise.yml`) otherwise. The Share menu of an exercise's page
and of a tile of Made by me has the same item: the exercise page opens the fix form for that exercise, a tile the new-exercise form.
Nothing is sent until you submit the
issue on GitHub. An exercise whose link would pass 4000 characters, which
GitHub's sign-in redirect cannot carry, is not prefilled: the Exercise editor says so, and you paste the text into a new issue.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/):
  `<type>(<scope>): <subject>`, with a scope from `engine`, `cli`, `site`,
  `exercises`, `ci`, `infra`, `api` or `docs`.
- Keep commits atomic: one logical change each.
- A PR closes zero or more issues. Put `Closes #N` in the PR body for each
  issue it closes, when there are any.
- Open PRs against `main`.
- Every PR runs the PR check. The Engine tests job runs `make typecheck test`
  when the engine, the CLI, the site or the build files change, and the lint job runs the
  full `make lint` when exercises, collections, plans, the facet and language
  vocabularies, the UI strings in `site/i18n/`, the CLI, the engine or the build files change. Findings show
  up as annotations on the changed files. The Site build job runs `make site`
  when the site, the engine, the CLI, the exercises, the collections, the plans or the build
  files change. The Contrast job runs `make contrast` when `themes.yaml`, `main.css`,
  a category's `category.yaml`, the CLI or the build files change. `make all` runs the
  commands of the Engine tests, lint and Contrast jobs locally, so run it first.

Every push to `main` runs the Release workflow. It runs `make all`, renders the
release assets with `make midi`, then semantic-release reads the commits since
the last `v*` tag: `feat` is a minor release, `fix`, `perf` and reverts a patch, `BREAKING CHANGE` a major, everything
else none. Choose the commit type with that in mind. When a release is published,
the workflow builds the site with the new tag in the footer and deploys it to
GitHub Pages in a separate job; a push that publishes nothing deploys nothing.
If the build or the deploy fails after the release was created, run the Release
workflow by hand from `main` (Actions → Release → Run workflow). It skips
semantic-release and rebuilds and redeploys the site from the highest `v*` tag.
`.releaserc.json` is authoritative.

Each release carries two files. `exercises.zip` holds the `exercises/`,
`collections/` and `plans/` folders. `midi.zip` holds one MIDI file per exercise and voice
preset, all in one folder and named `<category>_<exercise>_<voice>.mid`, for
example `range_major-arpeggio_tenor.mid`. Each MIDI file plays the exercise at its
own defaults over the range of the voice. `make midi` writes both to
`dist/release` locally; they are never committed. It needs the `zip` command.

## Security

Raw Strudel code is never accepted from share links or imported files, only
`.vex`. Do not propose changes that evaluate user-supplied Strudel.

## License

The code is licensed under [AGPL-3.0](LICENSE). By contributing code, you
agree that your contribution is licensed under it.

The gjed branding under `brand/` is proprietary and is not covered by the
AGPL, and contributing to this repo does not change that.
