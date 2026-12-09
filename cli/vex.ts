import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Table } from "@singing-practice/api/table";
import { adminCommand, openDynamoTable, TABLE_ENV } from "./admin.js";
import { buildData, writeData } from "./build-data.js";
import { buildMidi, DEFAULT_OUT, MIDI_ZIP, ZIP } from "./midi.js";
import { checkContrast, CHROME_MIN, TEXT_MIN } from "./contrast.js";
import { format, formatGithub, lint } from "./lint.js";
import type { Finding } from "./lint.js";

const USAGE = `usage: vex lint [--root dir] [--format text|github] [path...]
       vex build-data [--root dir]
       vex midi [--root dir] [--out dir]
       vex contrast [--root dir] [--format text|github]
       vex admin hide|restore <entry id> [--table name]

Lints exercises/**/*.vex, collections/*.yaml and plans/*.yaml, or only the files given. A run over everything also
checks that every key of site/i18n/*.toml is in every language file.
--root sets the repository root (default: this repository).
--format github prints GitHub Actions ::error and ::warning annotations instead.
Files outside exercises/, collections/ and plans/ are skipped.
Prints one finding per line as file:line:column: error|warning: message.
Exits 1 when there is any error, 0 otherwise (warnings do not fail).

build-data lints the whole library, then writes site/data/exercises.json for the Hugo site.
It prints the findings like lint and writes nothing when there is any error.

midi lints the whole library, then writes ${MIDI_ZIP} into --out (default ${DEFAULT_OUT}, under the root; relative
paths are from the current directory). It holds one <category>_<exercise>_<voice>.mid per exercise and voice
preset, each with the exercise's own defaults at the range of the voice. ${ZIP}, with exercises/, collections/ and plans/,
goes in --out too. It needs the zip command, writes nothing when there is a lint error, and keeps what else is
in --out.

contrast checks site/data/themes.yaml: the neutrals, the category colours and every palette, in both modes. Text pairs
need ${TEXT_MIN}:1 (ink on the surfaces, accent-ink on the accent fill, accent-strong on the surfaces and the tint) and
a category's stroke on its tint needs ${CHROME_MIN}:1. It also fails when a category folder has no colours or the
other way round.
It prints findings like lint, the lowest ratios per palette and mode on stderr, and exits 1 on any finding.

admin hide hides a gallery entry, as three reports do: it is in no public list or read, and its owner cannot bring it
back. admin restore shows a hidden entry again, in its place in the publish order, with its count of reports back to 0
(the accounts that reported it cannot report it again). The entry id is the \`id\` of the entry in the gallery. Both are
safe to repeat and print one line: hidden, already hidden, restored, already visible, or no such entry (exit 1).
They write to the DynamoDB table with your own AWS credentials, the SDK's default chain (AWS_PROFILE, AWS_REGION), not
through the API. The table is --table or the environment variable ${TABLE_ENV}:
  export ${TABLE_ENV}=$(tofu -chdir=infra output -raw table_name)
`;

export interface Io {
  root: string;
  cwd: string;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** For `admin` only; the process's own by default. */
  env?: Record<string, string | undefined>;
  now?: () => number;
  /** Opens the DynamoDB table `admin` changes; the real one with the caller's AWS credentials by default. */
  openTable?: (name: string) => Promise<Table>;
}

/**
 * Runs the CLI and returns its exit code, or a promise of it for `admin`, which waits for AWS. The other commands answer
 * at once and need no `await`.
 */
export function run(argv: string[], io: Io): number | Promise<number> {
  const [command, ...rest] = argv;
  let root = io.root;
  const at = rest.indexOf("--root");
  if (at >= 0) {
    const dir = rest.splice(at, 2)[1];
    if (dir === undefined) rest.push("--root");
    else root = path.resolve(io.cwd, dir);
  }
  if (command === "admin") {
    return adminCommand(rest, { env: io.env ?? process.env, now: io.now ?? Date.now, stdout: io.stdout, stderr: io.stderr, openTable: io.openTable ?? openDynamoTable }, USAGE);
  }
  if (command === "build-data") return buildDataCommand(root, rest, io);
  if (command === "midi") return midiCommand(root, rest, io);
  let print = format;
  const fmt = rest.indexOf("--format");
  if (fmt >= 0) {
    const name = rest.splice(fmt, 2)[1];
    if (name === "github") print = formatGithub;
    else if (name !== "text") rest.push("--format");
  }
  if (command === "contrast") return contrastCommand(root, rest, print, io);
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

function contrastCommand(root: string, args: string[], print: (f: Finding) => string, io: Io): number {
  if (args.length > 0) {
    io.stderr(USAGE);
    return 2;
  }
  const { findings, minimums } = checkContrast(root);
  for (const finding of findings) io.stdout(`${print(finding)}\n`);
  for (const m of minimums) {
    io.stderr(`${m.theme} ${m.mode}: lowest ${m.kind} ${m.ratio.toFixed(2)}:1 (${m.pair})\n`);
  }
  io.stderr(`${findings.length} contrast problem${findings.length === 1 ? "" : "s"}\n`);
  return findings.length > 0 ? 1 : 0;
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
  io.stderr(`wrote ${file}: ${result.data.exercises.length} exercises in ${result.data.categories.length} categories, ${result.data.collections.length} collections, ${result.data.plans.length} plans\n`);
  return 0;
}

function midiCommand(root: string, args: string[], io: Io): number {
  let out = path.join(root, DEFAULT_OUT);
  const at = args.indexOf("--out");
  if (at >= 0) {
    const dir = args.splice(at, 2)[1];
    if (dir === undefined) args.push("--out");
    else out = path.resolve(io.cwd, dir);
  }
  if (args.length > 0) {
    io.stderr(USAGE);
    return 2;
  }
  let result;
  try {
    result = buildMidi(root, out);
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  for (const finding of result.findings) io.stdout(`${format(finding)}\n`);
  if (!result.ok) {
    io.stderr("not written: fix the errors above\n");
    return 1;
  }
  io.stderr(`wrote ${result.zips.join(" and ")} (${result.midi.length} MIDI files) to ${out}\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    cwd: process.cwd(),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  });
}
