/*
 * The trailing-edge write of the address bar, kept out of player.ts so it can be tested without a DOM.
 */

export interface AddressWriter {
  /** Writes `value` after `delay` ms with no further call; a call before then replaces it. */
  schedule(value: string): void;
  /** Writes a waiting value now. */
  flush(): void;
}

/**
 * Coalesces writes to the address bar. A held key or a dragged slider changes the panel dozens of times a second,
 * and Safari throws once `history.replaceState` runs about 100 times in 30 seconds, after which the address no
 * longer follows the panel. Only the last value of a burst is written; `flush` writes it at once (the page is
 * being left). A write that throws is dropped: the run does not depend on the address.
 */
export function createAddressWriter(write: (value: string) => void, delay = 250): AddressWriter {
  let waiting: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const value = waiting;
    waiting = undefined;
    if (value === undefined) return;
    try {
      write(value);
    } catch {
      // The settings are in force; only the address misses this change.
    }
  }

  return {
    schedule(value) {
      waiting = value;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
  };
}
