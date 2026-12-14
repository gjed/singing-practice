import { chipCount, emptyFilters, FACETS, facetNarrows, facetValues, fitsCount, formatHash, isActive, matches, parseHash, sanitize, toggled } from "./filters";
import type { FacetId, Filters, Item } from "./filters";
import { knownFavourites, loadFavourites } from "./favourites";
import { t } from "./i18n";
import { loadMyExercises, mineQuery, newestFirst } from "./my-exercises";
import type { MyExercise } from "./my-exercises";
import { loadRange } from "./range";
import { exerciseCount, loadRoutines, routineQuery } from "./routines";
import type { UserRoutine } from "./routines";
import { rememberLibrary } from "./session";
import { shareLink } from "./share-link";
import { mountShareMenu } from "./share-menu";
import { startStars, syncStars } from "./star";
import { issueLink } from "./submit";
import { searchWithTab, tabAfter, tabOf } from "./tabs";
import type { TabId } from "./tabs";

/*
 * The library page: tabs, and a filter bar. Hugo renders every tile with its facet values in data attributes, so the page
 * is complete without this script, as the Exercises tab; the script reveals the tabs and the bar and hides the tiles that
 * do not match.
 *
 * The tabs are Exercises (the tiles by category), Routines (the library's collections, rendered by Hugo as cards that open
 * the session queue, then the singer's own routines from the device, each with links to play and to edit), Favourites (the starred exercises, in the order they were starred, as
 * copies of their tiles) and Made by me (the exercises saved from the editor, newest first, each linking to the editor
 * with `?mine=<id>`, and with the Share menu of share-menu.ts to copy its link, publish it or suggest it). The tab is in the query of the address (tabs.ts). The filter bar is a dropdown button per facet,
 * each opening a group of checkboxes, and a "Fits my range" toggle; it applies to the tiles of the Exercises and Favourites
 * tabs, and the Routines and Made by me tabs have none of it, since neither a routine nor a saved exercise is filtered.
 *
 * The filters live in the URL hash and are read back on load, on back and forward, and when the hash is edited. The
 * active values are listed as removable chips under the bar. Nothing here evaluates text: values only ever select
 * elements or compare as strings, and a saved exercise's title is set as text. In a build with the community gallery, a
 * saved exercise's menu also has Publish to the community, and a script of its own that reads `data-mine-id` marks the
 * published ones (gallery-publish.ts).
 */

function must<T extends Element>(parent: ParentNode, selector: string): T {
  const element = parent.querySelector<T>(selector);
  if (!element) throw new Error(`library markup is missing ${selector}`);
  return element;
}

const listOf = (text: string | undefined): string[] => (text ? text.split(",") : []);

