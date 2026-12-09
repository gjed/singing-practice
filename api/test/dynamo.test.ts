import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { dynamoTable } from "../src/dynamo.js";
import { ConditionFailed } from "../src/table.js";

/** A client that records the commands it is given and answers from a queue: the translation to DynamoDB is what is under test. */
function stub(...answers: (unknown | Error)[]) {
  const sent: { name: string; input: Record<string, unknown> }[] = [];
  const client = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
      sent.push({ name: command.constructor.name, input: command.input });
      const answer = answers.shift() ?? {};
      if (answer instanceof Error) throw answer;
      return answer;
    },
  } as unknown as DynamoDBDocumentClient;
  return { table: dynamoTable(client, "t"), sent };
}

const named = (name: string, extra: object = {}) => Object.assign(new Error(name), { name, ...extra });

describe("the DynamoDB table", () => {
  it("reads the change feed from the local index, asking for whole items and a consistent read", async () => {
    const { table, sent } = stub({ Items: [{ pk: "p" }] });
    const page = await table.queryCursor("USER#a", 4, { limit: 11, consistent: true });
    expect(page).toEqual({ items: [{ pk: "p" }] });
    expect(sent[0]).toMatchObject({
      name: "QueryCommand",
      input: {
        TableName: "t",
        IndexName: "by-cursor",
        Select: "ALL_ATTRIBUTES",
        Limit: 11,
        ConsistentRead: true,
        KeyConditionExpression: "pk = :pk AND #c > :after",
        ExpressionAttributeValues: { ":pk": "USER#a", ":after": 4 },
      },
    });
  });

  it("lists the gallery newest first from its index, and passes the start key on", async () => {
    const { table, sent } = stub({ Items: [], LastEvaluatedKey: { pk: "x" } });
    const page = await table.queryGallery({ limit: 5, startKey: { pk: "k" } });
    expect(page.lastKey).toEqual({ pk: "x" });
    expect(sent[0]?.input).toMatchObject({ IndexName: "gallery", ScanIndexForward: false, ExclusiveStartKey: { pk: "k" }, Limit: 5 });
    expect(sent[0]?.input).not.toHaveProperty("ConsistentRead");
  });

  it("lists the owner's entries from the owner index", async () => {
    const { table, sent } = stub({ Items: [] });
    await table.queryOwner("sub", { limit: 50 });
    expect(sent[0]?.input).toMatchObject({ IndexName: "owner", ScanIndexForward: false, ExpressionAttributeValues: { ":o": "sub" } });
  });

  it("queries a whole partition without a prefix, and a prefix with begins_with", async () => {
    const { table, sent } = stub({ Items: [] }, { Items: [] });
    await table.queryUser("USER#a", "", { limit: 25, consistent: true });
    await table.queryUser("USER#a", "ITEM#", { limit: 25 });
    expect(sent[0]?.input.KeyConditionExpression).toBe("pk = :pk");
    expect(sent[1]?.input.KeyConditionExpression).toBe("pk = :pk AND begins_with(sk, :p)");
  });

  it("puts an entry only if absent, and turns a failed condition into ConditionFailed", async () => {
    const { table, sent } = stub({}, named("ConditionalCheckFailedException"));
    await table.put({ pk: "a", sk: "b" }, { ifAbsent: true });
    expect(sent[0]?.input.ConditionExpression).toBe("attribute_not_exists(pk)");
    await expect(table.put({ pk: "a", sk: "b" }, { ifAbsent: true })).rejects.toBeInstanceOf(ConditionFailed);
  });

  it("deletes with an owner condition, and turns a failed one into ConditionFailed", async () => {
    const { table, sent } = stub(named("ConditionalCheckFailedException"));
    await expect(table.delete({ pk: "GAL#a", sk: "ENTRY" }, { ifOwner: "sub" })).rejects.toBeInstanceOf(ConditionFailed);
    expect(sent[0]?.input).toMatchObject({ ConditionExpression: "ownerSub = :o", ExpressionAttributeValues: { ":o": "sub" } });
  });

  it("deletes an entry only while it is visible when asked to", async () => {
    const { table, sent } = stub({}, {});
    await table.delete({ pk: "GAL#a", sk: "ENTRY" }, { ifOwner: "sub", ifVisible: true });
    await table.delete({ pk: "GAL#a", sk: "ENTRY" });
    expect(sent[0]?.input).toMatchObject({
      ConditionExpression: "ownerSub = :o AND #s = :v",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":o": "sub", ":v": "visible" },
    });
    expect(sent[1]?.input).not.toHaveProperty("ConditionExpression");
  });

  it("commits the counter and the items in one transaction, the counter conditional on where it was", async () => {
    const { table, sent } = stub({}, {});
    await table.commit({ pk: "USER#a", from: 3, to: 5, addItems: 1 }, [{ pk: "USER#a", sk: "ITEM#range#_", cursor: 4 }, { pk: "USER#a", sk: "ITEM#mode#_", cursor: 5 }]);
    await table.commit({ pk: "USER#a", from: 0, to: 1, addItems: 1 }, [{ pk: "USER#a", sk: "ITEM#range#_", cursor: 1 }]);
    const [first, second] = sent.map((command) => command.input.TransactItems as { Update?: Record<string, unknown>; Put?: unknown }[]);
    expect(first).toHaveLength(3);
    expect(first?.[0]?.Update).toMatchObject({
      Key: { pk: "USER#a", sk: "META" },
      ConditionExpression: "#s = :from",
      ExpressionAttributeValues: { ":to": 5, ":from": 3, ":add": 1 },
    });
    expect(first?.slice(1).every((write) => write.Put !== undefined)).toBe(true);
    expect(second?.[0]?.Update).toMatchObject({ ConditionExpression: "attribute_not_exists(#s) OR #s = :from" });
  });

  it.each([
    ["a failed condition", [{ Code: "None" }, { Code: "ConditionalCheckFailed" }]],
    ["a conflict between transactions", [{ Code: "TransactionConflict" }]],
  ])("turns %s of the transaction into ConditionFailed", async (_why, CancellationReasons) => {
    const { table } = stub(named("TransactionCanceledException", { CancellationReasons }));
    await expect(table.commit({ pk: "USER#a", from: 1, to: 2, addItems: 0 }, [])).rejects.toBeInstanceOf(ConditionFailed);
  });

  it.each(["ProvisionedThroughputExceeded", "ThrottlingError"])("names a transaction cancelled for capacity (%s) as the error the router answers 503 for", async (Code) => {
    const { table } = stub(named("TransactionCanceledException", { CancellationReasons: [{ Code: "None" }, { Code }] }));
    await expect(table.commit({ pk: "USER#a", from: 1, to: 2, addItems: 0 }, [])).rejects.toMatchObject({ name: "ProvisionedThroughputExceededException" });
  });

  it("lets any other failure of the transaction through", async () => {
    const { table } = stub(named("TransactionCanceledException", { CancellationReasons: [{ Code: "ValidationError" }] }));
    await expect(table.commit({ pk: "USER#a", from: 1, to: 2, addItems: 0 }, [])).rejects.toMatchObject({ name: "TransactionCanceledException" });
  });

  const report = { pk: "USER#b", sk: "REPORT#e", entryId: "e", entryAt: "2026-12-07T12:00:00.000Z", reason: "spam", reportedAt: "2026-12-08T12:00:00.000Z" };
  const transact = (command: { input: Record<string, unknown> } | undefined) =>
    command?.input.TransactItems as { Put?: Record<string, unknown>; Update?: Record<string, unknown>; Delete?: Record<string, unknown> }[];

  it("reports in one transaction: the reporter's row once, and the count of the entry from where it was read", async () => {
    const { table, sent } = stub({}, {}, {});
    await table.reportEntry(report, 0, false);
    await table.reportEntry(report, 1, false);
    await table.reportEntry(report, 2, true);
    const [first, second, third] = sent.map(transact);
    expect(first?.[0]?.Put).toMatchObject({ Item: report, ConditionExpression: "attribute_not_exists(pk) OR entryAt <> :at" });
    expect(first?.[1]?.Update).toMatchObject({
      Key: { pk: "GAL#e", sk: "ENTRY" },
      UpdateExpression: "SET #r = :to",
      ConditionExpression: "#s = :visible AND (attribute_not_exists(#r) OR #r = :seen)",
      ExpressionAttributeValues: { ":to": 1, ":seen": 0, ":visible": "visible" },
    });
    expect(second?.[1]?.Update).toMatchObject({ ConditionExpression: "#s = :visible AND #r = :seen", ExpressionAttributeValues: { ":to": 2, ":seen": 1 } });
    // The hide is in the same write as the count, and takes the entry out of the sparse index.
    expect(third?.[1]?.Update).toMatchObject({ UpdateExpression: "SET #r = :to, #s = :hidden REMOVE listPK, listSK", ExpressionAttributeValues: { ":hidden": "hidden", ":to": 3 } });
    expect(second?.[1]?.Update).not.toHaveProperty("ExpressionAttributeValues.:hidden");
  });

  it("turns a report that lost to another write into ConditionFailed, and a busy table into the error for 503", async () => {
    const { table } = stub(
      named("TransactionCanceledException", { CancellationReasons: [{ Code: "None" }, { Code: "ConditionalCheckFailed" }] }),
      named("TransactionCanceledException", { CancellationReasons: [{ Code: "ThrottlingError" }, { Code: "None" }] }),
    );
    await expect(table.reportEntry(report, 0, false)).rejects.toBeInstanceOf(ConditionFailed);
    await expect(table.reportEntry(report, 0, false)).rejects.toMatchObject({ name: "ProvisionedThroughputExceededException" });
  });

  it("takes a report back with the row and the count in one transaction, only for the entry the report was made on", async () => {
    const { table, sent } = stub({});
    await table.withdrawReport(report);
    const [items] = sent.map(transact);
    expect(items?.[0]?.Delete).toMatchObject({ Key: { pk: "USER#b", sk: "REPORT#e" } });
    expect(items?.[1]?.Update).toMatchObject({
      Key: { pk: "GAL#e", sk: "ENTRY" },
      UpdateExpression: "SET #r = #r - :one",
      ConditionExpression: "publishedAt = :at AND #r > :zero AND (attribute_not_exists(restoredAt) OR restoredAt < :reportedAt)",
      ExpressionAttributeValues: { ":at": report.entryAt, ":reportedAt": report.reportedAt },
    });
  });

  it("deletes the row alone when the entry's count does not hold the report", async () => {
    const { table, sent } = stub(named("TransactionCanceledException", { CancellationReasons: [{ Code: "None" }, { Code: "ConditionalCheckFailed" }] }), {});
    await table.withdrawReport(report);
    expect(sent.map((command) => command.name)).toEqual(["TransactWriteCommand", "DeleteCommand"]);
    expect(sent[1]?.input).toMatchObject({ Key: { pk: "USER#b", sk: "REPORT#e" } });
  });

  it("does not take a report back, or delete its row, while two transactions meet: the caller tries again", async () => {
    const { table, sent } = stub(named("TransactionCanceledException", { CancellationReasons: [{ Code: "TransactionConflict" }, { Code: "None" }] }));
    await expect(table.withdrawReport(report)).rejects.toBeInstanceOf(ConditionFailed);
    expect(sent).toHaveLength(1);
  });

  it("spends from the window that is running with one conditional write", async () => {
    const { table, sent } = stub({});
    expect(await table.take({ pk: "USER#a", sk: "RATE#publish" }, 20, 3_600_000, 10_000_000)).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.input).toMatchObject({
      Key: { pk: "USER#a", sk: "RATE#publish" },
      UpdateExpression: "SET #c = #c + :one",
      ConditionExpression: "#w > :cutoff AND #c < :limit",
      ExpressionAttributeValues: { ":one": 1, ":cutoff": 6_400_000, ":limit": 20 },
    });
  });

  it("starts a new window when there is none or it is over, with a second conditional write", async () => {
    const { table, sent } = stub(named("ConditionalCheckFailedException"), {});
    expect(await table.take({ pk: "USER#a", sk: "RATE#publish" }, 20, 3_600_000, 10_000_000)).toBe(0);
    expect(sent[1]?.input).toMatchObject({
      UpdateExpression: "SET #w = :now, #c = :one",
      ConditionExpression: "attribute_not_exists(#w) OR #w <= :cutoff",
      ExpressionAttributeValues: { ":now": 10_000_000, ":one": 1, ":cutoff": 6_400_000 },
    });
  });

  it("counts a call that lost the start of a window to another call, rather than answering a full window", async () => {
    const refused = named("ConditionalCheckFailedException");
    const { table, sent } = stub(refused, refused, {});
    expect(await table.take({ pk: "USER#a", sk: "RATE#publish" }, 20, 3_600_000, 10_000_000)).toBe(0);
    expect(sent.map((command) => command.name)).toEqual(["UpdateCommand", "UpdateCommand", "UpdateCommand"]);
    expect(sent[2]?.input).toMatchObject({ UpdateExpression: "SET #c = #c + :one" });
  });

  it("answers how long is left of the window when both writes are refused", async () => {
    const refused = named("ConditionalCheckFailedException");
    const { table, sent } = stub(refused, refused, refused, refused, { Item: { windowStart: 9_000_000 } });
    expect(await table.take({ pk: "USER#a", sk: "RATE#publish" }, 20, 3_600_000, 10_000_000)).toBe(2_600_000);
    expect(sent[4]).toMatchObject({ name: "GetCommand", input: { ConsistentRead: true } });
  });

  it("waits at least a second, and lets another failure through", async () => {
    const refused = named("ConditionalCheckFailedException");
    const { table } = stub(refused, refused, refused, refused, { Item: { windowStart: 6_400_500 } }, named("ProvisionedThroughputExceededException"));
    expect(await table.take({ pk: "USER#a", sk: "RATE#publish" }, 20, 3_600_000, 10_000_000)).toBe(1000);
    await expect(table.take({ pk: "USER#a", sk: "RATE#publish" }, 20, 3_600_000, 10_000_000)).rejects.toMatchObject({ name: "ProvisionedThroughputExceededException" });
  });

  const entry = { pk: "GAL#e", sk: "ENTRY" };

  it("hides an entry with the change a third report makes: hidden, and out of the sparse index", async () => {
    const { table, sent } = stub({});
    expect(await table.hideEntry(entry)).toBe("changed");
    expect(sent[0]?.input).toMatchObject({
      Key: entry,
      UpdateExpression: "SET #s = :hidden REMOVE listPK, listSK",
      ConditionExpression: "attribute_exists(pk) AND #s <> :hidden",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: { ":hidden": "hidden" },
    });
  });

  it("restores an entry into the index at its own place, with its count back to 0", async () => {
    const { table, sent } = stub({});
    expect(await table.restoreEntry(entry, "2026-12-07T12:00:00.000Z#e", "2026-12-09T08:00:00.000Z")).toBe("changed");
    expect(sent[0]?.input).toMatchObject({
      Key: entry,
      UpdateExpression: "SET #s = :visible, listPK = :list, listSK = :listSK, #r = :zero, restoredAt = :at",
      ConditionExpression: "attribute_exists(pk) AND #s = :hidden",
      ExpressionAttributeNames: { "#s": "status", "#r": "reports" },
      ExpressionAttributeValues: { ":list": "GALLERY", ":listSK": "2026-12-07T12:00:00.000Z#e", ":zero": 0, ":at": "2026-12-09T08:00:00.000Z" },
    });
  });

  it.each([
    ["an entry that is already as asked", { Item: entry }, "unchanged"],
    ["an entry that is not there", {}, "missing"],
  ])("tells %s from a failed condition", async (_why, row, answer) => {
    const refused = named("ConditionalCheckFailedException");
    const { table, sent } = stub(refused, row, refused, row);
    expect(await table.hideEntry(entry)).toBe(answer);
    expect(await table.restoreEntry(entry, "x#e", "t")).toBe(answer);
    expect(sent[1]).toMatchObject({ name: "GetCommand", input: { ConsistentRead: true } });
  });

  it("lets another failure of a hide through", async () => {
    const { table } = stub(named("AccessDeniedException"));
    await expect(table.hideEntry(entry)).rejects.toMatchObject({ name: "AccessDeniedException" });
  });

  it("deletes in batches of 25 and asks again for what DynamoDB leaves unprocessed", async () => {
    const keys = Array.from({ length: 30 }, (_, i) => ({ pk: "p", sk: `s${i}` }));
    const leftover = { DeleteRequest: { Key: keys[0] } };
    const { table, sent } = stub({ UnprocessedItems: { t: [leftover] } }, {}, {});
    await table.deleteMany(keys);
    expect(sent.map((command) => (command.input.RequestItems as { t: unknown[] }).t.length)).toEqual([25, 1, 5]);
  });

  it("fails rather than loop when keys stay unprocessed", async () => {
    const stuck = { UnprocessedItems: { t: [{ DeleteRequest: { Key: { pk: "p", sk: "s" } } }] } };
    const { table } = stub(stuck, stuck, stuck, stuck, stuck, stuck, stuck);
    await expect(table.deleteMany([{ pk: "p", sk: "s" }])).rejects.toMatchObject({ name: "ProvisionedThroughputExceededException" });
  });

  it("fails with the capacity error when keys stay unprocessed on a read", async () => {
    const stuck = { UnprocessedKeys: { t: { Keys: [{ pk: "p", sk: "s" }] } } };
    const { table } = stub(stuck, stuck, stuck, stuck, stuck, stuck, stuck);
    await expect(table.batchGet([{ pk: "p", sk: "s" }])).rejects.toMatchObject({ name: "ProvisionedThroughputExceededException" });
  });

  it("reads keys in groups of 100 and returns what exists", async () => {
    const keys = Array.from({ length: 120 }, (_, i) => ({ pk: "p", sk: `s${i}` }));
    const { table, sent } = stub({ Responses: { t: [{ sk: "a" }] } }, { Responses: { t: [{ sk: "b" }] } });
    expect(await table.batchGet(keys, true)).toEqual([{ sk: "a" }, { sk: "b" }]);
    expect(sent.map((command) => ((command.input.RequestItems as { t: { Keys: unknown[] } }).t.Keys.length))).toEqual([100, 20]);
  });

  it("updates a display name only on an entry that exists, and ignores one that is gone", async () => {
    const { table, sent } = stub(named("ConditionalCheckFailedException"));
    await table.setDisplayName({ pk: "GAL#a", sk: "ENTRY" }, "Alice");
    expect(sent[0]?.input).toMatchObject({ ConditionExpression: "attribute_exists(pk)", ExpressionAttributeValues: { ":n": "Alice" } });
  });
});
