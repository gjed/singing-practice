import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DETAILS_MAX,
  EMPTY_PAGES_MAX,
  EMPTY_PAGE_PACE_MS,
  PAGE_SIZE,
  REASONS,
  REPORTED_KEY,
  REPORTED_MAX,
  asEntry,
  createGallery,
  readReported,
} from "../assets/js/gallery-client";
import type { Entry, GalleryEnv } from "../assets/js/gallery-client";
import { DETAILS_SHOWN, detailsText, failureText, publishText, reportText, unpublishText, waitText } from "../assets/js/gallery-text";
import { canOpen, dateText, entryTile } from "../assets/js/gallery-view";
import type { Doc } from "../assets/js/gallery-view";
import { translator } from "../assets/js/i18n";
import { FakeApi, galleryPage, json, network, rateLimited, throttled, tokenFor, unavailable } from "./fake-api";

const BASE = "https://api.test";

/** `.vex` text with a title, one for each exercise a test publishes. */
const vex = (title: string): string => `{title: ${title}}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 5 3 | 1:2 r:2\n`;

function memory(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

/** A gallery client against a fake API, as `user` (or signed out). `as` changes who is signed in on the same device. */
function setup(options: { user?: string; baseUrl?: string | undefined; configured?: boolean } = {}) {
  const api = new FakeApi();
  // A test of the allowances sets its own; the others publish as many as they need.
  api.publishPerHour = 1000;
  api.publishedLimit = 1000;
  let clock = Date.parse("2026-12-09T10:00:00.000Z");
  api.clock = () => (clock += 1000);
  const state = { user: "user" in options ? options.user : "alice", online: true, signOuts: 0 };
  const sleeps: number[] = [];
  const device = memory();
  const env: GalleryEnv = {
    baseUrl: "baseUrl" in options ? options.baseUrl : BASE,
    isConfigured: () => options.configured ?? true,
    signedIn: () => state.user !== undefined,
    getAccessToken: async () => (state.user === undefined ? undefined : tokenFor(state.user)),
    signOut: () => {
      state.signOuts += 1;
      state.user = undefined;
    },
    device,
    fetch: (input, init) => api.fetch(input, init),
    sleep: async (ms) => void sleeps.push(ms),
    online: () => state.online,
  };
  const client = createGallery(env);
  return {
    api,
    client,
    device,
    sleeps,
    state,
    as: (user: string | undefined) => void (state.user = user),
    /** A name for the account, as if it had set one. */
    named: (user: string, name = user) => void api.profiles.set(user, name),
    /** Publishes `title` as `user`, with a name set, through the client. */
    publishAs: async (user: string, title: string): Promise<Entry> => {
      state.user = user;
      api.profiles.set(user, user);
      const result = await client.publish(vex(title));
      if (result.kind !== "published") throw new Error(`could not publish: ${JSON.stringify(result)}`);
      return result.entry;
    },
  };
}

describe("browsing the gallery", () => {
  it("pages newest first, 20 at a time, with the cursor the API gave, and sends no token", async () => {
    const { client, publishAs, api, as } = setup();
    for (let n = 1; n <= 45; n++) await publishAs("bob", `Exercise ${n}`);
    as(undefined);
    api.calls.length = 0;
    const first = await client.page();
    if (first.kind !== "ok") throw new Error("no page");
    expect(first.entries).toHaveLength(PAGE_SIZE);
    expect(first.entries[0]?.title).toBe("Exercise 45");
    expect(first.entries[0]?.displayName).toBe("bob");
    expect(first.cursor).toBeDefined();
    const second = await client.page(first.cursor);
    if (second.kind !== "ok") throw new Error("no page");
    expect(second.entries.map((entry) => entry.title)[0]).toBe("Exercise 25");
    const third = await client.page(second.cursor);
    if (third.kind !== "ok") throw new Error("no page");
    expect(third.entries).toHaveLength(5);
    expect(third.cursor).toBeUndefined();
    expect(api.calls.map((call) => call.path)).toEqual([
      "/gallery?limit=20",
      `/gallery?limit=20&cursor=${encodeURIComponent(first.cursor as string)}`,
      `/gallery?limit=20&cursor=${encodeURIComponent(second.cursor as string)}`,
    ]);
    expect(api.calls.every((call) => call.sub === undefined)).toBe(true);
  });

  it("reads the gallery signed in without sending the token either", async () => {
    const { client, api } = setup({ user: "alice" });
    expect((await client.page()).kind).toBe("ok");
    expect(api.calls).toHaveLength(1);
    expect(api.calls[0]?.sub).toBeUndefined();
  });

  it("is an empty list for a gallery with nothing in it", async () => {
    const { client } = setup();
    expect(await client.page()).toEqual({ kind: "ok", entries: [], cursor: undefined });
  });

  it("keeps asking while a page comes back empty and still has a cursor, then reads the entries", async () => {
    const { client, publishAs, api, sleeps } = setup();
    await publishAs("bob", "Scale");
    const real = (await client.page()) as { entries: Entry[] };
    api.calls.length = 0;
    api.script = [() => galleryPage([], "c1"), () => galleryPage([], "c2"), () => galleryPage(real.entries)];
    const result = await client.page();
    expect(result).toMatchObject({ kind: "ok", cursor: undefined });
    expect((result as { entries: Entry[] }).entries.map((entry) => entry.title)).toEqual(["Scale"]);
    expect(api.calls.map((call) => call.path)).toEqual(["/gallery?limit=20", "/gallery?limit=20&cursor=c1", "/gallery?limit=20&cursor=c2"]);
    expect(sleeps).toEqual([EMPTY_PAGE_PACE_MS, EMPTY_PAGE_PACE_MS]);
  });

  it("stops after a cap of empty pages in a row and says there is no more", async () => {
    const { client, api } = setup();
    api.script = Array.from({ length: 20 }, (_, n) => () => galleryPage([], `c${n}`));
    expect(await client.page()).toEqual({ kind: "ok", entries: [], cursor: undefined });
    expect(api.calls).toHaveLength(EMPTY_PAGES_MAX);
  });

  it("is busy on the gateway's 429, which has no Retry-After, and asks once", async () => {
    const { client, api, sleeps } = setup();
    api.script = [() => throttled()];
    expect(await client.page()).toEqual({ kind: "busy" });
    expect(api.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("waits out a 503 for its Retry-After and asks again", async () => {
    const { client, api, sleeps } = setup();
    api.script = [() => unavailable("3"), () => unavailable("3")];
    expect((await client.page()).kind).toBe("ok");
    expect(sleeps).toEqual([3000, 3000]);
    expect(api.calls).toHaveLength(3);
  });

  it("gives up on a 503 that keeps coming, with a wait that has a cap", async () => {
    const { client, api, sleeps } = setup();
    api.script = [() => unavailable("120"), () => unavailable(), () => unavailable()];
    expect(await client.page()).toEqual({ kind: "unavailable" });
    expect(api.calls).toHaveLength(3);
    expect(sleeps).toEqual([10_000, 2000]);
  });

  it("is offline when the browser says so, without a request, and when the request fails", async () => {
    const { client, api, state } = setup();
    state.online = false;
    expect(await client.page()).toEqual({ kind: "offline" });
    expect(api.calls).toHaveLength(0);
    state.online = true;
    api.script = [() => network];
    expect(await client.page()).toEqual({ kind: "offline" });
  });

  it("fails with the status and code of an answer it does not know", async () => {
    const { client, api } = setup();
    api.script = [() => json(500, { error: { code: "internal", message: "internal" } })];
    expect(await client.page()).toEqual({ kind: "failed", status: 500, code: "internal" });
  });

  it("shows the entries of a page that are well formed and skips the rest", async () => {
    const { client, api } = setup();
    const good = { id: "abc123", displayName: "Bob", title: "T", text: vex("T"), publishedAt: "2026-12-09T10:00:00.000Z" };
    api.script = [() => galleryPage([good, { ...good, id: "bad id!" }, { ...good, text: 3 }, null, "x", { ...good, id: "def456", publishedAt: "yesterday" }])];
    const result = await client.page();
    expect((result as { entries: Entry[] }).entries.map((entry) => entry.id)).toEqual(["abc123"]);
    expect(asEntry({ ...good, status: "removed" })).toBeUndefined();
    expect(asEntry({ ...good, status: "hidden" })?.status).toBe("hidden");
  });
});

describe("a build without the sign-in values or the API's address", () => {
  it.each([
    ["no API address", { baseUrl: undefined }],
    ["no sign-in values", { configured: false }],
  ])("makes no call at all: %s", async (_name, options) => {
    const { client, api } = setup(options);
    expect(client.enabled()).toBe(false);
    expect(client.signedIn()).toBe(false);
    expect(await client.page()).toEqual({ kind: "off" });
    expect(await client.mine()).toEqual({ kind: "off" });
    expect(await client.publish(vex("A"))).toEqual({ kind: "off" });
    expect(await client.setName("Alice")).toEqual({ kind: "off" });
    expect(await client.unpublish("x")).toEqual({ kind: "off" });
    expect(await client.report("x", "spam")).toEqual({ kind: "off" });
    expect(api.calls).toHaveLength(0);
  });
});

describe("signed out", () => {
  it("makes no authenticated call: nothing is sent for the calls that need a session", async () => {
    const { client, api, as } = setup();
    as(undefined);
    expect(await client.mine()).toEqual({ kind: "signedOut" });
    expect(await client.publish(vex("A"))).toEqual({ kind: "signedOut" });
    expect(await client.setName("Alice")).toEqual({ kind: "signedOut" });
    expect(await client.unpublish("x")).toEqual({ kind: "signedOut" });
    expect(await client.report("x", "spam")).toEqual({ kind: "signedOut" });
    expect(api.calls).toHaveLength(0);
    expect(client.signedIn()).toBe(false);
  });

  it("is signed out when the session cannot give a token, and when the API refuses the fresh token too", async () => {
    const { client, api } = setup();
    let first = true;
    api.script = [() => (first ? ((first = false), json(401, { message: "Unauthorized" })) : undefined)];
    expect((await client.mine()).kind).toBe("ok");
    expect(api.calls).toHaveLength(2);
    api.calls.length = 0;
    api.script = [() => json(401, { message: "Unauthorized" }), () => json(401, { message: "Unauthorized" })];
    expect(await client.mine()).toEqual({ kind: "signedOut" });
    expect(api.calls).toHaveLength(2);
  });
});

describe("an account deleted on another device", () => {
  const writes = (api: FakeApi) => api.calls.filter((call) => call.method !== "GET");

  it("answers signed out to each write, signs the device out, and tries each only once", async () => {
    for (const write of [
      (client: ReturnType<typeof setup>["client"]) => client.publish(vex("A")),
      (client: ReturnType<typeof setup>["client"]) => client.setName("Alice"),
      (client: ReturnType<typeof setup>["client"]) => client.report("A".repeat(22), "spam"),
    ]) {
      const { api, client, state } = setup();
      api.deleted.add("alice");
      expect(await write(client)).toEqual({ kind: "signedOut" });
      expect(writes(api)).toHaveLength(1);
      expect(state.signOuts).toBe(1);
      expect(client.signedIn()).toBe(false);
    }
  });

  it("makes no further authenticated request from the page, even if the session were still there", async () => {
    const { api, client, state } = setup();
    api.deleted.add("alice");
    expect(await client.publish(vex("A"))).toEqual({ kind: "signedOut" });
    const calls = api.calls.length;
    // The page's session is shown signed out; a stale token would not help either: the client remembers.
    state.user = "alice";
    expect(await client.publish(vex("A"))).toEqual({ kind: "signedOut" });
    expect(await client.mine()).toEqual({ kind: "signedOut" });
    expect(await client.unpublish("x")).toEqual({ kind: "signedOut" });
    expect(api.calls).toHaveLength(calls);
    expect(state.signOuts).toBe(1);
  });

  it("does not sign out for a read, the public list, or removing an entry: the API answers those", async () => {
    const { api, client, publishAs, state } = setup();
    const entry = await publishAs("alice", "Mine");
    api.deleted.add("alice");
    expect((await client.mine()).kind).toBe("ok");
    expect((await client.page()).kind).toBe("ok");
    expect(await client.unpublish(entry.id)).toEqual({ kind: "removed" });
    expect(state.signOuts).toBe(0);
  });

  it("does not take another 403 for it", async () => {
    const { api, client, state } = setup();
    api.script.push(() => json(403, { error: { code: "forbidden", message: "no" } }));
    expect(await client.publish(vex("A"))).toEqual({ kind: "failed", status: 403, code: "forbidden" });
    expect(state.signOuts).toBe(0);
  });
});

describe("publishing", () => {
  it("is 201 the first time, and 200 for the same text, which is already there", async () => {
    const { client, api, named } = setup();
    named("alice", "Alice Rossi");
    const first = await client.publish(vex("Scale up"));
    expect(first).toMatchObject({ kind: "published", entry: { title: "Scale up", displayName: "Alice Rossi", status: "visible" } });
    const again = await client.publish(vex("Scale up"));
    expect(again).toMatchObject({ kind: "already", entry: { id: (first as { entry: Entry }).entry.id } });
    expect(api.entries.size).toBe(1);
    expect(api.calls.map((call) => `${call.method} ${call.path} ${call.sub}`)).toEqual(["POST /gallery alice", "POST /gallery alice"]);
  });

  it("needs a display name: profile_required, then the name, then the publish goes through", async () => {
    const { client, api } = setup();
    expect(await client.publish(vex("Scale up"))).toEqual({ kind: "profile_required" });
    expect(await client.setName("Alice Rossi")).toEqual({ kind: "named", displayName: "Alice Rossi" });
    const result = await client.publish(vex("Scale up"));
    expect(result).toMatchObject({ kind: "published", entry: { displayName: "Alice Rossi" } });
    expect(api.profiles.get("alice")).toBe("Alice Rossi");
  });

  it("gives the API's message for a name it refuses", async () => {
    const { client } = setup();
    const refused = await client.setName("alice@example.com");
    expect(refused.kind).toBe("bad_name");
    expect((refused as { message: string }).message).toMatch(/no @/);
    expect((await client.setName("A")).kind).toBe("bad_name");
  });

  it("lists the parser's errors for text that does not parse, with their line and column", async () => {
    const { client, named } = setup();
    named("alice");
    const result = await client.publish("{title: Broken}\n{defaults: start=C3 end=C4 tempo=100}\n\n1 3 @ 3\n");
    expect(result.kind).toBe("invalid_vex");
    const details = (result as { details: { line: number; column: number; message: string }[] }).details;
    expect(details.length).toBeGreaterThan(0);
    expect(details.length).toBeLessThanOrEqual(DETAILS_MAX);
    expect(details[0]).toEqual({ line: expect.any(Number), column: expect.any(Number), message: expect.any(String) });
    expect(details[0]?.line).toBe(4);
  });

  it("says when the account keeps as many as it may, and when the text is over its limit", async () => {
    const { client, api, named } = setup();
    named("alice");
    api.publishedLimit = 1;
    expect((await client.publish(vex("One"))).kind).toBe("published");
    expect(await client.publish(vex("Two"))).toEqual({ kind: "limit_reached" });
    expect(await client.publish(`${vex("Big")}${"# padding\n".repeat(2000)}`)).toEqual({ kind: "too_large" });
  });

  it("is rate limited with the wait the API gave, in seconds", async () => {
    const { client, api, named } = setup();
    named("alice");
    api.publishPerHour = 1;
    expect((await client.publish(vex("One"))).kind).toBe("published");
    const result = await client.publish(vex("Two"));
    expect(result.kind).toBe("rate_limited");
    expect((result as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    api.script = [() => rateLimited(90)];
    expect(await client.publish(vex("Three"))).toEqual({ kind: "rate_limited", retryAfter: 90 });
  });

  it("has no wait to tell when the 429 gave none", async () => {
    const { client, api, named } = setup();
    named("alice");
    api.script = [() => json(429, { error: { code: "rate_limited", message: "slow down" } })];
    expect(await client.publish(vex("One"))).toEqual({ kind: "rate_limited", retryAfter: undefined });
  });

  it("is busy on the gateway's 429 and unavailable on a 503 that keeps coming", async () => {
    const { client, api, named } = setup();
    named("alice");
    api.script = [() => throttled()];
    expect(await client.publish(vex("One"))).toEqual({ kind: "busy" });
    api.script = [() => unavailable(), () => unavailable(), () => unavailable()];
    expect(await client.publish(vex("One"))).toEqual({ kind: "unavailable" });
  });

  it("is in the caller's own list only once the index has caught up, so the page adds it from the answer", async () => {
    const { client, api, named } = setup();
    named("alice");
    api.mineLags = true;
    const published = await client.publish(vex("Scale up"));
    expect(published.kind).toBe("published");
    expect(await client.mine()).toEqual({ kind: "ok", entries: [] });
    api.settle();
    const mine = await client.mine();
    expect((mine as { entries: Entry[] }).entries.map((entry) => entry.title)).toEqual(["Scale up"]);
  });
});

describe("unpublishing", () => {
  it("removes a visible entry from the public list and from the caller's", async () => {
    const { client, publishAs, as } = setup();
    const entry = await publishAs("alice", "Scale up");
    expect(await client.unpublish(entry.id)).toEqual({ kind: "removed" });
    expect(await client.mine()).toEqual({ kind: "ok", entries: [] });
    as(undefined);
    expect(await client.page()).toEqual({ kind: "ok", entries: [], cursor: undefined });
  });

  it("answers 204 for a hidden entry and leaves it hidden, in the caller's list and in no other", async () => {
    const { client, publishAs, api, as } = setup();
    const entry = await publishAs("alice", "Scale up");
    api.hide(entry.id);
    expect(await client.unpublish(entry.id)).toEqual({ kind: "removed" });
    const mine = await client.mine();
    expect((mine as { entries: Entry[] }).entries).toMatchObject([{ id: entry.id, status: "hidden" }]);
    as(undefined);
    expect(await client.page()).toEqual({ kind: "ok", entries: [], cursor: undefined });
  });

  it("is gone for an entry that is not the caller's or does not exist", async () => {
    const { client, publishAs, as } = setup();
    const entry = await publishAs("bob", "Scale up");
    as("alice");
    expect(await client.unpublish(entry.id)).toEqual({ kind: "gone" });
    expect(await client.unpublish("nothing-here")).toEqual({ kind: "gone" });
  });
});

describe("reporting", () => {
  it("is limited to the four reasons, in this order, and sends no other", async () => {
    expect(REASONS).toEqual(["offensive", "spam", "broken", "other"]);
    const { client, api, publishAs, as } = setup();
    const entry = await publishAs("bob", "Scale up");
    as("alice");
    api.calls.length = 0;
    expect(await client.report(entry.id, "rude" as never)).toMatchObject({ kind: "failed" });
    expect(api.calls).toHaveLength(0);
  });

  it("is 204, and the id is kept on this device", async () => {
    const { client, publishAs, as, device, api } = setup();
    const entry = await publishAs("bob", "Scale up");
    as("alice");
    expect(client.reported().has(entry.id)).toBe(false);
    expect(await client.report(entry.id, "spam")).toEqual({ kind: "reported" });
    expect(client.reported().has(entry.id)).toBe(true);
    expect(JSON.parse(device.getItem(REPORTED_KEY) as string)).toEqual([entry.id]);
    expect(api.calls.at(-1)).toMatchObject({ method: "POST", path: `/gallery/${entry.id}/report`, sub: "alice" });
  });

  it("is 204 again for the same entry and counts once", async () => {
    const { client, publishAs, as, api } = setup();
    const entry = await publishAs("bob", "Scale up");
    as("alice");
    expect(await client.report(entry.id, "spam")).toEqual({ kind: "reported" });
    expect(await client.report(entry.id, "offensive")).toEqual({ kind: "reported" });
    expect(api.entries.get(entry.id)?.reports).toBe(1);
    expect(client.reported().size).toBe(1);
  });

  it("is gone for an entry that is the caller's own, one that is hidden, one that is not there and an id that is malformed", async () => {
    const { client, publishAs, as, api } = setup();
    const own = await publishAs("alice", "Mine");
    const hidden = await publishAs("bob", "Hidden");
    api.hide(hidden.id);
    as("alice");
    expect(await client.report(own.id, "spam")).toEqual({ kind: "gone" });
    expect(await client.report(hidden.id, "spam")).toEqual({ kind: "gone" });
    expect(await client.report("A".repeat(22), "spam")).toEqual({ kind: "gone" });
    expect(await client.report("../mine", "spam")).toEqual({ kind: "gone" });
    expect(client.reported().size).toBe(0);
  });

  it("is rate limited after the day's allowance, with the wait, and keeps nothing for the report that was refused", async () => {
    const { client, publishAs, as, api } = setup();
    api.reportsPerDay = 1;
    const one = await publishAs("bob", "One");
    const two = await publishAs("bob", "Two");
    as("alice");
    expect(await client.report(one.id, "spam")).toEqual({ kind: "reported" });
    const refused = await client.report(two.id, "spam");
    expect(refused.kind).toBe("rate_limited");
    expect((refused as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    expect(client.reported().has(two.id)).toBe(false);
  });

  it("never says whether the report hid the entry: the third account gets the same answer as the first", async () => {
    const { client, publishAs, as, api } = setup();
    const entry = await publishAs("bob", "Scale up");
    const answers = [];
    for (const user of ["alice", "carol", "dave"]) {
      as(user);
      answers.push(await client.report(entry.id, "other"));
    }
    expect(answers).toEqual([{ kind: "reported" }, { kind: "reported" }, { kind: "reported" }]);
    expect(api.entries.get(entry.id)?.status).toBe("hidden");
    as(undefined);
    expect(await client.page()).toEqual({ kind: "ok", entries: [], cursor: undefined });
  });

  it("keeps at most REPORTED_MAX ids, dropping the oldest, and reads nothing from a value that is not a list of ids", async () => {
    const { client, publishAs, as, device } = setup();
    const entry = await publishAs("bob", "Scale up");
    const old = Array.from({ length: REPORTED_MAX + 50 }, (_, n) => `old${n}`);
    device.setItem(REPORTED_KEY, JSON.stringify(old));
    expect(client.reported().size).toBe(REPORTED_MAX);
    as("alice");
    await client.report(entry.id, "spam");
    const kept = JSON.parse(device.getItem(REPORTED_KEY) as string) as string[];
    expect(kept).toHaveLength(REPORTED_MAX);
    expect(kept.at(-1)).toBe(entry.id);
    expect(kept).not.toContain("old50");
    expect(kept).toContain("old249");

    expect(readReported(memory({ [REPORTED_KEY]: "not json" }))).toEqual([]);
    expect(readReported(memory({ [REPORTED_KEY]: JSON.stringify({ a: 1 }) }))).toEqual([]);
    expect(readReported(memory({ [REPORTED_KEY]: JSON.stringify(["ok1", 3, "no good!", "ok2"]) }))).toEqual(["ok1", "ok2"]);
    expect(readReported(undefined)).toEqual([]);
  });
});

// ---- what the page shows ----------------------------------------------------------------------------------

/** The strings of a language file, which are all `[key]` and `other = "text"`. */
const site = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const strings = (lang: string): Record<string, string> =>
  Object.fromEntries(
    [...readFileSync(join(site, `i18n/${lang}.toml`), "utf8").matchAll(/^\[([\w-]+)\]\nother = "(.*)"$/gm)].map((match) => [match[1] as string, (match[2] as string).replace(/\\"/g, '"')]),
  );
const en = translator(strings("en"));

/** A small stand-in for the elements the view builds: it records what was written, and refuses every way of writing HTML. */
class El {
  children: (El | string)[] = [];
  className = "";
  hidden = false;
  href = "";
  type = "";
  dateTime = "";
  readonly attributes = new Map<string, string>();
  private text = "";
  constructor(readonly tag: string) {}
  get textContent(): string {
    return this.text + this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join("");
  }
  set textContent(value: string) {
    this.children = [];
    this.text = value;
  }
  set innerHTML(_value: string) {
    throw new Error("innerHTML is never used on an entry");
  }
  set outerHTML(_value: string) {
    throw new Error("outerHTML is never used on an entry");
  }
  insertAdjacentHTML(): void {
    throw new Error("insertAdjacentHTML is never used on an entry");
  }
  append(...nodes: (El | string)[]): void {
    this.children.push(...nodes);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  find(predicate: (element: El) => boolean): El[] {
    return this.children.flatMap((child) => (typeof child === "string" ? [] : [...(predicate(child) ? [child] : []), ...child.find(predicate)]));
  }
}
const doc = { createElement: (tag: string) => new El(tag) } as unknown as Doc;
const tileOf = (entry: Entry, options: { mine?: boolean; reported?: boolean } = {}) => {
  const tile = entryTile(doc, entry, en, "en", options);
  return {
    ...tile,
    item: tile.item as unknown as El,
    actions: tile.actions as unknown as El,
    open: tile.open as unknown as El | undefined,
    save: tile.save as unknown as El | undefined,
    unpublish: tile.unpublish as unknown as El | undefined,
    report: tile.report as unknown as El | undefined,
  };
};
const ENTRY: Entry = { id: "abc123", displayName: "Alice Rossi", title: "Scale up", text: vex("Scale up"), publishedAt: "2026-12-07T12:00:00.000Z" };

describe("an entry's tile", () => {
  it("shows the title, the name, the date and the text, and offers to open it and to save it", () => {
    const { item, open, save } = tileOf(ENTRY);
    const text = item.textContent;
    expect(text).toContain("Scale up");
    expect(text).toContain("by Alice Rossi");
    expect(text).toContain("Published Dec 7, 2026");
    expect(text).toContain(ENTRY.text);
    expect(open?.textContent).toBe("Open in the Exercise editor");
    expect(save?.textContent).toBe("Save to Made by me");
    expect(open?.attributes.get("aria-label")).toBe("Open in the Exercise editor: Scale up");
    expect(save?.attributes.get("aria-label")).toBe("Save to Made by me: Scale up");
    expect(open?.hidden).toBe(true);
    expect(item.find((element) => element.tag === "time")[0]?.dateTime).toBe(ENTRY.publishedAt);
  });

  it("renders markup in a title, a name and a text as text, and builds nothing from it", () => {
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const { item } = tileOf({ ...ENTRY, title: hostile, displayName: `<b>${hostile}</b>`, text: `{title: ${hostile}}\n1 2 3\n${hostile}` });
    const text = item.textContent;
    expect(text).toContain(`by <b>${hostile}</b>`);
    expect(text).toContain(`{title: ${hostile}}`);
    expect(item.find((element) => element.tag === "h3")[0]?.textContent).toBe(hostile);
    // Only the tags the view itself makes exist: nothing the strings said became an element.
    const tags = new Set([item, ...item.find(() => true)].map((element) => element.tag));
    expect([...tags].sort()).toEqual(["button", "details", "div", "h3", "li", "p", "pre", "span", "summary", "time"]);
  });

  it("does the same for an entry that can be opened", () => {
    const hostile = "<img src=x onerror=alert(1)>";
    const entry = { ...ENTRY, title: hostile, displayName: hostile, text: vex(hostile) };
    expect(canOpen(entry.text)).toBe(true);
    const { item, open, save } = tileOf(entry);
    expect(item.textContent).toContain(`by ${hostile}`);
    expect(open?.attributes.get("aria-label")).toBe(`Open in the Exercise editor: ${hostile}`);
    expect(save?.attributes.get("aria-label")).toBe(`Save to Made by me: ${hostile}`);
    const tags = new Set([item, ...item.find(() => true)].map((element) => element.tag));
    expect([...tags].sort()).toEqual(["a", "button", "details", "div", "h3", "li", "p", "pre", "span", "summary", "time"]);
  });

  it("is built without innerHTML, outerHTML, insertAdjacentHTML or anything that evaluates, in the view, the words and both pages", () => {
    for (const file of ["gallery-view.ts", "gallery-text.ts", "gallery.ts", "gallery-publish.ts"]) {
      const code = readFileSync(join(site, "assets/js", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|createContextualFragment|DOMParser/);
    }
  });

  it("lists an entry whose text does not parse as one that cannot be opened, with no Open and no Save", () => {
    const { item, open, save } = tileOf({ ...ENTRY, text: "{title: Broken}\n1 3 @ 3\n" });
    expect(open).toBeUndefined();
    expect(save).toBeUndefined();
    expect(item.textContent).toContain("This exercise cannot be opened.");
    expect(item.find((element) => element.tag === "a" || element.tag === "button").map((element) => element.textContent)).toEqual(["Report"]);
  });

  it("does not take raw Strudel as an exercise", () => {
    expect(canOpen(vex("Fine"))).toBe(true);
    expect(canOpen('note("c3 e3 g3").s("piano")')).toBe(false);
    expect(canOpen("")).toBe(false);
    expect(canOpen(`${vex("Big")}${"# padding\n".repeat(9000)}`)).toBe(false);
  });

  it("has words for an entry with no title or no name", () => {
    const { item } = tileOf({ ...ENTRY, title: "", displayName: "" });
    expect(item.textContent).toContain("Untitled");
    expect(item.textContent).toContain("by a singer");
  });

  it("writes the date in the language of the page, and the API's own text when it cannot", () => {
    expect(dateText("2026-12-07T12:00:00.000Z", "it")).toBe("7 dic 2026");
    expect(dateText("2026-12-07T12:00:00.000Z", "en")).toBe("Dec 7, 2026");
    expect(dateText("2026-12-07T12:00:00.000Z", "not a language tag!")).toBe("2026-12-07T12:00:00.000Z");
  });
});

describe("an entry's Report button", () => {
  it("is on every entry that is not the caller's own, named for the entry", () => {
    const { report } = tileOf(ENTRY);
    expect(report?.textContent).toBe("Report");
    expect(report?.attributes.get("aria-label")).toBe("Report: Scale up");
    expect(report?.attributes.has("aria-disabled")).toBe(false);
  });

  it("is not on the caller's own entry", () => {
    expect(tileOf({ ...ENTRY, status: "visible" }, { mine: true }).report).toBeUndefined();
  });

  it("says Reported, still reachable by keyboard, for an entry this device reported", () => {
    const { report } = tileOf(ENTRY, { reported: true });
    expect(report?.textContent).toBe("Reported");
    expect(report?.attributes.get("aria-label")).toBe("Reported: Scale up");
    expect(report?.attributes.get("aria-disabled")).toBe("true");
    expect(report?.attributes.has("disabled")).toBe(false);
  });

  it("is built over exactly the four reasons the API takes, each with its words in both languages", () => {
    const layout = readFileSync(join(site, "layouts/gallery.html"), "utf8");
    const listed = /range slice ((?:"[a-z]+"\s*)+)\}\}/.exec(layout)?.[1]?.match(/"([a-z]+)"/g)?.map((word) => word.slice(1, -1));
    expect(listed).toEqual([...REASONS]);
    expect(layout).not.toMatch(/<textarea|type="text"/);
    for (const lang of ["en", "it"]) for (const reason of REASONS) expect(strings(lang)[`galleryReason-${reason}`], `${lang} ${reason}`).toBeTruthy();
  });
});

describe("the words for a report", () => {
  it("thanks the reporter, and never says whether the entry was hidden", () => {
    expect(reportText({ kind: "reported" }, en)).toBe("Thanks. It was reported.");
    for (const key of ["galleryReportThanks", "galleryReportGone", "galleryReportLimited"]) for (const lang of ["en", "it"]) expect(strings(lang)[key], `${lang} ${key}`).not.toMatch(/hid|nascost/i);
  });

  it("says an entry that cannot be reported is no longer available, and a limit with its wait", () => {
    expect(reportText({ kind: "gone" }, en)).toBe("This entry is no longer available.");
    expect(reportText({ kind: "rate_limited", retryAfter: 7200 }, en)).toBe("You have reported as much as is allowed for today. Try again in about 2 hours.");
    expect(reportText({ kind: "signedOut" }, en)).toBe("Sign in to report an entry.");
    expect(reportText({ kind: "unavailable" }, en)).toBe("The gallery is not answering right now. Try again in a moment.");
  });
});

describe("the caller's own tile", () => {
  it("has Unpublish, and the public tile has not", () => {
    expect(tileOf(ENTRY).unpublish).toBeUndefined();
    const own = tileOf({ ...ENTRY, status: "visible" }, { mine: true });
    expect(own.unpublish?.textContent).toBe("Unpublish");
    expect(own.unpublish?.attributes.get("aria-label")).toBe("Unpublish: Scale up");
    expect(own.item.textContent).not.toMatch(/Hidden/);
  });

  it("says of a hidden entry that it is hidden, not shown to others, that Unpublish will not remove it and who can restore it, and nothing of why", () => {
    const own = tileOf({ ...ENTRY, status: "hidden" }, { mine: true });
    const note = own.item.find((element) => element.className === "gallery-hidden")[0]?.textContent;
    expect(note).toBe("Hidden: this entry is not shown to others. Unpublish will not remove it; only the maintainer can restore it.");
    expect(note).not.toMatch(/report|\d|because|reason/i);
    expect(own.unpublish).toBeDefined();
  });

  it("is not offered to open when its text does not parse, but can still be unpublished", () => {
    const own = tileOf({ ...ENTRY, status: "visible", text: "{title: Broken}\n1 3 @ 3\n" }, { mine: true });
    expect(own.open).toBeUndefined();
    expect(own.save).toBeUndefined();
    expect(own.unpublish).toBeDefined();
  });
});

describe("the words for a publish and an unpublish", () => {
  it("says each answer of a publish plainly, with the numbers of the API's limits", () => {
    const entry = { ...ENTRY, status: "visible" as const };
    expect(publishText({ kind: "published", entry }, en)).toBe("Published to the community.");
    expect(publishText({ kind: "already", entry }, en)).toBe("Already published.");
    expect(publishText({ kind: "limit_reached" }, en)).toBe("You already have 50 exercises published, which is the most an account keeps. Unpublish one to publish another.");
    expect(publishText({ kind: "too_large" }, en)).toBe("This exercise is too long to publish: a published exercise holds up to 16 KB of text.");
    expect(publishText({ kind: "rate_limited", retryAfter: 1800 }, en)).toBe("You have published a lot in the last hour. Try again in about 30 minutes.");
    expect(publishText({ kind: "rate_limited", retryAfter: undefined }, en)).toBe("You have published a lot in the last hour. Try again in a moment.");
    expect(publishText({ kind: "offline" }, en)).toBe("The gallery needs a connection. The rest of the site works offline.");
    expect(publishText({ kind: "busy" }, en)).toBe("The gallery is busy. Try again in a moment.");
  });

  it("gives each parser error as line and column in the editor's words, the first few and a count of the rest", () => {
    const details = Array.from({ length: 5 }, (_, n) => ({ line: n + 1, column: 9, message: `unexpected "@" ${n}` }));
    expect(detailsText(details.slice(0, 1), en)).toBe('Line 1, column 9: unexpected "@" 0');
    expect(DETAILS_SHOWN).toBe(3);
    expect(detailsText(details, en)).toBe('Line 1, column 9: unexpected "@" 0 Line 2, column 9: unexpected "@" 1 Line 3, column 9: unexpected "@" 2 And 2 more.');
    expect(publishText({ kind: "invalid_vex", details: details.slice(0, 1) }, en)).toBe('This exercise has errors, so it cannot be published. Line 1, column 9: unexpected "@" 0');
    expect(publishText({ kind: "invalid_vex", details: [] }, en)).toBe("This exercise has errors, so it cannot be published.");
  });

  it("tells an unpublish: gone, and a hidden entry that is still there without saying why it is hidden", () => {
    expect(unpublishText({ kind: "removed" }, false, en)).toBe("Unpublished.");
    expect(unpublishText({ kind: "removed" }, true, en)).toBe("It is still hidden: unpublishing does not remove a hidden entry. Only the maintainer can restore it.");
    expect(unpublishText({ kind: "gone" }, false, en)).toBe("It was already gone.");
    expect(unpublishText({ kind: "busy" }, false, en)).toBe("The gallery is busy. Try again in a moment.");
  });
});

describe("the words for an answer", () => {
  it("says each failure of a read in its own words", () => {
    expect(failureText({ kind: "offline" }, en)).toBe("The gallery needs a connection. The rest of the site works offline.");
    expect(failureText({ kind: "busy" }, en)).toBe("The gallery is busy. Try again in a moment.");
    expect(failureText({ kind: "unavailable" }, en)).toBe("The gallery is not answering right now. Try again in a moment.");
    expect(failureText({ kind: "off" }, en)).toBe("The community gallery is not available in this build.");
    expect(failureText({ kind: "signedOut" }, en)).toBe("You are signed out. Sign in and try again.");
    expect(failureText({ kind: "failed", status: 500, code: "internal" }, en)).toBe("The gallery could not be reached (internal). Try again later.");
  });

  it("says a wait in minutes and hours, rounded up, and never in seconds", () => {
    expect(waitText(undefined, en)).toBe("a moment");
    expect(waitText(30, en)).toBe("a moment");
    expect(waitText(60, en)).toBe("about a minute");
    expect(waitText(61, en)).toBe("about 2 minutes");
    expect(waitText(3540, en)).toBe("about 59 minutes");
    expect(waitText(3599, en)).toBe("about an hour");
    expect(waitText(3600, en)).toBe("about an hour");
    expect(waitText(5 * 3600 + 1, en)).toBe("about 6 hours");
  });
});

describe("what the Library page loads", () => {
  it("has no engine in the words and none in the Library page's own script, so the Library does not carry the parser", () => {
    const imports = (file: string): string[] =>
      [...readFileSync(join(site, "assets/js", file), "utf8").matchAll(/^import [^;]*from "([^"]+)";/gm)].map((match) => match[1] as string);
    for (const file of ["gallery-text.ts", "gallery-publish.ts", "gallery-library.ts", "library.ts"]) {
      expect(imports(file), file).not.toContain("@singing-practice/engine");
      expect(imports(file), file).not.toContain("./gallery-view");
      expect(imports(file), file).not.toContain("./storage");
      expect(imports(file), file).not.toContain("./share");
    }
    // library.ts has nothing of the gallery in it: a build without it loads none.
    expect(imports("library.ts").filter((name) => name.startsWith("./gallery"))).toEqual([]);
  });
});

describe("the strings of the gallery", () => {
  it.each(["en", "it"])("have the same keys and placeholders in %s as in English", (lang) => {
    const own = strings(lang);
    const english = strings("en");
    const keys = Object.keys(english).filter((key) => key.startsWith("gallery"));
    expect(keys.length).toBeGreaterThan(30);
    for (const key of keys) {
      expect(own[key], `${lang} ${key}`).toBeTruthy();
      expect([...(own[key] as string).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(), `${lang} ${key}`).toEqual(
        [...(english[key] as string).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort(),
      );
    }
    expect(Object.keys(own).filter((key) => key.startsWith("gallery")).sort()).toEqual(keys.sort());
  });
});
