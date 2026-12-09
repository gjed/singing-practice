import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type { BatchGetCommandOutput, BatchWriteCommandOutput, DynamoDBDocumentClient, QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { ConditionFailed, GALLERY_LIST, META_SK, entryKey } from "./table.js";
import type { Bump, Item, Key, Moderated, Page, QueryOptions, Table } from "./table.js";

/** The index names of infra/dynamodb.tf. */
const BY_CURSOR = "by-cursor";
const GALLERY = "gallery";
const OWNER = "owner";

const isCode = (error: unknown, name: string): boolean => error instanceof Error && error.name === name;

/** The error DynamoDB gives when capacity runs out, which the router answers as 503 (src/router.ts BUSY). */
const outOfCapacity = (): Error => Object.assign(new Error("ProvisionedThroughputExceededException"), { name: "ProvisionedThroughputExceededException" });

/** DynamoDB's BatchGet takes 100 keys and BatchWrite 25. */
function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * What a failed transaction is to the caller. The counter moved or a condition failed (a write of the same user got in
 * first), or two transactions met: ConditionFailed, read and decide again. The SDK does not retry a cancelled transaction
 * for capacity: the caller is told to, as 503. Anything else is returned as it is.
 */
function transactionError(error: unknown): unknown {
  if (isCode(error, "TransactionCanceledException")) {
    const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
    if (reasons.some((reason) => reason.Code === "ConditionalCheckFailed" || reason.Code === "TransactionConflict")) return new ConditionFailed();
    if (reasons.some((reason) => reason.Code === "ProvisionedThroughputExceeded" || reason.Code === "ThrottlingError")) return outOfCapacity();
  }
  if (isCode(error, "TransactionConflictException")) return new ConditionFailed();
  return error;
}

/** What hiding an entry sets and removes: in one place for the admin's hide and for the report that is the third, so they cannot differ. */
const SET_HIDDEN = "#s = :hidden";
const REMOVE_FROM_LIST = "REMOVE listPK, listSK";

export function dynamoTable(client: DynamoDBDocumentClient, TableName: string): Table {
  async function query(input: Omit<QueryCommandInput, "TableName">, options: QueryOptions): Promise<Page> {
    const result = await client.send(
      new QueryCommand({
        ...input,
        TableName,
        Limit: options.limit,
        ...(options.startKey ? { ExclusiveStartKey: options.startKey } : {}),
        ...(options.consistent ? { ConsistentRead: true } : {}),
      }),
    );
    return { items: result.Items ?? [], ...(result.LastEvaluatedKey ? { lastKey: result.LastEvaluatedKey } : {}) };
  }

  /** One conditional update of an entry's status. A failed condition is an entry that is missing, or already as asked. */
  async function changeStatus(
    key: Key,
    update: {
      UpdateExpression: string;
      ConditionExpression: string;
      ExpressionAttributeNames: Record<string, string>;
      ExpressionAttributeValues: Record<string, unknown>;
    },
  ): Promise<Moderated> {
    try {
      await client.send(new UpdateCommand({ TableName, Key: key, ...update }));
      return "changed";
    } catch (error) {
      if (!isCode(error, "ConditionalCheckFailedException")) throw error;
      const row = await client.send(new GetCommand({ TableName, Key: key, ConsistentRead: true }));
      return row.Item ? "unchanged" : "missing";
    }
  }

  return {
    async get(key, consistent = false) {
      const result = await client.send(new GetCommand({ TableName, Key: key, ConsistentRead: consistent }));
      return result.Item;
    },

    async batchGet(keys, consistent = false) {
      const found: Item[] = [];
      for (const part of chunks(keys, 100)) {
        let pending: Record<string, unknown>[] | undefined = part;
        // Keys DynamoDB leaves unprocessed (capacity, size) are asked again, a few times.
        for (let attempt = 0; pending && pending.length > 0; attempt++) {
          if (attempt > 4) throw outOfCapacity();
          const result: BatchGetCommandOutput = await client.send(new BatchGetCommand({ RequestItems: { [TableName]: { Keys: pending, ConsistentRead: consistent } } }));
          found.push(...(result.Responses?.[TableName] ?? []));
          pending = result.UnprocessedKeys?.[TableName]?.Keys;
        }
      }
      return found;
    },

    queryUser(pk, skPrefix, options) {
      return query(
        skPrefix === ""
          ? { KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": pk } }
          : { KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)", ExpressionAttributeValues: { ":pk": pk, ":p": skPrefix } },
        options,
      );
    },

    // The index holds only the keys, so a query for the items has DynamoDB fetch each from the table: Select says so.
    queryCursor(pk, after, options) {
      return query(
        {
          IndexName: BY_CURSOR,
          Select: "ALL_ATTRIBUTES",
          KeyConditionExpression: "pk = :pk AND #c > :after",
          ExpressionAttributeNames: { "#c": "cursor" },
          ExpressionAttributeValues: { ":pk": pk, ":after": after },
        },
        options,
      );
    },

    queryGallery(options) {
      return query(
        { IndexName: GALLERY, ScanIndexForward: false, KeyConditionExpression: "listPK = :g", ExpressionAttributeValues: { ":g": GALLERY_LIST } },
        options,
      );
    },

    queryOwner(ownerSub, options) {
      return query(
        { IndexName: OWNER, ScanIndexForward: false, KeyConditionExpression: "ownerSub = :o", ExpressionAttributeValues: { ":o": ownerSub } },
        options,
      );
    },

    async put(item, options) {
      try {
        await client.send(new PutCommand({ TableName, Item: item, ...(options?.ifAbsent ? { ConditionExpression: "attribute_not_exists(pk)" } : {}) }));
      } catch (error) {
        if (isCode(error, "ConditionalCheckFailedException")) throw new ConditionFailed();
        throw error;
      }
    },

    async delete(key, options) {
      const conditions: string[] = [];
      const names: Record<string, string> = {};
      const values: Record<string, unknown> = {};
      if (options?.ifOwner) {
        conditions.push("ownerSub = :o");
        values[":o"] = options.ifOwner;
      }
      if (options?.ifVisible) {
        conditions.push("#s = :v");
        names["#s"] = "status";
        values[":v"] = "visible";
      }
      try {
        await client.send(
          new DeleteCommand({
            TableName,
            Key: key,
            ...(conditions.length > 0
              ? {
                  ConditionExpression: conditions.join(" AND "),
                  ...(Object.keys(names).length > 0 ? { ExpressionAttributeNames: names } : {}),
                  ExpressionAttributeValues: values,
                }
              : {}),
          }),
        );
      } catch (error) {
        if (isCode(error, "ConditionalCheckFailedException")) throw new ConditionFailed();
        throw error;
      }
    },

    async deleteMany(keys) {
      for (const part of chunks(keys, 25)) {
        let pending: { DeleteRequest: { Key: Key } }[] | undefined = part.map((Key) => ({ DeleteRequest: { Key } }));
        for (let attempt = 0; pending && pending.length > 0; attempt++) {
          if (attempt > 4) throw outOfCapacity();
          const result: BatchWriteCommandOutput = await client.send(new BatchWriteCommand({ RequestItems: { [TableName]: pending } }));
          pending = result.UnprocessedItems?.[TableName] as typeof pending;
        }
      }
    },

    async take(key, limit, windowMs, now) {
      const names = { "#c": "count", "#w": "windowStart" };
      const cutoff = now - windowMs;
      const update = async (expression: string, condition: string, values: Record<string, unknown>): Promise<boolean> => {
        try {
          await client.send(
            new UpdateCommand({
              TableName,
              Key: key,
              UpdateExpression: expression,
              ConditionExpression: condition,
              ExpressionAttributeNames: names,
              ExpressionAttributeValues: values,
            }),
          );
          return true;
        } catch (error) {
          if (isCode(error, "ConditionalCheckFailedException")) return false;
          throw error;
        }
      };
      // Room in the window that is running: count one more. Each is one conditional write, so calls together cannot pass the limit.
      // A second round counts a call that lost the start of a window to another call, in the window that call started.
      for (let round = 0; round < 2; round++) {
        if (await update("SET #c = #c + :one", "#w > :cutoff AND #c < :limit", { ":one": 1, ":cutoff": cutoff, ":limit": limit })) return 0;
        // No window, or one that is over: this call starts the next.
        if (await update("SET #w = :now, #c = :one", "attribute_not_exists(#w) OR #w <= :cutoff", { ":now": now, ":one": 1, ":cutoff": cutoff })) return 0;
      }
      const row = await client.send(new GetCommand({ TableName, Key: key, ConsistentRead: true }));
      const start = typeof row.Item?.windowStart === "number" ? row.Item.windowStart : now;
      return Math.max(1000, start + windowMs - now);
    },

    async setDisplayName(key, displayName) {
      try {
        await client.send(
          new UpdateCommand({
            TableName,
            Key: key,
            UpdateExpression: "SET displayName = :n",
            ConditionExpression: "attribute_exists(pk)",
            ExpressionAttributeValues: { ":n": displayName },
          }),
        );
      } catch (error) {
        // An entry deleted since it was listed is not brought back.
        if (!isCode(error, "ConditionalCheckFailedException")) throw error;
      }
    },

    async commit(bump: Bump, puts) {
      const counter = {
        Update: {
          TableName,
          Key: { pk: bump.pk, sk: META_SK },
          UpdateExpression: "SET #s = :to, #i = if_not_exists(#i, :zero) + :add",
          // A user with no counter yet is at 0.
          ConditionExpression: bump.from === 0 ? "attribute_not_exists(#s) OR #s = :from" : "#s = :from",
          ExpressionAttributeNames: { "#s": "seq", "#i": "items" },
          ExpressionAttributeValues: { ":to": bump.to, ":from": bump.from, ":zero": 0, ":add": bump.addItems },
        },
      };
      try {
        await client.send(new TransactWriteCommand({ TransactItems: [counter, ...puts.map((Item) => ({ Put: { TableName, Item } }))] }));
      } catch (error) {
        throw transactionError(error);
      }
    },

    async reportEntry(report, seen, hide) {
      const names: Record<string, string> = { "#r": "reports", "#s": "status" };
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                // A row left by a report on an earlier life of the entry (the owner deleted the account) is replaced.
                Put: {
                  TableName,
                  Item: report,
                  ConditionExpression: "attribute_not_exists(pk) OR entryAt <> :at",
                  ExpressionAttributeValues: { ":at": report.entryAt },
                },
              },
              {
                Update: {
                  TableName,
                  Key: entryKey(report.entryId as string),
                  UpdateExpression: hide ? `SET #r = :to, ${SET_HIDDEN} ${REMOVE_FROM_LIST}` : "SET #r = :to",
                  // Still visible, and the count is where the caller read it: two reports that read the same count cannot both win.
                  ConditionExpression: seen === 0 ? "#s = :visible AND (attribute_not_exists(#r) OR #r = :seen)" : "#s = :visible AND #r = :seen",
                  ExpressionAttributeNames: names,
                  ExpressionAttributeValues: { ":to": seen + 1, ":seen": seen, ":visible": "visible", ...(hide ? { ":hidden": "hidden" } : {}) },
                },
              },
            ],
          }),
        );
      } catch (error) {
        throw transactionError(error);
      }
    },

    async hideEntry(key) {
      return changeStatus(key, {
        UpdateExpression: `SET ${SET_HIDDEN} ${REMOVE_FROM_LIST}`,
        ConditionExpression: "attribute_exists(pk) AND #s <> :hidden",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":hidden": "hidden" },
      });
    },

    async restoreEntry(key, listSK, restoredAt) {
      return changeStatus(key, {
        UpdateExpression: "SET #s = :visible, listPK = :list, listSK = :listSK, #r = :zero, restoredAt = :at",
        ConditionExpression: "attribute_exists(pk) AND #s = :hidden",
        ExpressionAttributeNames: { "#s": "status", "#r": "reports" },
        ExpressionAttributeValues: { ":visible": "visible", ":hidden": "hidden", ":list": GALLERY_LIST, ":listSK": listSK, ":zero": 0, ":at": restoredAt },
      });
    },

    async withdrawReport(report) {
      try {
        await client.send(
          new TransactWriteCommand({
            TransactItems: [
              { Delete: { TableName, Key: { pk: report.pk, sk: report.sk }, ConditionExpression: "attribute_exists(pk)" } },
              {
                Update: {
                  TableName,
                  Key: entryKey(report.entryId as string),
                  UpdateExpression: "SET #r = #r - :one",
                  // The entry of the report, not a later one with the same id, and a report made after the last restore: only those are in the count.
                  ConditionExpression: "publishedAt = :at AND #r > :zero AND (attribute_not_exists(restoredAt) OR restoredAt < :reportedAt)",
                  ExpressionAttributeNames: { "#r": "reports" },
                  ExpressionAttributeValues: { ":one": 1, ":zero": 0, ":at": report.entryAt, ":reportedAt": report.reportedAt },
                },
              },
            ],
          }),
        );
      } catch (error) {
        // Two transactions meeting is not an answer: it is thrown for the caller to try again, with nothing decided.
        const reasons = isCode(error, "TransactionCanceledException") ? ((error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []) : [];
        if (!reasons.some((reason) => reason.Code === "ConditionalCheckFailed")) throw transactionError(error);
        // Not in the count (or no count to take it from): the row alone goes.
        await client.send(new DeleteCommand({ TableName, Key: { pk: report.pk, sk: report.sk } }));
      }
    },
  };
}
