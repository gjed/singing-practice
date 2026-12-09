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
import { ConditionFailed, GALLERY_LIST, META_SK } from "./table.js";
import type { Bump, Item, Key, Page, QueryOptions, Table } from "./table.js";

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
        // The counter moved (a write of the same user got in first), or two transactions met on it: read and decide again.
        if (isCode(error, "TransactionCanceledException")) {
          const reasons = (error as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? [];
          if (reasons.some((reason) => reason.Code === "ConditionalCheckFailed" || reason.Code === "TransactionConflict")) throw new ConditionFailed();
          // The SDK does not retry a cancelled transaction: the caller is told to.
          if (reasons.some((reason) => reason.Code === "ProvisionedThroughputExceeded" || reason.Code === "ThrottlingError")) throw outOfCapacity();
        }
        if (isCode(error, "TransactionConflictException")) throw new ConditionFailed();
        throw error;
      }
    },
  };
}
