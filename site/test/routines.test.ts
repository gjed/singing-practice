import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  MAX_ITEMS,
  MAX_PAUSE,
  MAX_ROUTINES,
  MAX_TITLE,
  addItem,
  addPause,
  createRoutine,
  deleteRoutine,
  exerciseCount,
  isRoutineItem,
  isRoutines,
  loadRoutines,
  moveItem,
  playedOf,
  removeItem,
  renameRoutine,
  routineErrorText,
  routineOf,
  routineQuery,
  updateRoutines,
} from "../assets/js/routines";
import type { Change, RoutineError, RoutineItem, UserRoutine } from "../assets/js/routines";
import { KEYS } from "../assets/js/storage";

function memory(entries: Record<string, string> = {}, failOn?: string) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (key === failOn) throw new Error("quota");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
  };
}

const siren: RoutineItem = { kind: "exercise", id: "warm-up/siren", settings: { tempo: "90", start: "A2" } };
const arpeggio: RoutineItem = { kind: "exercise", id: "range/major-arpeggio" };
const rest: RoutineItem = { kind: "pause", seconds: 20 };

/** The routines a change gives, or the test fails with why it was refused. */
const routinesOf = (change: Change): UserRoutine[] => {
  if (!change.ok) throw new Error(`refused: ${change.error}`);
  return change.routines;
};

const morning = (items: RoutineItem[] = [siren, rest, arpeggio]): UserRoutine => ({ id: "r1", title: "Morning", items });

describe("createRoutine", () => {
  it("adds an empty routine at the end with a trimmed title", () => {
    const made = createRoutine([morning()], "  Evening  ", "r2");
    expect(made).toEqual({ ok: true, routines: [morning(), { id: "r2", title: "Evening", items: [] }], routine: { id: "r2", title: "Evening", items: [] } });
  });

  it("refuses a blank or too long title, a bad or repeated id, and a full list, and says why", () => {
    expect(createRoutine([], "   ", "r1")).toEqual({ ok: false, error: "title" });
    expect(createRoutine([], "x".repeat(MAX_TITLE + 1), "r1")).toEqual({ ok: false, error: "title" });
    expect(createRoutine([], "x".repeat(MAX_TITLE), "r1").ok).toBe(true);
    expect(createRoutine([], "A", "has space")).toEqual({ ok: false, error: "invalid" });
    expect(createRoutine([morning()], "Again", "r1")).toEqual({ ok: false, error: "invalid" });
    expect(createRoutine([], "Again", "R1")).toEqual({ ok: false, error: "invalid" });
    const full = Array.from({ length: MAX_ROUTINES }, (_, at): UserRoutine => ({ id: `r${at}`, title: `R${at}`, items: [] }));
    expect(createRoutine(full, "One more", "extra")).toEqual({ ok: false, error: "too-many-routines" });
  });
});

describe("renameRoutine", () => {
  it("changes the title only", () => {
    expect(routinesOf(renameRoutine([morning()], "r1", " Dawn "))).toEqual([{ ...morning(), title: "Dawn" }]);
  });

  it("refuses a blank title and a routine that is not there", () => {
    expect(renameRoutine([morning()], "r1", "")).toEqual({ ok: false, error: "title" });
    expect(renameRoutine([morning()], "nope", "Dawn")).toEqual({ ok: false, error: "missing" });
  });
});

