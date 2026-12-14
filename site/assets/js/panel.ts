import { VOICES, VOICE_NAMES, formatNote, parseNote, resolveSettings } from "@singing-practice/engine";
import type { Exercise, Param, Settings, SettingsLayer, SettingsLayers } from "@singing-practice/engine";
import { pageStrings } from "./i18n";
import { LOOP_KEY, loopOf } from "./layers";
import type { Strings } from "./i18n";
import { initNotePickers, syncNote } from "./note-picker";

/*
 * The settings panel. It owns the panel layer of the resolution order: the values the singer set here and the
 * engine accepted. Every change goes through `apply`, which resolves the layers again with the change in and
 * keeps it only when the result took it (a start above the end, or a tempo of 400, is ignored the way the
 * engine ignores it for any layer). The controls then show the resolved settings, so a refused value springs
 * back to what the run will really use.
 *
 * The fixed controls come from the page markup (`data-setting`); the `{param}` controls are made here, one
 * per declaration: a native select for a list, a native range input for a range. A control can also be a group
 * of chip buttons (an element with `data-setting` holding `button[data-value]`): the one whose value the run
 * has is `aria-pressed`, and pressing another applies its value like any other control. Start and End are note
 * pickers (note-picker.ts): text fields to the panel, which also tells the picker what the run really uses.
 *
 * A `{param}` control is labelled in the page language from the page's string bundle (`param.<name>` for the
 * control, `param.<name>.<value>` for an option); a name or value with no label shows as written. Only the
 * text is translated: the option's value, the URL and the saved settings keep the raw value.
 */

export interface Panel {
  /** What the controls say now: the layers below the panel, then the panel. */
  settings(): Settings;
  /** The panel layer: only values the engine took. */
  layer(): SettingsLayer;
  /** Sets values as if the singer had; returns false, and keeps the old ones, when any is refused. */
  apply(patch: SettingsLayer): boolean;
  /**
   * Points the panel at another exercise, the next item of a queue: its own `{param}` controls replace the last one's, and
   * every control shows what the layers resolve to for it, with the panel layer kept as the singer left it.
   */
  bind(exercise: Exercise, below?: Omit<SettingsLayers, "panel">): void;
}

export interface PanelOptions {
  root: HTMLElement;
  exercise: Exercise;
  /** The layers below the panel: the saved range, the settings of a collection item and the URL parameters. */
  below?: Omit<SettingsLayers, "panel">;
  /** The settings a run plays for a panel layer, when that is not what the layers resolve to (the player's fallback range). Defaults to the layers. */
  played?(layer: SettingsLayer): Settings;
  /** Runs after every accepted change, with the settings now in force and the panel layer. */
  onChange?(settings: Settings, layer: SettingsLayer): void;
  /** Text shown in the status line when a value is refused. */
  ignoredText?: string;
  /** The strings that label `{param}` controls. Defaults to the page's own bundle. */
  labels?: Strings;
}

type Field = HTMLInputElement | HTMLSelectElement;
type Control = Field | HTMLElement;

const isField = (control: Control): control is Field =>
  control instanceof HTMLInputElement || control instanceof HTMLSelectElement;

/** The voice whose range is exactly `start` to `end`, or `""`. */
export function voiceOf(settings: Pick<Settings, "start" | "end">): string {
  return VOICE_NAMES.find((v) => VOICES[v].lowest === settings.start && VOICES[v].highest === settings.end) ?? "";
}

/** A setting as the text of its layer: `A2`, `90`, `+2`, `off`, `2bar`. `undefined` for a name that is none. */
export function settingText(settings: Settings, key: string): string | undefined {
  switch (key) {
    case "start":
    case "end":
      return formatNote(settings[key]);
    case "tempo":
      return String(settings.tempo);
    case "step":
      return `+${settings.step}`;
    case "direction":
      return settings.direction;
    case "flip":
      return settings.flip ? "on" : "off";
    case "cue":
      return settings.cue ? "on" : "off";
    case "count-in":
      return settings.countIn === 0 ? "off" : `${settings.countIn}bar`;
    case "accompaniment":
      return settings.accompaniment;
    default:
      return Object.hasOwn(settings.params, key) ? settings.params[key] : undefined;
  }
}

/** `A2–E4 · 100 bpm · up–down`: the settings that matter at a glance, for the collapsed bottom sheet on a phone. */
export function settingsSummary(settings: Pick<Settings, "start" | "end" | "tempo">, bpm: string, direction: string): string {
  return `${formatNote(settings.start)}–${formatNote(settings.end)} · ${bpm.replace("{n}", String(settings.tempo))} · ${direction}`;
}

/** Whether a resolved run holds the value the singer asked for in `key`. */
function took(settings: Settings, key: string, value: string): boolean {
  if (key === "start" || key === "end") return settings[key] === parseNote(value);
  if (key === LOOP_KEY) return value === "1" || value === "0";
  return settingText(settings, key) === value;
}

/** `c3` is meant as `C3` and a phone's `BB2` as `Bb2`; the engine reads note names exactly, so the panel fixes the case. */
const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

/** The text of the control of parameter `name`: its label in `strings`, the name as written without one. */
export const paramLabel = (strings: Strings, name: string): string => (Object.hasOwn(strings, `param.${name}`) ? (strings[`param.${name}`] as string) : name);

