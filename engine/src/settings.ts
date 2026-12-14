import type { Exercise, Param } from "./ast.js";
import { ACCOMPANIMENTS, DIRECTIONS, noteNameMidi } from "./directives.js";
import { VOICES, VOICE_NAMES, type Voice } from "./voices.js";

export type Direction = (typeof DIRECTIONS)[number];
export type Accompaniment = (typeof ACCOMPANIMENTS)[number];

/** A full set of settings for one run. `expand` reads it; `resolveSettings` fills it from the layers. */
export interface Settings {
  /** MIDI note of the lowest root. */
  start: number;
  /** MIDI note of the highest note the run may reach. */
  end: number;
  /** Beats per minute. `expand` times events in beats and reads this only to give the cue and the pause, which last fixed seconds, their beats. */
  tempo: number;
  /** Semitones between repetitions, 1 to 12. */
  step: number;
  direction: Direction;
  /** Turn the pattern upside down by scale degree inside its own range, so it starts on its top note (see "Flip" in docs/vex-format.md). */
  flip: boolean;
  /** Play the `{cue}` before each repetition. */
  cue: boolean;
  /** Bars of clicks before the first cue; 0 is off. */
  countIn: number;
  /** What plays under the pattern: the body chords as written, broken, or one low tonic held (see "Accompaniment" in docs/vex-format.md). The cue is always a block chord. */
  accompaniment: Accompaniment;
  /** One value per declared `{param}`, as the text the format uses: `"minor"`, `"3"` for a slider. */
  params: Record<string, string>;
}

/** The built-in value of every setting, from the Settings table of docs/vex-format.md. `voice` has none. */
export const BUILT_IN_SETTINGS: Readonly<Omit<Settings, "params">> = {
  start: 48, // C3
  end: 60, // C4
  tempo: 100,
  step: 1,
  direction: "up-down",
  flip: false,
  cue: true,
  countIn: 1,
  accompaniment: "block",
};

/** The default of a parameter: the first listed value, or the lower end of a range. */
export function paramDefault(param: Param): string {
  return param.kind === "options" ? (param.values[0] ?? "") : String(param.min);
}

/**
 * The settings of an exercise before any other layer: the built-in values, then its `{defaults}`.
 *
 * A `voice` pair fills `start` and `end` from the preset, and an explicit `start` or `end` in the same
 * directive wins over it. Every declared `{param}` gets its default unless `{defaults}` sets it.
 * `parse` has already checked every `{defaults}` value, so none is re-validated here.
 */
export function defaultSettings(exercise: Exercise): Settings {
  const settings: Settings = { ...BUILT_IN_SETTINGS, params: {} };
  for (const param of exercise.params) settings.params[param.name] = paramDefault(param);

  const pairs = new Map(exercise.defaults.map((pair) => [pair.key, pair.value]));
  const voice = pairs.get("voice");
  if (voice !== undefined) {
    const range = VOICES[voice as Voice];
    settings.start = range.lowest;
    settings.end = range.highest;
  }

  for (const [key, value] of pairs) {
    switch (key) {
      case "voice":
        break;
      case "start":
      case "end":
        settings[key] = noteNameMidi(value, 0, value.length);
        break;
      case "tempo":
      case "step":
        settings[key] = Number(value);
        break;
      case "direction":
        settings.direction = value as Direction;
        break;
      case "flip":
        settings.flip = value === "on";
        break;
      case "cue":
        settings.cue = value === "on";
        break;
      case "count-in":
        settings.countIn = value === "off" ? 0 : Number.parseInt(value, 10);
        break;
      case "accompaniment":
        settings.accompaniment = value as Accompaniment;
        break;
      default:
        settings.params[key] = value;
    }
  }
  return settings;
}

/**
 * One layer of the resolution order as the text a singer or a link supplies: setting names (`start`, `end`,
 * `voice`, `tempo`, `step`, `direction`, `flip`, `cue`, `count-in`, `accompaniment`) and parameter names, each with a value in the
 * syntax of the Settings table of docs/vex-format.md (`A2`, `90`, `+2`, `off`, `2bar`). Unknown keys and
 * values that do not fit the syntax are ignored.
 */
