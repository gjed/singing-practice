import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { followNudge, hasSavedItem, keepFocus, nudgeShown } from "../assets/js/account-nudge";
import type { Account } from "../assets/js/account-nudge";
import type { Session } from "../assets/js/auth";
import { addCheckin } from "../assets/js/checkin";
import type { CheckinRecord } from "../assets/js/checkin";
import { toggleFavourite } from "../assets/js/favourites";
import { loadNudgeDismissed, saveNudgeDismissed, isNudgeDismissed } from "../assets/js/nudge-dismissed";
import { saveMyExercise } from "../assets/js/storage";
import { KEYS } from "../assets/js/store-keys";

const OUT: Session = { signedIn: false };
const IN: Session = { signedIn: true, email: "singer@example.test", expiresAt: 1 };

function memory(entries: Record<string, string> = {}, refuse = false) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => {
      if (refuse) throw new Error("quota");
      map.set(key, value);
    },
  };
}

const CHECKIN: CheckinRecord = {
  at: "2026-03-01T10:20:30.000Z",
  played: "warm-up/siren",
  rating: "comfortable",
  items: [{ id: "warm-up/siren", tempo: 100, start: "C3", end: "C4", direction: "up", lowest: "C3", highest: "G4" }],
};
const SIREN = "{title: Siren}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 5 3 | 1:2 r:2\n";

/** auth.ts as the banner sees it: a session that can be read and followed, and nothing that signs in or asks the pool for a token. */
function account(first: Session) {
  let current = first;
  const listeners: ((session: Session) => void)[] = [];
  const api = {
    getSession: vi.fn(() => current),
    onChange: vi.fn((listener: (session: Session) => void) => {
      listeners.push(listener);
      return () => undefined;
    }),
  } satisfies Account;
  return {
    api,
    change: (next: Session) => {
      current = next;
      for (const listener of listeners) listener(next);
    },
  };
}

/** The banner of a page: hidden as written, with the flag on a storage of its own. */
function page(options: { session?: Session; saved?: boolean; storage?: ReturnType<typeof memory>; own?: () => boolean } = {}) {
  const storage = options.storage ?? memory();
  const root = { hidden: true as boolean | string };
  const writes: (boolean | string)[] = [];
  const watched = {
    get hidden() {
      return root.hidden;
    },
    set hidden(value: boolean | string) {
      writes.push(value);
      root.hidden = value;
    },
  };
  const who = account(options.session ?? OUT);
  const saved = vi.fn(() => Promise.resolve(options.saved ?? true));
  const nudge = followNudge(watched, who.api, { load: () => loadNudgeDismissed(storage), save: () => saveNudgeDismissed(storage) }, saved, options.own);
  return { root, nudge, who, storage, saved, writes };
}

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("when the account banner is shown", () => {
  it("only for a signed-out visitor with something saved, who has not dismissed it, on a page with no prompt of its own", () => {
    const base = { saved: true, dismissed: false, signedIn: false, ownPrompt: false };
    expect(nudgeShown(base)).toBe(true);
    expect(nudgeShown({ ...base, saved: false })).toBe(false);
    expect(nudgeShown({ ...base, dismissed: true })).toBe(false);
    expect(nudgeShown({ ...base, signedIn: true })).toBe(false);
    expect(nudgeShown({ ...base, ownPrompt: true })).toBe(false);
  });

  it("does not show on a visit that has nothing saved", async () => {
    const { root } = page({ saved: false });
    await settled();
    expect(root.hidden).toBe(true);
  });

  it("shows once something is saved, and not before it is known", async () => {
    const { root } = page();
    expect(root.hidden).toBe(true);
    await settled();
    expect(root.hidden).toBe(false);
  });

  it("does not show to a signed-in visitor, and does not read what is saved for one", async () => {
    const { root, saved } = page({ session: IN });
    await settled();
    expect(root.hidden).toBe(true);
    expect(saved).not.toHaveBeenCalled();
  });

  it("does not read what is saved for a visitor who has dismissed it", async () => {
    const { root, saved } = page({ storage: memory({ [KEYS.accountNudge]: "true" }) });
    await settled();
    expect(root.hidden).toBe(true);
    expect(saved).not.toHaveBeenCalled();
  });

  it("is gone for good once dismissed, and a later page starts without it", async () => {
    const first = page();
    await settled();
    first.nudge.dismiss();
    expect(first.root.hidden).toBe(true);
    expect(first.storage.map.get(KEYS.accountNudge)).toBe("true");
    const next = page({ storage: first.storage });
    await settled();
    expect(next.root.hidden).toBe(true);
  });

  it("is gone when the visitor signs in, in this tab or another, and does not come back when they sign out", async () => {
    const { root, who, storage } = page();
    await settled();
    who.change(IN);
    expect(root.hidden).toBe(true);
    expect(storage.map.get(KEYS.accountNudge)).toBe("true");
    who.change(OUT);
    expect(root.hidden).toBe(true);
  });

  it("is kept out of the way of a page's own prompt, and comes back when that goes, without writing what has not changed", async () => {
    let own = true;
    const { root, nudge, writes } = page({ own: () => own });
    await settled();
    expect(root.hidden).toBe(true);
    own = false;
    nudge.render();
    expect(root.hidden).toBe(false);
    nudge.render();
    nudge.render();
    expect(writes).toEqual([false]);
  });

  it("follows the stored flag again when the page comes back from the cache", async () => {
    const { root, nudge, storage } = page();
    await settled();
    expect(root.hidden).toBe(false);
    saveNudgeDismissed(storage);
    nudge.refresh();
    expect(root.hidden).toBe(true);
  });

  it("stays dismissed for the page when the browser would not keep the flag", async () => {
    const { root, nudge } = page({ storage: memory({}, true) });
    await settled();
    nudge.dismiss();
    expect(root.hidden).toBe(true);
  });

  it("never asks the session for more than a read", async () => {
    const { who } = page();
    await settled();
    expect(Object.keys(who.api).sort()).toEqual(["getSession", "onChange"]);
  });

  it("is hidden, not thrown, when what is saved cannot be read", async () => {
    const root = { hidden: true as boolean | string };
    followNudge(root, account(OUT).api, { load: () => false, save: () => true }, () => Promise.reject(new Error("blocked")));
    await settled();
    expect(root.hidden).toBe(true);
  });
});

