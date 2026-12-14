import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import type { Node } from "yaml";
import { lint, scalarText } from "../../cli/lint.js";
import { MAX_ITEMS, MAX_PAUSE, MAX_PROGRESS_END, MAX_PROGRESS_TEMPO, MAX_SETTINGS, MAX_SETTING_VALUE, MAX_WEEKS, libraryOf, problemsOf } from "../assets/js/plan-content";
import type { Library } from "../assets/js/plan-content";
import type { PlanContent } from "../assets/js/schedule";
import { exercisesOf, repo } from "./library";

/*
 * The site checks the content of a plan a singer changed (plan-content.ts) and `vex lint` checks a plan file (cli/lint.ts), by code that is written apart:
 * one works on a value, the other on YAML nodes to say where a mistake is. These tests hold the two together: the library's own plans are content the site
 * takes, and for each plan file of the lint's fixtures the site and the lint agree on whether it is valid, with the same exercises in the library.
 */

const fixtures = join(import.meta.dirname, "../../cli/test/fixtures/tree");

const text = (node: Node | null | undefined): unknown => (isScalar(node) ? (scalarText(node) ?? node.value) : node === undefined || node === null ? undefined : node.toJSON());
const listOf = (node: Node | null | undefined): unknown => (isSeq(node) ? node.items.map((item) => (isScalar(item) ? item.value : item)) : isScalar(node) ? [node.value] : (node?.toJSON() ?? []));

/** What a plan file says, as a value of the shape `problemsOf` reads, with every type as written: a mistake in the file is a mistake in the value. */
function contentFrom(yaml: string): unknown {
  const doc = parseDocument(yaml);
  if (!isMap(doc.contents)) return null;
  const map = doc.contents;
  const get = (key: string): Node | null | undefined => map.get(key, true) as Node | null | undefined;
  const content: Record<string, unknown> = {};
  if (map.has("weeks")) content["weeks"] = (get("weeks") as { value?: unknown } | null)?.value;
  if (map.has("sessionsPerWeek")) content["sessionsPerWeek"] = (get("sessionsPerWeek") as { value?: unknown } | null)?.value;
  const session = get("session");
  if (map.has("session")) {
    content["session"] = isSeq(session)
      ? session.items.map((item) => {
          if (isScalar(item)) return { kind: "exercise", id: item.value };
          if (!isMap(item)) return (item as Node | null)?.toJSON();
          if (item.has("pause")) {
            const [, seconds] = /^([1-9][0-9]*)s$/.exec(String((item.get("pause") as unknown) ?? "")) ?? [];
            return { kind: "pause", seconds: seconds === undefined ? item.get("pause") : Number(seconds), ...Object.fromEntries(item.items.filter((pair) => !(isScalar(pair.key) && pair.key.value === "pause")).map((pair) => [String((pair.key as { value?: unknown }).value), text(pair.value as Node)])) };
          }
          const settings: Record<string, unknown> = {};
          let progress: unknown;
          for (const pair of item.items) {
            const key = String((pair.key as { value?: unknown }).value);
            if (key === "id") continue;
            if (key === "progress") progress = (pair.value as Node | null)?.toJSON();
            else settings[key] = text(pair.value as Node);
          }
          return { kind: "exercise", id: (item.get("id", true) as { value?: unknown } | undefined)?.value, ...(Object.keys(settings).length === 0 ? {} : { settings }), ...(progress === undefined ? {} : { progress }) };
        })
      : session?.toJSON();
  }
  const rules = get("rules");
  if (map.has("rules")) {
    content["rules"] = isMap(rules)
      ? { ...Object.fromEntries(rules.items.map((pair) => [String((pair.key as { value?: unknown }).value), listOf(pair.value as Node)])), ...(rules.has("hold") ? {} : { hold: [] }) }
      : rules?.toJSON();
  }
  return content;
}

describe("the library's plans", () => {
  const library: Library = libraryOf(exercisesOf());
  const files = readdirSync(join(repo, "plans")).filter((name) => name.endsWith(".yaml"));

  it("are content the site takes, and inside every limit it sets", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = contentFrom(readFileSync(join(repo, "plans", file), "utf8")) as PlanContent;
      expect(problemsOf(content, library), file).toEqual([]);
      expect(content.weeks ?? 1, file).toBeLessThanOrEqual(MAX_WEEKS);
      expect(content.session.length, file).toBeLessThanOrEqual(MAX_ITEMS);
      for (const item of content.session) {
        if (item.kind === "pause") expect(item.seconds, file).toBeLessThanOrEqual(MAX_PAUSE);
        else {
          expect(Object.keys(item.settings ?? {}).length, file).toBeLessThanOrEqual(MAX_SETTINGS);
          for (const value of Object.values(item.settings ?? {})) expect(value.length, file).toBeLessThanOrEqual(MAX_SETTING_VALUE);
          expect(Math.abs(item.progress?.end ?? 0), file).toBeLessThanOrEqual(MAX_PROGRESS_END);
          expect(Math.abs(item.progress?.tempo ?? 0), file).toBeLessThanOrEqual(MAX_PROGRESS_TEMPO);
        }
      }
    }
  });
});

describe("the site's validator and vex lint", () => {
  const library = libraryOf(exercisesOf(fixtures));
  // The plan files of the fixtures whose faults are in the content: not the file name, nor a translation or a key of the file that is not content.
  const files = ["clean", "ongoing", "no-italian", "bad-id", "bad-rules", "bad-rules-missing", "bad-progress", "bad-settings", "bad-range", "bad-keys", "bad-keys-types", "bad-empty"].map((name) => `plans/${name}.yaml`);

  for (const file of files) {
    it(`agree on whether ${file} is valid`, () => {
      const errors = lint({ root: fixtures, paths: [file], cwd: fixtures }).filter((finding) => finding.severity === "error" && !/title\.|unknown key "level"/.test(finding.message));
      const problems = problemsOf(contentFrom(readFileSync(join(fixtures, file), "utf8")), library);
      expect(problems.length > 0, `${file}: ${JSON.stringify(problems)} / ${JSON.stringify(errors.map((finding) => finding.message))}`).toBe(errors.length > 0);
      expect(errors.length > 0).toBe(!/clean|ongoing|no-italian/.test(file));
    });
  }
});