export type SettingsLayer = Readonly<Record<string, string>>;

/** The layers above `{defaults}`, lowest first: the saved range, the settings of a collection item, the URL parameters, the control panel. */
export interface SettingsLayers {
  /** The singer's saved range. Only `start` and `end` are read from it. */
  saved?: SettingsLayer;
  /** The settings a collection gives this exercise, `{id: range/major-arpeggio, tempo: 90}`: the collection's own defaults, over the saved range. */
  item?: SettingsLayer;
  url?: SettingsLayer;
  panel?: SettingsLayer;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** The MIDI note of a note name such as `C3`, `Bb2` or `F#4`, or `undefined` when it does not fit the syntax. */
export function parseNote(text: string): number | undefined {
  try {
    return noteNameMidi(text, 0, text.length);
  } catch {
    return undefined;
  }
}

/** The name of a MIDI note, sharps only: `C4` is 60. */
export function formatNote(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

const own = (layer: SettingsLayer, key: string): string | undefined =>
  Object.hasOwn(layer, key) ? layer[key] : undefined;

const integer = (text: string, min: number, max: number): number | undefined => {
  if (!/^[0-9]+$/.test(text)) return undefined;
  const n = Number(text);
  return n >= min && n <= max ? n : undefined;
};

/** The value of one setting in the syntax of its row of the Settings table, or `undefined` when it does not fit. */
function parseSetting(key: string, text: string): number | string | boolean | undefined {
  switch (key) {
    case "tempo":
      return integer(text, 20, 300);
    case "step":
      return text.startsWith("+") ? integer(text.slice(1), 1, 12) : undefined;
    case "direction":
      return (DIRECTIONS as readonly string[]).includes(text) ? text : undefined;
    case "accompaniment":
      return (ACCOMPANIMENTS as readonly string[]).includes(text) ? text : undefined;
    case "flip":
    case "cue":
      return text === "on" ? true : text === "off" ? false : undefined;
    case "count-in":
      if (text === "off") return 0;
      return /^[0-9]bar$/.test(text) ? integer(text.slice(0, 1), 1, 4) : undefined;
    default:
      return undefined;
  }
}

/** The value of a declared parameter: a listed value, or an integer inside the range as plain digits. */
function parseParam(param: Param, text: string): string | undefined {
  if (param.kind === "options") return param.values.includes(text) ? text : undefined;
  const n = integer(text, param.min, param.max);
  return n === undefined ? undefined : String(n);
}

const SETTING_SYNTAX: Readonly<Record<string, string>> = {
  start: "a note name such as C3",
  end: "a note name such as C4",
  voice: `one of ${VOICE_NAMES.join(", ")}`,
  tempo: "an integer, 20 to 300",
  step: "+1 to +12, with the sign",
  direction: `one of ${DIRECTIONS.join(", ")}`,
  flip: "on or off",
  cue: "on or off",
  "count-in": "off, or 1bar to 4bar",
  accompaniment: `one of ${ACCOMPANIMENTS.join(", ")}`,
};

/**
 * Why `text` is not something `resolveSettings` would take for `key` on `exercise`, or `undefined` when it is a value
 * of a setting or of a declared parameter. `resolveSettings` ignores what this rejects, so a file that is written
 * once and read often, such as a library plan, is checked with it.
 */
export function settingProblem(exercise: Exercise, key: string, text: string): string | undefined {
  let valid: boolean;
  switch (key) {
    case "start":
    case "end":
      valid = parseNote(text) !== undefined;
      break;
    case "voice":
      valid = Object.hasOwn(VOICES, text);
      break;
    case "tempo":
    case "step":
    case "direction":
    case "flip":
    case "cue":
    case "count-in":
    case "accompaniment":
      valid = parseSetting(key, text) !== undefined;
      break;
    default: {
      const param = exercise.params.find((p) => p.name === key);
      if (!param) {
        const own = exercise.params.map((p) => p.name);
        return `unknown setting "${key}" (known: ${[...Object.keys(SETTING_SYNTAX), ...own].join(", ")})`;
      }
      valid = parseParam(param, text) !== undefined;
      if (!valid) return `"${text}" is not a value of parameter "${key}" (${param.kind === "options" ? param.values.join(", ") : `an integer, ${param.min} to ${param.max}`})`;
      return undefined;
    }
  }
  return valid ? undefined : `"${text}" is not a value of ${key} (${SETTING_SYNTAX[key]})`;
}

/** `start` and `end` a layer sets, after its `voice`: an explicit note wins over the preset. */
function layerRange(layer: SettingsLayer, keys: readonly string[]): { start?: number; end?: number } {
  const range: { start?: number; end?: number } = {};
  const voiceName = keys.includes("voice") ? own(layer, "voice") : undefined;
  if (voiceName !== undefined && Object.hasOwn(VOICES, voiceName)) {
    const voice = VOICES[voiceName as Voice];
    range.start = voice.lowest;
    range.end = voice.highest;
  }
  for (const key of ["start", "end"] as const) {
    const text = own(layer, key);
    const midi = text === undefined ? undefined : parseNote(text);
    if (midi !== undefined) range[key] = midi;
  }
  return range;
}

function applyLayer(exercise: Exercise, settings: Settings, layer: SettingsLayer, only?: readonly string[]): void {
  const keys = only ?? Object.keys(layer);
  const range = layerRange(layer, keys.filter((k) => k === "voice" || k === "start" || k === "end"));
  const start = range.start ?? settings.start;
  const end = range.end ?? settings.end;
  if (start <= end) {
    settings.start = start;
    settings.end = end;
  }
  for (const key of keys) {
    const text = own(layer, key);
    if (text === undefined) continue;
    switch (key) {
      case "start":
      case "end":
      case "voice":
        break;
      case "tempo":
      case "step": {
        const value = parseSetting(key, text);
        if (typeof value === "number") settings[key] = value;
        break;
      }
      case "direction": {
        const value = parseSetting(key, text);
        if (typeof value === "string") settings.direction = value as Direction;
        break;
      }
      case "accompaniment": {
        const value = parseSetting(key, text);
        if (typeof value === "string") settings.accompaniment = value as Accompaniment;
        break;
      }
      case "flip": {
        const value = parseSetting(key, text);
        if (typeof value === "boolean") settings.flip = value;
        break;
      }
      case "cue": {
        const value = parseSetting(key, text);
        if (typeof value === "boolean") settings.cue = value;
        break;
      }
      case "count-in": {
        const value = parseSetting(key, text);
        if (typeof value === "number") settings.countIn = value;
        break;
      }
      default: {
        const param = exercise.params.find((p) => p.name === key);
        const value = param && parseParam(param, text);
        if (value !== undefined) settings.params[key] = value;
      }
    }
  }
}

/**
 * The settings of a run: the exercise's `{defaults}`, then the saved range, the settings of a collection item, the URL
 * parameters and the control panel, each layer over the one below (the Resolution order of docs/vex-format.md).
 *
 * - Every setting resolves on its own: the highest layer with a valid value for it wins. A value that does not
 *   fit the syntax of the Settings table, or a parameter value its declaration does not allow, is ignored and
 *   the layer below applies. Keys that name nothing are ignored too, so a layer can carry whatever a link does.
 * - A layer with `voice` sets `start` and `end` at that layer; an explicit `start` or `end` in the same layer
 *   wins over the preset.
 * - A layer's `start` and `end` go together: when they would leave `start` above `end` the pair is ignored and
 *   the result of the layers below stays. The saved range sets only those two; an item sets any setting, so it can
 *   override the saved range, as the singer's own range yields to what a collection asks for its exercise.
 * - Nothing is ever evaluated: the layers are looked up by key and each value is parsed by its own syntax.
 */
export function resolveSettings(exercise: Exercise, layers: SettingsLayers = {}): Settings {
  const settings = defaultSettings(exercise);
  if (layers.saved) applyLayer(exercise, settings, layers.saved, ["start", "end"]);
  if (layers.item) applyLayer(exercise, settings, layers.item);
  if (layers.url) applyLayer(exercise, settings, layers.url);
  if (layers.panel) applyLayer(exercise, settings, layers.panel);
  return settings;
}
