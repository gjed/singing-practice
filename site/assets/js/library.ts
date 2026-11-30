import { activeCount, chipCount, emptyFilters, FACETS, facetNarrows, facetValues, fitsCount, formatHash, isActive, matches, parseHash, sanitize, toggled } from "./filters";
import type { FacetId, Filters, Item } from "./filters";
import { disclosure } from "./disclosure";
import { t } from "./i18n";
import { loadRange } from "./range";

/*
 * The library page's filter bar. Hugo renders every tile with its facet values in data attributes, so the page
 * is complete without this script; the script reveals the bar and hides the tiles that do not match. The
 * filters live in the URL hash and are read back on load, on back and forward, and when the hash is edited.
 * Nothing here evaluates text: values only ever select elements or compare as strings.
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
  const toggle = must<HTMLButtonElement>(bar, "[data-filters-toggle]");
  const toggleCount = must<HTMLElement>(toggle, "[data-filters-count]");
  const toggleActive = must<HTMLElement>(toggle, "[data-filters-active]");
  const fitsGroup = must<HTMLElement>(bar, "[data-fits-group]");
  const fitsChip = must<HTMLButtonElement>(fitsGroup, "[data-fits]");
  const clears = document.querySelectorAll<HTMLButtonElement>("[data-clear]");
  const empty = must<HTMLElement>(document, "[data-empty]");
  const categories = [...document.querySelectorAll<HTMLElement>("[data-category]")];
  const chips = [...bar.querySelectorAll<HTMLButtonElement>("button[data-facet]")];

  const tiles = [...document.querySelectorAll<HTMLElement>("[data-exercise]")].map((element) => {
    const { dataset } = element;
    const item: Item = {
      facets: Object.fromEntries(FACETS.map((facet) => [facet, listOf(dataset[facet])])) as Record<FacetId, string[]>,
      lowest: Number(dataset["lowest"]),
      highest: Number(dataset["highest"]),
      text: dataset["text"] ?? "",
    };
    return { element, item };
  });
  const items = tiles.map((tile) => tile.item);

  const narrowing = Object.fromEntries(FACETS.map((facet) => [facet, facetNarrows(items, facet)])) as Record<FacetId, boolean>;
  // A hidden group has no chip to release, so a hash that selects one of its values is dropped like an unknown value.
  const vocabulary = Object.fromEntries(FACETS.map((facet) => [facet, narrowing[facet] ? facetValues(items, facet) : new Set<string>()])) as Record<FacetId, Set<string>>;
  // A chip for a value no exercise has would only ever show 0, so it is left out. So is a group that cannot narrow the list.
  for (const chip of chips) chip.hidden = !vocabulary[chip.dataset["facet"] as FacetId].has(chip.dataset["value"] ?? "");
  for (const group of bar.querySelectorAll<HTMLElement>("[data-group]")) group.hidden = !narrowing[group.dataset["group"] as FacetId];

  let range = loadRange();
  let filters: Filters = emptyFilters();

  const width = () => (range ? range.high - range.low : undefined);
  const read = () => sanitize(parseHash(location.hash), vocabulary, range !== undefined);

  const render = () => {
    const w = width();
    fitsGroup.hidden = range === undefined;
    for (const chip of chips) {
      const facet = chip.dataset["facet"] as FacetId;
      const value = chip.dataset["value"] ?? "";
      const count = chipCount(items, filters, w, facet, value);
      chip.setAttribute("aria-pressed", String(filters.facets[facet]?.includes(value) ?? false));
      chip.classList.toggle("is-zero", count === 0);
      must(chip, "[data-count]").textContent = String(count);
    }
    if (w !== undefined) {
      fitsChip.setAttribute("aria-pressed", String(filters.fits));
      fitsChip.classList.toggle("is-zero", fitsCount(items, filters, w) === 0);
      must(fitsChip, "[data-count]").textContent = String(fitsCount(items, filters, w));
    }
    if (search.value !== filters.query) search.value = filters.query;

    let shown = 0;
    for (const { element, item } of tiles) {
      const visible = matches(item, filters, w);
      element.hidden = !visible;
      if (visible) shown++;
    }
    for (const category of categories) category.hidden = category.querySelector("[data-exercise]:not([hidden])") === null;
    empty.hidden = shown > 0;
    status.textContent = t("filterCount", { shown, total: tiles.length });
    for (const clear of clears) clear.hidden = !isActive(filters);
    const active = activeCount(filters);
    toggleCount.hidden = active === 0;
    toggleCount.textContent = String(active);
    toggleActive.textContent = active === 0 ? "" : t("filtersActive", { n: active });
  };

  disclosure(toggle, must(bar, "[data-filter-groups]"), bar);

  /** Writes the filters to the URL and shows them. A chip press adds a history entry; typing in the search box replaces it. */
  const commit = (next: Filters, mode: "push" | "replace") => {
    filters = next;
    const hash = formatHash(next);
    const url = `${location.pathname}${location.search}${hash === "" ? "" : `#${hash}`}`;
    if (url !== `${location.pathname}${location.search}${location.hash}`) history[mode === "push" ? "pushState" : "replaceState"](null, "", url);
    render();
  };

  const restore = () => {
    range = loadRange();
    filters = read();
    render();
  };

  for (const chip of chips) {
    chip.addEventListener("click", () => commit(toggled(filters, chip.dataset["facet"] as FacetId, chip.dataset["value"] ?? ""), "push"));
  }
  fitsChip.addEventListener("click", () => commit({ ...filters, fits: !filters.fits }, "push"));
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

  bar.hidden = false;
  restore();
}

const bar = document.querySelector<HTMLElement>("[data-filters]");
if (bar) start(bar);
