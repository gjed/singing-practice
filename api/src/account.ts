import { HttpError } from "./http.js";
import { DELETED_MARKER_MS, MAX_DELETE_PER_CALL } from "./limits.js";
import { renameEntries } from "./gallery.js";
import { DELETED_SK, PROFILE_SK, REPORT_PREFIX, userPk } from "./table.js";
import type { Item, Key, Table } from "./table.js";
import { displayNameOf } from "./validate.js";

export async function readProfile(table: Table, sub: string): Promise<{ displayName: string | null }> {
  const profile = await table.get({ pk: userPk(sub), sk: PROFILE_SK }, true);
  return { displayName: (profile?.displayName as string | undefined) ?? null };
}

/** Sets the public display name, and shows it on the entries already published. The sign-in email address is never stored. */
export async function writeProfile(table: Table, sub: string, rawName: unknown, now: number): Promise<{ displayName: string }> {
  const displayName = displayNameOf(rawName);
  await table.put({ pk: userPk(sub), sk: PROFILE_SK, displayName, updatedAt: now });
  await renameEntries(table, sub, displayName);
  return { displayName };
}

/**
 * Marks the account deleted for as long as its access token can be used: the user pool's token stays valid for an hour after
 * the user is deleted, and the JWT authorizer accepts it, so another device could still write rows that nobody could ever
 * delete. `DELETE /me` writes this first, and every call writes it again, so a deletion of many calls stays marked. Only ids
 * and times: the account's partition, `deletedAt` in milliseconds, `expiresAt` in epoch seconds, which is what the table's
 * time to live reads (the row is removed some hours after it, so `refuseDeleted` compares the time itself).
 */
export async function markDeleted(table: Table, sub: string, now: number): Promise<void> {
  await table.put({ pk: userPk(sub), sk: DELETED_SK, deletedAt: now, expiresAt: Math.ceil((now + DELETED_MARKER_MS) / 1000) });
}

/**
 * Throws 403 `account_deleted` while the account's marker has not expired. Every route that writes goes through this (router.ts
 * decides which). The read is strongly consistent: an eventually consistent one could miss a marker written an instant before,
 * which is the write this exists to stop. A marker that is not a number of seconds counts as unexpired.
 *
 * SIMPLIFIED: check, then write. A write that passed this a few milliseconds before the marker landed can still be stored after
 * the deletion's last pass: the ceiling is the requests in flight at the instant of deletion, which the site's second `DELETE /me`
 * pass (after the user pool call) narrows to those still in flight after it. The upgrade is a ConditionCheck on the marker's
 * absence inside the sync's transaction (and a condition on the other writes), which needs the permission for it in both
 * the Lambda role (infra/lambda.tf) and the permissions boundary in homelab-aws.
 */
export async function refuseDeleted(table: Table, sub: string, now: number): Promise<void> {
  const marker = await table.get({ pk: userPk(sub), sk: DELETED_SK }, true);
  if (marker && !(typeof marker.expiresAt === "number" && marker.expiresAt * 1000 <= now))
    throw new HttpError(403, "account_deleted", "this account was deleted, so nothing more can be written to it");
}

/**
 * Deletes what the caller owns: every item, the profile, the counter, every gallery entry, and every report the caller
 * made. The entries are not in the caller's partition, so they are found through the `owner` index; the rest is the
 * partition, where the reports are too. A report is taken off the count of its entry first (`withdrawReport`), so that
 * deleting the data leaves no trace in the count either, and cannot be used to report the same entry twice. The reports
 * on the caller's own entries went with the entries: they are only a count on them. Each round deletes
 * what is there and looks again, and a round that finds nothing ends it with `done: true`. At most MAX_DELETE_PER_CALL rows
 * go per call, so a call that is cut off, or fails halfway, is simply made again: what is already gone is not looked for,
 * and nothing it did needs undoing. The `owner` index is read eventually consistent, so an entry published in the last
 * instant before the call may need one more call: a caller that wants to be sure calls again until `done` and sees `deleted: 0`.
 * Rows the index still lists after they were deleted are paged past, however many there are. The marker (`markDeleted`) is not
 * deleted, not counted and does not keep `done` false: it is what keeps the account's other devices out until the token is dead.
 */
export async function deleteAccountData(table: Table, sub: string, limit: number = MAX_DELETE_PER_CALL): Promise<{ deleted: number; done: boolean }> {
  const pk = userPk(sub);
  let deleted = 0;
  while (deleted < limit) {
    // Only entries that still exist count, and the index can lag the deletes just made, so its first rows can all be gone.
    // Page on past them: a call that stopped at stale rows would say done with entries left.
    let entries: Item[] = [];
    let startKey: Item | undefined;
    do {
      const published = await table.queryOwner(sub, { limit: 25, ...(startKey ? { startKey } : {}) });
      entries = await table.batchGet(published.items.map((item) => ({ pk: item.pk as string, sk: item.sk as string })), true);
      startKey = published.lastKey;
    } while (entries.length === 0 && startKey);
    const owned = await table.queryUser(pk, "", { limit: 25, consistent: true });
    const isReport = (item: Item): boolean => (item.sk as string).startsWith(REPORT_PREFIX);
    const reports = owned.items.filter(isReport);
    const isOwn = (item: Item): boolean => !isReport(item) && item.sk !== DELETED_SK;
    const keys: Key[] = [...entries.filter((entry) => entry.ownerSub === sub), ...owned.items.filter(isOwn)].map((item) => ({
      pk: item.pk as string,
      sk: item.sk as string,
    }));
    if (keys.length === 0 && reports.length === 0) return { deleted, done: true };
    for (const report of reports) await table.withdrawReport(report);
    if (keys.length > 0) await table.deleteMany(keys);
    deleted += keys.length + reports.length;
  }
  return { deleted, done: false };
}
