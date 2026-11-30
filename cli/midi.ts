import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expand, parse, resolveSettings, toMidi, VOICE_NAMES } from "@singing-practice/engine";
import type { Voice } from "@singing-practice/engine";
import { exerciseId, lint } from "./lint.js";
import type { Finding } from "./lint.js";

/** Where `vex midi` writes, relative to the repository root. `dist/` is not committed. */
export const DEFAULT_OUT = "dist/release";

/** The archive of the library, next to the `midi/` folder in the output. */
export const ZIP = "exercises.zip";

/** The folders of the library that go in the archive. `collections/` is left out when there is none. */
const ARCHIVED = ["exercises", "collections"];

/**
 * The file name of an exercise rendered for a voice: `range/major-arpeggio` and `tenor` give
 * `range_major-arpeggio_tenor.mid`. The name is flat because a GitHub release has a flat list of assets and
 * has no folders. Category, slug and voice are kebab-case and never hold `_`, so the name tells them apart.
 */
export const midiName = (id: string, voice: Voice): string => `${id.replace("/", "_")}_${voice}.mid`;

export type MidiResult =
  | { ok: true; findings: Finding[]; midi: string[]; zip: string }
  | { ok: false; findings: Finding[] };

/**
 * Lints the library, then writes one `.mid` file per exercise and voice preset under `<out>/midi/` and the
 * archive of the library at `<out>/exercises.zip`. Each file is the exercise at its own `{defaults}` with the
 * range of the voice (an explicit `start` or `end` in the defaults gives way to it). Nothing is written when
 * there is a lint error. Paths come back relative to `out`.
 */
export function buildMidi(root: string, out: string): MidiResult {
  const findings = lint({ root });
  if (findings.some((f) => f.severity === "error")) return { ok: false, findings };

  const midiDir = path.join(out, "midi");
  rmSync(midiDir, { recursive: true, force: true });
  mkdirSync(midiDir, { recursive: true });

  const exercisesDir = path.join(root, "exercises");
  const midi: string[] = [];
  const categories = existsSync(exercisesDir)
    ? readdirSync(exercisesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];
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
        const file = path.join("midi", midiName(id, voice));
        writeFileSync(path.join(out, file), bytes);
        midi.push(file.split(path.sep).join("/"));
      }
    }
  }

  const zip = path.join(out, ZIP);
  rmSync(zip, { force: true });
  const folders = ARCHIVED.filter((folder) => existsSync(path.join(root, folder)));
  // -X leaves out the file times and owners, -r walks the folders, -q keeps it quiet.
  execFileSync("zip", ["-X", "-r", "-q", path.resolve(zip), ...folders], { cwd: root });
  return { ok: true, findings, midi, zip: ZIP };
}
