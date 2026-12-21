/*
 * The theme controls: a native <select> for the palette and a Light / Dark / System radio group for the mode, both
 * on the settings page, and the light / dark button in the sidebar, on every page. The choice is per device, kept
 * in localStorage, and never goes into a link. The inline script in `_partials/theme-init.html` applies it before
 * first paint with the same keys and the same resolution; this script keeps the controls in step with it and keeps
 * System live. The valid palettes are on <body> (`data-palettes`), so a page with no select still follows a change
 * made in another tab.
 */

import { t } from "./i18n";
import { KEYS } from "./store-keys";

export const PALETTE_KEY = KEYS.palette;
export const MODE_KEY = KEYS.mode;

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

/** The browser's bar follows the page ground: the meta tag of `_partials/theme-init.html` holds the color of each mode. */
function applyThemeColor(resolved: Resolved): void {
  const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const color = bar?.dataset[resolved];
  if (bar && color) bar.content = color;
}

function start(): void {
  const root = document.documentElement;
  const group = document.querySelector<HTMLElement>("[data-appearance]");
  const select = group?.querySelector<HTMLSelectElement>("[data-palette-select]") ?? null;
  const radios = [...(group?.querySelectorAll<HTMLInputElement>("input[name=mode]") ?? [])];
  const toggle = document.querySelector<HTMLButtonElement>("[data-mode-toggle]");
  const dark = window.matchMedia("(prefers-color-scheme: dark)");

  const palettes = (document.body.dataset["palettes"] ?? "").split(" ").filter(Boolean);
  const fallback = document.body.dataset["defaultPalette"] ?? palettes[0] ?? "";
  let mode = savedMode();

  const apply = (): void => {
    const resolved = resolveMode(mode, dark.matches);
    root.setAttribute("data-theme", resolved);
    applyThemeColor(resolved);
    for (const radio of radios) radio.checked = radio.value === mode;
    toggle?.setAttribute("aria-label", t(resolved === "dark" ? "modeToLight" : "modeToDark"));
  };

  const applyPalette = (): void => {
    const palette = savedPalette(palettes, fallback);
    if (select) select.value = palette;
    root.setAttribute("data-palette", palette);
  };

  applyPalette();
  apply();
  if (toggle) toggle.hidden = false;

  select?.addEventListener("change", () => {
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

  // The button flips what is on screen: from the dark theme to Light, from the light theme to Dark, whatever System resolved to.
  toggle?.addEventListener("click", () => {
    mode = resolveMode(mode, dark.matches) === "dark" ? "light" : "dark";
    save(MODE_KEY, mode);
    apply();
  });

  // System follows the operating system live. Under an explicit Light or Dark it changes nothing.
  dark.addEventListener("change", () => {
    if (mode === "system") apply();
  });

  // Another tab on the same site changed the choice.
  window.addEventListener("storage", (event) => {
    if (event.key !== PALETTE_KEY && event.key !== MODE_KEY) return;
    mode = savedMode();
    applyPalette();
    apply();
  });
}

if (typeof document !== "undefined") start();