describe("addItem and addPause", () => {
  it("adds at the end, keeping the settings of an exercise and the seconds of a pause", () => {
    const routines = routinesOf(addItem([morning([])], "r1", siren));
    expect(routines[0]?.items).toEqual([siren]);
    expect(routinesOf(addPause(routines, "r1", 45))[0]?.items).toEqual([siren, { kind: "pause", seconds: 45 }]);
  });

  it("stores no settings for an exercise left as it is", () => {
    expect(routinesOf(addItem([morning([])], "r1", { kind: "exercise", id: "warm-up/siren", settings: {} }))[0]?.items).toEqual([{ kind: "exercise", id: "warm-up/siren" }]);
  });

  it("refuses an item that is not one, a routine that is not there and a full routine", () => {
    expect(addItem([morning()], "r1", { kind: "exercise", id: "Not An Id" })).toEqual({ ok: false, error: "invalid" });
    expect(addPause([morning()], "r1", 0)).toEqual({ ok: false, error: "invalid" });
    expect(addPause([morning()], "r1", 1.5)).toEqual({ ok: false, error: "invalid" });
    expect(addPause([morning()], "r1", MAX_PAUSE + 1)).toEqual({ ok: false, error: "invalid" });
    expect(addPause([morning()], "r1", MAX_PAUSE).ok).toBe(true);
    expect(addItem([morning()], "nope", arpeggio)).toEqual({ ok: false, error: "missing" });
    const full = morning(Array.from({ length: MAX_ITEMS }, () => arpeggio));
    expect(addItem([full], "r1", siren)).toEqual({ ok: false, error: "too-many-items" });
  });

  it("allows the same exercise again, with other settings", () => {
    const once = routinesOf(addItem([morning([siren])], "r1", { ...siren, settings: { tempo: "120" } }));
    expect(once[0]?.items).toHaveLength(2);
  });
});

describe("moveItem and removeItem", () => {
  it("moves one place up or down, pauses included", () => {
    expect(routinesOf(moveItem([morning()], "r1", 1, -1))[0]?.items).toEqual([rest, siren, arpeggio]);
    expect(routinesOf(moveItem([morning()], "r1", 1, 1))[0]?.items).toEqual([siren, arpeggio, rest]);
  });

  it("cannot move an item past an end, or one that is not there", () => {
    expect(moveItem([morning()], "r1", 0, -1)).toEqual({ ok: false, error: "invalid" });
    expect(moveItem([morning()], "r1", 2, 1)).toEqual({ ok: false, error: "invalid" });
    expect(moveItem([morning()], "r1", 7, -1)).toEqual({ ok: false, error: "invalid" });
    expect(moveItem([morning()], "nope", 0, 1)).toEqual({ ok: false, error: "missing" });
  });

  it("removes one item and keeps the others in order", () => {
    expect(routinesOf(removeItem([morning()], "r1", 1))[0]?.items).toEqual([siren, arpeggio]);
    expect(removeItem([morning()], "r1", 3)).toEqual({ ok: false, error: "invalid" });
    expect(removeItem([morning()], "r1", -1)).toEqual({ ok: false, error: "invalid" });
  });

  it("refuses a move or a remove of an item that is not the one the page showed, and changes nothing", () => {
    const stored = [morning([rest, siren, arpeggio])];
    // The page drew siren first; another tab moved the pause above it, so index 0 is now the pause.
    expect(removeItem(stored, "r1", 0, siren)).toEqual({ ok: false, error: "stale" });
    expect(moveItem(stored, "r1", 0, 1, siren)).toEqual({ ok: false, error: "stale" });
    expect(routinesOf(removeItem(stored, "r1", 1, siren))[0]?.items).toEqual([rest, arpeggio]);
    expect(routinesOf(moveItem(stored, "r1", 2, -1, arpeggio))[0]?.items).toEqual([rest, arpeggio, siren]);
    const storage = memory({ [KEYS.routines]: JSON.stringify(stored) });
    expect(updateRoutines((all) => removeItem(all, "r1", 0, siren), storage)).toEqual({ ok: false, error: "stale" });
    expect(loadRoutines(storage)).toEqual(stored);
  });

  it("changes only the routine it was asked about", () => {
    const other: UserRoutine = { id: "r2", title: "Other", items: [arpeggio] };
    expect(routinesOf(removeItem([morning(), other], "r1", 0))[1]).toBe(other);
  });
});

