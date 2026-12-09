import { hideEntry, restoreEntry } from "@singing-practice/api/moderation";
import type { Table } from "@singing-practice/api/table";

/** The variable the table name is read from when `--table` is not given. */
export const TABLE_ENV = "SINGING_PRACTICE_TABLE";

export interface AdminIo {
  env: Record<string, string | undefined>;
  now: () => number;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Opens the table with the caller's own AWS credentials. Tests give an in-memory one. */
  openTable: (name: string) => Promise<Table>;
}

/** The DynamoDB table `name`, through the SDK's default credential chain: AWS_PROFILE, the region and the rest work as for the AWS CLI. */
export async function openDynamoTable(name: string): Promise<Table> {
  // Loaded here so that the other commands do not pay for the SDK.
  const { DynamoDBClient } = await import("@aws-sdk/client-dynamodb");
  const { DynamoDBDocumentClient } = await import("@aws-sdk/lib-dynamodb");
  const { dynamoTable } = await import("@singing-practice/api/dynamo");
  return dynamoTable(DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } }), name);
}

/** What went wrong, and what to set, in a line. */
function explain(error: unknown, table: string): string {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "CredentialsProviderError" || /could not load credentials|credential/i.test(message))
    return "no AWS credentials: set AWS_PROFILE to your own profile (and sign in to it), or the AWS_ACCESS_KEY_ID variables";
  if (/region is missing/i.test(message)) return "no AWS region: set AWS_REGION (or the region of your AWS_PROFILE) to the region of the stack";
  if (name === "ResourceNotFoundException") return `no table ${table} in this account and region: check --table, ${TABLE_ENV} and AWS_REGION`;
  if (/^(ExpiredToken|AccessDenied|UnrecognizedClient|InvalidSignature|InvalidClientToken)/.test(name))
    return `AWS refused the credentials (${name}): sign in again, and check that AWS_PROFILE may read and update the table`;
  return `${name}: ${message}`;
}

/**
 * `vex admin hide|restore <entry id> [--table name]`. The maintainer's own tool: it reaches the table with their AWS
 * credentials, through the same functions the API's auto-hide uses (api/src/moderation.ts), not through an API route. Exit
 * code 1 for an entry that is not there, a missing table name and anything AWS refuses; 2 for a command that is not understood.
 */
export async function adminCommand(args: string[], io: AdminIo, usage: string): Promise<number> {
  const rest = [...args];
  let table = io.env[TABLE_ENV];
  const at = rest.indexOf("--table");
  if (at >= 0) {
    const value = rest.splice(at, 2)[1];
    if (value === undefined) rest.push("--table");
    else table = value;
  }
  const [action, id, ...extra] = rest;
  if ((action !== "hide" && action !== "restore") || id === undefined || id.startsWith("-") || extra.length > 0) {
    io.stderr(usage);
    return 2;
  }
  if (!table) {
    io.stderr(`no table name: pass --table, or set ${TABLE_ENV} (tofu -chdir=infra output -raw table_name)\n`);
    return 1;
  }
  let result;
  try {
    const open = await io.openTable(table);
    result = action === "hide" ? await hideEntry(open, id) : await restoreEntry(open, id, io.now());
  } catch (error) {
    io.stderr(`${explain(error, table)}\n`);
    return 1;
  }
  if (result === "missing") {
    io.stderr(`no such entry ${id}\n`);
    return 1;
  }
  const done = action === "hide" ? ["hidden", "already hidden"] : ["restored", "already visible"];
  io.stdout(`${done[result === "changed" ? 0 : 1]} ${id}\n`);
  return 0;
}
