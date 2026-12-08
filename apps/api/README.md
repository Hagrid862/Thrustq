# API

NestJS 12 (ADR 0003). Every route is under `/api`: the web app forwards `/api/*` here, so there is no CORS.

## Layout

One module per domain area, each in its own folder under `src/`:

| Folder        | What                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `config/`     | The environment, validated with zod at start-up. Inject `CONFIG`; never read `process.env` elsewhere.     |
| `database/`   | The PostgreSQL pool, Drizzle, the schema, the transaction helper and the `migrate` command.               |
| `permission/` | Who may see and change what: `PermissionService` and the visibility SQL. See [Permissions](#permissions). |
| `sync/`       | The sync protocol's contract and the change writer. See [Change log](#change-log).                        |
| `test/`       | The database test harness, the factories and the leak-test fixture. Not part of the build.                |
| `common/`     | Cross-cutting pieces: the validation pipe, the error filter, request IDs and request logging.             |
| `health/`     | `GET /api/health`, used by Railway and the smoke test.                                                    |
| `mail/`       | Every email the API sends, and the two transports (Resend and local).                                     |
| `auth/`       | Sign-in: `POST /api/auth/sign-in` and the link token and code helpers. See [Sign-in](#sign-in).           |
| `rate-limit/` | `RateLimiter`: fixed-window counters in PostgreSQL. See [Rate limits](#rate-limits).                      |
| `example/`    | A template route with a shared schema and the not-found rule. Delete it once real routes exist.           |

`app.module.ts` imports the modules. `app.ts` has the settings shared by the server and the tests, and the OpenAPI document. `main.ts` starts the server.

A new area (for example `issues/`) gets `issues.module.ts`, a controller and a service, and is imported in `app.module.ts`.

## Routes

- **Validation:** every `@Body`, `@Query` and `@Param` takes a zod schema from `packages/shared`: `@Body({ schema: createExampleSchema })`. A test fails when one is missing.
- **Responses:** describe the success response with its schema: `@ApiOkResponse({ standardSchema: exampleSchema })`. A test fails when one is missing.
- **OpenAPI:** `openapi.json` is generated from the code and committed. Update it with `pnpm --filter @thrustq/api test -u`. `pnpm build` fails when a schema can't be converted to OpenAPI (for example a `.transform()` or `z.date()`), so the contract is never silently incomplete.

## Database

- **Schema:** every table in `database/schema.ts`; the migrations it generates are in `migrations/`. How to change it, and the expand-then-contract rule: [setup guide](../../docs/guides/setup.md#database).
- **Reads:** inject `Database` and use `database.db`.
- **Writes:** always inside `database.transaction(async (tx) => …)`. Functions that write take the `Transaction`, so they can't run outside one. The change log rows ([below](#change-log)) and pg-boss jobs (ADR 0003) are written there too, so a change and its side effects commit together.
- **Migrate:** `src/database/migrate.ts` is a standalone script that Node runs from source (`pnpm migrate`) or from `dist` (Railway's pre-deploy step). It reads `DATABASE_URL` itself and imports only packages.

## Permissions

One rule decides read access (data-model.md, "The permission rule"): the views `visible_project` and `visible_team`, defined in `database/schema.ts` and created by a migration. Only `src/permission` uses them.

- **Checks:** inject `PermissionService` (import `PermissionModule`). Every method takes the client first: the mutation's `Transaction`, so the check runs in the same transaction as the change, or `Db` for a plain read. The actor is `{ userId, workspaceId }`.
  - `assertMember`, `assertOwner`: a current member, a current owner. Not a member is not found; a member who isn't an owner is forbidden.
  - `assertCanSeeProject`, `assertCanSeeTeam`, `assertCanSeeIssue` return the row, or throw not found: invisible, missing, malformed id and another workspace all look the same. `find…` returns null instead, `canSee…` a boolean. An issue is decided by its current project.
  - `visibleProjectIds`, `visibleTeamIds`: for bootstrap and purge.
- **Queries:** filter with the predicates in `permission/visibility.ts`: `projectVisibleTo(userId, column)`, `teamVisibleTo`, `issueVisibleTo` (for every row under an issue), and `scopeVisibleTo` for the pull's change filter.
- **No other access SQL.** No other file names the membership tables or the views. `permission/access-sql.spec.ts` fails when one does; code that must (a mutation that adds a team member, say) is added to its list with the reason.
- **Leak tests.** Every read path gets one: `createLeakFixture` and `expectNoLeak` in `test/leak.ts` run the read as an owner, a team member, a project member, a member outside the team, a removed member and an outsider, and fail when anyone gets something from a project they can't see, or an error other than not found.

## Change log

Every write to a synced table records its changes with `changes` from `sync/change-writer.ts`, in the same transaction, after its own writes and locks (ADR 0002, data-model.md "Sync"). It is the only code that writes `change` and `workspace_counter`; `sync/change-writer.spec.ts` fails when other code does.

```ts
await database.transaction(async (tx) => {
  const [row] = await tx.insert(comment).values({ … }).returning();
  await changes.upsert(tx, 'comment', row.id);
});
```

- `changes.upsert(tx, entity, id | ids)`: after an insert or update. The scope columns come from the current rows and their parents (`sync/change-scope.ts`, the data model's "Sync scopes"), never from the caller. A `user` is written to every workspace the person is or was a member of.
- `changes.delete(tx, entity, row | rows)`: after a delete, with the rows `delete … returning()` gave.
- `changes.issueMoved(tx, { issueId, fromProjectId })`: after a move. A delete of the issue under the old project, then upserts of the issue and every row under it under the new one.
- Workspace creation calls `createWorkspaceCounter(tx, workspaceId)` in its transaction.

The first change of a transaction locks the workspace's counter row until commit, so changes get consecutive `seq` and become visible in order, with no gaps after rollbacks. Lock order: everything else first, the counter last. Writers run at the default READ COMMITTED. Taking an issue number is not a change of the project row and records nothing.

## Mail

Import `MailModule` and inject `MailService`. It has one method per email, so far:

```ts
await mail.sendSignInEmail({ to, link, code, expiresInMinutes: 15 });
```

- `link` is an absolute http(s) URL, `code` a string of 6 digits. It throws `MailDeliveryError` when the email isn't accepted; that error is safe to log.
- Tests run with the local transport. Read what was sent with `src/test/mail.ts`: `lastSignInEmail(app, to)` returns the message, the link and the code.
- Configuration: [setup guide](../../docs/guides/setup.md#email-resend).

## Sign-in

`POST /api/auth/sign-in` with `{ email, redirectPath? }` answers `200 { status: 'email_sent' | 'invite_only' }` (F1).

- **Who gets an email:** an existing user, the first user ever (no user yet), an address on `SIGN_IN_ALLOWLIST`, or an invited one. All four checks run for every address and the answer never says which one matched.
- **Invitations:** the `InvitedAddress` provider in `auth/invited-address.ts`. `NoInvitations` answers false until #96 replaces it.
- **Stored:** one `sign_in_request` row per address. A new request deletes the earlier ones in the same transaction, under an advisory lock on the address. The row has `hashSignInToken(token)` (SHA-256) and `signInCodeHmac(key, code)` (HMAC-SHA-256 with `SIGN_IN_CODE_SECRET`, injected as `SIGN_IN_CODE_KEY`), from `auth/sign-in-secrets.ts`. Compare them with `sameDigest`.
- **The link** is `PUBLIC_APP_URL/sign-in/confirm#token=…`: the token is in the fragment, which browsers never send to a server.
- **Email not accepted:** 503 `service_unavailable`; the person asks again.
- **Rate limits:** checked first, for every address alike, so a limited answer says nothing about the address: 429 `rate_limited` with `Retry-After`, and no new request, so the email already sent keeps working. Per client IP (`SIGN_IN_IP_LIMIT`), one request per address per `SIGN_IN_EMAIL_INTERVAL_SECONDS`, and `SIGN_IN_EMAIL_LIMIT` per address per window. A request refused by one limit doesn't count against the ones after it (IP, then interval, then window). Values: [setup guide](../../docs/guides/setup.md#sign-in).

## Rate limits

`RateLimiter` (`rate-limit/rate-limiter.ts`, from `RateLimitModule`) counts in `rate_limit_counter`, one upsert per hit, so parallel requests on any number of instances are counted exactly.

```ts
const limit: RateLimit = { name: 'sign_in:code_ip', limit: 20, windowSeconds: 3600 };
const result = await rateLimiter.hit(limit, subject); // { allowed: true } or { allowed: false, retryAfterSeconds }
await rateLimiter.enforce(limit, subject); // or throw RateLimitedException: 429 `rate_limited` with Retry-After
```

- `name` starts the key (`<name>:<subject>`) and must be unique per limit. Hash anything personal before it becomes a `subject` (sign-in uses the SHA-256 of the address).
- Fixed windows on the database clock, aligned to their length. Every hit counts, allowed or not. Old windows are never read again; the cleanup job (#183) deletes them.
- **Client IP:** `clientIp(socket address, X-Forwarded-For, TRUSTED_PROXY_HOPS)` in `common/client-ip.ts`, then `ipRateLimitSubject` (IPv4 as is, IPv6 by its /64). The header is used only as far as `TRUSTED_PROXY_HOPS` entries from its end; the file explains the production chain.

## Errors

Every error has one body, `apiErrorSchema` in `packages/shared`:

```json
{
  "code": "validation_failed",
  "message": "The request is not valid",
  "issues": [{ "path": ["title"], "message": "Too small" }],
  "requestId": "…"
}
```

- Throw Nest's HTTP exceptions (`NotFoundException`, `ConflictException`, …). The filter in `common/errors.ts` picks the code from the status.
- **Something the caller can't see is not found.** Throw `NotFoundException`, never `ForbiddenException`: the answer must not reveal that it exists. Every 404 has the same body. Use 403 only for something the caller can see but may not change.
- Unexpected errors are logged with their stack and answered with a generic 500.

## Configuration

Environment variables are listed in `.env.example` at the repository root and checked by `src/config/config.ts`. Invalid values always stop the server; production also requires `DATABASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `PUBLIC_APP_URL`, `SIGN_IN_CODE_SECRET` and `TRUSTED_PROXY_HOPS`. Error messages name the variable, never its value.

## Logs

Nest's logger, as JSON lines in production. Each request gets an ID (kept from an incoming `x-request-id` header if it looks safe, otherwise generated), returned in the `x-request-id` header and in error bodies. One line per request has the method, the path, the status and the duration.

Never log headers, query strings, bodies, tokens or codes (the one exception: the local mail transport, which production can't run). Never put a secret in a path: paths are logged.
