import { createPlayer, defaultSettings, expand, parse, toStrudelCode } from "@singing-practice/engine";
import type { Event, GlideEvent, NoteEvent, Player } from "@singing-practice/engine";
import { eventLabel, rootLabel, rootsOf, scaleOf } from "./labels";
import type { LabelMode } from "./labels";

/*
 * The player page. The page carries the exercise's `.vex` text and the URL of the sample map; everything
 * else happens here: parse, default settings, expand, then play through the engine's Strudel adapter.
 * Strudel is a separate bundle (runtime.ts) that is imported on the first click, so a page that is only read
 * never fetches it or the piano samples.
 *
 * Nothing here evaluates text. The Strudel code shown on the page is `toStrudelCode`'s output set as text.
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`player markup is missing ${selector}`);
  return element;
}

function start(page: HTMLElement): void {
  const text = (name: string) => page.dataset[name] ?? "";
  const playButton = must<HTMLButtonElement>(page, "[data-play]");
  const stopButton = must<HTMLButtonElement>(page, "[data-stop]");
  const modeSelect = must<HTMLSelectElement>(page, "[data-labels]");
  const status = must<HTMLElement>(page, "[data-status]");
  const rootsView = must<HTMLElement>(page, "[data-roots]");
  const notesView = must<HTMLElement>(page, "[data-notes]");
  const code = must<HTMLElement>(page, "[data-code]");

  const parsed = parse(page.dataset["source"] ?? "");
  if (!parsed.ok) {
    status.textContent = text("textInvalid");
    playButton.disabled = true;
    return;
  }
  const { exercise } = parsed;
  const settings = defaultSettings(exercise);
  const events = expand(exercise, settings);
  const roots = rootsOf(exercise, settings, events);
  const scale = scaleOf(settings);
  code.textContent = toStrudelCode(events, settings);

  const sung = events.filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide");
  const chips = new Map<Event, HTMLElement>();
  let mode = modeSelect.value as LabelMode;
  let repetition = 0;
  let current: Event | undefined;

  function renderRoots(): void {
    const slots = [
      ["previous", roots[repetition - 1]],
      ["current", roots[repetition]],
      ["next", roots[repetition + 1]],
    ] as const;
    rootsView.replaceChildren(
      ...slots.map(([name, root]) => {
        const item = document.createElement("span");
        item.className = `root root-${name}`;
        item.textContent = root === undefined ? "" : rootLabel(root, mode);
        return item;
      }),
    );
  }

  function renderNotes(): void {
    chips.clear();
    const root = roots[repetition];
    const items = sung
      .filter((event) => event.repetition === repetition)
      .map((event) => {
        const item = document.createElement("li");
        item.className = "note";
        item.textContent = root === undefined ? "" : eventLabel(event, root, scale, mode);
        if (event === current) item.setAttribute("aria-current", "true");
        chips.set(event, item);
        return item;
      });
    notesView.replaceChildren(...items);
  }

  function show(rep: number, event?: Event): void {
    repetition = rep;
    current = event;
    renderRoots();
    renderNotes();
  }

  function idle(): void {
    playButton.disabled = false;
    stopButton.disabled = true;
    status.textContent = "";
    show(0);
  }

  modeSelect.addEventListener("change", () => {
    mode = modeSelect.value as LabelMode;
    show(repetition, current);
  });

  let player: Player | undefined;
  // Counts plays and stops, so a play that was stopped while its sounds loaded does nothing when they arrive.
  let run = 0;

  async function ensurePlayer(): Promise<Player> {
    if (player) return player;
    const { loadStrudelRuntime } = (await import(text("runtime"))) as typeof import("./runtime");
    const runtime = await loadStrudelRuntime({ samples: text("samples") });
    const created = createPlayer(runtime);
    created.onEvent((event) => {
      if (event.kind === "click") return;
      if (event.repetition !== repetition) show(event.repetition, event);
      else {
        if (current) chips.get(current)?.removeAttribute("aria-current");
        current = event;
        chips.get(event)?.setAttribute("aria-current", "true");
      }
    });
    created.onEnd(idle);
    player = created;
    return created;
  }

  playButton.addEventListener("click", async () => {
    const mine = ++run;
    playButton.disabled = true;
    stopButton.disabled = false;
    status.textContent = text("textLoading");
    try {
      const ready = await ensurePlayer();
      if (mine !== run) return;
      status.textContent = text("textPlaying");
      await ready.play(events, settings);
    } catch (error) {
      console.error(error);
      if (mine !== run) return;
      idle();
      status.textContent = text("textFailed");
    }
  });

  stopButton.addEventListener("click", () => {
    run++;
    player?.stop();
    idle();
  });

  idle();
}

const page = document.querySelector<HTMLElement>("[data-player]");
if (page) start(page);
