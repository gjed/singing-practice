import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultSettings, expand, parse } from "../src/index.js";
import type { Param } from "../src/index.js";
import { discoverFixtures, discoverLibrary, isUpdateMode, runFixture } from "./golden.js";
import { expandTransform } from "./transform.js";

const fixturesDir = fileURLToPath(new URL("./expand-fixtures", import.meta.url));
const { fixtures, orphanJson } = discoverFixtures(fixturesDir);
const library = discoverLibrary(
  fileURLToPath(new URL("../../exercises", import.meta.url)),
  fileURLToPath(new URL("./library/expand", import.meta.url)),
);
const update = isUpdateMode();

const paramValues = (param: Param): string[] =>
  param.kind === "options"
    ? param.values
    : Array.from({ length: param.max - param.min + 1 }, (_, i) => String(param.min + i));

describe("expand golden fixtures", () => {
  it("has a .vex for every expected .json", () => {
    expect(orphanJson, "expected .json files with no .vex beside them").toEqual([]);
  });

  for (const fixture of fixtures) {
    it(fixture.name, async () => {
      const outcome = await runFixture(fixture, expandTransform, update);
      if (outcome.status === "missing") expect.fail(outcome.message);
      if (outcome.status === "compared") expect(outcome.actual).toEqual(outcome.expected);
    });
  }
});

describe("library expand golden fixtures", () => {
  it("has an exercise for every expected .json", () => {
    expect(library.orphanJson, "expected .json files with no exercise behind them").toEqual([]);
  });

  for (const fixture of library.fixtures) {
    it(`library/${fixture.name}`, async () => {
      const outcome = await runFixture(fixture, expandTransform, update);
      if (outcome.status === "missing") expect.fail(outcome.message);
      if (outcome.status === "compared") expect(outcome.actual).toEqual(outcome.expected);
    });
  }

  for (const fixture of library.fixtures) {
    it(`library/${fixture.name} keeps a repetition for every parameter value`, () => {
      const result = parse(readFileSync(fixture.vexPath, "utf8"));
      if (!result.ok) expect.fail(`does not parse: ${JSON.stringify(result.errors)}`);
      const { exercise } = result;
      const base = defaultSettings(exercise);
      const runs = [{ label: "defaults", params: base.params }].concat(
        exercise.params.flatMap((param) =>
          paramValues(param).map((value) => ({
            label: `${param.name}=${value}`,
            params: { ...base.params, [param.name]: value },
          })),
        ),
      );
      for (const run of runs) {
        const events = expand(exercise, { ...base, params: run.params });
        const sung = events.filter((event) => event.kind === "note" || event.kind === "glide");
        expect(sung.length, `${run.label} must keep at least one repetition`).toBeGreaterThan(0);
      }
    });
  }
});
