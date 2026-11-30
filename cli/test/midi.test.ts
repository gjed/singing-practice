import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { VOICE_NAMES } from "@singing-practice/engine";
import { hasZip, midiName } from "../midi.js";
import { run } from "../vex.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, "fixtures/build-data");

function vex(argv: string[], root: string) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, { root, cwd: root, stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, lines: stdout.split("\n").filter(Boolean), stderr };
}

/** A fresh copy of the fixture library that a test may write to and break. */
function scratch(name: string): string {
  const root = path.join(here, ".tmp-scratch", name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(path.dirname(root), { recursive: true });
  cpSync(fixture, root, { recursive: true });
  return root;
}

describe("midiName", () => {
  it("flattens the id with an underscore, which no id or voice holds", () => {
    expect(midiName("range/major-arpeggio", "tenor")).toBe("range_major-arpeggio_tenor.mid");
  });
});

// Only the archive needs the zip command, and the command refuses to start without it.
const withZip = it.skipIf(!hasZip());

describe("vex midi", () => {
  withZip("writes one file per exercise and voice, and the archive", () => {
    const root = scratch("midi-ok");
    const result = vex(["midi"], root);
    expect(result.code).toBe(0);
    const out = path.join(root, "dist/release");
    const files = readdirSync(path.join(out, "midi")).sort();
    const ids = ["misc/lonely", "range/first", "range/second", "warm-up/siren"];
    expect(files).toEqual(ids.flatMap((id) => VOICE_NAMES.map((voice) => midiName(id, voice))).sort());
    expect(result.stderr).toBe(`wrote ${ids.length * VOICE_NAMES.length} MIDI files and exercises.zip to ${out}\n`);
    for (const file of files) {
      expect(readFileSync(path.join(out, "midi", file)).subarray(0, 4).toString("latin1")).toBe("MThd");
    }
    // a zip file starts with PK
    expect(readFileSync(path.join(out, "exercises.zip")).subarray(0, 2).toString("latin1")).toBe("PK");
  });

  withZip("writes to the folder --out names", () => {
    const root = scratch("midi-out");
    expect(vex(["midi", "--out", "elsewhere"], root).code).toBe(0);
    expect(existsSync(path.join(root, "elsewhere/exercises.zip"))).toBe(true);
    expect(existsSync(path.join(root, "dist"))).toBe(false);
  });

  withZip("keeps what else is in the --out folder", () => {
    const root = scratch("midi-keep");
    mkdirSync(path.join(root, "out/midi"), { recursive: true });
    writeFileSync(path.join(root, "out/midi/mine.txt"), "mine");
    expect(vex(["midi", "--out", "out"], root).code).toBe(0);
    expect(readFileSync(path.join(root, "out/midi/mine.txt"), "utf8")).toBe("mine");
  });

  it("refuses to write when the library has a lint error", () => {
    const root = scratch("midi-lint-error");
    writeFileSync(path.join(root, "exercises/range/03-broken.vex"), "{title: Broken}\n{focus: range}\n[I] 11\n");
    const result = vex(["midi"], root);
    expect(result.code).toBe(1);
    expect(existsSync(path.join(root, "dist"))).toBe(false);
  });

  it("rejects extra arguments", () => {
    expect(vex(["midi", "range"], fixture).code).toBe(2);
  });
});
