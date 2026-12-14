import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { firstStep } from "../assets/js/gallery-publish";
import { translator } from "../assets/js/i18n";
import { MAX_BYTES, ShareError, shareLink } from "../assets/js/share-link";
import { moveFocus, placeMenu, shareActions, shareItems } from "../assets/js/share-menu";
import type { ShareDeps } from "../assets/js/share-menu";
import { MAX_URL, issueLink } from "../assets/js/submit";

const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const strings = (lang: string): Record<string, string> =>
  Object.fromEntries(
    [...readFileSync(join(site, `i18n/${lang}.toml`), "utf8").matchAll(/^\[([\w-]+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, (match[2] as string).replace(/\\"/g, '"')]),
  );
const en = translator(strings("en"));

const BASE = "https://example.test/en/editor/";
const TEXT = "{title: Siren}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 5 3 | 1:2 r:2\n";

/** A page's side of the menu, with every call written down. */
function page(overrides: Partial<ShareDeps> = {}) {
  const log = { said: [] as string[], links: [] as (string | undefined)[], opened: [] as string[], copied: [] as string[], published: 0 };
  const deps: ShareDeps = {
    t: en,
    blocked: () => false,
    link: () => shareLink(BASE, TEXT, { tempo: "90" }),
    issue: () => issueLink(TEXT, undefined, "Siren"),
    clipboard: { writeText: async (text) => void log.copied.push(text) },
    open: (url) => void log.opened.push(url),
    say: (text) => void log.said.push(text),
    showLink: (link) => void log.links.push(link),
    publish: () => void (log.published += 1),
    ...overrides,
  };
  return { log, actions: shareActions(deps) };
}

describe("shareItems", () => {
  it("offers the editor and Made by me all three, and the player what it can do with a library exercise", () => {
    expect(shareItems("editor", true)).toEqual(["copy", "publish", "suggest"]);
    expect(shareItems("mine", true)).toEqual(["copy", "publish", "suggest"]);
    expect(shareItems("player", true)).toEqual(["copy", "suggest"]);
  });

  it("leaves Publish out of a build without the community gallery, on every page", () => {
    for (const where of ["editor", "mine", "player"] as const) expect(shareItems(where, false)).toEqual(["copy", "suggest"]);
  });
});

describe("Copy link", () => {
  it("copies the very link shareLink makes, and says so", async () => {
    const { log, actions } = page();
    await actions.copy();
    expect(log.copied).toEqual([await shareLink(BASE, TEXT, { tempo: "90" })]);
    expect(log.copied[0]).toMatch(/^https:\/\/example\.test\/en\/editor\/#x=1\..+&tempo=90$/);
    expect(log.said.at(-1)).toBe("Link copied.");
    expect(log.links.at(-1)).toBeUndefined();
  });

  it("shows the link in the field when the clipboard is refused, or there is none", async () => {
    for (const clipboard of [{ writeText: () => Promise.reject(new Error("denied")) }, undefined]) {
      const { log, actions } = page({ clipboard });
      await actions.copy();
      expect(log.links.at(-1)).toBe(await shareLink(BASE, TEXT, { tempo: "90" }));
      expect(log.said.at(-1)).toBe("The link could not be copied. Select it below and copy it.");
    }
  });

  it("says when the text is too long to share, and any other failure as a failure", async () => {
    const tooLong = page({ link: () => Promise.reject(new ShareError("too-large")) });
    await tooLong.actions.copy();
    expect(tooLong.log.said.at(-1)).toBe(`This exercise is too long to share: a link holds up to ${MAX_BYTES / 1024} KB of text.`);
    const broken = page({ link: () => Promise.reject(new Error("no")) });
    await broken.actions.copy();
    expect(broken.log.said.at(-1)).toBe("The link could not be made.");
    expect(broken.log.copied).toEqual([]);
  });
});

describe("Suggest for the official library", () => {
  it("opens the issue issueLink makes for a new exercise", async () => {
    const { log, actions } = page();
    await actions.suggest();
    const link = issueLink(TEXT, undefined, "Siren");
    expect(link.ok && log.opened).toEqual([link.ok ? link.url : ""]);
    expect(new URL(log.opened[0] as string).searchParams.get("template")).toBe("02-new-exercise.yml");
    expect(log.said.at(-1)).toMatch(/^GitHub opened in a new tab/);
  });

  it("opens the fix form for an exercise of the library", async () => {
    const { log, actions } = page({ issue: () => issueLink(TEXT, "range/major-arpeggio", "Siren") });
    await actions.suggest();
    const url = new URL(log.opened[0] as string);
    expect(url.searchParams.get("template")).toBe("01-exercise-fix.yml");
    expect(url.searchParams.get("exercise")).toBe("range/major-arpeggio");
  });

  it("opens nothing for a text whose link would be too long, and says how long it would be", async () => {
    const { log, actions } = page({ issue: () => issueLink(`${TEXT}${"# padding\n".repeat(900)}`, undefined, "Siren") });
    await actions.suggest();
    expect(log.opened).toEqual([]);
    expect(log.said.at(-1)).toMatch(new RegExp(`the limit is ${MAX_URL}`));
  });
});

describe("Publish to the community", () => {
  it("hands the publish to the gallery, which says what happens next", async () => {
    const { log, actions } = page();
    await actions.publish();
    expect(log.published).toBe(1);
    expect(log.opened).toEqual([]);
    expect(log.copied).toEqual([]);
  });
});

describe("where a Publish starts", () => {
  it("asks a visitor who is signed out to sign in, however often the page said what becomes public", () => {
    expect(firstStep(false, false)).toBe("signin");
    expect(firstStep(false, true)).toBe("signin");
  });

  it("says what becomes public to a signed-in singer once, and then goes straight on", () => {
    expect(firstStep(true, false)).toBe("confirm");
    expect(firstStep(true, true)).toBeUndefined();
  });

  it("has the words for each step in both languages", () => {
    for (const lang of ["en", "it"]) {
      const own = strings(lang);
      for (const key of ["galleryPublishSignIn", "galleryPublishNotice", "accountSignIn", "galleryUnavailableBuild", "gallerySignInFailed"]) expect(own[key], `${lang} ${key}`).toBeTruthy();
    }
    expect(en("galleryPublishSignIn")).toMatch(/needs an account/);
  });
});

describe("a text with errors", () => {
  it("is shared, suggested and published by none of the items, and each says why", async () => {
    const { log, actions } = page({ blocked: () => true });
    for (const item of ["copy", "suggest", "publish"] as const) {
      await actions[item]();
      expect(log.said.at(-1)).toBe("Fix the errors in the text before sharing.");
    }
    expect(log.copied).toEqual([]);
    expect(log.opened).toEqual([]);
    expect(log.published).toBe(0);
  });

  it("clears the last status and the field before each item runs", async () => {
    const { log, actions } = page();
    await actions.copy();
    expect(log.said[0]).toBe("");
    expect(log.links[0]).toBeUndefined();
  });
});

describe("moveFocus", () => {
  it("goes down and up through the items, wrapping at both ends", () => {
    expect(moveFocus("ArrowDown", 0, 3)).toBe(1);
    expect(moveFocus("ArrowDown", 2, 3)).toBe(0);
    expect(moveFocus("ArrowUp", 1, 3)).toBe(0);
    expect(moveFocus("ArrowUp", 0, 3)).toBe(2);
  });

  it("goes to the first and last with Home and End, and ignores any other key", () => {
    expect(moveFocus("Home", 2, 3)).toBe(0);
    expect(moveFocus("End", 0, 3)).toBe(2);
    for (const key of ["Enter", " ", "a", "Escape", "ArrowLeft"]) expect(moveFocus(key, 1, 3)).toBeUndefined();
    expect(moveFocus("ArrowDown", 0, 0)).toBeUndefined();
  });
});

describe("placeMenu", () => {
  const viewport = { width: 390, height: 800 };
  const size = { width: 240, height: 140 };

  it("puts the menu under the button, on its left edge", () => {
    expect(placeMenu({ left: 20, top: 100, width: 120, height: 44 }, size, viewport)).toEqual({ left: 20, top: 150 });
  });

  it("puts it above the button near the foot of the screen, where there is more room", () => {
    expect(placeMenu({ left: 20, top: 700, width: 120, height: 44 }, size, viewport)).toEqual({ left: 20, top: 554 });
  });

  it("keeps it inside the sides of the screen", () => {
    expect(placeMenu({ left: 300, top: 100, width: 80, height: 44 }, size, viewport).left).toBe(390 - 8 - 240);
    expect(placeMenu({ left: -30, top: 100, width: 80, height: 44 }, size, viewport).left).toBe(8);
  });
});

describe("the strings of the menu", () => {
  it.each(["en", "it"])("exist in %s", (lang) => {
    const own = strings(lang);
    for (const key of ["share", "shareLabel", "shareCopyLink", "galleryPublish", "shareSuggest", "shareSuggestNewTab"]) expect(own[key], `${lang} ${key}`).toBeTruthy();
  });

  it("name the exercise in the button of a tile, and start with the visible word", () => {
    expect(en("shareLabel", { title: "Mine one" })).toBe("Share: Mine one");
    expect(translator(strings("it"))("shareLabel", { title: "Mine one" })).toBe("Condividi: Mine one");
  });

  it("say in the name of the GitHub item that it opens a new tab", () => {
    expect(`${en("shareSuggest")} ${en("shareSuggestNewTab")}`).toBe("Suggest for the official library (opens GitHub in a new tab)");
    expect(strings("it")["shareSuggestNewTab"]).toMatch(/nuova scheda/);
  });
});
