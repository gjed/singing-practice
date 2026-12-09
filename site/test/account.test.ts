import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { keptLine, statusLine } from "../assets/js/account";
import { translator } from "../assets/js/i18n";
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
