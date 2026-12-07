import { describe, expect, it } from "vitest";
import { isCheckWanted, loadCheckWanted, saveCheckWanted } from "../assets/js/pitch-setting";
import { KEYS } from "../assets/js/store-keys";

function memory(entries: Record<string, string> = {}, refuse = false) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error("quota");
      map.set(key, value);
    },
  };
}

describe("the pitch check choice", () => {
  it("is a boolean", () => {
    expect(isCheckWanted(true)).toBe(true);
    expect(isCheckWanted(false)).toBe(true);
    for (const value of ["true", 1, 0, null, undefined, {}, []]) expect(isCheckWanted(value), String(value)).toBe(false);
  });

  it("is off when nothing is stored", () => {
    expect(loadCheckWanted(memory())).toBe(false);
  });

  it("reads what was saved, under its own key", () => {
    const storage = memory();
    expect(saveCheckWanted(true, storage)).toBe(true);
    expect(storage.map.get(KEYS.pitchCheck)).toBe("true");
    expect(loadCheckWanted(storage)).toBe(true);
    expect(saveCheckWanted(false, storage)).toBe(true);
    expect(loadCheckWanted(storage)).toBe(false);
  });

  it("is off for a value that is not a boolean or not JSON, and when the browser will not give localStorage", () => {
    for (const raw of ["yes", "1", "null", "{\"wanted\":true}", "{not json", ""]) expect(loadCheckWanted(memory({ [KEYS.pitchCheck]: raw })), raw).toBe(false);
    expect(loadCheckWanted({ getItem: () => { throw new DOMException("denied", "SecurityError"); } })).toBe(false);
  });

  it("says when the browser did not keep the choice", () => {
    expect(saveCheckWanted(true, memory({}, true))).toBe(false);
  });
});
