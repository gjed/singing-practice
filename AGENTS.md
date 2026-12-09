# AGENTS.md

Instructions for AI coding agents working in this repo.

## What this repo is

A vocal exercise library and practice site. Each `.vex` file is one exercise,
written in scale degrees so it runs in any key. A TypeScript engine turns
`.vex` text into events (`parse`, then `expand`), and the site plays them.
The full design is in `plan/vocal-exercises-site-plan.md`.

The repo is built up in milestones. Today `main` holds the plan, the design
artboards, the brand assets and a few sample exercises and collections; the
rest of the layout below is the target and lands issue by issue. Check what
exists on `main` before assuming a path or a command is there.

## Target layout

From the plan ("Repository layout and data model"). Directories other than
`exercises/`, `collections/`, `plans/`, `design/`, `brand/`, `plan/` and `infra/` do not exist yet.

```text
exercises/
  <category>/
    category.yaml            name, description (its colours are in site/data/themes.yaml)
    NN-exercise-slug.vex     two-digit prefix sets order, kebab-case slug
engine/                      TypeScript package, no DOM dependencies
  src/parse.ts               .vex -> Exercise AST, with line/column errors
  src/expand.ts              AST + settings -> event list
  src/strudel.ts             event list -> Strudel pattern
  src/contour.ts             AST -> notes and glides of a tile picture
  test/                      fixtures: .vex in, events JSON out
collections/                 library collections, one YAML file each
plans/                       library plans, one YAML file each (docs/plan-format.md)
api/                         Lambda handlers (TypeScript, reuse engine/)
infra/                       OpenTofu stack, a cost budget today; Cognito, API Gateway, Lambda, DynamoDB, SES to
                             come (docs/infra.md). The OpenTofu version is in .opentofu-version
cli/vex.ts                   lint, build-data, new
site/                        Hugo site: layouts, i18n, data, assets
skills/
  vex-exercise-authoring/SKILL.md
  atomic-conventional-commits/SKILL.md
.github/workflows/           pr-check.yml, release.yml
.github/ISSUE_TEMPLATE/      01-exercise-fix.yml, 02-new-exercise.yml
Makefile  package.json  .opentofu-version  .releaserc.json  .renovaterc.json  AGENTS.md  CONTRIBUTING.md
```

The file path minus extension is the exercise id (`range/major-arpeggio`),
used in URLs. The prefix only orders exercises inside a category.

## License

The code is licensed under AGPL-3.0 (`LICENSE`). The gjed branding under
`brand/` is proprietary and not covered by the AGPL. The piano samples under
`site/static/samples/` are CC BY 3.0 (credit in
`site/static/samples/piano/ATTRIBUTION.md`) and not covered by the AGPL. The fonts
under `site/static/fonts/` are Figtree (SIL OFL 1.1),
with its licence file beside it, and not covered by the AGPL.

## Security

Raw Strudel is JavaScript and gets evaluated. It is **never** accepted from
share links or imported files: those carry only `.vex`, which the parser turns
into data. Do not add a code path that evaluates user-supplied Strudel. If raw
Strudel blocks are ever allowed, it is only in library files reviewed by PR.

## OpenTofu

The stack in `infra/` is checked with `make infra-check`, which needs no AWS credentials. Never run `tofu apply`.
Never run `tofu init` or `tofu plan` against the real backend. Stop after `make infra-check` passes: CI plans the pull
request and applies a push to `main` with scoped roles, and the maintainer plans and applies from the workstation with
MFA only to recover (`docs/infra.md`).

## Commit and PR conventions

- **Atomic commits**: one logical change per commit. Independent changes (new
  exercise, engine fix, docs tweak) are separate commits. Stage files
  explicitly by path, never `git add -A` or `git add .`.
- **Conventional Commits**: `<type>(<scope>): <subject>`. The scope is optional
  for repo-wide changes. Scopes are the ones used in issue titles:
  `engine`, `cli`, `site`, `exercises`, `ci`, `infra`, `api`, `docs`.
- A PR closes zero or more issues. Put `Closes #N` in the PR body for each
  issue it closes, when there are any. Assign the PR to `gjed`.
- Open PRs against `main`.

Releases will be cut by **semantic-release** on push to `main`: `feat` is a
minor release, `fix`, `perf` and reverts a patch, `BREAKING CHANGE` a major,
everything else no release. These are the semantic-release defaults; once
`.releaserc.json` lands it is authoritative. Commit types will drive published
versions, so pick them accurately.

Examples:

- `feat(exercises): add siren`
- `fix(engine): drop roots that pass the top of the range`
- `docs: explain the .vex pattern syntax`

## Adding or fixing an exercise

See `CONTRIBUTING.md`. The `.vex` syntax is specified in `docs/vex-format.md`.
