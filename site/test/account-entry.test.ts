import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { flashOnChange, followSession, sayArrival, showEntry, showMember, showPrompt } from "../assets/js/account-entry";
import type { Account, EntryView, Hideable } from "../assets/js/account-entry";
import type { Session } from "../assets/js/auth";
import { translator } from "../assets/js/i18n";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");

const strings = (lang: string): Record<string, string> =>
  Object.fromEntries(
    [...readFileSync(join(site, `i18n/${lang}.toml`), "utf8").matchAll(/^\[(\w+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, (match[2] as string).replace(/\\"/g, '"')]),
  );

const en = translator(strings("en"));
const OUT: Session = { signedIn: false };
const IN: Session = { signedIn: true, email: "singer@example.test", expiresAt: 1 };

function entry(focused = false) {
  const attributes = new Map<string, string>();
  const focus: string[] = [];
  const view = {
    root: { hidden: true },
    out: { hidden: false },
    signedIn: { hidden: true },
    email: { textContent: "" as string | null },
    link: { setAttribute: (key: string, value: string) => void attributes.set(key, value) },
    note: { textContent: "" as string | null },
    hasFocus: () => focused,
    focus: (state: "out" | "signedIn") => void focus.push(state),
  } satisfies EntryView;
  return { view, attributes, focus };
}

/** auth.ts as the entry sees it: a session that can be read and followed, and nothing that signs in or asks the pool for a token. */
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

describe("the account entry of the shell", () => {
  it("shows the way to sign in and to create an account to a visitor who is signed out, and not the link to the account", () => {
    const { view } = entry();
    showEntry(view, OUT, en);
    expect(view.root.hidden).toBe(false);
    expect(view.out.hidden).toBe(false);
    expect(view.signedIn.hidden).toBe(true);
  });

  it("shows the address of a signed-in visitor, with the whole address in the accessible name of the link to the account", () => {
    const { view, attributes } = entry();
    showEntry(view, IN, en);
    expect(view.out.hidden).toBe(true);
    expect(view.signedIn.hidden).toBe(false);
    expect(view.email.textContent).toBe("singer@example.test");
    expect(attributes.get("aria-label")).toBe("Signed in as singer@example.test");
  });

  it("says only that someone is signed in when the id token has no address, and does not make one up", () => {
    const { view, attributes } = entry();
    showEntry(view, { signedIn: true }, en);
    expect(view.email.textContent).toBe("Signed in");
    expect(attributes.get("aria-label")).toBe("Signed in");
  });

  it("is in Italian too", () => {
    const { view, attributes } = entry();
    showEntry(view, IN, translator(strings("it")));
    expect(attributes.get("aria-label")).toBe("Hai effettuato l'accesso come singer@example.test");
  });

  it("moves the focus to the control that takes the place of the one it hides, and moves nothing when the focus was elsewhere", () => {
    const here = entry(true);
    showEntry(here.view, IN, en);
    showEntry(here.view, OUT, en);
    expect(here.focus).toEqual(["signedIn", "out"]);
    const elsewhere = entry(false);
    showEntry(elsewhere.view, IN, en);
    expect(elsewhere.focus).toEqual([]);
  });

  it("stays out of the way of a page that shows its own signed-out prompt, and shows the address of a signed-in visitor all the same", () => {
    const { view } = entry();
    showEntry(view, OUT, en, true);
    expect(view.root.hidden).toBe(true);
    showEntry(view, IN, en, true);
    expect(view.root.hidden).toBe(false);
    expect(view.signedIn.hidden).toBe(false);
    showEntry(view, OUT, en);
    expect(view.root.hidden).toBe(false);
  });

  it("shows the prompt of Made by me and the gallery while signed out and takes it away once signed in", () => {
    const prompt: Hideable = { hidden: true };
    showPrompt(prompt, OUT);
    expect(prompt.hidden).toBe(false);
    showPrompt(prompt, IN);
    expect(prompt.hidden).toBe(true);
  });
});

describe("the page a sign-in comes back to", () => {
  const line = () => ({ textContent: "" as string | null });

  it("says who is signed in, in its status line, when the visitor has just come back from managed login", () => {
    const status = line();
    sayArrival(true, IN, status, en);
    expect(status.textContent).toBe("Signed in as singer@example.test");
  });

  it("says it in Italian too, and says only that someone is signed in when the id token has no address", () => {
    const status = line();
    sayArrival(true, IN, status, translator(strings("it")));
    expect(status.textContent).toBe("Hai effettuato l'accesso come singer@example.test");
    const bare = line();
    sayArrival(true, { signedIn: true }, bare, en);
    expect(bare.textContent).toBe("Signed in");
  });

  it("says nothing to a page that was only opened, nor when the session is not there any more, nor when it has no line", () => {
    const status = line();
    sayArrival(false, IN, status, en);
    sayArrival(true, OUT, status, en);
    sayArrival(true, IN, null, en);
    expect(status.textContent).toBe("");
  });

  it("has a status line on every page of the shell that has the script, and the card on Settings has its own", () => {
    const base = readFileSync(join(site, "layouts/baseof.html"), "utf8");
    expect(base).toMatch(/if and \$shell \.loginbaseurl \.clientid[^]*role="status" data-account-flash/);
    expect(readFileSync(join(site, "layouts/settings.html"), "utf8")).toMatch(/role="status"[^>]*data-account-status/);
  });
});

describe("the line at the head of the page when the session ends", () => {
  it("says that it ended where the entry's own note is not shown, once, and does not leave the arrival sentence saying someone is signed in", () => {
    expect(flashOnChange(true, OUT, true, false, en)).toBe("You are signed out on this device.");
    expect(flashOnChange(true, OUT, true, true, en)).toBe("");
    expect(flashOnChange(true, OUT, false, false, en)).toBe("");
    expect(flashOnChange(false, OUT, true, false, en)).toBe("");
    expect(flashOnChange(true, OUT, true, false, translator(strings("it")))).toBe("Sei uscito da questo dispositivo.");
  });

  it("leaves the line as it is when someone signs in", () => {
    expect(flashOnChange(false, IN, true, false, en)).toBeUndefined();
  });
});

describe("following the session", () => {
  it("starts from what is stored, and changes with the session without a reload, in every entry and prompt", () => {
    const a = account(OUT);
    const side = entry();
    const bar = entry();
    const prompt: Hideable = { hidden: true };
    followSession(a.api, { entries: [side.view, bar.view], prompts: [prompt] }, en);
    expect(side.view.signedIn.hidden).toBe(true);
    expect(prompt.hidden).toBe(false);
    a.change(IN);
    for (const { view } of [side, bar]) {
      expect(view.signedIn.hidden).toBe(false);
      expect(view.out.hidden).toBe(true);
      expect(view.email.textContent).toBe("singer@example.test");
    }
    expect(prompt.hidden).toBe(true);
    a.change(OUT);
    expect(side.view.out.hidden).toBe(false);
    expect(bar.view.signedIn.hidden).toBe(true);
    expect(prompt.hidden).toBe(false);
  });

  it("is signed in at once for a page that opens with a session stored", () => {
    const a = account(IN);
    const { view } = entry();
    followSession(a.api, { entries: [view], prompts: [] }, en);
    expect(view.signedIn.hidden).toBe(false);
    expect(view.email.textContent).toBe("singer@example.test");
  });

  it("says once that the session ended when it ends while the page is open, and says nothing at the start or after signing in", () => {
    const a = account(IN);
    const { view } = entry();
    followSession(a.api, { entries: [view], prompts: [] }, en);
    expect(view.note.textContent).toBe("");
    a.change(OUT);
    expect(view.note.textContent).toBe("You are signed out on this device.");
    a.change(IN);
    expect(view.note.textContent).toBe("");
  });

  it("shows the stored session again, quietly, for a page restored from the back/forward cache that missed the storage events", () => {
    const a = account(OUT);
    const side = entry();
    const prompt: Hideable = { hidden: true };
    const resync = followSession(a.api, { entries: [side.view], prompts: [prompt] }, en);
    // The session changed while the page was in the cache: no listener ran.
    a.api.getSession.mockReturnValue(IN);
    expect(side.view.signedIn.hidden).toBe(true);
    resync();
    expect(side.view.signedIn.hidden).toBe(false);
    expect(side.view.email.textContent).toBe("singer@example.test");
    expect(prompt.hidden).toBe(true);
    a.api.getSession.mockReturnValue(OUT);
    resync();
    expect(side.view.out.hidden).toBe(false);
    expect(prompt.hidden).toBe(false);
    expect(side.view.note.textContent).toBe("");
  });

  it("takes what resync showed as the state to compare with, so the next change is told from it", () => {
    const a = account(OUT);
    const { view } = entry();
    const resync = followSession(a.api, { entries: [view], prompts: [] }, en);
    a.api.getSession.mockReturnValue(IN);
    resync();
    a.change(OUT);
    expect(view.note.textContent).toBe("You are signed out on this device.");
  });

  it("leaves the saying to the Account section of Settings when the page has it", () => {
    const a = account(IN);
    const { view } = entry();
    followSession(a.api, { entries: [view], prompts: [] }, en, false);
    a.change(OUT);
    expect(view.note.textContent).toBe("");
  });

  it("shows one prompt on a screen: the entry is hidden while the page shows its own, and back when the page stops showing it", () => {
    const a = account(OUT);
    const side = entry();
    const prompt: Hideable = { hidden: true };
    let own = true;
    let changed = () => undefined as void;
    followSession(a.api, { entries: [side.view], prompts: [prompt] }, en, true, () => own, (call) => (changed = call));
    expect(side.view.root.hidden).toBe(true);
    // The Made by me tab is closed: the page's prompt is no longer shown.
    own = false;
    changed();
    expect(side.view.root.hidden).toBe(false);
    own = true;
    changed();
    expect(side.view.root.hidden).toBe(true);
    // Signed in, the prompt is gone and the entry with the address is shown.
    a.change(IN);
    own = false;
    changed();
    expect(side.view.root.hidden).toBe(false);
    expect(side.view.signedIn.hidden).toBe(false);
  });

  it("writes `hidden` only when it changes, since a watcher of the page sees every write and would never stop", () => {
    const a = account(OUT);
    const writes: boolean[] = [];
    const side = entry();
    let hidden = true;
    Object.defineProperty(side.view.root, "hidden", { get: () => hidden, set: (value: boolean) => (writes.push(value), (hidden = value)) });
    let changed = () => undefined as void;
    followSession(a.api, { entries: [side.view], prompts: [] }, en, true, () => true, (call) => (changed = call));
    const before = writes.length;
    changed();
    changed();
    expect(writes.length).toBe(before);
  });

  it("reads the session and follows it, and nothing else: it is given no way to sign in or to ask for a token", () => {
    const a = account(OUT);
    const { view } = entry();
    followSession(a.api, { entries: [view], prompts: [] }, en);
    expect(Object.keys(a.api).sort()).toEqual(["getSession", "onChange"]);
    expect(a.api.onChange).toHaveBeenCalledTimes(1);
  });
});

describe("the account entry's markup", () => {
  const read = (path: string) => readFileSync(join(site, path), "utf8");
  const entryPartial = read("layouts/_partials/account-entry.html");
  const actions = read("layouts/_partials/account-actions.html");

  it("is written only when the build has the sign-in values, hidden until the script shows it, and has both ways in", () => {
    expect(entryPartial).toMatch(/with site\.Params\.auth[^]*if and \.loginbaseurl \.clientid/);
    expect(entryPartial).toContain("data-account-entry hidden");
    expect(actions).toContain("data-account-sign-in");
    expect(actions).toContain("data-account-sign-up");
  });

  it("is in the sidebar's foot and not above the pages of a phone, and its script is loaded only with the shell and the sign-in values", () => {
    const nav = read("layouts/_partials/nav.html");
    expect(nav.match(/partial "account-entry\.html"/g)).toHaveLength(1);
    expect(nav.indexOf('partial "account-entry.html"')).toBeLessThan(nav.indexOf('<nav class="tabbar"'));
    expect(nav).not.toContain("account-bar");
    expect(read("assets/css/main.css")).not.toContain("account-bar");
    const base = read("layouts/baseof.html");
    expect(base).toMatch(/if and \$shell \.loginbaseurl \.clientid[^]*js\/account-entry\.ts/);
  });

  it("links the signed-in state to the Account section of Settings", () => {
    expect(entryPartial).toContain('"settings/" | relLangURL }}#pref-account');
    expect(read("layouts/settings.html")).toContain('id="pref-account"');
  });

  it("has the line on what an account gives only with the API's address, since without it an account holds nothing the site uses", () => {
    expect(actions).toMatch(/with \(site\.Params\.api\)\.baseurl[^]*i18n \$\.line/);
    for (const path of ["layouts/_partials/account-entry.html", "layouts/gallery.html"]) expect(read(path)).toContain('"line" "accountEntryLine"');
  });

  it("is not an item of the navigation, and its Sign in is an outline in the sidebar: the filled one is the page's own, and the prompts'", () => {
    expect(read("data/nav.yaml")).not.toMatch(/account/i);
    const css = read("assets/css/main.css");
    expect(css).toMatch(/\.account-prompt \.account-button\.account-primary \{[^}]*background: var\(--accent\)/);
    expect(css).not.toMatch(/^\.account-button\.account-primary/m);
  });

  it("says a page's own prompt in the page's markup, not in a list of pages: the prompts and the Account card of Settings", () => {
    expect(read("layouts/settings.html")).toMatch(/data-account-out data-account-own/);
    expect(read("assets/js/account-entry.ts")).toContain('querySelectorAll<HTMLElement>("[data-account-own]")');
  });
});

describe("the prompts of Made by me and the gallery", () => {
  const read = (path: string) => readFileSync(join(site, path), "utf8");

  it("are in the note of the Made by me tab and in the gallery's band, shown by the same script, and only in a build that has the gallery", () => {
    const library = read("layouts/library.html");
    const note = library.slice(library.indexOf("data-mine-gallery"), library.indexOf("data-empty-mine"));
    expect(note).toContain("data-account-prompt");
    expect(note).toContain("account-actions.html");
    expect(library.slice(library.indexOf("{{ if $gallery }}", library.indexOf("data-mine-list")), library.indexOf("data-account-prompt"))).toContain("data-mine-gallery");
    const gallery = read("layouts/gallery.html");
    const band = gallery.slice(0, gallery.indexOf("</section>"));
    expect(band.slice(band.indexOf("{{ if $on }}", band.indexOf("band-links")))).toContain("data-account-prompt");
    expect(band).toContain("account-actions.html");
  });

  it("say it once on Made by me: one line with the buttons under it while signed out, and the gallery link only once signed in", () => {
    const library = read("layouts/library.html");
    const note = library.slice(library.indexOf("data-mine-gallery"), library.indexOf("data-empty-mine"));
    expect(note).toContain('"line" "accountMineLine"');
    expect(note).not.toContain("accountEntryLine");
    expect(note).toMatch(/class="account-prompt account-prompt-stacked" data-account-prompt hidden/);
    expect(note).toMatch(/<p class="hint" data-account-signed-in hidden>\{\{ i18n "galleryMineHint" \}\}[^]*gallery\/[^]*<\/p>/);
    expect(read("assets/css/main.css")).toMatch(/\.account-prompt-stacked \{[^}]*flex-direction: column/);
    expect(read("layouts/gallery.html")).toContain('"line" "accountEntryLine"');
  });

  it("show what is for a signed-in visitor only once someone is signed in, and follow the session", () => {
    const member = { hidden: true as boolean | string };
    const prompt = { hidden: true as boolean | string };
    const { view } = entry();
    const { api, change } = account(OUT);
    followSession(api, { entries: [view], prompts: [prompt], members: [member] }, en);
    expect([prompt.hidden, member.hidden]).toEqual([false, true]);
    change(IN);
    expect([prompt.hidden, member.hidden]).toEqual([true, false]);
    showMember(member, OUT);
    expect(member.hidden).toBe(true);
  });

  it("are not asked twice: the suggestion of an account is a prompt of its own, so the shell's entry steps aside while it is shown, and it does not count itself", () => {
    expect(read("layouts/_partials/account-nudge.html")).toMatch(/data-account-nudge data-account-own hidden/);
    expect(read("assets/js/account-nudge.ts")).toContain("[data-account-own]:not([data-account-nudge])");
  });

  it("keep the buttons of the suggestion of an account as quiet as the sidebar's, since the filled one is the page's own", () => {
    const css = read("assets/css/main.css");
    expect(css).not.toMatch(/\.account-nudge \.account-primary \{[^}]*background/);
    expect(css).toMatch(/\.account-nudge \[data-account-sign-up\] \{[^}]*border-color: transparent/);
  });

  it("start hidden, so a signed-in visitor never sees them flash and a page without the script never has a button that does nothing", () => {
    for (const path of ["layouts/library.html", "layouts/gallery.html"]) expect(read(path)).toMatch(/data-account-prompt hidden/);
  });
});
