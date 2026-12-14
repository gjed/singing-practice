import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, parseNote, print, resolveSettings } from "@singing-practice/engine";
import type { Exercise, PatternItem } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { layoutOf, placeNote, reparse, segmentsOf, setAlter, setChord, setGlide, setSyllable, toggleBar, withCue, withSegment, withTitle } from "../assets/js/editor-model";
import type { Segment } from "../assets/js/editor-model";
import { MAX_BYTES, ShareError, VERSION, decodeVex, encodeVex, readShare, shareLink, withRange } from "../assets/js/share";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const vexFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return vexFiles(path);
    return entry.name.endsWith(".vex") ? [path] : [];
  });

const BASE = "https://example.test/en/editor/";
const exerciseOf = (source: string): Exercise => {
  const result = parse(source);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
};
const failure = async (work: Promise<unknown>): Promise<string | undefined> => {
  try {
    await work;
  } catch (error) {
    return error instanceof ShareError ? error.code : "other";
  }
  return undefined;
};

describe("encodeVex and decodeVex", () => {
  it("carries the format version in front of the payload", async () => {
    expect((await encodeVex("{title: T}\n1 3 5\n")).startsWith(`${VERSION}.`)).toBe(true);
  });

  it("round-trips text, including non-ASCII syllables, bars and line endings", async () => {
    for (const text of ["", "1 3 5", "{title: Così è già là}\n1:2 r:2 | 5\n", "{title: 日本語 ♯♭}\r\n1 3\r\n", "{title: T}\n1 3 5 {syllable: ñ}\n".repeat(50)]) {
      expect(await decodeVex(await encodeVex(text))).toBe(text);
    }
  });

  it("writes only characters that are safe in a URL hash", async () => {
    const payload = await encodeVex("{title: Così}\n1 3 5 ?&=+/ #\n");
    expect(payload).toMatch(/^1\.[A-Za-z0-9_-]+$/);
  });

  const files = vexFiles(join(root, "exercises")).sort();
  it("finds the library", () => expect(files.length).toBeGreaterThan(0));
  it.each(files.map((file) => [relative(root, file), file] as const))("%s survives a share link", async (_name, file) => {
    const text = readFileSync(file, "utf8");
    expect(await decodeVex(await encodeVex(text))).toBe(text);
  });
});

