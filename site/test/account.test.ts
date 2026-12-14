import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { keptLine, saysSignedOut, statusLine } from "../assets/js/account";
import { AuthError } from "../assets/js/auth";
import type { Outcome } from "../assets/js/delete-account";
import { outcomeText, progressText, startDeleteView } from "../assets/js/delete-view";
import type { Part, Parts } from "../assets/js/delete-view";
import { translator } from "../assets/js/i18n";
import { bindSignInButtons, signInProblem } from "../assets/js/sign-in-buttons";
import type { Control } from "../assets/js/sign-in-buttons";
import { JUST_NOW_MS } from "../assets/js/sync";
import type { SyncState, SyncStatus } from "../assets/js/sync";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");

/** The strings of a language file, which are all `[key]` and `other = "text"`. */
const strings = (lang: string): Record<string, string> =>
  Object.fromEntries(
    [...readFileSync(join(site, `i18n/${lang}.toml`), "utf8").matchAll(/^\[(\w+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, (match[2] as string).replace(/\\"/g, '"')]),
  );

const LANGUAGES = ["en", "it"] as const;
const status = (state: SyncState, rest: Partial<SyncStatus> = {}): SyncStatus => ({ state, kept: { tooLarge: 0, refused: 0, full: 0 }, skipped: 0, ...rest });
const NOW = Date.parse("2026-12-09T10:00:00.000Z");

describe("the sync line of the Account section", () => {
  const en = translator(strings("en"));

  it("says what the sync is doing, in the words of the page", () => {
    expect(statusLine(status("syncing"), NOW, "en", en)).toBe("Syncing…");
    expect(statusLine(status("idle"), NOW, "en", en)).toBe("Syncing…");
    expect(statusLine(status("synced", { syncedAt: NOW - 5000 }), NOW, "en", en)).toBe("Synced just now");
    expect(statusLine(status("offline"), NOW, "en", en)).toMatch(/^Not synced: offline/);
    expect(statusLine(status("busy"), NOW, "en", en)).toMatch(/^Not synced: the service is busy/);
    expect(statusLine(status("error", { code: "bad_response" }), NOW, "en", en)).toContain("(bad_response)");
    expect(statusLine(status("choose"), NOW, "en", en)).toMatch(/^Not synced: choose/);
  });

  it("gives the time once the last sync is not just now", () => {
    const line = statusLine(status("synced", { syncedAt: NOW - JUST_NOW_MS }), NOW, "en", en);
    expect(line).toMatch(/^Last synced .+/);
    expect(line).not.toContain("{");
  });

  it("says in plain words that the account was deleted on another device and this one is signed out, in both languages", () => {
    const deleted = status("signedOut", { code: "account_deleted" });
    expect(statusLine(deleted, NOW, "en", en)).toMatch(/^This account was deleted on another device, so this device is now signed out\. What is stored on this device is kept\./);
    expect(statusLine(deleted, NOW, "it", translator(strings("it")))).toMatch(/^Questo account è stato eliminato su un altro dispositivo/);
    expect(statusLine(status("signedOut"), NOW, "en", en)).toBe("");
  });

  it("says, when this device began a deletion that was not finished, to press Delete my account again, in both languages", () => {
    const line = statusLine(status("finishDeletion"), NOW, "en", en);
    expect(line).toBe("Not synced: the deletion of this account was not finished. Press Delete my account again to finish it.");
    expect(statusLine(status("finishDeletion"), NOW, "it", translator(strings("it")))).toMatch(/Elimina il mio account/);
  });

  it("says nothing when signed out, off or suspended", () => {
    for (const state of ["signedOut", "off", "suspended"] as const) expect(statusLine(status(state), NOW, "en", en)).toBe("");
  });

  it("counts what stays on this device only, by why, and the changes that could not be used", () => {
    expect(keptLine(status("synced"), en)).toBe("");
    expect(keptLine(status("synced", { kept: { tooLarge: 2, refused: 0, full: 0 } }), en)).toBe("Kept on this device only: 2 too large for the account.");
    expect(keptLine(status("synced", { kept: { tooLarge: 1, refused: 3, full: 4 } }), en)).toBe(
      "Kept on this device only: 1 too large for the account, 3 refused by the account, 4 over the account's limit.",
    );
    expect(keptLine(status("synced", { skipped: 2 }), en)).toBe("2 changes from your account could not be used.");
  });

  it.each(LANGUAGES)("has every string it uses in %s, with the same placeholders in both languages", (lang) => {
    const own = strings(lang);
    const english = strings("en");
    const keys = Object.keys(english).filter((key) => key.startsWith("sync"));
    expect(keys.length).toBeGreaterThan(15);
    for (const key of keys) {
      expect(own[key], `${lang} ${key}`).toBeTruthy();
      expect([...(own[key] as string).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(), key).toEqual([...(english[key] as string).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort());
    }
  });

  it("is in Italian too", () => {
    const it = translator(strings("it"));
    expect(statusLine(status("synced", { syncedAt: NOW }), NOW, "it", it)).toBe("Sincronizzato proprio ora");
    expect(statusLine(status("offline"), NOW, "it", it)).toMatch(/^Non sincronizzato: sei offline/);
    expect(keptLine(status("synced", { kept: { tooLarge: 0, refused: 1, full: 0 } }), it)).toBe("Restano solo su questo dispositivo: 1 rifiutati dall'account.");
  });
});

describe("the Account section's line when the session ends", () => {
  const OUT = { signedIn: false };
  const IN = { signedIn: true, email: "singer@example.test" };

  it("says that it ended over the sentence of the return from managed login, which is no longer true, and over an empty line", () => {
    expect(saysSignedOut(true, OUT, "", false)).toBe(true);
    expect(saysSignedOut(true, OUT, "Signed in as singer@example.test", true)).toBe(true);
  });

  it("leaves what else the line says (a deletion's progress, a sign-in's problem), and says nothing when no one was signed in or someone signed in", () => {
    expect(saysSignedOut(true, OUT, "Opening the sign-in page…", false)).toBe(false);
    expect(saysSignedOut(false, OUT, "", false)).toBe(false);
    expect(saysSignedOut(false, IN, "", false)).toBe(false);
  });
});

describe("Create an account", () => {
  const en = translator(strings("en"));
  const button = (): Control & { click: () => Promise<void> } => {
    const handlers: (() => unknown)[] = [];
    const control = {
      disabled: false,
      addEventListener: (_type: "click", handler: () => unknown) => void handlers.push(handler),
      click: async () => {
        for (const handler of handlers) await handler();
      },
    };
    return control;
  };
  const setup = (flow: { signIn: () => Promise<void>; signUp: () => Promise<void> }) => {
    const buttons = { signIn: [button()], signUp: [button()] };
    const said: string[] = [];
    const reset = bindSignInButtons(buttons, (text) => void said.push(text), en, flow);
    return { buttons, said, reset };
  };
  const never = () => new Promise<void>(() => undefined);

  it("opens managed login's sign-up page and not the sign-in page, and says so", async () => {
    const flow = { signIn: vi.fn(never), signUp: vi.fn(never) };
    const { buttons, said } = setup(flow);
    void buttons.signUp[0]?.click();
    expect(flow.signUp).toHaveBeenCalledTimes(1);
    expect(flow.signIn).not.toHaveBeenCalled();
    expect(said).toEqual(["Opening the page to create your account…"]);
  });

  it("is off with Sign in while the browser goes to managed login, and the back button's reset turns both on again", async () => {
    const flow = { signIn: vi.fn(never), signUp: vi.fn(never) };
    const { buttons, reset } = setup(flow);
    void buttons.signUp[0]?.click();
    expect(buttons.signIn[0]?.disabled).toBe(true);
    expect(buttons.signUp[0]?.disabled).toBe(true);
    reset();
    expect(buttons.signIn[0]?.disabled).toBe(false);
    expect(buttons.signUp[0]?.disabled).toBe(false);
  });

  it("leaves both buttons usable after a sign-in that could not start: each can be pressed again, and does what it did", async () => {
    let attempts = 0;
    const flow = {
      signIn: vi.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new AuthError("storage");
      }),
      signUp: vi.fn(async () => undefined),
    };
    const { buttons, said } = setup(flow);
    await buttons.signIn[0]?.click();
    expect(said.at(-1)).toMatch(/would not keep what the sign-in needs/);
    expect(buttons.signIn[0]?.disabled).toBe(false);
    expect(buttons.signUp[0]?.disabled).toBe(false);
    await buttons.signUp[0]?.click();
    await buttons.signIn[0]?.click();
    expect(flow.signUp).toHaveBeenCalledTimes(1);
    expect(flow.signIn).toHaveBeenCalledTimes(2);
  });

  it("leaves both usable after a sign-in that was cancelled on managed login: the page the browser's back button restores is reset, and says nothing of the attempt", async () => {
    const { buttons, said, reset } = setup({ signIn: vi.fn(never), signUp: vi.fn(never) });
    void buttons.signIn[0]?.click();
    expect(buttons.signUp[0]?.disabled).toBe(true);
    reset();
    expect(buttons.signIn[0]?.disabled).toBe(false);
    expect(buttons.signUp[0]?.disabled).toBe(false);
    expect(said).toEqual(["Opening the sign-in page…"]);
  });

  it("is the same with Sign in, with its own words", async () => {
    const flow = { signIn: vi.fn(never), signUp: vi.fn(never) };
    const { buttons, said } = setup(flow);
    void buttons.signIn[0]?.click();
    expect(flow.signIn).toHaveBeenCalledTimes(1);
    expect(flow.signUp).not.toHaveBeenCalled();
    expect(said).toEqual(["Opening the sign-in page…"]);
    expect(buttons.signUp[0]?.disabled).toBe(true);
  });

  it("says why when it could not start, and turns the buttons on again", async () => {
    for (const [reason, text] of [
      ["storage", /would not keep what the sign-in needs/],
      ["unsupported", /cannot do the secure sign-in/],
      ["unconfigured", /could not start/],
    ] as const) {
      const { buttons, said } = setup({ signIn: async () => undefined, signUp: async () => Promise.reject(new AuthError(reason)) });
      await buttons.signUp[0]?.click();
      expect(said.at(-1)).toMatch(text);
      expect(buttons.signIn[0]?.disabled).toBe(false);
      expect(buttons.signUp[0]?.disabled).toBe(false);
    }
    expect(signInProblem(new Error("network"), en)).toBe("The sign-in could not start. Try again.");
  });

  it.each(LANGUAGES)("has its strings in %s, written and not copied from English", (lang) => {
    const own = strings(lang);
    for (const key of ["accountSignUp", "accountOpeningSignUp", "accountEntryLine", "accountMineLine", "accountNudgeLine", "accountNudgeLabel", "accountNudgeDismiss"]) {
      expect(own[key], `${lang} ${key}`).toBeTruthy();
      if (lang !== "en") expect(own[key], key).not.toBe(strings("en")[key]);
    }
    expect(own["accountSignUp"]).not.toBe(own["accountSignIn"]);
  });

  it.each(LANGUAGES)("keeps the sidebar's line short in %s, so it fits the narrow column on two lines", (lang) => {
    expect(strings(lang)["accountEntryLine"]?.length).toBeLessThanOrEqual(48);
  });

  it("is beside Sign in in the Account section of Settings", () => {
    const settings = readFileSync(join(site, "layouts/settings.html"), "utf8");
    const signedOut = settings.slice(settings.indexOf("data-account-out"), settings.indexOf("data-account-in "));
    expect(signedOut).toContain("data-account-sign-in");
    expect(signedOut).toContain("data-account-sign-up");
  });
});

describe("the Account card of Settings", () => {
  const settings = readFileSync(join(site, "layouts/settings.html"), "utf8");
  const sync = readFileSync(join(site, "../docs/sync.md"), "utf8");
  const card = settings.slice(settings.indexOf('aria-labelledby="pref-account"'), settings.indexOf("data-account-in"));

  it("closes before the next card begins: the Account section holds the account and the cards after it are not inside it", () => {
    const account = settings.slice(settings.indexOf('<section class="pref" aria-labelledby="pref-account"'));
    const closes = account.indexOf("</section>");
    expect(account.slice(0, closes)).toContain("data-account-status");
    expect(account.slice(0, closes)).not.toContain('aria-labelledby="pref-language"');
    expect(account.slice(0, closes)).toContain("data-delete");
    expect(settings.match(/<section\b/g)?.length).toBe(settings.match(/<\/section>/g)?.length);
  });

  it("is the first card of the page, so the account entry's link lands on the first screen", () => {
    expect(settings.indexOf('<section class="pref"')).toBe(settings.lastIndexOf('<section class="pref"', settings.indexOf('aria-labelledby="pref-account"')));
    expect(settings.indexOf('aria-labelledby="pref-account"')).toBeLessThan(settings.indexOf('aria-labelledby="pref-language"'));
    expect(readFileSync(join(site, "assets/css/main.css"), "utf8")).toMatch(/#pref-account \{ scroll-margin-top: 50vh; \}/);
  });

  it.each([
    ["en", "Most settings stay on this device. With an account, some are kept in it too."],
    ["it", "La maggior parte delle impostazioni resta su questo dispositivo. Con un account, alcune vengono salvate anche lì."],
  ])("has the subtitle of the page in %s, which does not say that everything stays on the device", (lang, text) => {
    expect(strings(lang)["settingsIntro"]).toBe(text);
  });

  it.each([
    ["en", "Kept on this device. They apply to every page."],
    ["it", "Restano su questo dispositivo e valgono per tutte le pagine."],
  ])("keeps the old subtitle in %s for a build that keeps nothing in an account, and uses the new one only with the sign-in values and the API's address", (lang, text) => {
    expect(strings(lang)["settingsIntroLocal"]).toBe(text);
    expect(settings).toMatch(/and \.loginbaseurl \.clientid \(site\.Params\.api\)\.baseurl[^]*i18n \(cond \$kept "settingsIntro" "settingsIntroLocal"\)/);
  });

  it.each([
    [
      "en",
      "Free and optional. With an account you can:",
      "Keep your favourites, routines, saved exercises, plans, range and check-ins on all your devices",
      "Publish exercises to the community gallery",
      "Recordings and other settings stay on this device. Sign in with a passkey, an emailed code or a password. The {{ .Link }} says what is kept and how to delete it.",
    ],
    [
      "it",
      "Gratuito e facoltativo. Con un account puoi:",
      "Ritrovare preferiti, routine, esercizi salvati, allenamenti, estensione e check-in su tutti i tuoi dispositivi",
      "Pubblicare esercizi nella galleria della community",
      "Registrazioni e altre impostazioni restano su questo dispositivo. Accedi con una passkey, un codice via email o una password. La {{ .Link }} spiega cosa viene conservato e come cancellarlo.",
    ],
  ])("leads with the benefits in %s: the line, two bullets, then the small print", (lang, intro, keep, publish, small) => {
    const own = strings(lang);
    expect([own["accountBenefitsIntro"], own["accountBenefitSync"], own["accountBenefitGallery"], own["accountSmallPrint"]]).toEqual([intro, keep, publish, small]);
    expect(card.indexOf("accountBenefitsIntro")).toBeLessThan(card.indexOf("accountBenefitSync"));
    expect(card.indexOf("accountBenefitGallery")).toBeLessThan(card.indexOf("accountSmallPrint"));
    expect(card.indexOf("accountSmallPrint")).toBeLessThan(card.indexOf("data-account-sign-in"));
  });

  it("names exactly what the table of docs/sync.md says syncs, in both languages", () => {
    // The rows of the table: store, kind, items, syncs. The kind is the second cell.
    const synced = sync
      .split("\n")
      .map((line) => line.split("|").map((cell) => cell.trim()))
      .filter((cells) => cells.length === 6 && cells[4] === "yes")
      .map((cells) => (cells[2] as string).replaceAll("`", ""))
      .sort();
    expect(synced).toEqual(["checkins", "favourites", "myExercises", "planned", "range", "routines"]);
    const words: Record<string, Record<string, string>> = {
      en: { favourites: "favourites", routines: "routines", myExercises: "saved exercises", range: "range", planned: "plans", checkins: "check-ins" },
      it: { favourites: "preferiti", routines: "routine", myExercises: "esercizi salvati", range: "estensione", planned: "allenamenti", checkins: "check-in" },
    };
    for (const lang of LANGUAGES) {
      const text = strings(lang)["accountBenefitSync"] as string;
      for (const kind of synced) expect(text, `${lang} ${kind}`).toContain((words[lang] as Record<string, string>)[kind] as string);
    }
  });

  it("promises no sync and no gallery in a build with only the sign-in values: the benefits are written only with the API's address", () => {
    const withApi = card.slice(card.indexOf("{{- if $syncing }}"), card.indexOf("{{- else }}"));
    expect(withApi).toContain("accountBenefitSync");
    expect(withApi).toContain("accountBenefitGallery");
    const without = card.slice(card.indexOf("{{- else }}"), card.indexOf("data-account-sign-in"));
    expect(without).toContain("accountHint");
    expect(without).not.toMatch(/Benefit|syncSignIn|plan|favourites/);
    for (const lang of LANGUAGES) expect(strings(lang)["accountHint"]).not.toMatch(/sync|sincroniz|conserv.* nel tuo account|kept in your account/i);
  });
});

describe("the Account section's markup", () => {
  const settings = readFileSync(join(site, "layouts/settings.html"), "utf8");

  it("has a live region for the sync line, buttons for the question, and nothing else new", () => {
    expect(settings).toMatch(/role="status" data-sync-status/);
    for (const hook of ["data-sync-now", "data-sync-merge", "data-sync-backup", "data-sync-replace", "data-sync-choose", "data-sync-kept"]) expect(settings).toContain(hook);
  });

  it("shows the sync only when the build has the API's address, inside the signed-in part", () => {
    const signedIn = settings.slice(settings.indexOf("data-account-in"), settings.indexOf("data-account-status"));
    expect(signedIn).toContain("data-sync-now");
    expect(signedIn).toMatch(/with site\.Params\.api[^]*if \.baseurl/);
  });
});

/** The part of an element the delete view touches, with the focus kept in one place so the order of the focus can be read back. */
function part(name: string, focus: string[]): Part & { clicks: (() => unknown)[]; text: string } {
  const attributes = new Map<string, string>();
  const element = {
    name,
    hidden: false,
    clicks: [] as (() => unknown)[],
    text: "",
    get textContent() {
      return element.text;
    },
    set textContent(value: string | null) {
      element.text = value ?? "";
    },
    focus: () => void focus.push(name),
    setAttribute: (key: string, value: string) => void attributes.set(key, value),
    getAttribute: (key: string) => attributes.get(key) ?? null,
    addEventListener: (_type: string, handler: () => unknown) => void element.clicks.push(handler),
  };
  return element as unknown as Part & { clicks: (() => unknown)[]; text: string };
}

function view(run: () => Promise<Outcome>, backup: () => Promise<string> = async () => "backup.json") {
  const focus: string[] = [];
  const parts = Object.fromEntries(["open", "step", "backup", "cancel", "confirm", "status"].map((name) => [name, part(name, focus)])) as unknown as Record<keyof Parts, ReturnType<typeof part>>;
  parts.step.hidden = true;
  const en = translator(strings("en"));
  const handle = startDeleteView(parts, { deletion: { run }, t: en, backup });
  const click = async (name: keyof Parts) => {
    for (const handler of parts[name].clicks) await handler();
  };
  return { parts, focus, click, en, handle };
}

describe("the confirmation step of Delete my account", () => {
  it("opens with the focus on Cancel, shows nothing yet that was deleted, and runs nothing", async () => {
    const run = vi.fn(async (): Promise<Outcome> => ({ ok: true, deleted: 0, checked: true }));
    const v = view(run);
    await v.click("open");
    expect(v.parts.step.hidden).toBe(false);
    expect(v.parts.open.getAttribute("aria-expanded")).toBe("true");
    expect(v.focus).toEqual(["cancel"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("Cancel closes the step, returns the focus to the button that opened it and clears the line", async () => {
    const run = vi.fn(async (): Promise<Outcome> => ({ ok: true, deleted: 0, checked: true }));
    const v = view(run);
    await v.click("open");
    v.parts.status.textContent = "something";
    await v.click("cancel");
    expect(v.parts.step.hidden).toBe(true);
    expect(v.parts.open.getAttribute("aria-expanded")).toBe("false");
    expect(v.focus).toEqual(["cancel", "open"]);
    expect(v.parts.status.textContent).toBe("");
    expect(run).not.toHaveBeenCalled();
  });

  it("deletes only on the second, explicit action, and on success closes the step and puts the focus on the status line", async () => {
    const v = view(async () => ({ ok: true, deleted: 9, checked: true }));
    await v.click("open");
    await v.click("confirm");
    expect(v.parts.step.hidden).toBe(true);
    expect(v.parts.status.textContent).toBe("Your account and everything in it were deleted. You are signed out on this device, and what is stored on this device is still here.");
    expect(v.focus).toEqual(["cancel", "status"]);
    // The buttons were not disabled, only marked, and are free again.
    expect(v.parts.confirm.getAttribute("aria-disabled")).toBe("false");
  });

  it("ignores a click on a button while a run goes, which is marked aria-disabled and never disabled", async () => {
    let finish: ((outcome: Outcome) => void) | undefined;
    const run = vi.fn(() => new Promise<Outcome>((resolve) => void (finish = resolve)));
    const v = view(run);
    await v.click("open");
    const first = v.click("confirm");
    for (const name of ["open", "cancel", "backup", "confirm"] as const) expect(v.parts[name].getAttribute("aria-disabled")).toBe("true");
    await v.click("confirm");
    await v.click("cancel");
    await v.click("backup");
    expect(run).toHaveBeenCalledTimes(1);
    expect(v.parts.step.hidden).toBe(false);
    finish?.({ ok: true, deleted: 0, checked: true });
    await first;
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("after a failure keeps the step, changes the same button to Try again, and runs again without asking again", async () => {
    const outcomes: Outcome[] = [{ ok: false, stage: "data", reason: "busy", deleted: 40 }, { ok: true, deleted: 80, checked: true }];
    const run = vi.fn(async () => outcomes.shift() as Outcome);
    const v = view(run);
    await v.click("open");
    await v.click("confirm");
    expect(v.parts.step.hidden).toBe(false);
    expect(v.parts.confirm.textContent).toBe("Try again");
    expect(v.handle.retrying()).toBe(true);
    expect(v.parts.status.textContent).toContain("Nothing was deleted from your sign-in account");
    await v.click("confirm");
    expect(run).toHaveBeenCalledTimes(2);
    expect(v.parts.step.hidden).toBe(true);
  });

  it("downloads a backup first on request and says so, or says it could not, and does not delete", async () => {
    const run = vi.fn(async (): Promise<Outcome> => ({ ok: true, deleted: 0, checked: true }));
    const ok = view(run, async () => "singing-practice-backup-2026-12-09.json");
    await ok.click("backup");
    expect(ok.parts.status.textContent).toContain("singing-practice-backup-2026-12-09.json");
    const bad = view(run, async () => {
      throw new Error("unreadable");
    });
    await bad.click("backup");
    expect(bad.parts.status.textContent).toBe(bad.en("backupUnreadable"));
    expect(run).not.toHaveBeenCalled();
  });
});

describe("what the deletion says", () => {
  const en = translator(strings("en"));
  const it_ = translator(strings("it"));

  it("counts what is gone as the data goes, and names the later steps", () => {
    expect(progressText({ step: "suspending", deleted: 0 }, en)).toBe("Deleting your data…");
    expect(progressText({ step: "data", deleted: 400 }, en)).toBe("Deleting your data… 400 items removed so far.");
    expect(progressText({ step: "account", deleted: 400 }, en)).toBe("Deleting your sign-in account…");
    expect(progressText({ step: "check", deleted: 400 }, en)).toBe("Checking that nothing is left…");
    expect(progressText({ step: "data", deleted: 400 }, it_)).toBe("Elimino i tuoi dati… finora 400 elementi rimossi.");
  });

  it("says, for a failure of the data, that nothing was deleted from the sign-in account, and to try again", () => {
    const text = outcomeText({ ok: false, stage: "data", reason: "busy", code: "unavailable", deleted: 12 }, en);
    expect(text).toBe(
      "Your data could not be deleted completely. Nothing was deleted from your sign-in account. Sync stays off in every tab of this browser until you reload this page. The service is busy. Code: unavailable. Try again.",
    );
  });

  it("says, for a failure of the sign-in account after the data, exactly that, and never that the data is still there", () => {
    const text = outcomeText({ ok: false, stage: "account", reason: "refused", code: "InvalidParameterException", deleted: 12 }, en);
    expect(text).toBe(
      "Your data is deleted, but your sign-in account could not be: it still exists, and it holds none of your data. The service refused the request. Code: InvalidParameterException. Try again.",
    );
    expect(text).not.toMatch(/nothing was deleted/i);
  });

  it("asks to sign in again when the session is gone, and adds a note when the last check could not run", () => {
    expect(outcomeText({ ok: false, stage: "account", reason: "signedOut", code: "NotAuthorizedException", deleted: 1 }, en)).toMatch(/Sign in again and press Delete my account again\.$/);
    expect(outcomeText({ ok: true, deleted: 1, checked: false }, en)).toMatch(/could not run\. If you published an exercise just before/);
    expect(outcomeText({ ok: true, deleted: 1, checked: true }, en)).not.toContain("could not run");
  });

  it("is in Italian too", () => {
    expect(outcomeText({ ok: false, stage: "data", reason: "unreachable", deleted: 0 }, it_)).toContain("Dal tuo account di accesso non è stato eliminato nulla.");
    expect(outcomeText({ ok: true, deleted: 0, checked: true }, it_)).toMatch(/^Il tuo account e tutto ciò che conteneva sono stati eliminati/);
  });

  it.each(LANGUAGES)("has every string it uses in %s, with the same placeholders in both languages", (lang) => {
    const own = strings(lang);
    const english = strings("en");
    const keys = Object.keys(english).filter((key) => key.startsWith("delete"));
    expect(keys.length).toBeGreaterThan(25);
    for (const key of keys) {
      expect(own[key], `${lang} ${key}`).toBeTruthy();
      expect([...(own[key] as string).matchAll(/\{+\s*\.?(\w+)\s*\}+/g)].map((match) => match[1]).sort(), key).toEqual(
        [...(english[key] as string).matchAll(/\{+\s*\.?(\w+)\s*\}+/g)].map((match) => match[1]).sort(),
      );
    }
  });
});

describe("the Delete my account markup", () => {
  const settings = readFileSync(join(site, "layouts/settings.html"), "utf8");
  const block = settings.slice(settings.indexOf("data-delete hidden"), settings.indexOf('<p class="hint" role="status" tabindex'));

  it("is inside the signed-in part, and written only with the API's address and the region of the pool", () => {
    const signedIn = settings.slice(settings.indexOf("data-account-in"), settings.indexOf("data-account-status"));
    expect(signedIn).toContain("data-delete-open");
    expect(settings).toContain("findRESubmatch");
    expect(settings).toContain("amazoncognito");
    expect(settings).toMatch(/if and \$syncing \$region/);
  });

  it("has a button that opens a step with a heading, what goes and what stays, a backup, Cancel before the destructive button, and one status line", () => {
    expect(block).toContain('aria-expanded="false" aria-controls="delete-step"');
    expect(block).toMatch(/id="delete-step"[^>]*role="group"[^>]*aria-labelledby="delete-title"[^>]*hidden/);
    expect(block.indexOf("data-delete-cancel")).toBeGreaterThan(-1);
    expect(block.indexOf("data-delete-cancel")).toBeLessThan(block.indexOf("data-delete-confirm"));
    expect(settings).toMatch(/role="status" tabindex="-1" data-account-status/);
    expect(block).not.toContain("role=\"status\"");
    expect(block).not.toMatch(/\sdisabled\b/);
  });

  it("does not use window.confirm for the step", () => {
    expect(readFileSync(join(site, "assets/js/delete-view.ts"), "utf8")).not.toContain("confirm(");
  });
});
