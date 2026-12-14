NPM ?= npm
HUGO ?= hugo
HUGO_PORT ?= 1313
TOFU ?= tofu

.PHONY: all test typecheck lint contrast midi api-build vocal-assets site site-serve infra-check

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

# Bundle the API's Lambda handler into api/dist/index.mjs, the file infra/lambda.tf zips. Run it before every `tofu plan`
# of infra/ (docs/infra.md): the plan fails when the file is missing, and ships an old handler when it is stale.
api-build: node_modules
	$(NPM) run --silent build --workspace api

# Check the OpenTofu stack in infra/: format, validate without a backend, and the mock-provider tests. It needs no AWS
# credentials and never touches the state. Needs OpenTofu (the version in .opentofu-version). Not part of `all`:
# the release workflow runs `make all` and must not depend on tofu. The tests zip the built handler, so it builds it first.
infra-check: api-build
	@command -v $(TOFU) >/dev/null 2>&1 || { echo "ERROR: $(TOFU) not found. Install OpenTofu $$(cat .opentofu-version) or later: https://opentofu.org/docs/intro/install/" >&2; exit 1; }
	$(TOFU) fmt -check -recursive infra
	$(TOFU) -chdir=infra init -backend=false -input=false
	$(TOFU) -chdir=infra validate
	$(TOFU) -chdir=infra test

# Put the vocal-removal model and the ONNX runtime's WebAssembly where the site serves them from, site/static/models/ and
# site/static/vendor/ (docs/shell.md#studio): the model from Hugging Face at the pinned revision, the runtime from the
# installed onnxruntime-web, which package.json pins. Both are checked against the SHA-256 of site/vocal-assets.sha256, and
# a file that does not match is deleted and fails the target. They are never committed (.gitignore). The release runs
# this before `make site`; a local `make site` serves the Studio without them, and the karaoke copy then fails to download.
VOCAL_MODEL_REV ?= fddec39677560e41e3194f24a9e4c4cd32ef0e83
VOCAL_MODEL_URL ?= https://huggingface.co/Blane187/all_public_uvr_models/resolve/$(VOCAL_MODEL_REV)/UVR-MDX-NET-Inst_HQ_3.onnx
VOCAL_SUMS ?= site/vocal-assets.sha256
VOCAL_MODEL_DIR = site/static/models/vocal-removal
VOCAL_RUNTIME_DIR = site/static/vendor/onnxruntime-web
vocal-assets: node_modules
	mkdir -p $(VOCAL_MODEL_DIR) $(VOCAL_RUNTIME_DIR)
	test -f $(VOCAL_MODEL_DIR)/UVR-MDX-NET-Inst_HQ_3.onnx || curl -fsSL --retry 3 -o $(VOCAL_MODEL_DIR)/UVR-MDX-NET-Inst_HQ_3.onnx "$(VOCAL_MODEL_URL)"
	cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm $(VOCAL_RUNTIME_DIR)/
	sha256sum --check --strict $(VOCAL_SUMS) || { rm -f $(VOCAL_MODEL_DIR)/*.onnx $(VOCAL_RUNTIME_DIR)/*; exit 1; }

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