function start(bar: HTMLElement): void {
  const search = must<HTMLInputElement>(bar, "[data-search]");
  const status = must<HTMLElement>(bar, "[data-status]");
  const fitsButton = must<HTMLButtonElement>(bar, "[data-fits]");
  const active = must<HTMLElement>(bar, "[data-active]");
  const activeChips = must<HTMLElement>(active, "[data-active-chips]");
  const clears = document.querySelectorAll<HTMLButtonElement>("[data-clear]");
  const empty = must<HTMLElement>(document, "[data-empty]");
  const categories = [...document.querySelectorAll<HTMLElement>("[data-category]")];
  const tabBar = must<HTMLElement>(document, "[data-tabs]");
  const tabButtons = [...tabBar.querySelectorAll<HTMLButtonElement>("[data-tab]")];
  const panel = must<HTMLElement>(document, "[data-panel]");
  const legend = must<HTMLElement>(document, "[data-legend]");
  const routineList = must<HTMLElement>(document, "[data-routines-list]");
  const favouriteList = must<HTMLElement>(document, "[data-favourites-list]");
  const emptyFavourites = must<HTMLElement>(document, "[data-empty-favourites]");
  const emptyRoutines = must<HTMLElement>(document, "[data-empty-routines]");
  const mineList = must<HTMLElement>(document, "[data-mine-list]");
  const emptyMine = must<HTMLElement>(document, "[data-empty-mine]");
  const shareMenu = must<HTMLTemplateElement>(document, "[data-share-template]");
  // Only a build with the community gallery has it (layouts/library.html).
  const mineGallery = document.querySelector<HTMLElement>("[data-mine-gallery]");
  const menus = [...bar.querySelectorAll<HTMLElement>("[data-group]")].map((element) => ({
    element,
    facet: element.dataset["group"] as FacetId,
    button: must<HTMLButtonElement>(element, "[data-menu-button]"),
    panel: must<HTMLElement>(element, "[data-menu-panel]"),
    badge: must<HTMLElement>(element, "[data-menu-count]"),
    announce: must<HTMLElement>(element, "[data-menu-active]"),
  }));
  const options = [...bar.querySelectorAll<HTMLInputElement>("input[data-facet]")];
  const labels = new Map(options.map((option) => [`${option.dataset["facet"]}=${option.dataset["value"]}`, option.closest("label")?.querySelector(".filter-option-label")?.textContent ?? option.dataset["value"] ?? ""]));

  const tiles = [...document.querySelectorAll<HTMLElement>("[data-exercise]")].map((element) => {
    const { dataset } = element;
    const item: Item = {
      facets: Object.fromEntries(FACETS.map((facet) => [facet, listOf(dataset[facet])])) as Record<FacetId, string[]>,
      lowest: Number(dataset["lowest"]),
      highest: Number(dataset["highest"]),
      text: dataset["text"] ?? "",
    };
    return { element, item, id: dataset["id"] ?? "" };
  });
  const items = tiles.map((tile) => tile.item);
  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const known = new Set(byId.keys());

  const narrowing = Object.fromEntries(FACETS.map((facet) => [facet, facetNarrows(items, facet)])) as Record<FacetId, boolean>;
  // A hidden dropdown has no option to clear, so a hash that selects one of its values is dropped like an unknown value.
  const vocabulary = Object.fromEntries(FACETS.map((facet) => [facet, narrowing[facet] ? facetValues(items, facet) : new Set<string>()])) as Record<FacetId, Set<string>>;
  // An option for a value no exercise has would only ever show 0, so it is left out. So is a dropdown that cannot narrow the list.
  for (const option of options) option.closest("label")!.hidden = !vocabulary[option.dataset["facet"] as FacetId].has(option.dataset["value"] ?? "");
  for (const menu of menus) menu.element.hidden = !narrowing[menu.facet];

  let range = loadRange();
  let filters: Filters = emptyFilters();
  let tab: TabId = "exercises";
  /** The starred exercises the library has, in starred order, and the copies of their tiles that the Favourites tab shows. */
  let starred: string[] = [];
  let favouriteTiles: { element: HTMLElement; item: Item }[] = [];
  let saved: MyExercise[] = [];
  let ownRoutines: UserRoutine[] = [];

  const width = () => (range ? range.high - range.low : undefined);
  const read = () => sanitize(parseHash(location.hash), vocabulary, range !== undefined);

  const render = () => {
    const w = width();
    const showsTiles = tab === "exercises" || tab === "favourites";
    const noFavourites = tab === "favourites" && starred.length === 0;
    // The Favourites tab counts and filters only its own tiles.
    const scope = tab === "favourites" ? favouriteTiles : tiles;
    const scoped = scope.map((tile) => tile.item);
    fitsButton.hidden = range === undefined;
    for (const option of options) {
      const facet = option.dataset["facet"] as FacetId;
      const value = option.dataset["value"] ?? "";
      const count = chipCount(scoped, filters, w, facet, value);
      option.checked = filters.facets[facet]?.includes(value) ?? false;
      option.closest("label")?.classList.toggle("is-zero", count === 0 && !option.checked);
      must(option.closest("label")!, "[data-count]").textContent = String(count);
    }
    for (const menu of menus) {
      const selected = filters.facets[menu.facet]?.length ?? 0;
      menu.badge.hidden = selected === 0;
      menu.badge.textContent = String(selected);
      menu.announce.textContent = selected === 0 ? "" : t("filtersActive", { n: selected });
    }
    if (w !== undefined) {
      const fits = fitsCount(scoped, filters, w);
      fitsButton.setAttribute("aria-pressed", String(filters.fits));
      fitsButton.classList.toggle("is-zero", fits === 0 && !filters.fits);
      must(fitsButton, "[data-count]").textContent = String(fits);
    }
    if (search.value !== filters.query) search.value = filters.query;

    let shown = 0;
    for (const { element, item } of scope) {
      const visible = matches(item, filters, w);
      element.hidden = !visible;
      if (visible) shown++;
    }
    for (const category of categories) category.hidden = tab !== "exercises" || category.querySelector("[data-exercise]:not([hidden])") === null;
    routineList.hidden = tab !== "routines";
    favouriteList.hidden = tab !== "favourites" || starred.length === 0;
    emptyFavourites.hidden = !noFavourites;
    emptyRoutines.hidden = tab !== "routines" || ownRoutines.length > 0;
    mineList.hidden = tab !== "mine" || saved.length === 0;
    emptyMine.hidden = tab !== "mine" || saved.length > 0;
    if (mineGallery) mineGallery.hidden = tab !== "mine";
    bar.hidden = !showsTiles || noFavourites;
    legend.hidden = !showsTiles;
    empty.hidden = !showsTiles || noFavourites || shown > 0;
    // A live region says again whatever is written to it, so a star or a toggle that leaves the count as it was must not rewrite it.
    const count = t("filterCount", { shown, total: scope.length });
    if (status.textContent !== count) status.textContent = count;
    for (const button of tabButtons) {
      const id = button.dataset["tab"] as TabId;
      const selected = id === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected) panel.setAttribute("aria-labelledby", button.id);
      const count = { exercises: tiles.length, routines: routineList.children.length, favourites: starred.length, mine: saved.length }[id];
      must(button, "[data-tab-count]").textContent = String(count);
    }
    for (const clear of clears) clear.hidden = !isActive(filters);
    active.hidden = !isActive(filters);
    activeChips.replaceChildren(
      ...FACETS.flatMap((facet) => (filters.facets[facet] ?? []).map((value) => chip(facet, value, toggled(filters, facet, value)))),
      ...(filters.fits ? [chip("fits", "", { ...filters, fits: false })] : []),
    );
  };

  /** A removable chip for one active value. Pressing it commits `without`, the filters minus that value. */
  const chip = (facet: FacetId | "fits", value: string, without: Filters): HTMLLIElement => {
    const label = facet === "fits" ? t("fitsMyRange") : (labels.get(`${facet}=${value}`) ?? value);
    const group = facet === "fits" ? undefined : menus.find((menu) => menu.facet === facet)?.panel.getAttribute("aria-label");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "facet-chip";
    button.setAttribute("aria-label", t("removeFilter", { name: group ? `${group}: ${label}` : label }));
    const text = document.createElement("span");
    text.textContent = label;
    const cross = document.createElement("span");
    cross.setAttribute("aria-hidden", "true");
    cross.textContent = "×";
    button.append(text, cross);
    button.addEventListener("click", () => {
      const at = [...activeChips.querySelectorAll("button")].indexOf(button);
      commit(without, "push");
      const left = [...activeChips.querySelectorAll("button")];
      (left[Math.min(at, left.length - 1)] ?? search).focus();
    });
    const item = document.createElement("li");
    item.append(button);
    return item;
  };

  /** Writes the filters to the URL and shows them. A change to an option adds a history entry; typing in the search box replaces it. */
  const commit = (next: Filters, mode: "push" | "replace") => {
    filters = next;
    const hash = formatHash(next);
    const url = `${location.pathname}${location.search}${hash === "" ? "" : `#${hash}`}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history[mode === "push" ? "pushState" : "replaceState"](null, "", url);
    render();
  };

  /** Makes the starred list `ids`, and the copies of the tiles of the exercises still in the library follow it. */
  const setStarred = (ids: readonly string[]) => {
    starred = knownFavourites(ids, known);
    favouriteTiles = starred.map((id) => {
      const source = byId.get(id) as (typeof tiles)[number];
      const element = source.element.cloneNode(true) as HTMLElement;
      element.hidden = false;
      // A tile takes its colours from its category's section, which a copy in the Favourites list is not inside.
      const style = source.element.closest("[data-category]")?.getAttribute("style");
      if (style) element.setAttribute("style", style);
      return { element, item: source.item };
    });
    favouriteList.replaceChildren(...favouriteTiles.map((tile) => tile.element));
    syncStars(ids);
  };

  const mineTile = (entry: MyExercise): HTMLLIElement => {
    const item = document.createElement("li");
    item.className = "tile tile-mine";
    const when = document.createElement("time");
    when.className = "label";
    when.dateTime = entry.savedAt;
    when.textContent = t("savedAt", { when: new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.savedAt)) });
    const title = document.createElement("a");
    title.className = "tile-title";
    title.href = `${mineList.dataset["editor"] ?? ""}${mineQuery(entry.id)}`;
    title.textContent = entry.title === "" ? entry.id : entry.title;
    const foot = document.createElement("span");
    foot.className = "tile-foot";
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.setAttribute("aria-hidden", "true");
    chip.textContent = `${t("openInEditor")} ▸`;
    foot.append(chip);
    const menu = shareMenu.content.querySelector<HTMLElement>("[data-share-menu]")?.cloneNode(true) as HTMLElement | undefined;
    if (menu) {
      foot.append(menu);
      // A saved exercise is the singer's own, so suggesting it is a new exercise, not a fix. It parsed when it was saved.
      mountShareMenu(menu, "mine", {
        t,
        link: () => shareLink(`${location.origin}${mineList.dataset["editor"] ?? ""}`, entry.text),
        issue: () => issueLink(entry.text, undefined, entry.title),
        publish: () => ({ text: entry.text }),
      });
      // Every tile has one: the name says which exercise it shares.
      menu.querySelector("[data-share-button]")?.setAttribute("aria-label", t("shareLabel", { title: entry.title === "" ? entry.id : entry.title }));
    }
    item.append(when, title, foot);
    item.dataset["mineId"] = entry.id;
    return item;
  };

  /** The card of one of the singer's routines: how many of its exercises the library has, a link that plays it and one that edits it. */
  const routineTile = (routine: UserRoutine): HTMLLIElement => {
    const item = document.createElement("li");
    item.className = "tile tile-routine";
    item.dataset["userRoutine"] = "";
    const count = exerciseCount({ ...routine, items: routine.items.filter((entry) => entry.kind === "pause" || known.has(entry.id)) });
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = `${t("routineMine")} · ${count === 1 ? t("routineExercise") : t("routineExercises", { n: count })}`;
    const title = document.createElement("a");
    title.className = "tile-title";
    title.href = `${routineList.dataset["play"] ?? ""}${routineQuery(routine.id)}`;
    title.textContent = routine.title;
    const foot = document.createElement("span");
    foot.className = "tile-foot";
    const sing = document.createElement("span");
    sing.className = "chip";
    sing.setAttribute("aria-hidden", "true");
    sing.textContent = `${t("sing")} ▸`;
    const edit = document.createElement("a");
    edit.className = "tile-edit";
    edit.href = `${routineList.dataset["edit"] ?? ""}${routineQuery(routine.id)}`;
    edit.textContent = t("routineEditLink");
    edit.setAttribute("aria-label", t("routineEditLabel", { title: routine.title }));
    foot.append(sing, edit);
    item.append(label, title, foot);
    return item;
  };

  /** Reads what the device holds that the tabs show: the starred ids, the saved exercises and the singer's routines. */
  const refreshData = () => {
    ownRoutines = loadRoutines();
    for (const own of routineList.querySelectorAll("[data-user-routine]")) own.remove();
    routineList.append(...ownRoutines.map(routineTile));
    saved = newestFirst(loadMyExercises());
    mineList.replaceChildren(...saved.map(mineTile));
    setStarred(loadFavourites());
  };

  const restore = () => {
    range = loadRange();
    filters = read();
    tab = tabOf(location.search);
    refreshData();
    render();
  };

  /** Shows `next` and gives it its own history entry, so back returns to the tab before. */
  const selectTab = (next: TabId) => {
    if (next === tab) return;
    tab = next;
    history.pushState(null, "", `${location.pathname}${searchWithTab(location.search, next)}${location.hash}`);
    refreshData();
    render();
  };

  // Arrow keys, Home and End move the focus along the tabs; a tab is chosen with Enter or Space (a click), so that moving
  // through them does not fill the history.
  for (const button of tabButtons) {
    button.addEventListener("click", () => selectTab(button.dataset["tab"] as TabId));
    button.addEventListener("keydown", (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const to = tabAfter(button.dataset["tab"] as TabId, event.key);
      if (to === undefined) return;
      event.preventDefault();
      tabButtons.find((other) => other.dataset["tab"] === to)?.focus();
    });
  }

  // Unstarring on the Favourites tab takes the tile away, so the focus moves to the tile now at its place, or to the tab.
  startStars((ids) => {
    const before = starred;
    setStarred(ids);
    render();
    if (tab !== "favourites") return;
    const gone = before.findIndex((id) => !starred.includes(id));
    if (gone < 0) return;
    const left = favouriteTiles.filter((tile) => !tile.element.hidden);
    const next = left[Math.min(gone, left.length - 1)]?.element.querySelector<HTMLElement>("[data-star]");
    (next ?? tabButtons.find((button) => button.dataset["tab"] === "favourites"))?.focus();
  });

  const setOpen = (menu: (typeof menus)[number], open: boolean) => {
    menu.button.setAttribute("aria-expanded", String(open));
    menu.panel.hidden = !open;
  };
  const closeAll = (except?: (typeof menus)[number]) => {
    for (const menu of menus) if (menu !== except && !menu.panel.hidden) setOpen(menu, false);
  };
  const shownOptions = (menu: (typeof menus)[number]) => [...menu.panel.querySelectorAll<HTMLInputElement>("input")].filter((option) => !option.closest("label")!.hidden);

  for (const menu of menus) {
    setOpen(menu, false);
    menu.button.addEventListener("click", () => {
      const open = menu.button.getAttribute("aria-expanded") !== "true";
      closeAll(menu);
      setOpen(menu, open);
    });
    menu.element.addEventListener("keydown", (event) => {
      const choices = shownOptions(menu);
      if (event.target === menu.button && event.key === "ArrowDown") {
        event.preventDefault();
        closeAll(menu);
        setOpen(menu, true);
        choices[0]?.focus();
        return;
      }
      const at = choices.indexOf(event.target as HTMLInputElement);
      if (at < 0) return;
      const move = { ArrowDown: (at + 1) % choices.length, ArrowUp: (at - 1 + choices.length) % choices.length, Home: 0, End: choices.length - 1 }[event.key];
      if (move !== undefined) {
        event.preventDefault();
        choices[move]?.focus();
      } else if (event.key === "Enter") {
        event.preventDefault();
        choices[at]?.click();
      }
    });
    // Tabbing out of the dropdown closes it. A null target (a click on something that cannot take focus) is left to the outside-click handler below.
    menu.element.addEventListener("focusout", (event) => {
      if (event.relatedTarget instanceof Node && !menu.element.contains(event.relatedTarget)) setOpen(menu, false);
    });
  }
  // Escape is heard on the document, not the dropdown: Safari and Firefox on macOS do not focus a button or label on a mouse click, so the key goes to the body.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const menu of menus) {
      if (menu.panel.hidden) continue;
      const inside = event.target instanceof Node && menu.element.contains(event.target);
      setOpen(menu, false);
      if (inside || event.target === document.body) {
        event.preventDefault();
        menu.button.focus();
      }
    }
  });
  document.addEventListener("click", (event) => {
    for (const menu of menus) if (!menu.panel.hidden && !(event.target instanceof Node && menu.element.contains(event.target))) setOpen(menu, false);
  });

  for (const option of options) {
    option.addEventListener("change", () => commit(toggled(filters, option.dataset["facet"] as FacetId, option.dataset["value"] ?? ""), "push"));
  }
  fitsButton.addEventListener("click", () => commit({ ...filters, fits: !filters.fits }, "push"));
  search.addEventListener("input", () => commit({ ...filters, query: search.value.trim() === "" ? "" : search.value }, "replace"));
  for (const clear of clears) {
    clear.addEventListener("click", () => {
      commit(emptyFilters(), "push");
      search.focus();
    });
  }
  window.addEventListener("popstate", restore);
  window.addEventListener("hashchange", restore);
  // Coming back from My range with the page cached: the saved range may have changed.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) restore();
  });

  rememberLibrary();
  tabBar.hidden = false;
  restore();
}

const bar = document.querySelector<HTMLElement>("[data-filters]");
if (bar) start(bar);
