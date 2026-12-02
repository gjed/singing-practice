import { describe, expect, it } from "vitest";
import { MAX_TEXT, isMyExercises, loadMyExercises, mineQuery, myExerciseOf, newestFirst } from "../assets/js/my-exercises";
import type { MyExercise } from "../assets/js/my-exercises";
import { KEYS, saveMyExercise } from "../assets/js/storage";

const memory = (entries: Record<string, string> = {}) => {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
};

const entry = (id: string, savedAt: string, text = `{title: ${id}}\n1 3 5\n`): MyExercise => ({ id, text, title: id, savedAt });
const SIREN = "{title: Siren}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 5 3 | 1:2 r:2\n";

describe("loadMyExercises", () => {
  it("reads what the editor saved, with its title and time", () => {
    const storage = memory();
    saveMyExercise(SIREN, new Date("2026-03-01T10:00:00Z"), storage, () => "one");
    expect(loadMyExercises(storage)).toEqual([{ id: "one", text: SIREN, title: "Siren", savedAt: "2026-03-01T10:00:00.000Z" }]);
  });

  it("is empty when nothing usable is stored", () => {
    expect(loadMyExercises(memory())).toEqual([]);
    expect(loadMyExercises(memory({ [KEYS.myExercises]: "{" }))).toEqual([]);
    expect(loadMyExercises(memory({ [KEYS.myExercises]: JSON.stringify({}) }))).toEqual([]);
    expect(loadMyExercises({ getItem: () => { throw new Error("blocked"); } })).toEqual([]);
  });

  it("is the list storage.ts stores and backs up", () => {
    expect(isMyExercises([entry("a", "2026-01-01T00:00:00Z")])).toBe(true);
    expect(isMyExercises([entry("a", "2026-01-01T00:00:00Z"), entry("a", "2026-01-02T00:00:00Z")])).toBe(false);
    expect(isMyExercises([entry("a b", "2026-01-01T00:00:00Z")])).toBe(false);
    expect(isMyExercises([entry("a", "2026-01-01T00:00:00Z", "#".repeat(MAX_TEXT + 1))])).toBe(false);
  });
});

describe("myExerciseOf", () => {
  const saved = [entry("one", "2026-01-01T00:00:00Z"), entry("x1k2_a-b", "2026-01-02T00:00:00Z")];

  it("finds the saved exercise `?mine=` names", () => {
    expect(myExerciseOf("?mine=one", saved)).toBe(saved[0]);
    expect(myExerciseOf("?mine=x1k2_a-b", saved)).toBe(saved[1]);
    expect(myExerciseOf(mineQuery("one"), saved)).toBe(saved[0]);
  });

  it("is undefined for no `mine`, an id nothing saved has, and an id that is no id", () => {
    expect(myExerciseOf("", saved)).toBeUndefined();
    expect(myExerciseOf("?from=range/major-arpeggio", saved)).toBeUndefined();
    expect(myExerciseOf("?mine=two", saved)).toBeUndefined();
    expect(myExerciseOf("?mine=", saved)).toBeUndefined();
    expect(myExerciseOf("?mine=../one", saved)).toBeUndefined();
    expect(myExerciseOf("?mine=one", [])).toBeUndefined();
  });
});

describe("newestFirst", () => {
  it("lists the latest save first, without changing the list it is given", () => {
    const saved = [entry("old", "2026-01-01T00:00:00Z"), entry("new", "2026-03-01T00:00:00Z"), entry("mid", "2026-02-01T00:00:00Z")];
    expect(newestFirst(saved).map((e) => e.id)).toEqual(["new", "mid", "old"]);
    expect(saved.map((e) => e.id)).toEqual(["old", "new", "mid"]);
  });
});
