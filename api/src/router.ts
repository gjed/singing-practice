import { deleteAccountData, markDeleted, readProfile, refuseDeleted, writeProfile } from "./account.js";
import { entryIdOf, listEntries, ownEntries, publishEntry, readEntry, unpublishEntry } from "./gallery.js";
import { HttpError, callerOf, errorReply, intParam, jsonBody, noContent, notFound, reply } from "./http.js";
import type { ApiEvent, ApiResult } from "./http.js";
import { applyChanges, batchOf, changeFor, listChanges } from "./items.js";
import { DEFAULT_CHANGES_PAGE, DEFAULT_GALLERY_PAGE, FUTURE_SKEW_MS, MAX_CHANGES_PAGE, MAX_GALLERY_PAGE } from "./limits.js";
import { reasonOf, reportEntry } from "./moderation.js";
import { ConditionFailed } from "./table.js";
import type { Table } from "./table.js";
import { idOf, kindOf, updatedAtOf } from "./validate.js";

export interface Deps {
  table: Table;
  /** Milliseconds since the epoch. */
  now(): number;
}

type Handle = (event: ApiEvent, deps: Deps) => Promise<ApiResult>;

/** What a route does for an account that was deleted (`markDeleted`): `refuse` it with 403 `account_deleted`, or `allow` it. */
export type DeletedRule = "refuse" | "allow";

interface Route {
  deleted: DeletedRule;
  run: Handle;
}

/** A route that writes: refused for a deleted account. The check is made by `createHandler` before `run`, so a route cannot skip it. */
const refuse = (run: Handle): Route => ({ deleted: "refuse", run });

/** A route that reads, only removes, or is the deletion itself: answered for a deleted account. */
const allow = (run: Handle): Route => ({ deleted: "allow", run });

/** What a public read may be cached for by the browser, in seconds. */
const PUBLIC_CACHE = { "cache-control": "public, max-age=30" };

/**
 * One function serves every route of the API, picked by `routeKey`: one cold start, one role, one artefact. The routes
 * with a JWT authorizer read the owner from the token (`callerOf`); the two public gallery reads read nobody.
 * infra/apigateway.tf declares the same list, with the authorizer on every route but those two; test/routes.test.ts checks it.
 * Every route says what it does for a deleted account (`refuse` or `allow`): a route that writes is wrapped in `refuse`, and
 * test/routes.test.ts lists the rule of each, so a new route is not added without deciding.
 */
