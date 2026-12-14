import { parse, print, printChord, printPattern } from "@singing-practice/engine";
import type { Exercise, ParseError, PatternItem } from "@singing-practice/engine";
import { createPreview } from "./editor-preview";
import { download, slugOf } from "./files";
import { MAX_BYTES, ShareError, readShare, shareLink } from "./share";
import { mountShareMenu } from "./share-menu";
import { issueLink, libraryExercise, openingText } from "./submit";
import type { Library } from "./submit";
import {
  MAJOR_CHORDS,
  MINOR_CHORDS,
  chordValue,
  layoutOf,
  neededUnit,
  offsetOf,
  placeNote,
  removeNote,
  reparse,
  resizeNote,
  rowLabel,
  rowRange,
  segmentsOf,
  setAlter,
  setChord,
  setGlide,
  setNoteStep,
  setSyllable,
  spokenRow,
  stepOf,
  toggleBar,
  withCue,
  withSegment,
  withTitle,
} from "./editor-model";
import type { Layout, PlacedNote, Segment } from "./editor-model";
import { t } from "./i18n";
import { startLabelMode, stepName } from "./labels";
import { loadMyExercises, myExerciseOf } from "./my-exercises";
import { MAX_TEXT, saveMyExercise } from "./storage";

/*
 * The editor page. One parsed Exercise is the truth, and the two tabs are views of it. The grid changes it
 * through editor-model.ts, which prints the changed exercise and parses the text again before the editor takes
 * it over, so a change that breaks a rule of the format (the bars of a `{meter}`, say) is refused with the
 * parser's own message. The text tab shows the printed exercise; what is typed there is parsed on every keystroke,
 * and while it has errors they are listed with line and column, the grid and the preview wait, and the last
 * exercise that parsed stays what they hold.
 *
 * The grid draws what editor-model.ts says it can: one grid for each run of notes, rests, chords and bars, a locked
 * lane for each `{if}` block and for a stretch where two chords start together. Locked lanes are read-only here
 * and editable in the text. Nothing here evaluates text: the text is only ever given to `parse`.
 *
 * `createEditor` returns where other features plug in: `load` takes `.vex` text in (a share link, a saved exercise)
 * and `source` gives the text out.
 *
 * The Share menu (share-menu.ts) is the one way to share the exercise. Copy link copies a link to this page with the text and the
 * preview's settings in the hash (share.ts), and a page opened on such a link loads it through `load`, so the text takes the
 * same road as typed text: it is parsed and nothing else. A link that cannot be read says so above the editor and leaves the
 * starter exercise in place. Publish to the community sends the text on screen to the gallery, in a build that has one.
 * Suggest for the official library opens a prefilled GitHub issue form for the exercise (submit.ts), a fix form for a page opened
 * with `?from=<library exercise id>` and the new-exercise form otherwise. That page also opens the library exercise's
 * text, from the library the page embeds, when no share link is given; the text is parsed like any other.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`editor markup is missing ${selector}`);
  return element;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (className) created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
}

const MARKS = { flat: -1, natural: 0, sharp: 1 } as const;
const GLYPHS = { flat: "♭", natural: "♮", sharp: "♯" } as const;
const ACCIDENTAL_LABELS = { flat: "accFlat", natural: "accNatural", sharp: "accSharp" } as const;

/** What the inspector below the grid is about. A note and a chord are found again by their time after a change. */
type Selection = { kind: "note"; segment: number; at: number } | { kind: "chord"; segment: number; at: number } | { kind: "cue" };

type GridSegment = Extract<Segment, { kind: "grid" }>;

const beatText = (quarters: number): string => String(Number((quarters / 4 + 1).toFixed(2)));
const lengthText = (quarters: number): string => (quarters === 4 ? t("beatsOne") : t("beatsMany", { n: Number((quarters / 4).toFixed(2)) }));

export interface Editor {
  /** Replaces the exercise with `.vex` text. Text that does not parse is shown with its errors in the text tab. */
  load(text: string): void;
  /** The `.vex` text of the exercise as it stands, which is what the text tab shows. */
  source(): string;
}

