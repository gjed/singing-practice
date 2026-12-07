// Bundles the Lambda handler into one file, api/dist/index.mjs, which infra/lambda.tf zips. `make api-build` runs it.
//
// The file holds everything it needs, the AWS SDK included (AWS recommends shipping the SDK modules a function uses
// rather than relying on the runtime's copy), so the zip is one file. The Strudel runtime that engine/src/index.ts
// also exports is left out by the import, not by tree-shaking: src/validate.ts imports `@singing-practice/engine/parse`,
// a subpath that reaches only the parser, so nothing of Strudel is ever in the module graph. api/test/bundle.test.ts
// checks the bundle's inputs.
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Builds the handler to `outfile` and returns esbuild's result, with its metafile (every input that went in). */
export function buildApi({ outfile = here("dist/index.mjs") }: { outfile?: string } = {}) {
  return build({
    entryPoints: [here("src/index.ts")],
    outfile,
    bundle: true,
    platform: "node",
    // The Node.js version of .nvmrc, which is also the Lambda runtime of infra/lambda.tf (nodejs26.x).
    target: "node26",
    format: "esm",
    minify: true,
    legalComments: "none",
    metafile: true,
    logLevel: "warning",
    // Some of the SDK's dependencies call require(), which an ES module does not have.
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await buildApi();
  const [output] = Object.values(result.metafile.outputs);
  console.log(`api/dist/index.mjs: ${output?.bytes} bytes`);
}