const ROUTES: Readonly<Record<string, Route>> = {
  "GET /items": allow(async (event, { table }) => {
    const sub = callerOf(event);
    const since = intParam(event, "since", 0, 0, Number.MAX_SAFE_INTEGER);
    const limit = intParam(event, "limit", DEFAULT_CHANGES_PAGE, 1, MAX_CHANGES_PAGE);
    return reply(200, await listChanges(table, sub, since, limit));
  }),

  "PUT /items/{kind}/{id}": refuse(async (event, { table, now }) => {
    const sub = callerOf(event);
    const kind = kindOf(event.pathParameters?.kind);
    const id = idOf(event.pathParameters?.id);
    const change = changeFor(kind, id, { ...jsonBody(event), deleted: undefined }, now());
    const { results, cursor } = await applyChanges(table, sub, [change]);
    return reply(200, { ...results[0], latest: cursor });
  }),

  "DELETE /items/{kind}/{id}": refuse(async (event, { table, now }) => {
    const sub = callerOf(event);
    const kind = kindOf(event.pathParameters?.kind);
    const id = idOf(event.pathParameters?.id);
    const raw = event.queryStringParameters?.updatedAt;
    const updatedAt = updatedAtOf(raw !== undefined && /^[0-9]{1,15}$/.test(raw) ? Number(raw) : raw, now(), FUTURE_SKEW_MS);
    const { results, cursor } = await applyChanges(table, sub, [{ kind, id, updatedAt }]);
    return reply(200, { ...results[0], latest: cursor });
  }),

  "POST /items/batch": refuse(async (event, { table, now }) => {
    const sub = callerOf(event);
    const { results, cursor } = await applyChanges(table, sub, batchOf(jsonBody(event), now()));
    return reply(200, { results, latest: cursor });
  }),

  "GET /profile": allow(async (event, { table }) => reply(200, await readProfile(table, callerOf(event)))),

  "PUT /profile": refuse(async (event, { table, now }) => reply(200, await writeProfile(table, callerOf(event), jsonBody(event).displayName, now()))),

  "POST /gallery": refuse(async (event, { table, now }) => {
    const sub = callerOf(event);
    const { entry, created } = await publishEntry(table, sub, jsonBody(event).text, now());
    return reply(created ? 201 : 200, { entry });
  }),

  "GET /gallery/mine": allow(async (event, { table }) => reply(200, { entries: await ownEntries(table, callerOf(event)) })),

  "POST /gallery/{id}/report": refuse(async (event, { table, now }) => {
    const sub = callerOf(event);
    const id = entryIdOf(event.pathParameters?.id);
    await reportEntry(table, sub, id, reasonOf(jsonBody(event).reason), now());
    return noContent();
  }),

  "DELETE /gallery/{id}": allow(async (event, { table }) => {
    const sub = callerOf(event);
    await unpublishEntry(table, sub, entryIdOf(event.pathParameters?.id));
    return noContent();
  }),

  "GET /gallery": allow(async (event, { table }) => {
    const limit = intParam(event, "limit", DEFAULT_GALLERY_PAGE, 1, MAX_GALLERY_PAGE);
    return reply(200, await listEntries(table, limit, event.queryStringParameters?.cursor || undefined), PUBLIC_CACHE);
  }),

  "GET /gallery/{id}": allow(async (event, { table }) => reply(200, { entry: await readEntry(table, entryIdOf(event.pathParameters?.id)) }, PUBLIC_CACHE)),

  "DELETE /me": allow(async (event, { table, now }) => {
    const sub = callerOf(event);
    // First, so a write of another device that races the deletion is already refused; again on every call, so a long deletion stays marked.
    await markDeleted(table, sub, now());
    return reply(200, await deleteAccountData(table, sub));
  }),
};

/** The route keys, for the test that compares them with the gateway's. */
export const ROUTE_KEYS: readonly string[] = Object.keys(ROUTES);

/** What each route does for a deleted account, for the test that makes every new route decide. */
export const DELETED_RULES: Readonly<Record<string, DeletedRule>> = Object.fromEntries(Object.entries(ROUTES).map(([key, route]) => [key, route.deleted]));

/** The errors DynamoDB gives when the table's provisioned capacity is used up. Answered 503, so a client waits and retries. */
const BUSY = new Set(["ProvisionedThroughputExceededException", "ThrottlingException", "RequestLimitExceeded", "TransactionInProgressException"]);

export function createHandler(deps: Deps): (event: ApiEvent) => Promise<ApiResult> {
  return async (event) => {
    try {
      const route = Object.hasOwn(ROUTES, event.routeKey) ? ROUTES[event.routeKey] : undefined;
      if (!route) throw notFound("no such route");
      if (route.deleted === "refuse") await refuseDeleted(deps.table, callerOf(event), deps.now());
      return await route.run(event, deps);
    } catch (error) {
      if (error instanceof HttpError) return errorReply(error);
      if (error instanceof ConditionFailed) return errorReply(new HttpError(409, "conflict", "another change got in first: try again"));
      const name = error instanceof Error ? error.name : "unknown";
      // Never the message or the event: they can hold a user's data.
      console.error(JSON.stringify({ route: event.routeKey, error: name }));
      if (BUSY.has(name)) return errorReply(new HttpError(503, "unavailable", "the service is busy: try again shortly", undefined, { "retry-after": "2" }));
      return errorReply(new HttpError(500, "internal", "something went wrong"));
    }
  };
}