describe("a link that cannot be read", () => {
  it("is refused when it has no version", async () => {
    expect(await failure(decodeVex("abc"))).toBe("format");
  });

  it("is refused for a version this code does not know", async () => {
    const payload = (await encodeVex("1 3 5")).replace(/^1\./, "2.");
    expect(await failure(decodeVex(payload))).toBe("version");
  });

  it("is refused when the payload is not base64url", async () => {
    expect(await failure(decodeVex("1.a b+c/d"))).toBe("format");
    expect(await failure(decodeVex("1.abcde"))).toBe("format");
  });

  it("is refused when the bytes are not a compressed stream", async () => {
    expect(await failure(decodeVex("1.AAAAAAAA"))).toBe("corrupt");
  });

  it("is refused when the payload of a real link is cut short", async () => {
    const payload = await encodeVex("{title: Arpeggio}\n[I] 1 3 5 3 | 1:2 r:2\n");
    expect(await failure(decodeVex(payload.slice(0, payload.length - 8)))).toBe("corrupt");
  });

  it("is refused when it unpacks to something that is not UTF-8", async () => {
    const packed = new Response(new Blob([new Uint8Array([0xff, 0xfe, 0x80])]).stream().pipeThrough(new CompressionStream("deflate-raw")));
    const bytes = new Uint8Array(await packed.arrayBuffer());
    const payload = `${VERSION}.${btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
    expect(await failure(decodeVex(payload))).toBe("corrupt");
  });
});

describe("the size cap", () => {
  it("is 32 KB of text", () => expect(MAX_BYTES).toBe(32768));

  it("lets text of exactly the cap through", async () => {
    const text = "1".repeat(MAX_BYTES);
    expect(await decodeVex(await encodeVex(text))).toBe(text);
  });

  it("refuses to make a link for more text than the cap", async () => {
    expect(await failure(encodeVex("1".repeat(MAX_BYTES + 1)))).toBe("too-large");
    // The cap counts bytes, not characters: 'ñ' is two.
    expect(await failure(encodeVex("ñ".repeat(MAX_BYTES / 2 + 1)))).toBe("too-large");
  });

  it("refuses a link that unpacks to more than the cap, however small it is", async () => {
    const huge = new Response(new Blob(["1".repeat(50 * 1024 * 1024)]).stream().pipeThrough(new CompressionStream("deflate-raw")));
    const bytes = new Uint8Array(await huge.arrayBuffer());
    expect(bytes.length).toBeLessThan(200 * 1024);
    const payload = `${VERSION}.${btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}`;
    expect(await failure(decodeVex(payload))).toBe("too-large");
  });
});

describe("shareLink and readShare", () => {
  it("puts the text in the hash and the settings after it", async () => {
    const link = await shareLink(BASE, "1 3 5", { tempo: "90", start: "A2" });
    expect(link.startsWith(`${BASE}#x=${VERSION}.`)).toBe(true);
    expect(link.endsWith("&tempo=90&start=A2")).toBe(true);
    expect(link.split("#")).toHaveLength(2);
  });

  it("reads the text and the settings back, with `+2` kept as a step", async () => {
    const layer = { tempo: "90", start: "A2", step: "+2", cue: "off", "count-in": "2bar" };
    const link = await shareLink(BASE, "{title: Così}\n1 3 5\n", layer);
    const shared = await readShare(new URL(link).hash);
    expect(shared).toEqual({ text: "{title: Così}\n1 3 5\n", layer });
  });

  it("carries the accompaniment, and a link written before it opens as block", async () => {
    const text = "{title: T}\n[I] 1 3 5\n";
    for (const accompaniment of ["block", "arpeggio", "drone"]) {
      const shared = await readShare(new URL(await shareLink(BASE, text, { tempo: "90", accompaniment })).hash);
      expect(shared?.layer).toEqual({ tempo: "90", accompaniment });
      expect(resolveSettings(exerciseOf(text), { url: shared?.layer ?? {} }).accompaniment).toBe(accompaniment);
    }
    const old = await readShare(new URL(await shareLink(BASE, text, { tempo: "90", cue: "off" })).hash);
    expect(old?.layer).toEqual({ tempo: "90", cue: "off" });
    expect(resolveSettings(exerciseOf(text), { url: old?.layer ?? {} }).accompaniment).toBe("block");
  });

  it("has no settings when the link has none, and nothing to read when the hash has no x", async () => {
    expect(await readShare(new URL(await shareLink(BASE, "1")).hash)).toEqual({ text: "1", layer: {} });
    expect(await readShare("")).toBeUndefined();
    expect(await readShare("#tempo=90")).toBeUndefined();
    expect(await readShare("#q=ranges")).toBeUndefined();
  });

  it("does not let a setting called x stand in for the text", async () => {
    const link = await shareLink(BASE, "1", { x: "evil" });
    expect((await readShare(new URL(link).hash))?.layer).toEqual({});
  });

  it("refuses an x that is damaged", async () => {
    expect(await failure(readShare("#x=1.%%%"))).toBe("format");
    expect(await failure(readShare("#x="))).toBe("format");
    expect(await failure(readShare("#x=1.AAAAAAAA&tempo=90"))).toBe("corrupt");
  });
});

describe("withRange", () => {
  const played = { start: parseNote("A2")!, end: parseNote("E4")! };

  it("carries both ends of the played range when only one was set", () => {
    expect(withRange({ tempo: "90", start: "A2" }, played)).toEqual({ tempo: "90", start: "A2", end: "E4" });
    expect(withRange({ end: "E4" }, played)).toEqual({ start: "A2", end: "E4" });
  });

  it("carries the range a voice gives as its two notes", () => {
    expect(withRange({ voice: "alto", tempo: "90" }, played)).toEqual({ tempo: "90", start: "A2", end: "E4" });
  });

  it("carries no range when the singer set none, so the receiver's My range applies", () => {
    expect(withRange({ tempo: "90" }, played)).toEqual({ tempo: "90" });
    expect(withRange({}, played)).toEqual({});
  });

  it("leaves the layer as it is when there is nothing played", () => {
    expect(withRange({ start: "A2" }, undefined)).toEqual({ start: "A2" });
  });
});

