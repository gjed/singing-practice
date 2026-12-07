import { formatNote } from "@singing-practice/engine";
import type { Settings, SettingsLayer } from "@singing-practice/engine";

/*
 * Keyboard shortcuts of the player page:
 *
 * - Space plays, or stops a run.
 * - R restarts a run in progress from the first root, with the settings now in the panel.
 * - Up and down arrows change the tempo by `TEMPO_STEP` beats per minute.
 * - Left and right arrows move the whole range, start and end together, down or up a semitone.
 * - N goes to the next exercise of a routine, P to the previous one (queue.ts); on an exercise page they do nothing.
 *
 * They do nothing while the focus is somewhere that uses the key itself: a form field (a text box, a select
 * or a slider reads the arrows, a checkbox reads space), or a button, link or summary, which Space clicks.
 *
 * They are single-key shortcuts that cannot be turned off, so they act only while the focus is inside the player
 * (WCAG 2.1.4 Character Key Shortcuts), and never with a modifier or as the repeat of a held key: `shortcutAllowed`.
 */

export const TEMPO_STEP = 5;

/** Whether `key` is the Restart shortcut, in either case. */
export const isRestart = (key: string): boolean => key === "r" || key === "R";

/** Whether `key` is the Next shortcut, in either case. */
export const isNext = (key: string): boolean => key === "n" || key === "N";

/** Whether `key` is the Previous shortcut, in either case. */
export const isPrevious = (key: string): boolean => key === "p" || key === "P";
const TEMPO_MIN = 20;
const TEMPO_MAX = 300;

interface PressedKey {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
}

/**
 * Whether a key press may run a shortcut of the page. Only with the focus inside the player, so a key pressed anywhere else
 * on the page, or typed to dictate or to a screen reader that has not moved the focus, does nothing. Not with Control,
 * Command or Alt, which belong to the browser, nor with Shift, which a screen reader uses (Shift+B is "previous button") and
 * the browser too (Shift+Space scrolls up). A held key does not repeat a shortcut, so holding Space does not flip Play and
 * Stop; the arrows do repeat, as a held arrow key moves the tempo or the range on.
 */
export function shortcutAllowed(event: PressedKey, insidePlayer: boolean): boolean {
  if (!insidePlayer || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  return !event.repeat || event.key.startsWith("Arrow");
}

interface Target {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?(name: string): string | null;
}

/** Whether the focused element reads `key` itself, so the page must leave it alone. */
export function keyBelongsTo(target: Target | null, key: string): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return true;
  return key === " " && (tag === "BUTTON" || tag === "A" || tag === "SUMMARY" || target.getAttribute?.("role") === "button");
}

/** The panel values an arrow key sets, or `undefined` for a key that is no nudge. */
export function nudge(key: string, settings: Pick<Settings, "tempo" | "start" | "end">): SettingsLayer | undefined {
  switch (key) {
    case "ArrowUp":
      return { tempo: String(Math.min(TEMPO_MAX, settings.tempo + TEMPO_STEP)) };
    case "ArrowDown":
      return { tempo: String(Math.max(TEMPO_MIN, settings.tempo - TEMPO_STEP)) };
    case "ArrowLeft":
      return { start: formatNote(settings.start - 1), end: formatNote(settings.end - 1) };
    case "ArrowRight":
      return { start: formatNote(settings.start + 1), end: formatNote(settings.end + 1) };
    default:
      return undefined;
  }
}
