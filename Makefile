NPM ?= npm
HUGO ?= hugo
HUGO_PORT ?= 1313

.PHONY: all test typecheck lint contrast midi site site-serve

all: typecheck lint contrast test

# Reinstall from the lockfile whenever it or package.json changes.
node_modules: package.json package-lock.json
	$(NPM) ci
	@touch $@

typecheck: node_modules
	$(NPM) run typecheck

# Lint every exercise, collection and plan, or only the files in FILES:
#   make lint FILES="exercises/range/01-major-arpeggio.vex"
lint: node_modules
	$(NPM) run --silent vex -- lint $(FILES)

# Check the contrast of the neutrals, the category colours and every palette in site/data/themes.yaml, in both modes.
contrast: node_modules
	$(NPM) run --silent vex -- contrast

# Regenerate golden fixtures with: UPDATE_GOLDEN=1 make test
test: node_modules
	$(NPM) test

# Render the release assets into dist/release: midi.zip, with a <category>_<exercise>_<voice>.mid for every exercise
# and voice preset, and exercises.zip. The release workflow attaches them to the GitHub release; they are not committed.
midi: node_modules
	$(NPM) run --silent vex -- midi

# Build the site into site/public. `vex build-data` lints the library and writes site/data/exercises.json
# first; that file is generated and not committed.
site: node_modules
	$(NPM) run --silent vex -- build-data
	$(HUGO) --source site --minify

# Serve the site at http://localhost:$(HUGO_PORT)/. Hugo rebuilds when site/ changes, but not when an exercise
# does: run `make site-serve` again to pick up edits to exercises/.
site-serve: node_modules
	$(NPM) run --silent vex -- build-data
	$(HUGO) server --source site --port $(HUGO_PORT)