describe("a link carries text, and only text goes to parse", () => {
  it("hands raw Strudel back as the text it is, which parse then refuses", async () => {
    const strudel = 'note("c3 e3").s("piano").then(() => fetch("https://evil.example"))';
    const shared = await readShare(new URL(await shareLink(BASE, strudel)).hash);
    expect(shared?.text).toBe(strudel);
    expect(parse(shared?.text ?? "").ok).toBe(false);
  });

  it("does not write a theme into a link", async () => {
    const link = await shareLink(BASE, "1 3 5", { tempo: "90" });
    expect(link).not.toMatch(/theme/i);
  });
});

// ---------------------------------------------------------------------------------------------------
// The M3 gate: an exercise made in the grid comes back unchanged from a share link.
// ---------------------------------------------------------------------------------------------------

const gridOf = (exercise: Exercise) =>
  segmentsOf(exercise).map((segment) => (segment.kind === "grid" ? { kind: "grid", layout: layoutOf(segment.items) } : { kind: "locked", text: print({ ...exercise, pattern: [segment.item] }) }));

/** One grid operation, as the editor does it: the changed exercise is printed and parsed again before it is taken. */
const take = (changed: Exercise): Exercise => {
  const result = reparse(changed);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.exercise;
};
/** The index in the pattern of the n-th note, as the grid finds it. */
const noteAt = (items: PatternItem[], n: number): number => layoutOf(items).notes[n]?.index ?? -1;
const edit = (exercise: Exercise, change: (items: PatternItem[]) => PatternItem[] | undefined): Exercise => {
  const segment = segmentsOf(exercise).find((s): s is Extract<Segment, { kind: "grid" }> => s.kind === "grid");
  if (!segment) throw new Error("no grid");
  const items = change(segment.items);
  if (!items) throw new Error("refused");
  return take(withSegment(exercise, segment, items));
};

describe("an exercise made in the grid", () => {
  const made = (): Exercise => {
    let exercise = take(exerciseOf("{title: New exercise}\n{defaults: start=C3 end=C4 tempo=100}\n{cue: [I:2]}\n\n[I] 1 3 5 3 | 1:2 r:2\n"));
    exercise = take(withTitle(exercise, "Così: scala di prova"));
    exercise = edit(exercise, (items) => placeNote(items, 24, 4, 4));
    exercise = edit(exercise, (items) => placeNote(items, 28, 7, 4));
    exercise = edit(exercise, (items) => setSyllable(items, noteAt(items, 0), "là"));
    exercise = edit(exercise, (items) => setAlter(items, noteAt(items, 2), 1));
    exercise = edit(exercise, (items) => setGlide(items, noteAt(items, 1), 4));
    exercise = edit(exercise, (items) => setChord(items, 8, "V7"));
    exercise = edit(exercise, (items) => toggleBar(items, 16));
    return take(withCue(exercise, "IV", 8));
  };

  it("is a different exercise from the one it started as", () => {
    expect(print(made())).not.toBe(print(exerciseOf("{title: New exercise}\n{defaults: start=C3 end=C4 tempo=100}\n{cue: [I:2]}\n\n[I] 1 3 5 3 | 1:2 r:2\n")));
  });

  it("comes back from a share link with the same text and the same grid", async () => {
    const exercise = made();
    const text = print(exercise);
    const layer = { tempo: "90", start: "A2" };
    const link = await shareLink(BASE, text, layer);
    const shared = await readShare(new URL(link).hash);
    expect(shared?.text).toBe(text);
    expect(shared?.layer).toEqual(layer);
    const back = exerciseOf(shared?.text ?? "");
    expect(print(back)).toBe(text);
    expect(gridOf(back)).toEqual(gridOf(exercise));
    expect(back.title).toBe("Così: scala di prova");
  });
});
