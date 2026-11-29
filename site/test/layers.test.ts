import { describe, expect, it } from "vitest";
import { SAVED_RANGE_KEY, savedRange, searchWith, urlLayer } from "../assets/js/layers";

const storage = (value: string | null) => ({ getItem: (key: string) => (key === SAVED_RANGE_KEY ? value : null) });

describe("urlLayer", () => {
  it("reads settings and parameters by name", () => {
    expect(urlLayer("?tempo=90&start=A2&scale=minor")).toEqual({ tempo: "90", start: "A2", scale: "minor" });
    expect(urlLayer("")).toEqual({});
  });

  it("decodes a sharp and a sign, and puts back the plus a query turned into a space", () => {
    expect(urlLayer("?end=F%234&step=%2B2")).toEqual({ end: "F#4", step: "+2" });
    expect(urlLayer("?step=+2")).toEqual({ step: "+2" });
  });

  it("keeps the first value of a repeated key and own properties such as __proto__", () => {
    expect(urlLayer("?tempo=90&tempo=80")).toEqual({ tempo: "90" });
    expect(Object.keys(urlLayer("?__proto__=x"))).toEqual(["__proto__"]);
  });
});

describe("searchWith", () => {
  it("writes the panel values over the query and keeps the rest", () => {
    const search = searchWith("?tempo=90&utm=1", { tempo: "80", start: "F#2", step: "+2" });
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({ tempo: "80", utm: "1", start: "F#2", step: "+2" });
    expect(urlLayer(search)).toMatchObject({ start: "F#2", step: "+2" });
  });

  it("is empty when there is nothing to write", () => {
    expect(searchWith("", {})).toBe("");
  });
});

describe("savedRange", () => {
  it("reads start and end", () => {
    expect(savedRange(storage('{"start":"A2","end":"E4"}'))).toEqual({ start: "A2", end: "E4" });
  });

  it("is empty when nothing is saved or the text is not a range", () => {
    for (const value of [null, "", "nope", "[]", "42", "null", '{"start":3,"end":null}']) {
      expect(savedRange(storage(value))).toEqual({});
    }
  });

  it("keeps only start and end, and survives a storage that throws", () => {
    expect(savedRange(storage('{"start":"A2","tempo":"200"}'))).toEqual({ start: "A2" });
    expect(
      savedRange({
        getItem: () => {
          throw new Error("denied");
        },
      }),
    ).toEqual({});
  });
});
