import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VOICES, formatNote } from "@singing-practice/engine";
import { describe, expect, it } from "vitest";
import { SAVED_RANGE_KEY, savedRange } from "../assets/js/layers";
import { loadRange } from "../assets/js/range";
import { PRESET_VOICES, isPresetVoice, presetNotes, savePreset } from "../assets/js/range-presets";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const read = (path: string) => readFileSync(join(site, path), "utf8");

function memory() {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
  };
}

describe("the voice presets", () => {
  it("are soprano, alto, tenor and bass, the voices of the editor's voice setting", () => {
    expect([...PRESET_VOICES]).toEqual(["soprano", "alto", "tenor", "bass"]);
    for (const voice of PRESET_VOICES) expect(voice in VOICES).toBe(true);
    expect(isPresetVoice("tenor")).toBe(true);
    expect(isPresetVoice("mezzo")).toBe(false);
    expect(isPresetVoice(undefined)).toBe(false);
  });

  it("take their notes from the engine's VOICES, as the editor's voice setting does", () => {
    for (const voice of PRESET_VOICES) {
      expect(presetNotes(voice)).toEqual({ start: formatNote(VOICES[voice].lowest), end: formatNote(VOICES[voice].highest) });
    }
    expect(presetNotes("tenor")).toEqual({ start: "B2", end: "G4" });
  });

  it("save the range in the stored form, so it loads back and reaches the player's saved-range layer", () => {
    const storage = memory();
    expect(savePreset("alto", storage)).toMatchObject({ ok: true, range: { start: "F3", end: "D5" } });
    expect(storage.entries.get(SAVED_RANGE_KEY)).toBe('{"start":"F3","end":"D5"}');
    expect(loadRange(storage)).toMatchObject({ start: "F3", end: "D5", low: VOICES.alto.lowest, high: VOICES.alto.highest });
    expect(savedRange(storage)).toEqual({ start: "F3", end: "D5" });
  });

  it("report a storage that refuses the write, and save nothing", () => {
    const refusing = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(savePreset("bass", refusing)).toEqual({ ok: false, error: "storage" });
  });
});

describe("the preset buttons' markup", () => {
  const partial = read("layouts/_partials/range-presets.html");

  it("has one button for each preset voice, in order, and none for another", () => {
    const listed = partial.match(/range slice ((?:"\w+" ?)+)/)?.[1]?.match(/\w+/g);
    expect(listed).toEqual([...PRESET_VOICES]);
    expect(partial).toContain('data-range-preset="{{ . }}"');
  });

  it.each(["en", "it"])("has the label of every voice and the group in %s", (lang) => {
    const toml = read(`i18n/${lang}.toml`);
    for (const key of ["rangePresetsLabel", "rangeNotSet", "todayRangeFine", "todayRangeChange", ...PRESET_VOICES.map((voice) => `voice${voice[0]?.toUpperCase()}${voice.slice(1)}`)]) {
      expect(toml, `${lang} ${key}`).toMatch(new RegExp(`^\\[${key}\\]\\nother = ".+"$`, "m"));
    }
  });
});

describe("Today's range card", () => {
  const home = read("layouts/home.html");
  const script = read("assets/js/today-page.ts");

  it("offers the presets and the page where the notes are chosen, and no note picker", () => {
    expect(home).toContain('partial "range-presets.html"');
    expect(home).toMatch(/href="\{\{ "my-range\/" \| relLangURL \}\}" data-range-link/);
    expect(home).not.toContain("note-picker");
    expect(home.match(/my-range\//g)).toHaveLength(1);
  });

  it("says Not set while nothing is saved, and does not fill anything from the player's own start and end", () => {
    expect(home).toMatch(/data-range-setup[^]*today-range-value">\{\{ i18n "rangeNotSet" \}\}/);
    expect(script).not.toContain("BUILT_IN_SETTINGS");
  });
});
