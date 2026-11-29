import { describe, expect, it } from "vitest";
import { MODE_KEY, PALETTE_KEY, resolveMode, save, savedMode, savedPalette } from "../assets/js/theme";

function memory(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

const refusing = {
  getItem: () => {
    throw new Error("storage is off");
  },
  setItem: () => {
    throw new Error("storage is off");
  },
};

describe("resolveMode", () => {
  it("follows the system only for System", () => {
    expect(resolveMode("system", true)).toBe("dark");
    expect(resolveMode("system", false)).toBe("light");
    expect(resolveMode("light", true)).toBe("light");
    expect(resolveMode("dark", false)).toBe("dark");
  });
});

describe("savedMode", () => {
  it("reads a saved mode and falls back to System for anything else", () => {
    expect(savedMode(memory({ [MODE_KEY]: "dark" }))).toBe("dark");
    expect(savedMode(memory({ [MODE_KEY]: "light" }))).toBe("light");
    expect(savedMode(memory({ [MODE_KEY]: "night" }))).toBe("system");
    expect(savedMode(memory())).toBe("system");
    expect(savedMode(refusing)).toBe("system");
  });
});

describe("savedPalette", () => {
  const valid = ["manuscript", "vermilion"];

  it("reads a saved palette that exists and falls back to the default for anything else", () => {
    expect(savedPalette(valid, "manuscript", memory({ [PALETTE_KEY]: "vermilion" }))).toBe("vermilion");
    expect(savedPalette(valid, "manuscript", memory({ [PALETTE_KEY]: "retired" }))).toBe("manuscript");
    expect(savedPalette(valid, "manuscript", memory())).toBe("manuscript");
    expect(savedPalette(valid, "manuscript", refusing)).toBe("manuscript");
  });
});

describe("save", () => {
  it("stores the value, and says false when the browser refuses", () => {
    const storage = memory();
    expect(save(MODE_KEY, "dark", storage)).toBe(true);
    expect(storage.map.get(MODE_KEY)).toBe("dark");
    expect(save(MODE_KEY, "dark", refusing)).toBe(false);
  });
});
