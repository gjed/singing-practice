import { badRequest, notFound } from "./http.js";
import { MAX_WRITE_ATTEMPTS, REPORTS_TO_HIDE, REPORT_REASONS } from "./limits.js";
import { spend } from "./rate.js";
import { ConditionFailed, entryKey, reportKey } from "./table.js";
import type { Item, Table } from "./table.js";

export function reasonOf(raw: unknown): string {
  if (typeof raw !== "string" || !REPORT_REASONS.includes(raw)) throw badRequest(`reason must be one of: ${REPORT_REASONS.join(", ")}`);
  return raw;
}

/**
 * Records the caller's report of an entry. Only a visible entry that is not the caller's can be reported; anything else
 * is not found, so nothing says whether an entry is hidden, someone else's, or not there. A second report of the same
 * entry by the same account does nothing and does not count twice.
 *
 * The report is a row in the reporter's own partition (src/table.ts), and the entry holds a count of them. The count moves
 * in the same transaction as the row, from the value this call read: when it reaches REPORTS_TO_HIDE the same write hides
 * the entry, and a write that finds the count moved (another report got in first, or an admin restored the entry) reads
 * again and decides again. A restored entry is therefore never hidden by a report that read it before.
 */
export async function reportEntry(table: Table, sub: string, id: string, reason: string, now: number): Promise<void> {
  let spent = false;
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    const entry = await table.get(entryKey(id), true);
    if (!entry || entry.status !== "visible" || entry.ownerSub === sub) throw notFound();
    const prior = await table.get(reportKey(sub, id), true);
    if (prior?.entryAt === entry.publishedAt) return;
    // Once, however many times the write is tried again, and only for a report that is new: a repeat costs nothing.
    if (!spent) await spend(table, sub, "report", now);
    spent = true;
    const seen = typeof entry.reports === "number" ? entry.reports : 0;
    const report: Item = { ...reportKey(sub, id), entryId: id, entryAt: entry.publishedAt, reason, reportedAt: new Date(now).toISOString() };
    try {
      await table.reportEntry(report, seen, seen + 1 >= REPORTS_TO_HIDE);
      return;
    } catch (error) {
      if (!(error instanceof ConditionFailed)) throw error;
    }
  }
  throw new ConditionFailed();
}
