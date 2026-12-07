import { MAX_BODY_BYTES } from "./limits.js";

/** The part of an API Gateway HTTP API event (payload format 2.0) the handlers read. */
export interface ApiEvent {
  routeKey: string;
  queryStringParameters?: Record<string, string | undefined> | null;
  pathParameters?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: { authorizer?: { jwt?: { claims?: Record<string, unknown> } } } | null;
}

export interface ApiResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (message: string, details?: unknown): HttpError => new HttpError(400, "bad_request", message, details);
export const notFound = (message = "not found"): HttpError => new HttpError(404, "not_found", message);
export const tooLarge = (message: string): HttpError => new HttpError(413, "too_large", message);

const NO_STORE = { "content-type": "application/json", "cache-control": "no-store" };

export function reply(status: number, body: unknown, headers: Record<string, string> = {}): ApiResult {
  return { statusCode: status, headers: { ...NO_STORE, ...headers }, body: JSON.stringify(body) };
}

export const noContent = (): ApiResult => ({ statusCode: 204, headers: { "cache-control": "no-store" }, body: "" });

export function errorReply(error: HttpError): ApiResult {
  const body: { code: string; message: string; details?: unknown } = { code: error.code, message: error.message };
  if (error.details !== undefined) body.details = error.details;
  return reply(error.status, { error: body }, error.headers);
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The JSON object of the request body. */
export function jsonBody(event: ApiEvent): Record<string, unknown> {
  const raw = event.body ?? "";
  const text = event.isBase64Encoded ? Buffer.from(raw, "base64").toString("utf8") : raw;
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw tooLarge(`the request body is at most ${MAX_BODY_BYTES} bytes`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw badRequest("the request body is not JSON");
  }
  if (!isRecord(value)) throw badRequest("the request body must be a JSON object");
  return value;
}

/** The token's `sub`: who the caller is. The only source of an owner; nothing in the request names one. */
export function callerOf(event: ApiEvent): string {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (typeof sub !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(sub)) throw new HttpError(401, "unauthorized", "sign in to use this route");
  return sub;
}

/** A non-negative integer query parameter, or `fallback` when absent. */
export function intParam(event: ApiEvent, name: string, fallback: number, min: number, max: number): number {
  const raw = event.queryStringParameters?.[name];
  if (raw === undefined || raw === "") return fallback;
  const value = /^[0-9]{1,15}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw badRequest(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}
