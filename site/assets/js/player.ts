import { createPlayer, expand, parse, toStrudelCode } from "@singing-practice/engine";
import type { Event, GlideEvent, NoteEvent, Player, Settings } from "@singing-practice/engine";
import { eventLabel, rootLabel, rootsOf, scaleOf } from "./labels";
import type { LabelMode } from "./labels";
import { keyBelongsTo, nudge } from "./keys";
import { savedRange, searchWith, urlLayer } from "./layers";
import { createPanel } from "./panel";
import { screenWake } from "./wake-lock";

/*
 * The player page. The page carries the exercise's `.vex` text and the URL of the sample map; everything
 * else happens here: parse, resolve the settings the panel shows, expand, then play through the engine's
 * Strudel adapter.
 *
 * A change in the panel does not touch a run in progress: the run goes on with the settings it started with,
 * and the next Play uses the new ones. While nothing plays, the roots, the notes and the Strudel code follow
 * the panel at once. The settings come from the layers of docs/vex-format.md: `{defaults}`, the saved range
 * (localStorage), the URL query, and the panel, which writes its values back into the query with
 * `replaceState`. The keyboard shortcuts are in keys.ts, the screen wake lock in wake-lock.ts.
 *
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

  /** Everything one run needs, from one set of settings. */
  const planOf = (settings: Settings) => {
    const events = expand(exercise, settings);
    return {
      settings,
      events,
      roots: rootsOf(events),
      scale: scaleOf(settings),
      sung: events.filter((e): e is NoteEvent | GlideEvent => e.kind === "note" || e.kind === "glide"),
    };
  };
  type Plan = ReturnType<typeof planOf>;

  // `next` is what the panel says now and what the next Play runs; `shown` is what the page displays.
  let next: Plan;
  let shown: Plan;
  const panel = createPanel({
    root: must<HTMLElement>(page, "[data-settings]"),
    exercise,
    below: { saved: savedRange(), url: urlLayer(location.search) },
    ignoredText: text("textIgnored"),
    onChange(settings, layer) {
      next = planOf(settings);
      code.textContent = toStrudelCode(next.events, next.settings);
      if (!playing) idle();
      // The address follows the panel, so a reload or a shared link keeps the settings. No history entry. Safari
      // throws once `replaceState` runs too often, and the run must not depend on the address.
      try {
        const query = searchWith(location.search, layer);
        history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
      } catch {
        // The settings are in force; only the address misses this change.
      }
    },
  });
  next = shown = planOf(panel.settings());
  code.textContent = toStrudelCode(next.events, next.settings);

  const chips = new Map<Event, HTMLElement>();
  let mode = modeSelect.value as LabelMode;
  let repetition = 0;
  let current: Event | undefined;

  function renderRoots(): void {
    const slots = [
      ["previous", shown.roots[repetition - 1]],
      ["current", shown.roots[repetition]],
      ["next", shown.roots[repetition + 1]],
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
    const root = shown.roots[repetition];
    const items = shown.sung
      .filter((event) => event.repetition === repetition)
      .map((event) => {
        const item = document.createElement("li");
        item.className = "note";
        item.textContent = root === undefined ? "" : eventLabel(event, root, shown.scale, mode);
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

  // Whether a run is going or loading, from Play to its end or Stop.
  let playing = false;

  const awake = screenWake();

  function idle(): void {
    playing = false;
    awake.off();
    shown = next;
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

  async function play(): Promise<void> {
    const mine = ++run;
    playing = true;
    const plan = (shown = next);
    show(0);
    playButton.disabled = true;
    stopButton.disabled = false;
    status.textContent = text("textLoading");
    try {
      const ready = await ensurePlayer();
      if (mine !== run) return;
      status.textContent = text("textPlaying");
      await ready.play(plan.events, plan.settings);
      if (mine === run && playing) awake.on();
    } catch (error) {
      console.error(error);
      if (mine !== run) return;
      idle();
      status.textContent = text("textFailed");
    }
  }

  function stop(): void {
    run++;
    player?.stop();
    idle();
  }

  playButton.addEventListener("click", play);
  stopButton.addEventListener("click", stop);

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (keyBelongsTo(event.target as Element | null, event.key)) return;
    if (event.key === " ") {
      event.preventDefault();
      if (playing) stop();
      else void play();
      return;
    }
    const patch = nudge(event.key, panel.settings());
    if (patch) {
      event.preventDefault();
      panel.apply(patch);
    }
  });

  idle();
}

const page = document.querySelector<HTMLElement>("[data-player]");
if (page) start(page);
