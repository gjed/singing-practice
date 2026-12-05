import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expand, parse, resolveSettings, toMidi, VOICE_NAMES } from "@singing-practice/engine";
import type { Voice } from "@singing-practice/engine";
import { exerciseId, lint } from "./lint.js";
import type { Finding } from "./lint.js";

/** Where `vex midi` writes, relative to the repository root. `dist/` is not committed. */
export const DEFAULT_OUT = "dist/release";

/** The archive of the library, in the output. */
export const ZIP = "exercises.zip";

/** The archive of every MIDI file, next to `exercises.zip` in the output. */
export const MIDI_ZIP = "midi.zip";

/** The folders of the library that go in the archive. `collections/` and `plans/` are left out when there is none. */
const ARCHIVED = ["exercises", "collections", "plans"];

/**
 * The file name of an exercise rendered for a voice: `range/major-arpeggio` and `tenor` give
 * `range_major-arpeggio_tenor.mid`. The files sit flat in `midi.zip`, so a singer who unpacks it gets one folder
 * of files that sort by category, then exercise, then voice. Category, slug and voice are kebab-case and never
 * hold `_`, so the name tells them apart.
 */
export const midiName = (id: string, voice: Voice): string => `${id.replace("/", "_")}_${voice}.mid`;

/** Whether the `zip` command is on the PATH. */
export const hasZip = (): boolean => spawnSync("zip", ["-v"], { stdio: "ignore" }).error === undefined;

export type MidiResult =
  | { ok: true; findings: Finding[]; midi: string[]; zips: string[] }
  | { ok: false; findings: Finding[] };

/**
 * Lints the library, then writes `<out>/midi.zip`, which holds one `.mid` file per exercise and voice preset, and
 * `<out>/exercises.zip`, the archive of the library. Each file is the exercise at its own `{defaults}` with the
 * range of the voice (an explicit `start` or `end` in the defaults gives way to it). Nothing is written when
 * there is a lint error, and it throws before writing anything when `zip` is missing. Files already in `out` are
 * kept: the two archives are replaced and nothing else is touched, so `--out` can point at a folder that holds
 * other things. The `.mid` files are rendered in a temporary folder that is removed after zipping. `midi` lists
 * the names inside `midi.zip` and `zips` the archives written, both relative to `out`.
 */
export function buildMidi(root: string, out: string): MidiResult {
  const findings = lint({ root });
  if (findings.some((f) => f.severity === "error")) return { ok: false, findings };

  if (!hasZip()) throw new Error(`the zip command is not installed: vex midi needs it to write ${MIDI_ZIP} and ${ZIP}`);

  mkdirSync(out, { recursive: true });
  const exercisesDir = path.join(root, "exercises");
  const midi: string[] = [];
  const categories = existsSync(exercisesDir)
    ? readdirSync(exercisesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
  const staging = mkdtempSync(path.join(tmpdir(), "vex-midi-"));
  try {
    for (const category of categories) {
      const files = readdirSync(path.join(exercisesDir, category))
        .filter((name) => name.endsWith(".vex"))
        .sort();
      for (const name of files) {
        const id = exerciseId(`${category}/${name}`);
        const result = parse(readFileSync(path.join(exercisesDir, category, name), "utf8"));
        // lint passed, so both hold; the checks narrow the types
        if (id === undefined || !result.ok) continue;
        const { exercise } = result;
        for (const voice of VOICE_NAMES) {
          const settings = resolveSettings(exercise, { panel: { voice } });
          const bytes = toMidi(expand(exercise, settings), {
            tempo: settings.tempo,
            title: `${exercise.title} (${voice})`,
            ...(exercise.meter === undefined ? {} : { meter: exercise.meter }),
          });
          const file = midiName(id, voice);
          writeFileSync(path.join(staging, file), bytes);
          midi.push(file);
        }
      }
    }
    // -X leaves out the file times and owners, -q keeps it quiet. The names are sorted, so the archive is stable.
    const midiZip = path.resolve(out, MIDI_ZIP);
    rmSync(midiZip, { force: true });
    execFileSync("zip", ["-X", "-q", midiZip, ...midi], { cwd: staging });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }

  const zip = path.resolve(out, ZIP);
  rmSync(zip, { force: true });
  const folders = ARCHIVED.filter((folder) => existsSync(path.join(root, folder)));
  // -r walks the folders.
  execFileSync("zip", ["-X", "-r", "-q", zip, ...folders], { cwd: root });
  return { ok: true, findings, midi, zips: [MIDI_ZIP, ZIP] };
}
