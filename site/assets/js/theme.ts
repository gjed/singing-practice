/*
 * The theme controls in the masthead: a native <select> for the palette and a Light / Dark / System radio
 * group for the mode. The choice is per device, kept in localStorage, and never goes into a link. The inline
 * script in `_partials/theme-init.html` applies it before first paint with the same keys and the same
 * resolution; this script keeps the controls in step with it and keeps System live.
 */

import { disclosure } from "./disclosure";

export const PALETTE_KEY = "singing-practice.palette";
export const MODE_KEY = "singing-practice.mode";

export type Mode = "light" | "dark" | "system";

/** What `data-theme` holds: System is a choice, never a value of the attribute. */
export type Resolved = "light" | "dark";

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const isMode = (value: unknown): value is Mode => value === "light" || value === "dark" || value === "system";

/** The saved mode; anything missing, unreadable or unknown is System. */
export function savedMode(storage?: Store): Mode {
  try {
    const value = (storage ?? localStorage).getItem(MODE_KEY);
    return isMode(value) ? value : "system";
  } catch {
    return "system";
  }
}

/** The saved palette if it is one of `valid`, else `fallback`. */
export function savedPalette(valid: readonly string[], fallback: string, storage?: Store): string {
  try {
    const value = (storage ?? localStorage).getItem(PALETTE_KEY);
    return value !== null && valid.includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export const resolveMode = (mode: Mode, prefersDark: boolean): Resolved =>
  mode === "system" ? (prefersDark ? "dark" : "light") : mode;

/** Stores a choice; false when the browser refuses (private mode, storage off), so the choice lasts only for this page. */
export function save(key: string, value: string, storage?: Store): boolean {
  try {
    (storage ?? localStorage).setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/** On a phone the group folds behind the Appearance button. The button stays hidden until this runs, so no script means no fold. */
function fold(group: HTMLElement): void {
  const menu = group.closest<HTMLElement>("[data-appearance-menu]");
  const button = menu?.querySelector<HTMLButtonElement>("[data-appearance-toggle]");
  if (!menu || !button) return;
  disclosure(button, group, menu);
  menu.setAttribute("data-enhanced", "");
  button.hidden = false;
}

function start(group: HTMLElement): void {
  const root = document.documentElement;
  const select = group.querySelector<HTMLSelectElement>("[data-palette-select]");
  const radios = [...group.querySelectorAll<HTMLInputElement>("input[name=mode]")];
  if (!select || radios.length === 0) return;
  const dark = window.matchMedia("(prefers-color-scheme: dark)");

  fold(group);

  const palettes = [...select.options].map((option) => option.value);
  const fallback = select.dataset.default ?? palettes[0] ?? "";
  let mode = savedMode();

  const apply = (): void => {
    root.setAttribute("data-theme", resolveMode(mode, dark.matches));
    for (const radio of radios) radio.checked = radio.value === mode;
  };

  select.value = savedPalette(palettes, fallback);
  root.setAttribute("data-palette", select.value);
  apply();

  select.addEventListener("change", () => {
    root.setAttribute("data-palette", select.value);
    save(PALETTE_KEY, select.value);
  });

  for (const radio of radios) {
    radio.addEventListener("change", () => {
      if (!radio.checked || !isMode(radio.value)) return;
      mode = radio.value;
      save(MODE_KEY, mode);
      apply();
    });
  }

  // System follows the operating system live. Under an explicit Light or Dark it changes nothing.
  dark.addEventListener("change", () => {
    if (mode === "system") apply();
  });

  // Another tab on the same site changed the choice.
  window.addEventListener("storage", (event) => {
    if (event.key !== PALETTE_KEY && event.key !== MODE_KEY) return;
    mode = savedMode();
    select.value = savedPalette(palettes, fallback);
    root.setAttribute("data-palette", select.value);
    apply();
  });
}

const group = typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-appearance]");
if (group) start(group);
