import { VOICES, formatNote } from "@singing-practice/engine";
import type { Voice } from "@singing-practice/engine";
import { saveRange } from "./range";

/*
 * The voice presets of the range cards: one tap on a voice saves the range of that voice type, the notes the editor's voice
 * setting uses (the engine's VOICES). The notes are not repeated here. The buttons are `[data-range-preset="<voice>"]` in
 * layouts/_partials/range-presets.html, on Today and on the My range page.
 */

/** The voices the cards offer, in the order of the buttons: the four the singer is most likely to name. */
export const PRESET_VOICES = ["soprano", "alto", "tenor", "bass"] as const satisfies readonly Voice[];

export type PresetVoice = (typeof PRESET_VOICES)[number];

export const isPresetVoice = (name: string | undefined): name is PresetVoice => PRESET_VOICES.some((voice) => voice === name);

/** The note names a preset saves: the lowest and highest note of its voice. */
export function presetNotes(voice: PresetVoice): { start: string; end: string } {
  const { lowest, highest } = VOICES[voice];
  return { start: formatNote(lowest), end: formatNote(highest) };
}

/** Saves the preset's range (and so announces it, range.ts). */
export function savePreset(voice: PresetVoice, storage?: Parameters<typeof saveRange>[2]): ReturnType<typeof saveRange> {
  const { start, end } = presetNotes(voice);
  return saveRange(start, end, storage);
}

/** Wires every preset button under `root`: a tap saves that voice's range and hands the result to `onResult`. */
export function bindPresets(root: ParentNode, onResult: (result: ReturnType<typeof saveRange>) => void): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-range-preset]")) {
    button.addEventListener("click", () => {
      const voice = button.dataset["rangePreset"];
      if (!isPresetVoice(voice)) return;
      onResult(savePreset(voice));
    });
  }
}
