import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse, print } from "../src/index.js";
import type { Exercise } from "../src/index.js";
import { exerciseOf } from "./parse-helpers.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "../..");

function vexFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return vexFiles(path);
    return entry.name.endsWith(".vex") ? [path] : [];
  });
}

/** The AST without source positions: every `span` and every `…Span` key. */
function withoutPositions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPositions);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "span" && !key.endsWith("Span"))
      .map(([key, inner]) => [key, withoutPositions(inner)]),
  );
}

const reparsed = (exercise: Exercise): unknown => {
  const result = parse(print(exercise));
  if (!result.ok) throw new Error(`printed text does not parse: ${JSON.stringify(result.errors)}\n${print(exercise)}`);
  return withoutPositions(result.exercise);
};

describe("print: parse(print(parse(x))) is parse(x)", () => {
  const files = [join(root, "exercises"), join(here, "expand-fixtures"), join(here, "fixtures")].flatMap(vexFiles).sort();

  it("has files to check", () => expect(files.length).toBeGreaterThan(20));

  it.each(files.map((file) => [relative(root, file), file] as const))("%s", (_name, file) => {
    const result = parse(readFileSync(file, "utf8"));
    // Some fixtures are there to show an error; those have no AST to print.
    if (!result.ok) return;
    expect(reparsed(result.exercise)).toEqual(withoutPositions(result.exercise));
    // Printing is a fixed point: the reprinted text prints as itself.
    const once = print(result.exercise);
    expect(print(exerciseOf(once))).toBe(once);
  });
});

describe("print: canonical text", () => {
  const source = [
    "{title:   Siren }",
    "{ title.it : Sirena }",
    "{description: Open the \\} vowel, then \\\\ slide}",
    "{focus: range,warm-up}",
    "{level:beginner}",
    "{defaults:   start=C3   end=G4 tempo=100}",
    "{param: speed = 1..3}",
    "{param: scale = major|minor}",
    "{meter: 4}",
    "{cue: [I:2]}",
    "[I] 1 3 5 3|1:2 r:2",
    "{if speed=3} 1 2 3 4 | 5:2 r:2 {else} 1 3 5 3 | 1:2 r:2 {end}",
  ].join("\n");

  it("normalises blanks and writes one directive per line, then the pattern", () => {
    expect(print(exerciseOf(source))).toBe(
      [
        "{title: Siren}",
        "{title.it: Sirena}",
        "{description: Open the \\} vowel, then \\\\ slide}",
        "{focus: range, warm-up}",
        "{level: beginner}",
        "{defaults: start=C3 end=G4 tempo=100}",
        "{param: speed = 1..3}",
        "{param: scale = major | minor}",
        "{meter: 4}",
        "{cue: [I:2]}",
        "",
        "[I] 1 3 5 3 | 1:2 r:2",
        "{if speed=3} 1 2 3 4 | 5:2 r:2 {else} 1 3 5 3 | 1:2 r:2 {end}",
        "",
      ].join("\n"),
    );
  });

  it("keeps the order of the directives", () => {
    const text = print(exerciseOf("{vowel: ah}\n{title: T}\n1 2\n{meter: 2}\n3 4\n"));
    expect(text).toBe("{vowel: ah}\n{title: T}\n{meter: 2}\n\n1 2\n3 4\n");
  });

  it("writes the pitch, glide, syllable and duration of a note in the format's order", () => {
    const text = print(exerciseOf("{title: T}\n1~b3'/ng:2 #4,,/ma:1/4 5:2/2 [V7:1] [-] r:3/2 10\n"));
    expect(text).toBe("{title: T}\n\n1~b3'/ng:2 #4,,/ma:1/4 5:2/2 [V7:1] [-] r:3/2 10\n");
  });

  it("keeps the lines of the pattern, because a line end closes a bar under {meter}", () => {
    const text = "{title: T}\n{meter: 2}\n\n1 2\n3 4\n";
    expect(print(exerciseOf(text))).toBe(text);
  });
});
