import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatGithub } from "../lint.js";
import { run } from "../vex.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const tree = path.join(here, "fixtures/tree");

function vex(argv: string[], root = tree) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, { root, cwd: root, stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, lines: stdout.split("\n").filter(Boolean), stderr };
}

describe("vex lint", () => {
  it("accepts clean files: no output, exit 0", () => {
    const result = vex(["lint", "exercises/range/01-clean.vex", "collections/clean.yaml"]);
    expect(result.lines).toEqual([]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("0 errors, 0 warnings\n");
  });

  it("reports missing translations as warnings and still exits 0", () => {
    const result = vex(["lint", "exercises/range/02-no-italian.vex"]);
    expect(result.lines).toEqual([
      "exercises/range/02-no-italian.vex:1:1: warning: missing title.it translation, the site falls back to English",
      "exercises/range/02-no-italian.vex:2:1: warning: missing description.it translation, the site falls back to English",
    ]);
    expect(result.code).toBe(0);
  });

  it("rejects facet values the vocabulary does not list", () => {
    const result = vex(["lint", "exercises/range/03-bad-facets.vex"]);
    expect(result.lines).toEqual([
      'exercises/range/03-bad-facets.vex:3:16: error: unknown focus value "falsetto" (known: warm-up, agility, range)',
      'exercises/range/03-bad-facets.vex:4:21: error: unknown technique value "whistle" (known: legato)',
      'exercises/range/03-bad-facets.vex:5:9: error: unknown level value "expert" (known: beginner)',
    ]);
    expect(result.code).toBe(1);
  });

  it("rejects a collection id with no exercise, at its YAML position", () => {
    const result = vex(["lint", "collections/bad-id.yaml"]);
    expect(result.lines).toEqual([
      'collections/bad-id.yaml:5:5: error: unknown exercise id "range/missing": no file under exercises/ has it',
      'collections/bad-id.yaml:6:9: error: unknown exercise id "warm-up/gone": no file under exercises/ has it',
    ]);
    expect(result.code).toBe(1);
  });

  it("accepts a pause only as a whole number of seconds", () => {
    expect(vex(["lint", "collections/bad-pause.yaml"]).lines).toEqual([
      "collections/bad-pause.yaml:5:12: error: a pause is a whole number of seconds, such as 20s",
      "collections/bad-pause.yaml:6:12: error: a pause is a whole number of seconds, such as 20s",
      "collections/bad-pause.yaml:7:12: error: a pause is a whole number of seconds, such as 20s",
      "collections/bad-pause.yaml:8:12: error: a pause is a whole number of seconds, such as 20s",
    ]);
  });

  it("accepts clean plans, with and without weeks, a progress that goes down and each accompaniment on an item", () => {
    const result = vex(["lint", "plans/clean.yaml", "plans/ongoing.yaml"]);
    expect(result.lines).toEqual([]);
    expect(result.code).toBe(0);
  });

  it("warns about a plan with no Italian title or description and still exits 0", () => {
    expect(vex(["lint", "plans/no-italian.yaml"])).toMatchObject({
      lines: [
        "plans/no-italian.yaml:1:1: warning: missing title.it translation, the site falls back to English",
        "plans/no-italian.yaml:2:1: warning: missing description.it translation, the site falls back to English",
      ],
      code: 0,
    });
  });

  it("rejects a plan item with no exercise, at its YAML position", () => {
    const result = vex(["lint", "plans/bad-id.yaml"]);
    expect(result.lines).toEqual([
      'plans/bad-id.yaml:6:5: error: unknown exercise id "range/missing": no file under exercises/ has it',
      'plans/bad-id.yaml:7:9: error: unknown exercise id "warm-up/gone": no file under exercises/ has it',
    ]);
    expect(result.code).toBe(1);
  });

  it("rejects a bad rating, a rating twice and a rating in both advance and hold", () => {
    const result = vex(["lint", "plans/bad-rules.yaml"]);
    expect(result.lines).toEqual([
      'plans/bad-rules.yaml:7:32: error: rating "easy" is listed twice in advance',
      'plans/bad-rules.yaml:8:10: error: rating "comfortable" is in both advance and hold: it cannot move the plan on and hold it',
      'plans/bad-rules.yaml:8:23: error: unknown rating "hard" (known: easy, comfortable, a-bit-hard, too-hard)',
      'plans/bad-rules.yaml:9:3: error: unknown key "maybe" in rules (known: advance, hold)',
    ]);
    expect(result.code).toBe(1);
    expect(vex(["lint", "plans/bad-rules-missing.yaml"]).lines).toEqual([
      "plans/bad-rules-missing.yaml:7:3: error: rules needs advance: the ratings that move the plan on",
    ]);
  });

  it("rejects a bad progress: not a map, empty, an unknown key, a value that is not a whole number, on a pause", () => {
    const result = vex(["lint", "plans/bad-progress.yaml"]);
    expect(result.lines).toEqual([
      "plans/bad-progress.yaml:6:15: error: progress is a map with end (semitones), tempo (bpm) or both, such as { end: +1, tempo: +4 }",
      "plans/bad-progress.yaml:8:15: error: progress needs end (semitones), tempo (bpm) or both",
      'plans/bad-progress.yaml:10:17: error: unknown key "start" in progress (known: end, tempo)',
      "plans/bad-progress.yaml:10:33: error: progress.end is a signed whole number of semitones, such as +1",
      "plans/bad-progress.yaml:10:45: error: progress.tempo is a signed whole number of bpm, such as +4",
      "plans/bad-progress.yaml:14:5: error: a pause has only its seconds: no settings and no progress",
    ]);
    expect(result.code).toBe(1);
  });

  it("checks the settings of a plan item against the exercise", () => {
    expect(vex(["lint", "plans/bad-settings.yaml"]).lines).toEqual([
      'plans/bad-settings.yaml:6:5: error: "fast" is not a value of tempo (an integer, 20 to 300)',
      'plans/bad-settings.yaml:7:5: error: "lydian" is not a value of parameter "scale" (major, minor, dorian)',
      'plans/bad-settings.yaml:8:5: error: unknown setting "volume" (known: start, end, voice, tempo, step, direction, flip, cue, count-in, accompaniment, scale, speed, length, tone)',
      'plans/bad-settings.yaml:10:5: error: "2" is not a value of step (+1 to +12, with the sign)',
      'plans/bad-settings.yaml:11:15: error: "count-in" takes a single value',
      'plans/bad-settings.yaml:12:5: error: "choir" is not a value of accompaniment (one of block, arpeggio, drone)',
    ]);
  });

  it("rejects start, end and voice in a plan item: a plan runs in the singer's saved range", () => {
    expect(vex(["lint", "plans/bad-range.yaml"]).lines).toEqual([
      `plans/bad-range.yaml:5:24: error: a plan item does not set "start": a plan runs in the singer's own saved range`,
      `plans/bad-range.yaml:5:35: error: a plan item does not set "end": a plan runs in the singer's own saved range`,
      `plans/bad-range.yaml:6:24: error: a plan item does not set "voice": a plan runs in the singer's own saved range`,
    ]);
  });

  it("rejects an unknown plan key, weeks and sessionsPerWeek out of range and an empty session", () => {
    expect(vex(["lint", "plans/bad-keys.yaml"]).lines).toEqual([
      'plans/bad-keys.yaml:3:1: error: language "de" is not shipped by the site (en, it)',
      'plans/bad-keys.yaml:4:1: error: unknown key "level" (known: title, description, weeks, sessionsPerWeek, session, rules, title.<lang>, description.<lang>)',
      "plans/bad-keys.yaml:5:8: error: weeks must be a whole number, 1 or more",
      "plans/bad-keys.yaml:6:18: error: sessionsPerWeek must be a whole number from 1 to 7",
      "plans/bad-keys.yaml:7:10: error: session must be a non-empty list",
    ]);
    expect(vex(["lint", "plans/bad-keys-types.yaml"]).lines).toEqual([
      "plans/bad-keys-types.yaml:3:8: error: weeks must be a whole number, 1 or more",
      "plans/bad-keys-types.yaml:4:18: error: sessionsPerWeek must be a whole number from 1 to 7",
      "plans/bad-keys-types.yaml:7:8: error: rules is a map with advance and, optionally, hold",
    ]);
    expect(vex(["lint", "plans/bad-empty.yaml"]).lines).toEqual([
      "plans/bad-empty.yaml:1:1: error: missing sessionsPerWeek",
      "plans/bad-empty.yaml:1:1: error: missing rules: advance names the ratings that move the plan on",
      "plans/bad-empty.yaml:1:1: error: missing session",
    ]);
  });

  it("reports a plan that is not a .yaml file instead of leaving it out", () => {
    expect(vex(["lint", "plans/wrong-extension.yml"]).lines).toEqual([
      "plans/wrong-extension.yml:1:1: error: a plan lives at plans/<id>.yaml, with a kebab-case id",
    ]);
  });

  it("wants a kebab-case file name for a plan", () => {
    expect(vex(["lint", "plans/Bad_Name.yaml"]).lines).toEqual([
      "plans/Bad_Name.yaml:1:1: error: a plan lives at plans/<id>.yaml, with a kebab-case id",
    ]);
  });

  it("keeps the ids that start with my- for the plans a singer writes", () => {
    expect(vex(["lint", "plans/my-reserved.yaml"]).lines).toEqual([
      'plans/my-reserved.yaml:1:1: error: a plan id does not start with "my-": the site gives the plans a singer writes ids that do',
    ]);
  });

  it("passes parse errors through with their line and column", () => {
    const result = vex(["lint", "exercises/range/05-parse-error.vex"]);
    expect(result.lines).toEqual(["exercises/range/05-parse-error.vex:4:7: error: a degree is 1 to 10 without leading zeros"]);
    expect(result.code).toBe(1);
  });

  it("rejects a language the site does not ship", () => {
    expect(vex(["lint", "exercises/range/04-bad-language.vex"]).lines).toEqual([
      'exercises/range/04-bad-language.vex:3:7: error: language "fr" is not shipped by the site (en, it)',
    ]);
    expect(vex(["lint", "collections/bad-facet-and-language.yaml"]).lines).toEqual([
      "collections/bad-facet-and-language.yaml:1:1: warning: missing title.it translation, the site falls back to English",
      'collections/bad-facet-and-language.yaml:2:1: error: language "de" is not shipped by the site (en, it)',
      'collections/bad-facet-and-language.yaml:3:8: error: unknown level value "expert" (known: beginner)',
      "collections/bad-facet-and-language.yaml:6:5: error: an item needs an id or a pause",
    ]);
  });

  it("enforces the library policy: focus present, first focus is the folder, id shape", () => {
    expect(vex(["lint", "exercises/warm-up/01-wrong-folder.vex"]).lines).toEqual([
      'exercises/warm-up/01-wrong-folder.vex:3:9: error: the first focus value "range" decides the folder, but the file is in "warm-up/"',
    ]);
    expect(vex(["lint", "exercises/warm-up/02-no-focus.vex"]).lines).toEqual([
      "exercises/warm-up/02-no-focus.vex:1:1: error: missing {focus}: every library exercise needs at least one focus value",
    ]);
    expect(vex(["lint", "exercises/range/bad-name.vex"]).lines).toEqual([
      "exercises/range/bad-name.vex:1:1: error: a library exercise lives at exercises/<category>/NN-slug.vex, with a kebab-case category and slug",
    ]);
    expect(vex(["lint", "exercises/agility/02-twin.vex"]).lines).toEqual([
      'exercises/agility/02-twin.vex:1:1: error: exercise id "agility/twin" is also used by exercises/agility/01-twin.vex',
    ]);
  });

  it("reports a category folder with no category.yaml", () => {
    expect(vex(["lint", "exercises/no-category/category.yaml"])).toMatchObject({
      lines: ["exercises/no-category/category.yaml:1:1: error: missing category.yaml: every folder under exercises/ needs one"],
      code: 1,
    });
  });

  it("requires name and description in category.yaml", () => {
    expect(vex(["lint", "exercises/bad-missing-key/category.yaml"])).toMatchObject({
      lines: [
        "exercises/bad-missing-key/category.yaml:1:1: error: missing description",
      ],
      code: 1,
    });
  });

  it("rejects unknown keys in category.yaml, including a translation of anything but name and description", () => {
    const known = "known: name, description, name.<lang>, description.<lang>";
    expect(vex(["lint", "exercises/bad-unknown-key/category.yaml"]).lines).toEqual([
      `exercises/bad-unknown-key/category.yaml:5:1: error: unknown key "colour" (${known})`,
      `exercises/bad-unknown-key/category.yaml:6:1: error: unknown key "title.it" (${known})`,
    ]);
  });

  it("rejects a category language the site does not ship and a .en suffix", () => {
    expect(vex(["lint", "exercises/bad-language/category.yaml"]).lines).toEqual([
      'exercises/bad-language/category.yaml:3:1: error: language "fr" is not shipped by the site (en, it)',
    ]);
    expect(vex(["lint", "exercises/bad-en/category.yaml"]).lines).toEqual([
      'exercises/bad-en/category.yaml:3:1: error: "name.en" is not allowed: the plain name is the English text',
    ]);
  });

  it("warns about a missing category translation and still exits 0", () => {
    expect(vex(["lint", "exercises/no-italian/category.yaml"])).toMatchObject({
      lines: [
        "exercises/no-italian/category.yaml:1:1: warning: missing name.it translation, the site falls back to English",
        "exercises/no-italian/category.yaml:2:1: warning: missing description.it translation, the site falls back to English",
      ],
      code: 0,
    });
  });

  it("lints a category's file once when given exercises from it", () => {
    expect(vex(["lint", "exercises/no-category/category.yaml", "exercises/no-category/01-x.vex"]).lines).toEqual([
      "exercises/no-category/01-x.vex:1:1: error: not a file",
      "exercises/no-category/category.yaml:1:1: error: missing category.yaml: every folder under exercises/ needs one",
    ]);
  });

  it("still reports a category.yaml path under a folder that does not exist", () => {
    expect(vex(["lint", "exercises/typo/category.yaml"])).toMatchObject({
      lines: ["exercises/typo/category.yaml:1:1: error: not a file"],
      code: 1,
    });
  });

  it("reports YAML errors with their position", () => {
    // Written at run time: a committed file with a YAML error would fail the repository's check-yaml hook.
    const root = path.join(here, ".tmp-scratch");
    mkdirSync(path.join(root, "collections"), { recursive: true });
    cpSync(path.join(tree, "site"), path.join(root, "site"), { recursive: true });
    writeFileSync(path.join(root, "collections/bad-indent.yaml"), "title: Bad indent\nitems:\n  - range/clean\n bad: indent\n");
    expect(vex(["lint", "collections/bad-indent.yaml"], root)).toMatchObject({
      lines: ["collections/bad-indent.yaml:4:1: error: All mapping items must start at the same column"],
      code: 1,
    });
  });

  it("lints every exercise, collection and plan when given no paths", () => {
    const result = vex(["lint"]);
    const files = new Set(result.lines.map((l) => l.split(":")[0]));
    expect(files).toEqual(
      new Set([
        "exercises/bad-en/category.yaml",
        "exercises/bad-language/category.yaml",
        "exercises/bad-missing-key/category.yaml",
        "exercises/bad-unknown-key/category.yaml",
        "exercises/no-category/category.yaml",
        "exercises/no-italian/category.yaml",
        "exercises/agility/01-twin.vex",
        "exercises/agility/02-twin.vex",
        "exercises/range/02-no-italian.vex",
        "exercises/range/03-bad-facets.vex",
        "exercises/range/04-bad-language.vex",
        "exercises/range/05-parse-error.vex",
        "exercises/range/06-param-labels.vex",
        "exercises/range/bad-name.vex",
        "exercises/warm-up/01-wrong-folder.vex",
        "exercises/warm-up/02-no-focus.vex",
        "collections/bad-facet-and-language.yaml",
        "collections/bad-id.yaml",
        "collections/bad-pause.yaml",
        "plans/Bad_Name.yaml",
        "plans/bad-empty.yaml",
        "plans/bad-id.yaml",
        "plans/bad-keys-types.yaml",
        "plans/bad-keys.yaml",
        "plans/bad-progress.yaml",
        "plans/bad-range.yaml",
        "plans/bad-rules-missing.yaml",
        "plans/bad-rules.yaml",
        "plans/bad-settings.yaml",
        "plans/my-reserved.yaml",
        "plans/no-italian.yaml",
        "plans/wrong-extension.yml",
      ]),
    );
    expect(result.code).toBe(1);
  });

  it("skips files that are neither exercises, collections nor plans, and errors on missing ones", () => {
    expect(vex(["lint", "site/data/facets.yaml"]).lines).toEqual([]);
    expect(vex(["lint", "exercises/range/nope.vex"])).toMatchObject({
      lines: ["exercises/range/nope.vex:1:1: error: not a file"],
      code: 1,
    });
  });

  it("fails on a vocabulary file with a missing label, an unshipped language or a missing facet", () => {
    const result = vex(["lint"], path.join(tree, "bad-vocab"));
    expect(result.lines).toEqual([
      'site/data/facets.yaml:2:3: error: "range" has no it label',
      'site/data/facets.yaml:3:46: error: "fr" is not a shipped language',
      'site/data/facets.yaml:1:1: error: missing facet "voice": expected a map of values to labels',
      'site/data/facets.yaml:1:1: error: missing facet "span": expected a map of values to labels',
      'site/data/facets.yaml:1:1: error: missing facet "length": expected a map of values to labels',
    ]);
    expect(result.code).toBe(1);
  });

  it("warns about a parameter name or value with no label, and about a missing Italian one", () => {
    const file = "exercises/range/06-param-labels.vex";
    const result = vex(["lint", file]);
    expect(result.lines).toEqual([
      `${file}:4:25: warning: value "minor" of parameter "scale" has no it label in site/data/params.yaml, the site falls back to English`,
      `${file}:4:33: warning: value "dorian" of parameter "scale" has no label in site/data/params.yaml, the site shows it as written`,
      `${file}:5:9: warning: parameter "speed" has no it label in site/data/params.yaml, the site falls back to English`,
      `${file}:6:9: warning: parameter "length" has no label in site/data/params.yaml, the site shows it as written`,
      `${file}:7:9: warning: parameter "tone" has no label in site/data/params.yaml, the site shows it as written`,
      `${file}:7:16: warning: value "low" of parameter "tone" has no label in site/data/params.yaml, the site shows it as written`,
      `${file}:7:22: warning: value "high" of parameter "tone" has no label in site/data/params.yaml, the site shows it as written`,
    ]);
    expect(result.code).toBe(0);
  });

  it("finds a label, in every language, for every parameter of the repository's own library", () => {
    expect(vex(["lint"], repo).lines.filter((line) => line.includes("params.yaml"))).toEqual([]);
  });

  it("checks the labels in params.yaml for shape", () => {
    const result = vex(["lint"], path.join(tree, "bad-params"));
    expect(result.lines).toEqual([
      'site/data/params.yaml:6:3: error: unknown key "colour" (known: label, values)',
      'site/data/params.yaml:2:23: error: "fr" is not a shipped language',
      'site/data/params.yaml:4:14: error: the en label of value "major" of "scale" must be non-empty text',
      'site/data/params.yaml:5:12: error: value "minor" of "scale" needs a map of language to label',
      'site/data/params.yaml:7:1: error: "speed" needs a label and, for a parameter that lists values, a values map',
    ]);
    expect(result.code).toBe(1);
  });

  it("prints GitHub annotations with --format github and keeps the exit code", () => {
    const result = vex(["lint", "--format", "github", "exercises/range/02-no-italian.vex", "exercises/range/03-bad-facets.vex"]);
    expect(result.lines).toEqual([
      "::warning file=exercises/range/02-no-italian.vex,line=1,col=1::missing title.it translation, the site falls back to English",
      "::warning file=exercises/range/02-no-italian.vex,line=2,col=1::missing description.it translation, the site falls back to English",
      '::error file=exercises/range/03-bad-facets.vex,line=3,col=16::unknown focus value "falsetto" (known: warm-up, agility, range)',
      '::error file=exercises/range/03-bad-facets.vex,line=4,col=21::unknown technique value "whistle" (known: legato)',
      '::error file=exercises/range/03-bad-facets.vex,line=5,col=9::unknown level value "expert" (known: beginner)',
    ]);
    expect(result.code).toBe(1);
    expect(formatGithub({ file: "a:b,c.vex", line: 2, column: 3, severity: "error", message: "100%\nnext" })).toBe(
      "::error file=a%3Ab%2Cc.vex,line=2,col=3::100%25%0Anext",
    );
    expect(vex(["lint", "--format", "github", "exercises/range/02-no-italian.vex"]).code).toBe(0);
    expect(vex(["lint", "--format", "text", "exercises/range/01-clean.vex"]).lines).toEqual([]);
    expect(vex(["lint", "--format", "github", "exercises/no-italian/category.yaml"]).lines).toEqual([
      "::warning file=exercises/no-italian/category.yaml,line=1,col=1::missing name.it translation, the site falls back to English",
      "::warning file=exercises/no-italian/category.yaml,line=2,col=1::missing description.it translation, the site falls back to English",
    ]);
  });

  it("prints usage and exits 2 for anything but lint", () => {
    expect(vex([]).code).toBe(2);
    expect(vex(["build"]).code).toBe(2);
    expect(vex(["lint", "--fix"]).code).toBe(2);
    expect(vex(["lint", "--root"]).code).toBe(2);
    expect(vex(["lint", "--format"]).code).toBe(2);
    expect(vex(["lint", "--format", "xml"]).code).toBe(2);
  });
});

describe("vex lint of the UI strings", () => {
  const i18n = path.join(here, "fixtures/i18n");

  it("fails on a key that a language file lacks, naming the file and where the key goes", () => {
    const result = vex(["lint"], i18n);
    expect(result.lines).toContain('site/i18n/it.toml:3:1: error: missing key "count" (see site/i18n/en.toml:5)');
    expect(result.code).toBe(1);
  });

  it("fails on an empty string, a line it cannot read and a key the reference lacks", () => {
    const result = vex(["lint"], i18n);
    expect(result.lines).toContain('site/i18n/it.toml:8:1: error: "last" is empty');
    expect(result.lines).toContain("site/i18n/it.toml:12:1: error: expected a [key] header or a one-line `other = \"text\"` under one");
    expect(result.lines).toContain('site/i18n/en.toml:13:1: error: missing key "extra" (see site/i18n/it.toml:10)');
  });

  it("fails on a language that is listed without a file, and on a file for a language that is not listed", () => {
    mkdirSync(path.join(here, ".tmp-scratch"), { recursive: true });
    const root = mkdtempSync(path.join(here, ".tmp-scratch/i18n-"));
    cpSync(path.join(i18n, "site/data"), path.join(root, "site/data"), { recursive: true });
    mkdirSync(path.join(root, "site/i18n"), { recursive: true });
    cpSync(path.join(i18n, "site/i18n/en.toml"), path.join(root, "site/i18n/en.toml"));
    cpSync(path.join(i18n, "site/i18n/en.toml"), path.join(root, "site/i18n/de.toml"));
    expect(vex(["lint"], root).lines).toEqual([
      'site/data/languages.yaml:1:1: error: language "it" has no site/i18n/it.toml',
      'site/i18n/de.toml:1:1: error: language "de" is not listed in site/data/languages.yaml',
    ]);
  });

  it("is silent for the repository's own strings", () => {
    const result = vex(["lint"], repo);
    expect(result.lines.filter((line) => line.startsWith("site/i18n/"))).toEqual([]);
  });

  it("checks nothing when only files are given", () => {
    expect(vex(["lint", "exercises/range/01-clean.vex"]).lines).toEqual([]);
  });
});

describe("the vex executable", () => {
  const tsx = path.join(repo, "node_modules/.bin/tsx");
  const exec = (...args: string[]) => spawnSync(tsx, [path.join(repo, "cli/vex.ts"), ...args], { cwd: repo, encoding: "utf8" });

  it("exits 1 with errors on stdout", () => {
    const result = exec("lint", "--root", tree, path.join(tree, "exercises/range/05-parse-error.vex"));
    expect(result.stdout).toBe("exercises/range/05-parse-error.vex:4:7: error: a degree is 1 to 10 without leading zeros\n");
    expect(result.status).toBe(1);
  });

  it("exits 0 when there are only warnings", () => {
    const result = exec("lint", "--root", tree, path.join(tree, "exercises/range/02-no-italian.vex"));
    expect(result.stdout).toBe(
      [
        "exercises/range/02-no-italian.vex:1:1: warning: missing title.it translation, the site falls back to English",
        "exercises/range/02-no-italian.vex:2:1: warning: missing description.it translation, the site falls back to English",
        "",
      ].join("\n"),
    );
    expect(result.status).toBe(0);
  });

  it("skips a .vex file outside exercises/, such as these fixtures when linting the repository", () => {
    const result = exec("lint", "cli/test/fixtures/tree/exercises/range/05-parse-error.vex");
    expect(result.stdout).toBe("");
    expect(result.status).toBe(0);
  });
});