describe("deleteRoutine", () => {
  it("removes the routine and nothing else", () => {
    const other: UserRoutine = { id: "r2", title: "Other", items: [] };
    expect(routinesOf(deleteRoutine([morning(), other], "r1"))).toEqual([other]);
    expect(deleteRoutine([morning()], "nope")).toEqual({ ok: false, error: "missing" });
  });
});

describe("the validators", () => {
  it("take the items a collection has, with settings as text", () => {
    expect(isRoutineItem(siren)).toBe(true);
    expect(isRoutineItem(arpeggio)).toBe(true);
    expect(isRoutineItem(rest)).toBe(true);
  });

  it("refuse an item that is malformed, has extra keys or settings that are not text", () => {
    for (const bad of [
      null,
      "pause",
      { kind: "rest", seconds: 20 },
      { kind: "pause" },
      { kind: "pause", seconds: "20" },
      { kind: "pause", seconds: 20, id: "warm-up/siren" },
      { kind: "exercise" },
      { kind: "exercise", id: "warm-up/siren", extra: 1 },
      { kind: "exercise", id: "warm-up/siren", settings: [] },
      { kind: "exercise", id: "warm-up/siren", settings: { tempo: 90 } },
      { kind: "exercise", id: "warm-up/siren", settings: { "bad key": "1" } },
      { kind: "exercise", id: "warm-up/siren", settings: { tempo: "x".repeat(65) } },
      JSON.parse('{"kind":"exercise","id":"warm-up/siren","settings":{"__proto__":"x"}}') as unknown,
    ]) {
      expect(isRoutineItem(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("refuse a list that is malformed, over a bound, or repeats an id", () => {
    expect(isRoutines([morning()])).toBe(true);
    expect(isRoutines({})).toBe(false);
    expect(isRoutines([morning(), morning()])).toBe(false);
    expect(isRoutines([{ ...morning(), extra: 1 }])).toBe(false);
    expect(isRoutines([{ ...morning(), title: "x".repeat(MAX_TITLE + 1) }])).toBe(false);
    expect(isRoutines([{ ...morning(), title: "  " }])).toBe(false);
    expect(isRoutines([{ ...morning(), id: "a b" }])).toBe(false);
    // An id is what a check-in names as played, so it is lowercase words.
    expect(isRoutines([{ ...morning(), id: "Morning" }])).toBe(false);
    expect(isRoutines([{ ...morning(), id: "a".repeat(65) }])).toBe(false);
    expect(isRoutines([{ ...morning(), id: "r1k3-b" }])).toBe(true);
    expect(isRoutines([morning(Array.from({ length: MAX_ITEMS + 1 }, () => arpeggio))])).toBe(false);
    expect(isRoutines(Array.from({ length: MAX_ROUTINES + 1 }, (_, at) => ({ id: `r${at}`, title: "R", items: [] })))).toBe(false);
  });
});

describe("updateRoutines", () => {
  it("stores the result of a change under the routines key and reads it back", () => {
    const storage = memory();
    const made = updateRoutines((all) => createRoutine(all, "Morning", "r1"), storage);
    expect(made).toMatchObject({ ok: true, routine: { id: "r1", title: "Morning" } });
    updateRoutines((all) => addItem(all, "r1", siren), storage);
    updateRoutines((all) => addPause(all, "r1", 20), storage);
    expect(loadRoutines(storage)).toEqual([morning([siren, rest])]);
    expect(JSON.parse(storage.map.get(KEYS.routines) ?? "")).toEqual([morning([siren, rest])]);
  });

  it("creates and adds in one write, so a refused add leaves no empty routine behind", () => {
    const storage = memory();
    const full = routinesOf(createRoutine([], "Full", "full"));
    const filled = [{ ...full[0], items: Array.from({ length: MAX_ITEMS }, () => arpeggio) } as UserRoutine];
    storage.setItem(KEYS.routines, JSON.stringify(filled));
    const before = storage.map.get(KEYS.routines);
    const result = updateRoutines((all) => {
      const made = createRoutine(all, "New", "new");
      return made.ok && made.routine ? addItem(made.routines, "full", siren) : made;
    }, storage);
    expect(result).toEqual({ ok: false, error: "too-many-items" });
    expect(storage.map.get(KEYS.routines)).toBe(before);
  });

  it("refuses a change, and keeps what is stored, when the change is refused", () => {
    const storage = memory({ [KEYS.routines]: JSON.stringify([morning()]) });
    expect(updateRoutines((all) => removeItem(all, "r1", 9), storage)).toEqual({ ok: false, error: "invalid" });
    expect(loadRoutines(storage)).toEqual([morning()]);
  });

  it("never overwrites what is stored but cannot be read", () => {
    for (const raw of ["{not json", JSON.stringify({ a: 1 }), JSON.stringify([{ id: 7 }])]) {
      const storage = memory({ [KEYS.routines]: raw });
      expect(updateRoutines((all) => createRoutine(all, "New", "new"), storage)).toEqual({ ok: false, error: "storage" });
      expect(storage.map.get(KEYS.routines)).toBe(raw);
    }
  });

  it("reports a storage that refuses the write or cannot be read", () => {
    expect(updateRoutines((all) => createRoutine(all, "New", "new"), memory({}, KEYS.routines))).toEqual({ ok: false, error: "storage" });
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => undefined,
    };
    expect(updateRoutines((all) => createRoutine(all, "New", "new"), blocked)).toEqual({ ok: false, error: "storage" });
  });
});

describe("loadRoutines", () => {
  it("is empty when nothing usable is stored", () => {
    expect(loadRoutines(memory())).toEqual([]);
    expect(loadRoutines(memory({ [KEYS.routines]: "{" }))).toEqual([]);
    expect(loadRoutines(memory({ [KEYS.routines]: JSON.stringify("Morning") }))).toEqual([]);
    expect(loadRoutines({ getItem: () => { throw new Error("blocked"); } })).toEqual([]);
  });
});

describe("the address of a routine", () => {
  it("is ?mine=<id>, and names the routine only when one has that id", () => {
    expect(routineQuery("r1")).toBe("?mine=r1");
    const all = [morning()];
    expect(routineOf("?mine=r1", all)).toBe(all[0]);
    expect(routineOf("?tempo=90&mine=r1", all)).toBe(all[0]);
    expect(routineOf("?mine=r2", all)).toBeUndefined();
    expect(routineOf("?mine=../x", all)).toBeUndefined();
    expect(routineOf("?mine=R1", all)).toBeUndefined();
    expect(routineOf("", all)).toBeUndefined();
  });
});

describe("exerciseCount", () => {
  it("counts the exercises and not the pauses", () => {
    expect(exerciseCount(morning())).toBe(2);
    expect(exerciseCount(morning([rest]))).toBe(0);
  });
});

describe("routineErrorText", () => {
  it("has a message in every language for each reason, with the bounds filled in", () => {
    const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
    const errors: RoutineError[] = ["storage", "title", "too-many-routines", "too-many-items", "missing", "invalid", "stale"];
    for (const language of ["en", "it"]) {
      const strings = readFileSync(join(site, `i18n/${language}.toml`), "utf8");
      for (const error of errors) expect(strings, `${language} ${error}`).toContain(`[routineError-${error}]`);
    }
    expect(routineErrorText("too-many-items", (key, values) => `${key} ${values?.["items"]}`)).toBe(`routineError-too-many-items ${MAX_ITEMS}`);
  });
});

describe("playedOf", () => {
  it("names a user routine as mine/<id>", () => {
    expect(playedOf("morning")).toBe("mine/morning");
    // A user routine with the id of a library routine (`daily-warm-up`) stays apart from it.
    expect(playedOf("daily-warm-up")).not.toBe("daily-warm-up");
  });
});
