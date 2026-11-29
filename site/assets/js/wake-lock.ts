/*
 * Keeps the screen awake while a run plays, so a phone on a music stand does not dim in the middle of an
 * exercise. The browser drops a screen wake lock whenever the tab is hidden, so the lock is asked for again
 * when the tab is visible and a run is still on. Where the Wake Lock API is missing, or the request is
 * refused (low battery, a policy), nothing happens and nothing is shown: the run plays as it always did.
 */

interface Sentinel {
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

interface WakeLockHost {
  wakeLock?: { request(type: "screen"): Promise<Sentinel> };
}

interface VisibilityHost {
  visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface ScreenWake {
  /** A run started: hold the lock until `off`. */
  on(): void;
  /** The run stopped or ended: let the screen sleep again. */
  off(): void;
}

export function screenWake(
  host: WakeLockHost = navigator as WakeLockHost,
  doc: VisibilityHost = document,
): ScreenWake {
  let wanted = false;
  let held: Sentinel | undefined;
  let pending = false;

  async function acquire(): Promise<void> {
    if (!wanted || held || pending || !host.wakeLock || doc.visibilityState !== "visible") return;
    pending = true;
    try {
      const sentinel = await host.wakeLock.request("screen");
      if (!wanted) {
        await sentinel.release();
        return;
      }
      held = sentinel;
      sentinel.addEventListener("release", () => {
        if (held === sentinel) held = undefined;
      });
    } catch {
      // Unsupported or refused: the screen may sleep, and that is all.
    } finally {
      pending = false;
    }
  }

  doc.addEventListener("visibilitychange", () => void acquire());

  return {
    on() {
      wanted = true;
      void acquire();
    },
    off() {
      wanted = false;
      const sentinel = held;
      held = undefined;
      sentinel?.release().catch(() => undefined);
    },
  };
}
