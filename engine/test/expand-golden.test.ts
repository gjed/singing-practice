import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { discoverFixtures, discoverLibrary, isUpdateMode, runFixture } from "./golden.js";
import { expandTransform } from "./transform.js";

const fixturesDir = fileURLToPath(new URL("./expand-fixtures", import.meta.url));
const { fixtures, orphanJson } = discoverFixtures(fixturesDir);
const library = discoverLibrary(
  fileURLToPath(new URL("../../exercises", import.meta.url)),
  fileURLToPath(new URL("./library/expand", import.meta.url)),
);
const update = isUpdateMode();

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
      if (outcome.status === "compared") {
        const { events } = outcome.actual as { events: { kind: string }[] };
        const sung = events.filter((event) => event.kind === "note" || event.kind === "glide");
        expect(sung.length, "the {defaults} range must keep at least one repetition").toBeGreaterThan(0);
      }
    });
  }
});
