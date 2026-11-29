import { describe, expect, it } from "vitest";
import { screenWake } from "../assets/js/wake-lock";

/** A Wake Lock API that records its calls, and a document whose visibility the test flips. */
function fake(options: { supported?: boolean; refuse?: boolean } = {}) {
  const log: string[] = [];
  const listeners: Array<() => void> = [];
  const doc = {
    visibilityState: "visible",
    addEventListener: (_type: "visibilitychange", listener: () => void) => void listeners.push(listener),
  };
  const sentinels: Array<{ release(): Promise<void>; addEventListener(t: "release", l: () => void): void; fire(): void }> = [];
  const host = options.supported === false
    ? {}
    : {
        wakeLock: {
          async request(type: "screen") {
            log.push(`request ${type}`);
            if (options.refuse) throw new Error("NotAllowedError");
            const releases: Array<() => void> = [];
            const sentinel = {
              async release() {
                log.push("release");
              },
              addEventListener: (_t: "release", l: () => void) => void releases.push(l),
              fire: () => releases.forEach((l) => l()),
            };
            sentinels.push(sentinel);
            return sentinel;
          },
        },
      };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const visibility = async (state: string) => {
    doc.visibilityState = state;
    listeners.forEach((l) => l());
    await flush();
  };
  return { host, doc, log, sentinels, visibility, flush };
}

describe("screenWake", () => {
  it("requests the lock when a run starts and releases it when the run stops", async () => {
    const t = fake();
    const wake = screenWake(t.host, t.doc);
    wake.on();
    await t.flush();
    expect(t.log).toEqual(["request screen"]);
    wake.off();
    await t.flush();
    expect(t.log).toEqual(["request screen", "release"]);
  });

  it("asks once for a run however many times it is told", async () => {
    const t = fake();
    const wake = screenWake(t.host, t.doc);
    wake.on();
    wake.on();
    await t.flush();
    wake.on();
    await t.flush();
    expect(t.log).toEqual(["request screen"]);
  });

  it("asks again when the tab comes back and the run is still on", async () => {
    const t = fake();
    const wake = screenWake(t.host, t.doc);
    wake.on();
    await t.flush();
    await t.visibility("hidden");
    t.sentinels[0]!.fire();
    await t.visibility("visible");
    expect(t.log).toEqual(["request screen", "request screen"]);
  });

  it("does not ask again once the run is over, or while the tab is hidden", async () => {
    const t = fake();
    const wake = screenWake(t.host, t.doc);
    wake.on();
    await t.flush();
    wake.off();
    t.sentinels[0]!.fire();
    await t.visibility("visible");
    expect(t.log).toEqual(["request screen", "release"]);

    const hidden = fake();
    hidden.doc.visibilityState = "hidden";
    const other = screenWake(hidden.host, hidden.doc);
    other.on();
    await hidden.flush();
    expect(hidden.log).toEqual([]);
    await hidden.visibility("visible");
    expect(hidden.log).toEqual(["request screen"]);
  });

  it("gives back a lock that arrives after the run already stopped", async () => {
    const t = fake();
    const wake = screenWake(t.host, t.doc);
    wake.on();
    wake.off();
    await t.flush();
    expect(t.log).toEqual(["request screen", "release"]);
  });

  it("does nothing, quietly, where the API is missing or the request is refused", async () => {
    const missing = fake({ supported: false });
    const a = screenWake(missing.host, missing.doc);
    a.on();
    a.off();
    const refused = fake({ refuse: true });
    const b = screenWake(refused.host, refused.doc);
    b.on();
    await refused.flush();
    b.off();
    await refused.flush();
    expect(refused.log).toEqual(["request screen"]);
  });
});