export function createEditor(page: HTMLElement): Editor {
  const tabs = [...page.querySelectorAll<HTMLButtonElement>("[data-tab]")];
  const panels = [...page.querySelectorAll<HTMLElement>("[data-panel]")];
  const editStatus = must<HTMLElement>(page, "[data-edit-status]");
  const titleInput = must<HTMLInputElement>(page, "[data-title]");
  const unitSelect = must<HTMLSelectElement>(page, "[data-unit]");
  const gridHost = must<HTMLElement>(page, "[data-grid]");
  const inspector = must<HTMLFormElement>(page, "[data-inspector]");
  const inspectorLive = must<HTMLElement>(page, "[data-inspector-live]");
  const textarea = must<HTMLTextAreaElement>(page, "[data-source]");
  const errorsView = must<HTMLElement>(page, "[data-errors]");
  // The grid's rows are named from the preview's start note as the Note names setting says, so a change of it draws the rows again.
  const mode = startLabelMode(t("defaultNoteLabels"));
  const preview = createPreview(page, () => {
    if (mode !== "degrees") renderGrid();
  });
  const shareMenu = must<HTMLElement>(page, "[data-share-menu]");
  const shareError = must<HTMLElement>(page, "[data-share-error]");
  const saveButton = must<HTMLButtonElement>(page, "[data-save]");
  const exportButton = must<HTMLButtonElement>(page, "[data-export]");
  const importButton = must<HTMLButtonElement>(page, "[data-import]");
  const importInput = must<HTMLInputElement>(page, "[data-import-file]");
  const filesStatus = must<HTMLElement>(page, "[data-files-status]");

  let exercise: Exercise;
  let errors: ParseError[] = [];
  let selection: Selection | undefined;
  let view: "grid" | "text" = "grid";
  // The finest cell the singer asked for; the grid never uses a cell coarser than the exercise needs.
  let wantedUnit: 1 | 2 | 4 = 4;
  let cursor = "";
  // Empties what the Share menu said about the exercise that was on screen; set where the menu is made, below.
  let clearShare = (): void => undefined;

  // A text that has not changed is not written again: a screen reader says a live region's text each time it is written, and a
  // line that says the grid is off would be said at every key typed in the text.
  const setStatus = (text: string) => {
    if (editStatus.textContent !== text) editStatus.textContent = text;
  };
  /** Says in the polite region what the inspector is about now ("Note at beat 2"), once: not the form's fields, and not again while it is the same. */
  const speak = (text: string) => {
    if (inspectorLive.textContent !== text) inspectorLive.textContent = text;
  };

  // ---- the exercise -------------------------------------------------------------------------------------

  /** Takes an exercise that parsed. `fromText` keeps the text as typed instead of printing it. */
  function adopt(next: Exercise, fromText = false): void {
    exercise = next;
    errors = [];
    clearShare();
    filesStatus.textContent = "";
    showShareError("");
    if (!fromText) textarea.value = print(next);
    titleInput.value = next.title;
    redraw();
    preview.show(exercise);
  }

  /** Prints a changed exercise and parses it again; takes it over only when the text is a valid exercise. */
  function commit(changed: Exercise, select?: Selection | null): boolean {
    const result = reparse(changed);
    if (!result.ok) {
      titleInput.value = exercise.title;
      const first = result.errors[0];
      setStatus(first ? t("editInvalid", { line: first.line, column: first.column, message: first.message }) : t("editRefused"));
      return false;
    }
    setStatus("");
    if (select !== undefined) selection = select ?? undefined;
    adopt(result.exercise);
    return true;
  }

  function editSegment(index: number, change: (items: PatternItem[]) => PatternItem[] | undefined, select?: Selection | null): boolean {
    const segment = segmentsOf(exercise)[index];
    if (segment?.kind !== "grid") return false;
    const items = change(segment.items);
    if (!items) {
      setStatus(t("editRefused"));
      return false;
    }
    return commit(withSegment(exercise, segment, items), select);
  }

  // What the last `load` put in the text: a page with other text has edits that opening a link would replace.
  let loaded = "";

  function load(text: string): void {
    loaded = text;
    textarea.value = text;
    onText();
  }

  // ---- the text tab -------------------------------------------------------------------------------------

  function renderErrors(): void {
    textarea.setAttribute("aria-invalid", String(errors.length > 0));
    if (errors.length === 0) {
      errorsView.replaceChildren();
      return;
    }
    const list = el("ul", "ed-error-list");
    for (const error of errors) {
      const item = el("li");
      const jump = el("button", "link-button", t("errorPlace", { line: error.line, column: error.column }));
      jump.type = "button";
      jump.addEventListener("click", () => {
        textarea.focus();
        const at = offsetOf(textarea.value, error.line, error.column);
        textarea.setSelectionRange(at, at);
      });
      item.append(jump, ` ${error.message}`);
      list.append(item);
    }
    errorsView.replaceChildren(el("p", "chip-label", t("errorsHeading")), list);
  }

  function onText(): void {
    const result = parse(textarea.value);
    if (result.ok) {
      setStatus("");
      adopt(result.exercise, true);
      renderErrors();
      return;
    }
    errors = result.errors;
    clearShare();
    view = "text";
    renderErrors();
    renderTabs();
    preview.show(undefined);
  }

  textarea.addEventListener("input", onText);

  // ---- the tabs -----------------------------------------------------------------------------------------

  function renderTabs(): void {
    for (const tab of tabs) {
      const selected = tab.dataset["tab"] === view;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      // The grid needs an exercise that parses. The tab stays in place and says why it does nothing.
      if (tab.dataset["tab"] === "grid") tab.setAttribute("aria-disabled", String(errors.length > 0));
    }
    for (const panel of panels) panel.hidden = panel.dataset["panel"] !== view;
    if (errors.length > 0) setStatus(t("gridOff"));
  }

  function showView(next: "grid" | "text", focus = false): void {
    if (next === "grid" && errors.length > 0) {
      setStatus(t("gridOff"));
      return;
    }
    view = next;
    renderTabs();
    if (focus) tabs.find((tab) => tab.dataset["tab"] === next)?.focus();
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => showView(tab.dataset["tab"] === "text" ? "text" : "grid"));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      showView(tab === tabs[0] ? "text" : "grid", true);
    });
  }

  // ---- the grid -----------------------------------------------------------------------------------------

  const gridSegments = (): GridSegment[] => segmentsOf(exercise).filter((s): s is GridSegment => s.kind === "grid");

  function cellUnit(): 1 | 2 | 4 {
    const needed = Math.min(4, ...gridSegments().map((s) => neededUnit(layoutOf(s.items)))) as 1 | 2 | 4;
    return Math.min(wantedUnit, needed) as 1 | 2 | 4;
  }

  /** The columns of a grid: its length plus four beats of room to add to, and at least eight beats. */
  const columnsOf = (layout: Layout, unit: number): number => Math.max(Math.ceil((layout.length + 16) / unit), Math.ceil(32 / unit));

  const keyOf = (...parts: (string | number)[]): string => parts.join(":");

  /** A row's degree as a name that tells the octaves apart when it is read aloud. */
  const spoken = (step: number): string => spokenRow(step, t);

  /** A row's note name (`E3`, `MI3`) when the Note names setting has names and the preview has a root to count from. */
  const nameOf = (step: number): string | undefined => {
    const tonic = preview.tonic();
    return tonic && stepName(step, tonic.root, tonic.scale, mode);
  };

  function lockedLane(text: string, note: string): HTMLElement {
    const lane = el("section", "ed-locked");
    lane.setAttribute("role", "group");
    lane.setAttribute("aria-label", t("lockedLabel"));
    lane.append(el("p", "chip-label", t("lockedLabel")), el("pre", "", text), el("p", "hint", note));
    return lane;
  }

  function cueLane(): HTMLElement {
    const lane = el("div", "ed-cue-lane");
    lane.append(el("span", "chip-label", t("cueLane")));
    const button = el("button", "ed-cue-button", exercise.cue ? printChord(exercise.cue) : t("cueNone"));
    button.type = "button";
    button.dataset["key"] = "cue";
    button.dataset["role"] = "cue";
    button.setAttribute("aria-pressed", String(selection?.kind === "cue"));
    lane.append(button);
    return lane;
  }

  function renderSegment(segment: GridSegment, index: number, unit: number): HTMLElement {
    const layout = layoutOf(segment.items);
    const cols = columnsOf(layout, unit);
    const steps: number[] = [];
    const rows = rowRange(layout);
    for (let step = rows.high; step >= rows.low; step--) steps.push(step);
    const barCols = new Set(layout.bars.map((bar) => bar.at / unit));
    const chordRow = 2;
    const firstRow = 3;
    const rowOf = (step: number) => firstRow + (rows.high - step);
    const col = (c: number) => c + 2;

    const wrap = el("section", "ed-segment");
    const grid = el("div", "ed-grid");
    grid.style.setProperty("--cols", String(cols));
    grid.dataset["unit"] = String(unit);
    if (nameOf(0) !== undefined) grid.dataset["names"] = "";
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", t("gridLabel"));
    const place = <T extends HTMLElement>(node: T, row: number | string, column: number | string): T => {
      node.style.gridRow = String(row);
      node.style.gridColumn = String(column);
      return node;
    };

    // Beat numbers, each a switch for the bar line before its column.
    for (let c = 0; c < cols; c++) {
      const at = c * unit;
      const head = el("button", "ed-head", at % 4 === 0 ? beatText(at) : "");
      head.type = "button";
      head.dataset["role"] = "head";
      head.dataset["segment"] = String(index);
      head.dataset["col"] = String(c);
      head.dataset["key"] = keyOf("head", index, c);
      head.setAttribute("aria-label", t("gridBar", { beat: beatText(at) }));
      head.setAttribute("aria-pressed", String(barCols.has(c)));
      head.disabled = at === 0 || at > layout.length;
      head.classList.toggle("ed-bar-line", barCols.has(c));
      grid.append(place(head, 1, col(c)));
    }

    // The chord lane: locked when two chords start together, else a button on every place a chord can go.
    grid.append(place(el("span", "ed-lane-label", t("chordLane")), chordRow, 1));
    if (layout.stacked) {
      const text = layout.chords.map((chord) => printChord(chord.item)).join(" ");
      grid.append(place(el("span", "ed-chord-locked", `${t("lockedLabel")}: ${text}`), chordRow, `2 / span ${cols}`));
    } else {
      for (let c = 0; c < cols; c++) {
        const at = c * unit;
        const inside = layout.notes.some((n) => n.at < at && at < n.at + n.length) || at >= layout.length;
        const button = el("button", "ed-chord-cell");
        button.type = "button";
        button.dataset["role"] = "chord";
        button.dataset["segment"] = String(index);
        button.dataset["col"] = String(c);
        button.dataset["key"] = keyOf("chord", index, c);
        button.setAttribute("aria-label", t("gridChord", { beat: beatText(at) }));
        button.disabled = inside;
        button.classList.toggle("ed-bar-line", barCols.has(c));
        grid.append(place(button, chordRow, col(c)));
      }
      layout.chords.forEach((chord, i) => {
        const startCol = chord.at / unit;
        const endCol = layout.chords[i + 1] ? (layout.chords[i + 1] as { at: number }).at / unit : cols;
        const block = el("span", "ed-chord", printChord(chord.item));
        block.setAttribute("aria-hidden", "true");
        if (selection?.kind === "chord" && selection.segment === index && selection.at === chord.at) block.dataset["selected"] = "";
        grid.append(place(block, chordRow, `${col(startCol)} / span ${Math.max(1, endCol - startCol)}`));
      });
    }

    // The rows of degrees, highest first, a cell for every beat column.
    for (const step of steps) {
      const name = nameOf(step);
      const label = el("span", "ed-row-label");
      // Both: the note's name, and the degree the pattern and the text write for it.
      if (name === undefined) label.textContent = rowLabel(step);
      else label.append(el("b", "ed-row-name", name), el("span", "ed-row-degree", rowLabel(step)));
      label.classList.toggle("ed-tonic", ((step % 7) + 7) % 7 === 0);
      grid.append(place(label, rowOf(step), 1));
      for (let c = 0; c < cols; c++) {
        const at = c * unit;
        const covering = layout.notes.find((n) => n.at <= at && at < n.at + n.length);
        const lit = covering !== undefined && step >= Math.min(covering.step, covering.toStep ?? covering.step) && step <= Math.max(covering.step, covering.toStep ?? covering.step);
        const button = el("button", "ed-cell");
        button.type = "button";
        button.dataset["role"] = "cell";
        button.dataset["segment"] = String(index);
        button.dataset["step"] = String(step);
        button.dataset["col"] = String(c);
        const key = keyOf("cell", index, step, c);
        button.dataset["key"] = key;
        button.setAttribute("aria-label", name === undefined ? t("gridCell", { degree: spoken(step), beat: beatText(at) }) : t("gridCellNamed", { name, degree: spoken(step), beat: beatText(at) }));
        button.setAttribute("aria-pressed", String(lit));
        button.classList.toggle("ed-bar-line", barCols.has(c));
        grid.append(place(button, rowOf(step), col(c)));
      }
    }

    // Notes are drawn over the cells; a glide is one block from its first row to its last.
    for (const note of layout.notes) {
      const top = Math.max(note.step, note.toStep ?? note.step);
      const bottom = Math.min(note.step, note.toStep ?? note.step);
      const block = el("span", note.toStep === undefined ? "ed-note" : "ed-note ed-note-glide");
      block.textContent = noteText(note);
      block.setAttribute("aria-hidden", "true");
      if (selection?.kind === "note" && selection.segment === index && selection.at === note.at) block.dataset["selected"] = "";
      grid.append(place(block, `${rowOf(top)} / span ${top - bottom + 1}`, `${col(note.at / unit)} / span ${Math.max(1, note.length / unit)}`));
    }

    const scroll = el("div", "ed-scroll");
    scroll.append(grid);
    wrap.append(scroll);
    return wrap;
  }

  function noteText(note: PlacedNote): string {
    const { pitch, glideTo, syllable } = note.item;
    const name = (p: typeof pitch) => `${p.alter < 0 ? "♭" : p.alter > 0 ? "♯" : ""}${rowLabel(stepOf(p))}`;
    return `${name(pitch)}${glideTo ? `→${name(glideTo)}` : ""}${syllable ? ` ${syllable}` : ""}`;
  }

  function renderGrid(): void {
    const unit = cellUnit();
    unitSelect.value = String(unit);
    const needed = Math.min(4, ...gridSegments().map((s) => neededUnit(layoutOf(s.items))));
    for (const option of unitSelect.options) option.disabled = Number(option.value) > needed;

    const parts: HTMLElement[] = [cueLane()];
    segmentsOf(exercise).forEach((segment, index) => {
      if (segment.kind === "locked") {
        parts.push(lockedLane(printPattern([segment.item]).join("\n"), t("lockedIf")));
      } else {
        const lane = renderSegment(segment, index, unit);
        if (layoutOf(segment.items).stacked) lane.append(el("p", "hint", t("lockedChords")));
        parts.push(lane);
      }
    });

    gridHost.replaceChildren(...parts);
    // Only one place of a grid is a tab stop; the arrow keys move between its cells.
    const stops = gridHost.querySelectorAll<HTMLElement>("[data-key]");
    const first = [...stops].find((stop) => stop.dataset["role"] === "cell" && !(stop as HTMLButtonElement).disabled);
    const current = [...stops].find((stop) => stop.dataset["key"] === cursor) ?? first;
    for (const stop of stops) stop.tabIndex = stop === current ? 0 : -1;
  }

  /** What the singer gets from pressing a cell: select the note there, move it to this row, or place a new one. */
  function pressCell(index: number, step: number, c: number): void {
    const segment = segmentsOf(exercise)[index];
    if (segment?.kind !== "grid") return;
    const unit = cellUnit();
    const at = c * unit;
    const layout = layoutOf(segment.items);
    const covering = layout.notes.find((n) => n.at <= at && at < n.at + n.length);
    if (covering) {
      const inColumn = step >= Math.min(covering.step, covering.toStep ?? covering.step) && step <= Math.max(covering.step, covering.toStep ?? covering.step);
      const select: Selection = { kind: "note", segment: index, at: covering.at };
      if (inColumn) {
        selection = select;
        refresh();
      } else editSegment(index, (items) => setNoteStep(items, covering.index, step), select);
      return;
    }
    editSegment(index, (items) => placeNote(items, at, step, unit), { kind: "note", segment: index, at });
  }

  gridHost.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-role]") : null;
    if (!target) return;
    cursor = target.dataset["key"] ?? cursor;
    const index = Number(target.dataset["segment"]);
    const c = Number(target.dataset["col"]);
    switch (target.dataset["role"]) {
      case "cell":
        pressCell(index, Number(target.dataset["step"]), c);
        break;
      case "head":
        editSegment(index, (items) => toggleBar(items, c * cellUnit()));
        break;
      case "chord":
        selection = { kind: "chord", segment: index, at: c * cellUnit() };
        refresh();
        inspector.querySelector<HTMLElement>("select")?.focus();
        break;
      case "cue":
        selection = { kind: "cue" };
        refresh();
        inspector.querySelector<HTMLElement>("select")?.focus();
        break;
    }
  });

  gridHost.addEventListener("keydown", (event) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const role = target?.dataset["role"];
    if (!target || (role !== "cell" && role !== "chord" && role !== "head")) return;
    const index = target.dataset["segment"] ?? "0";
    const c = Number(target.dataset["col"]);
    const step = Number(target.dataset["step"] ?? 0);
    const last = gridHost.querySelectorAll(`[data-role="head"][data-segment="${index}"]`).length - 1;
    const sideways = (to: number) => (role === "cell" ? keyOf("cell", index, step, to) : keyOf(role, index, to));
    const exists = (key: string) => gridHost.querySelector(`[data-key="${CSS.escape(key)}"]`) !== null;
    let nextKey: string | undefined;
    switch (event.key) {
      case "ArrowRight":
        nextKey = sideways(Math.min(last, c + 1));
        break;
      case "ArrowLeft":
        nextKey = sideways(Math.max(0, c - 1));
        break;
      case "Home":
        nextKey = sideways(0);
        break;
      case "End":
        nextKey = sideways(last);
        break;
      case "ArrowDown":
        nextKey = role === "head" ? keyOf("chord", index, c) : role === "chord" ? firstRowKey(index, c) : keyOf("cell", index, step - 1, c);
        break;
      case "ArrowUp":
        if (role === "cell") nextKey = exists(keyOf("cell", index, step + 1, c)) ? keyOf("cell", index, step + 1, c) : keyOf("chord", index, c);
        else if (role === "chord") nextKey = keyOf("head", index, c);
        break;
    }
    if (!nextKey || !exists(nextKey)) return;
    const next = gridHost.querySelector<HTMLElement>(`[data-key="${CSS.escape(nextKey)}"]`);
    if (!next || (next as HTMLButtonElement).disabled) return;
    event.preventDefault();
    target.tabIndex = -1;
    next.tabIndex = 0;
    cursor = nextKey;
    next.focus();
  });

  function firstRowKey(index: string, c: number): string {
    const cell = gridHost.querySelector<HTMLElement>(`[data-role="cell"][data-segment="${index}"][data-col="${c}"]`);
    return cell?.dataset["key"] ?? "";
  }

  titleInput.addEventListener("change", () => {
    if (titleInput.value.trim() !== exercise.title) commit(withTitle(exercise, titleInput.value.trim()));
  });

  unitSelect.addEventListener("change", () => {
    wantedUnit = Number(unitSelect.value) as 1 | 2 | 4;
    refresh();
  });

  // ---- the inspector ------------------------------------------------------------------------------------

  function chordSelect(current: string, extra: [value: string, label: string][]): HTMLSelectElement {
    const select = el("select");
    for (const [value, label] of extra) select.append(new Option(label, value));
    for (const [name, choices] of [
      [t("chordMajor"), MAJOR_CHORDS],
      [t("chordMinor"), MINOR_CHORDS],
    ] as const) {
      const group = el("optgroup");
      group.label = name;
      for (const choice of choices) group.append(new Option(`[${choice.value}]`, choice.value));
      select.append(group);
    }
    select.value = current;
    return select;
  }

  const field = (label: string, control: HTMLElement, id: string): HTMLElement => {
    const wrap = el("p", "field");
    const text = el("label", "", label);
    text.htmlFor = id;
    control.id = id;
    control.dataset["key"] = `insp:${id}`;
    wrap.append(text, control);
    return wrap;
  };

  function renderInspector(): void {
    const segments = segmentsOf(exercise);
    const sel = selection;
    inspector.replaceChildren();
    if (!sel) {
      inspector.append(el("p", "hint", t("inspectorNone")));
      return;
    }
    const legend = (text: string) => el("legend", "section-label", text);
    const set = el("fieldset", "ed-fields");

    if (sel.kind === "cue") {
      set.append(legend(t("cueTitle")));
      const chord = chordSelect(exercise.cue ? chordValue(exercise.cue) : "", [["", t("chordNone")]]);
      const quarters = exercise.cue?.duration ? (exercise.cue.duration.numerator * 4) / exercise.cue.duration.denominator : 4;
      const length = el("select");
      const options = new Set([4, 8, 12, 16, 20, 24, 28, 32, quarters]);
      for (const q of [...options].sort((a, b) => a - b)) length.append(new Option(lengthText(q), String(q)));
      length.value = String(quarters);
      length.disabled = !exercise.cue;
      const apply = () => commit(withCue(exercise, chord.value || undefined, Number(length.value)));
      chord.addEventListener("change", apply);
      length.addEventListener("change", apply);
      set.append(field(t("chordLabel"), chord, "ed-cue-chord"), field(t("cueLength"), length, "ed-cue-length"));
      inspector.append(set);
      return;
    }

    const segment = segments[sel.segment];
    if (segment?.kind !== "grid") {
      selection = undefined;
      inspector.append(el("p", "hint", t("inspectorNone")));
      return;
    }
    const layout = layoutOf(segment.items);

    if (sel.kind === "chord") {
      set.append(legend(t("chordTitle", { beat: beatText(sel.at) })));
      const present = layout.chords.find((chord) => chord.at === sel.at);
      const current = present ? (present.item.kind === "chord" ? chordValue(present.item) : "off") : "";
      const chord = chordSelect(current, [
        ["", t("chordNone")],
        ["off", t("chordStop")],
      ]);
      chord.addEventListener("change", () => editSegment(sel.segment, (items) => setChord(items, sel.at, chord.value === "" ? undefined : chord.value)));
      set.append(field(t("chordLabel"), chord, "ed-chord-select"));
      inspector.append(set);
      return;
    }

    const note = layout.notes.find((n) => n.at === sel.at);
    if (!note) {
      selection = undefined;
      inspector.append(el("p", "hint", t("inspectorNone")));
      return;
    }
    const change = (make: (items: PatternItem[]) => PatternItem[] | undefined, select: Selection | null = sel) => editSegment(sel.segment, make, select);

    set.append(legend(t("noteTitle", { beat: beatText(note.at) })));

    const accidental = el("div", "chips");
    accidental.setAttribute("role", "group");
    accidental.setAttribute("aria-label", t("accidental"));
    for (const name of ["flat", "natural", "sharp"] as const) {
      const chip = el("button", "chip", GLYPHS[name]);
      chip.type = "button";
      chip.setAttribute("aria-label", t(ACCIDENTAL_LABELS[name]));
      chip.setAttribute("aria-pressed", String(note.item.pitch.alter === MARKS[name]));
      chip.dataset["key"] = `insp:${name}`;
      chip.addEventListener("click", () => change((items) => setAlter(items, note.index, MARKS[name])));
      accidental.append(chip);
    }
    const accidentalField = el("div", "field");
    accidentalField.append(el("span", "chip-label", t("accidental")), accidental);

    const syllable = el("input");
    syllable.type = "text";
    syllable.maxLength = 16;
    syllable.value = note.item.syllable ?? "";
    syllable.autocomplete = "off";
    syllable.spellcheck = false;
    syllable.addEventListener("change", () => change((items) => setSyllable(items, note.index, syllable.value.trim())));

    const glide = el("select");
    glide.append(new Option(t("glideNone"), ""));
    const rows = rowRange(layout);
    for (let step = rows.high; step >= rows.low; step--) glide.append(new Option(spoken(step), String(step)));
    glide.value = note.toStep === undefined ? "" : String(note.toStep);
    glide.addEventListener("change", () => change((items) => setGlide(items, note.index, glide.value === "" ? undefined : Number(glide.value))));

    const unit = cellUnit();
    const length = el("div", "ed-length");
    const shorter = el("button", "chip", t("noteShorter"));
    const longer = el("button", "chip", t("noteLonger"));
    for (const [button, key, delta] of [
      [shorter, "shorter", -unit],
      [longer, "longer", unit],
    ] as const) {
      button.type = "button";
      button.dataset["key"] = `insp:${key}`;
      button.addEventListener("click", () => change((items) => resizeNote(items, note.index, delta)));
    }
    length.append(shorter, el("output", "", lengthText(note.length)), longer);
    const lengthField = el("div", "field");
    lengthField.append(el("span", "chip-label", t("noteLength")), length);

    const remove = el("button", "link-button", t("noteRemove"));
    remove.type = "button";
    remove.addEventListener("click", () => {
      change((items) => removeNote(items, note.index), null);
      // The button went with the note: the focus goes back to the cell it was pressed from, and the region says what happened.
      gridHost.querySelector<HTMLElement>(`[data-key="${CSS.escape(cursor)}"]`)?.focus();
      speak(t("noteRemoved"));
    });

    set.append(accidentalField, field(t("noteSyllable"), syllable, "ed-syllable"), field(t("noteGlide"), glide, "ed-glide"), lengthField, remove);
    inspector.append(set);
  }

  inspector.addEventListener("submit", (event) => event.preventDefault());

  // ---- everything ---------------------------------------------------------------------------------------

  /**
   * A press in progress: from the pointer going down to just after the click it ends in. A field commits when the
   * singer leaves it, which is when the pointer goes down on the next control, and a redraw then would take that
   * control away before the click lands. `redraw` waits for the press to end; `refresh` draws at once.
   */
  let pressed = false;
  let stale = false;
  const released = () =>
    setTimeout(() => {
      pressed = false;
      if (stale) refresh();
    });
  for (const type of ["pointerdown", "mousedown"]) document.addEventListener(type, () => (pressed = true), true);
  for (const type of ["pointerup", "pointercancel", "mouseup"]) document.addEventListener(type, released, true);

  function redraw(): void {
    if (pressed) stale = true;
    else refresh();
  }

  /** Redraws the views. The preview is not part of it: it follows the exercise, not the selection. */
  function refresh(): void {
    stale = false;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement.dataset["key"] : undefined;
    renderGrid();
    renderInspector();
    const about = inspector.querySelector("legend")?.textContent;
    // With nothing selected the region is emptied, so the same note says so again when it is selected again; but "Note removed" is kept, because a click redraws after the handler that said it.
    if (about) speak(about);
    else if (inspectorLive.textContent !== t("noteRemoved")) speak("");
    renderTabs();
    // The redraw replaces the control the singer was using; the one with the same key takes the focus.
    if (active) page.querySelector<HTMLElement>(`[data-grid] [data-key="${CSS.escape(active)}"], [data-inspector] [data-key="${CSS.escape(active)}"]`)?.focus();
  }

  const starter = (): string =>
    `{title: ${t("editorStarterTitle")}}\n{defaults: start=C3 end=C4 tempo=100}\n{cue: [I:2]}\n\n[I] 1 3 5 3 | 1:2 r:2\n`;

  // ---- share links --------------------------------------------------------------------------------------

  const kilobytes = MAX_BYTES / 1024;
  const problemOf = (error: unknown): string => {
    const code = error instanceof ShareError ? error.code : "corrupt";
    if (code === "version") return t("shareVersion");
    if (code === "too-large") return t("shareTooLarge", { kb: kilobytes });
    return t("shareBroken");
  };
  const showShareError = (text: string): void => {
    shareError.textContent = text;
    shareError.hidden = text === "";
  };

  // ---- the Share menu: copy the link, publish to the community, suggest for the official library --------------

  // A page opened with `?from=<exercise id>` holds that library exercise unless a share link says otherwise, so
  // submitting it is a fix to that exercise. An id the library does not have is ignored.
  const library = (): Library => {
    try {
      return JSON.parse(page.dataset.library ?? "{}") as Library;
    } catch {
      return {};
    }
  };
  const fromLibrary = libraryExercise(location.search, library());
  // A page opened with `?mine=<id>` (the library's Made by me tab) holds that saved exercise. It is the singer's own, so
  // submitting it is a new exercise, not a fix; an id nothing saved on this device has is ignored, as an unknown `?from=` is.
  const fromMine = myExerciseOf(location.search, loadMyExercises());
  const opened = fromMine ? { source: fromMine.text } : fromLibrary;
  // The saved exercise the text on screen is: the one opened from Made by me, or the one just saved. Save writes over it,
  // so editing a saved exercise does not add a copy next to it. Opening other text (a file, a share link) forgets it.
  let savedId: string | undefined;
  // Copy link makes the link of the text on screen with the preview's settings (share.ts). Publish sends the text on screen to the community
  // gallery (gallery-publish.ts), and signing in comes back to a link with that text in it, so the exercise is still here. Suggest opens the
  // issue form for the text, a fix when the page was opened from a library exercise (submit.ts).
  clearShare = mountShareMenu(shareMenu, "editor", {
    t,
    blocked: () => errors.length > 0,
    link: () => {
      showShareError("");
      return shareLink(`${location.origin}${location.pathname}`, textarea.value, preview.layer());
    },
    issue: () => issueLink(textarea.value, fromLibrary?.id, exercise.title),
    publish: async () => ({
      text: textarea.value,
      returnTo: await shareLink(`${location.pathname}${location.search}`, textarea.value, preview.layer()).catch(() => `${location.pathname}${location.search}`),
    }),
  }).clear;

  // ---- my exercises and .vex files ----------------------------------------------------------------------

  const showFiles = (text: string): void => void (filesStatus.textContent = text);

  saveButton.addEventListener("click", () => {
    if (errors.length > 0) {
      showFiles(t("saveNeedsText"));
      return;
    }
    const saved = saveMyExercise(textarea.value, new Date(), undefined, undefined, savedId);
    if (saved.ok) {
      savedId = saved.exercise.id;
      showFiles(t("saved", { title: saved.exercise.title }));
    } else showFiles(saved.error === "too-large" ? t("saveTooLarge", { kb: MAX_TEXT / 1024 }) : t("saveFailed"));
  });

  exportButton.addEventListener("click", () => {
    const name = `${slugOf(exercise.title)}.vex`;
    download(name, textarea.value, "text/plain;charset=utf-8");
    showFiles(t("exported", { name }));
  });

  importButton.addEventListener("click", () => importInput.click());

  // The file is parsed and nothing else: text with errors is refused with the parser's message and the editor is left as it was.
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    if (file.size > MAX_TEXT) {
      showFiles(t("importTooLarge", { kb: MAX_TEXT / 1024 }));
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      showFiles(t("importUnreadable"));
      return;
    }
    const result = parse(text);
    if (!result.ok) {
      const first = result.errors[0];
      showFiles(first ? t("importInvalid", { name: file.name, line: first.line, column: first.column, message: first.message }) : t("importUnreadable"));
      return;
    }
    if (textarea.value !== loaded && !window.confirm(t("importReplace"))) return;
    selection = undefined;
    savedId = undefined;
    load(text);
    showFiles(t("imported", { name: file.name }));
  });

  let opening = 0;
  async function openShared(confirmReplace = false): Promise<void> {
    const mine = ++opening;
    let shared;
    try {
      shared = await readShare(location.hash);
    } catch (error) {
      if (mine === opening) showShareError(problemOf(error));
      return;
    }
    if (mine !== opening) return;
    const text = openingText(shared?.text, confirmReplace ? undefined : opened);
    if (text === undefined) return;
    if (confirmReplace && textarea.value !== loaded && !window.confirm(t("shareReplace"))) return;
    selection = undefined;
    savedId = !shared && !confirmReplace ? fromMine?.id : undefined;
    if (shared) preview.configure(shared.layer);
    load(text);
    if (!shared) return;
    const first = errors[0];
    showShareError(first ? t("shareParse", { line: first.line, column: first.column, message: first.message }) : "");
  }

  window.addEventListener("hashchange", () => void openShared(true));

  load(starter());
  void openShared();
  return { load, source: () => textarea.value };
}

const page = document.querySelector<HTMLElement>("[data-editor]");
if (page) createEditor(page);
