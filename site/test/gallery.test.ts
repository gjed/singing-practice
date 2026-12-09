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
  const state = { user: "user" in options ? options.user : "alice", online: true };
  const sleeps: number[] = [];
  const device = memory();
  const env: GalleryEnv = {
    baseUrl: "baseUrl" in options ? options.baseUrl : BASE,
    isConfigured: () => options.configured ?? true,
    signedIn: () => state.user !== undefined,
    getAccessToken: async () => (state.user === undefined ? undefined : tokenFor(state.user)),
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