/** The text of option `value` of parameter `name`: its label in `strings`, the value as written without one. */
export const valueLabel = (strings: Strings, name: string, value: string): string =>
  Object.hasOwn(strings, `param.${name}.${value}`) ? (strings[`param.${name}.${value}`] as string) : value;

export function paramControl(param: Param, id: string, strings: Strings = {}): { control: HTMLElement; field: Field } {
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = paramLabel(strings, param.name);
  const control = document.createElement("p");
  control.append(label, " ");
  let field: Field;
  if (param.kind === "options") {
    field = document.createElement("select");
    for (const value of param.values) field.append(new Option(valueLabel(strings, param.name, value), value));
    control.append(field);
  } else {
    field = document.createElement("input");
    field.type = "range";
    field.min = String(param.min);
    field.max = String(param.max);
    field.step = "1";
    const output = document.createElement("output");
    output.htmlFor.add(id);
    output.dataset["output"] = param.name;
    control.append(field, " ", output);
  }
  field.id = id;
  field.dataset["param"] = param.name;
  return { control, field };
}

export function createPanel(options: PanelOptions): Panel {
  const { root, played, onChange, ignoredText = "", labels = pageStrings() } = options;
  let { exercise, below = {} } = options;
  const status = root.querySelector<HTMLElement>("[data-settings-status]");
  const fields = new Map<string, Control>();
  for (const field of root.querySelectorAll<HTMLElement>("[data-setting]")) fields.set(field.dataset["setting"] ?? "", field);

  const container = root.querySelector<HTMLElement>("[data-params]");
  const paramNames: string[] = [];
  /** One control for each `{param}` of the exercise, in place of the ones of the exercise before. */
  function mountParams(): void {
    for (const name of paramNames.splice(0)) fields.delete(name);
    container?.replaceChildren();
    exercise.params.forEach((param, index) => {
      const { control, field } = paramControl(param, `param-${index}`, labels);
      container?.append(control);
      fields.set(param.name, field);
      paramNames.push(param.name);
    });
  }
  mountParams();

  let panel: Record<string, string> = {};
  const resolve = (layer: SettingsLayer = panel): Settings => played?.(layer) ?? resolveSettings(exercise, { ...below, panel: layer });

  function render(settings: Settings): void {
    for (const [key, field] of fields) {
      if (!isField(field)) {
        const value = settingText(settings, key);
        for (const chip of field.querySelectorAll<HTMLButtonElement>("button[data-value]"))
          chip.setAttribute("aria-pressed", String(chip.dataset["value"] === value));
        continue;
      }
      if (key === "voice") field.value = voiceOf(settings);
      else if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = key === LOOP_KEY ? loopOf({ ...below.url, ...panel }) : settingText(settings, key) === "on";
      else field.value = settingText(settings, key) ?? field.value;
      if (field instanceof HTMLInputElement && field.getAttribute("role") === "spinbutton") syncNote(field);
      const output = root.querySelector<HTMLOutputElement>(`output[data-output="${CSS.escape(key)}"]`);
      if (output) output.value = field.value;
    }
  }

  function apply(patch: SettingsLayer): boolean {
    const candidate = { ...panel, ...patch };
    const settings = resolve(candidate);
    const accepted = Object.entries(patch).every(([key, value]) => took(settings, key, value));
    if (accepted) panel = candidate;
    const now = accepted ? settings : resolve();
    render(now);
    if (status) status.textContent = accepted ? "" : ignoredText;
    if (accepted) onChange?.(now, panel);
    return accepted;
  }

  const patchOf = (field: Field): SettingsLayer | undefined => {
    const key = field.dataset["setting"] ?? field.dataset["param"];
    if (!key) return undefined;
    if (key === "voice") {
      const voice = VOICES[field.value as keyof typeof VOICES];
      return voice ? { start: formatNote(voice.lowest), end: formatNote(voice.highest) } : undefined;
    }
    if (field instanceof HTMLInputElement && field.type === "checkbox") return { [key]: key === LOOP_KEY ? (field.checked ? "1" : "0") : field.checked ? "on" : "off" };
    if (key === "start" || key === "end") return { [key]: capitalised(field.value.trim()) };
    return { [key]: field.value };
  };
  const onField = (event: Event): void => {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement)) return;
    const patch = patchOf(field);
    if (patch) apply(patch);
    else render(resolve());
  };
  const isRange = (event: Event) => event.target instanceof HTMLInputElement && event.target.type === "range";
  // A range input fires `input` all along its drag: apply each value, so the next run follows the thumb. The
  // other controls apply when the singer commits, so a half-typed note name is never judged.
  root.addEventListener("input", (event) => {
    if (isRange(event)) onField(event);
  });
  root.addEventListener("change", (event) => {
    if (!isRange(event)) onField(event);
  });
  root.addEventListener("click", (event) => {
    const chip = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-value]") : null;
    const key = chip?.closest<HTMLElement>("[data-setting]")?.dataset["setting"];
    if (chip && key && chip.dataset["value"] !== undefined) apply({ [key]: chip.dataset["value"] });
  });
  root.addEventListener("submit", (event) => event.preventDefault());

  function bind(next: Exercise, layers: Omit<SettingsLayers, "panel"> = {}): void {
    exercise = next;
    below = layers;
    mountParams();
    render(resolve());
    if (status) status.textContent = "";
  }

  initNotePickers(root);
  render(resolve());
  return { settings: () => resolve(), layer: () => panel, apply, bind };
}
