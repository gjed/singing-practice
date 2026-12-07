import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { dynamoTable } from "./dynamo.js";
import { createHandler } from "./router.js";
import type { ApiEvent, ApiResult } from "./http.js";

export { createHandler } from "./router.js";
export type { Deps } from "./router.js";
export type { ApiEvent, ApiResult } from "./http.js";

let handle: ((event: ApiEvent) => Promise<ApiResult>) | undefined;

/** The Lambda entry point: `index.handler`. The table is the one `TABLE_NAME` names, opened on the first call. */
export function handler(event: ApiEvent): Promise<ApiResult> {
  handle ??= createHandler({
    table: dynamoTable(DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }), process.env.TABLE_NAME ?? ""),
    now: Date.now,
  });
  return handle(event);
}