describe("where the focus goes when the banner is dismissed", () => {
  const landing = () => {
    const calls: string[] = [];
    return { calls, setAttribute: (name: string, value: string) => void calls.push(`${name}=${value}`), focus: (options?: { preventScroll: boolean }) => void calls.push(`focus ${JSON.stringify(options)}`) };
  };

  it("is the main area, without scrolling, when the close button had it", () => {
    const main = landing();
    keepFocus(true, main);
    expect(main.calls).toEqual(["tabindex=-1", 'focus {"preventScroll":true}']);
  });

  it("is left alone when the focus was elsewhere, as when the buttons of the banner were used with a pointer, and when there is no main area", () => {
    const main = landing();
    keepFocus(false, main);
    expect(main.calls).toEqual([]);
    expect(() => keepFocus(true, null)).not.toThrow();
  });
});

describe("what counts as saved", () => {
  it("is nothing on a fresh device", async () => {
    expect(await hasSavedItem(memory(), new IDBFactory())).toBe(false);
  });

  it("is a first favourite", async () => {
    const storage = memory();
    toggleFavourite("warm-up/siren", storage);
    expect(await hasSavedItem(storage, new IDBFactory())).toBe(true);
  });

  it("is not a favourite that was starred and unstarred", async () => {
    const storage = memory();
    toggleFavourite("warm-up/siren", storage);
    toggleFavourite("warm-up/siren", storage);
    expect(await hasSavedItem(storage, new IDBFactory())).toBe(false);
  });

  it("is an exercise saved from the editor", async () => {
    const storage = memory();
    expect(saveMyExercise(SIREN, new Date(), storage).ok).toBe(true);
    expect(await hasSavedItem(storage, new IDBFactory())).toBe(true);
  });

  it("is a check-in, which is kept in IndexedDB", async () => {
    const [storage, idb] = [memory(), new IDBFactory()];
    expect(await addCheckin(CHECKIN, storage, idb)).toBe(true);
    expect(await hasSavedItem(storage, idb)).toBe(true);
  });

  it("is a check-in that an older version kept in localStorage", async () => {
    const storage = memory({ [KEYS.checkins]: JSON.stringify([CHECKIN]) });
    expect(await hasSavedItem(storage, new IDBFactory())).toBe(true);
  });

  it("is nothing for what cannot be read as a list", async () => {
    const storage = memory({ [KEYS.favourites]: "{not json", [KEYS.myExercises]: '{"a":1}' });
    expect(await hasSavedItem(storage, new IDBFactory())).toBe(false);
  });
});

describe("the flag that ends the banner", () => {
  it("is a boolean", () => {
    expect(isNudgeDismissed(true)).toBe(true);
    expect(isNudgeDismissed(false)).toBe(true);
    for (const value of ["true", 1, null, undefined, {}, []]) expect(isNudgeDismissed(value), String(value)).toBe(false);
  });

  it("is not set until it is saved, under its own key", () => {
    const storage = memory();
    expect(loadNudgeDismissed(storage)).toBe(false);
    expect(saveNudgeDismissed(storage)).toBe(true);
    expect(storage.map.get(KEYS.accountNudge)).toBe("true");
    expect(loadNudgeDismissed(storage)).toBe(true);
  });

  it("is not set for a value that is not a boolean or not JSON, and when the browser will not give localStorage", () => {
    for (const raw of ["yes", "1", "null", '{"a":true}', "{not json", ""]) expect(loadNudgeDismissed(memory({ [KEYS.accountNudge]: raw })), raw).toBe(false);
    expect(loadNudgeDismissed({ getItem: () => { throw new DOMException("denied", "SecurityError"); } })).toBe(false);
  });

  it("says when the browser did not keep it", () => {
    expect(saveNudgeDismissed(memory({}, true))).toBe(false);
  });
});
