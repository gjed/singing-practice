import { chipCount, emptyFilters, FACETS, facetNarrows, facetValues, fitsCount, formatHash, isActive, matches, parseHash, sanitize, toggled } from "./filters";
import type { FacetId, Filters, Item } from "./filters";
import { t } from "./i18n";
import { loadRange } from "./range";

/*
 * The library page's filter bar: a dropdown button per facet, each opening a group of checkboxes, and a "Fits my range"
 * toggle. Hugo renders every tile with its facet values in data attributes, so the page is complete without this
 * script; the script reveals the bar and hides the tiles that do not match. The filters live in the URL hash and are
 * read back on load, on back and forward, and when the hash is edited. The active values are listed as removable chips
 * under the bar. Nothing here evaluates text: values only ever select elements or compare as strings.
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
    return { element, item };
  });
  const items = tiles.map((tile) => tile.item);

  const narrowing = Object.fromEntries(FACETS.map((facet) => [facet, facetNarrows(items, facet)])) as Record<FacetId, boolean>;
  // A hidden dropdown has no option to clear, so a hash that selects one of its values is dropped like an unknown value.
  const vocabulary = Object.fromEntries(FACETS.map((facet) => [facet, narrowing[facet] ? facetValues(items, facet) : new Set<string>()])) as Record<FacetId, Set<string>>;
  // An option for a value no exercise has would only ever show 0, so it is left out. So is a dropdown that cannot narrow the list.
  for (const option of options) option.closest("label")!.hidden = !vocabulary[option.dataset["facet"] as FacetId].has(option.dataset["value"] ?? "");
  for (const menu of menus) menu.element.hidden = !narrowing[menu.facet];

  let range = loadRange();
  let filters: Filters = emptyFilters();

  const width = () => (range ? range.high - range.low : undefined);
  const read = () => sanitize(parseHash(location.hash), vocabulary, range !== undefined);

  const render = () => {
    const w = width();
    fitsButton.hidden = range === undefined;
    for (const option of options) {
      const facet = option.dataset["facet"] as FacetId;
      const value = option.dataset["value"] ?? "";
      const count = chipCount(items, filters, w, facet, value);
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
      const fits = fitsCount(items, filters, w);
      fitsButton.setAttribute("aria-pressed", String(filters.fits));
      fitsButton.classList.toggle("is-zero", fits === 0 && !filters.fits);
      must(fitsButton, "[data-count]").textContent = String(fits);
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

  const restore = () => {
    range = loadRange();
    filters = read();
    render();
  };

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

  bar.hidden = false;
  restore();
}

const bar = document.querySelector<HTMLElement>("[data-filters]");
if (bar) start(bar);
