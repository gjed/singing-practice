/*
 * A button that folds a panel away on phones: the filters on the library page, the appearance controls in the
 * masthead. The state is `aria-expanded` on the button and `data-open` on `owner`, which the stylesheet reads
 * (only on a phone; wider screens always show the panel and hide the button). Escape inside the panel, or on the
 * button, closes it and puts focus back on the button, so a keyboard user is never left on something that vanished.
 */

export interface Disclosure {
  open: () => void;
  close: () => void;
}

export function disclosure(button: HTMLElement, panel: HTMLElement, owner: HTMLElement): Disclosure {
  const set = (open: boolean): void => {
    button.setAttribute("aria-expanded", String(open));
    owner.toggleAttribute("data-open", open);
  };
  set(false);

  button.addEventListener("click", () => set(button.getAttribute("aria-expanded") !== "true"));
  owner.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || button.getAttribute("aria-expanded") !== "true") return;
    if (!(event.target instanceof Node) || (event.target !== button && !panel.contains(event.target))) return;
    set(false);
    button.focus();
  });

  return { open: () => set(true), close: () => set(false) };
}
