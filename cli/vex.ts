import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildData, writeData } from "./build-data.js";
import { format, formatGithub, lint } from "./lint.js";

const USAGE = `usage: vex lint [--root dir] [--format text|github] [path...]
       vex build-data [--root dir]

Lints exercises/**/*.vex and collections/*.yaml, or only the files given.
--root sets the repository root (default: this repository).
--format github prints GitHub Actions ::error and ::warning annotations instead.
Files outside exercises/ and collections/ are skipped.
Prints one finding per line as file:line:column: error|warning: message.
Exits 1 when there is any error, 0 otherwise (warnings do not fail).

build-data lints the whole library, then writes site/data/exercises.json for the Hugo site.
It prints the findings like lint and writes nothing when there is any error.
`;

export interface Io {
  root: string;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

/** Runs the CLI and returns its exit code. */
export function run(argv: string[], io: Io): number {
  const [command, ...rest] = argv;
  let root = io.root;
  const at = rest.indexOf("--root");
  if (at >= 0) {
    const dir = rest.splice(at, 2)[1];
    if (dir === undefined) rest.push("--root");
    else root = path.resolve(io.cwd, dir);
  }
  if (command === "build-data") return buildDataCommand(root, rest, io);
  let print = format;
  const fmt = rest.indexOf("--format");
  if (fmt >= 0) {
    const name = rest.splice(fmt, 2)[1];
    if (name === "github") print = formatGithub;
    else if (name !== "text") rest.push("--format");
  }
  const paths = rest;
  if (command !== "lint" || paths.some((p) => p.startsWith("-"))) {
    io.stderr(USAGE);
    return 2;
  }
  const findings = lint({ root, cwd: io.cwd, paths });
  for (const finding of findings) io.stdout(`${print(finding)}\n`);
  const errors = findings.filter((f) => f.severity === "error").length;
  io.stderr(`${errors} error${errors === 1 ? "" : "s"}, ${findings.length - errors} warning${findings.length - errors === 1 ? "" : "s"}\n`);
  return errors > 0 ? 1 : 0;
}

function buildDataCommand(root: string, args: string[], io: Io): number {
  if (args.length > 0) {
    io.stderr(USAGE);
    return 2;
  }
  const result = buildData(root);
  for (const finding of result.findings) io.stdout(`${format(finding)}\n`);
  if (!result.ok) {
    io.stderr("not written: fix the errors above\n");
    return 1;
  }
  const file = writeData(root, result.data);
  io.stderr(`wrote ${file}: ${result.data.exercises.length} exercises in ${result.data.categories.length} categories\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2), {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    cwd: process.cwd(),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
