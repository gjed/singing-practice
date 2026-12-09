import { HttpError } from "./http.js";
import { RATE_LIMITS } from "./limits.js";
import { userPk } from "./table.js";
import type { Table } from "./table.js";

/**
 * Spends one of the caller's allowance of `what` (`RATE_LIMITS`), or throws `429 rate_limited` with a `Retry-After` in
 * seconds. The gateway throttles a route as a whole and cannot tell callers apart; this is what stops one account.
 *
 * The count is one small row for each account and kind, `USER#<sub>` / `RATE#<what>`, in a fixed window that starts at the
 * first call after the last window ended. The row is overwritten when the next window starts, so it never piles up and
 * needs no time to live, and delete-my-data removes it with the rest of the partition. A window is fixed, not sliding: at
 * the turn of one a caller can spend a window's allowance twice in quick succession, which is the ceiling of this design.
 */
export async function spend(table: Table, sub: string, what: keyof typeof RATE_LIMITS, now: number): Promise<void> {
  const { count, windowMs } = RATE_LIMITS[what];
  const wait = await table.take({ pk: userPk(sub), sk: `RATE#${what}` }, count, windowMs, now);
  if (wait > 0) {
    const seconds = Math.ceil(wait / 1000);
    throw new HttpError(429, "rate_limited", `too many ${what === "publish" ? "exercises published" : "reports"}: try again in ${seconds} seconds`, undefined, {
      "retry-after": String(seconds),
    });
  }
}
