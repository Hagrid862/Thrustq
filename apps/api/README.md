# API

NestJS 12 (ADR 0003). Every route is under `/api`: the web app forwards `/api/*` here, so there is no CORS.

## Layout

One module per domain area, each in its own folder under `src/`:

| Folder                 | What                                                                                                                                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config/`              | The environment, validated with zod at start-up. Inject `CONFIG`; never read `process.env` elsewhere.                                                                                                                               |
| `database/`            | The PostgreSQL pool, Drizzle, the schema, the transaction helper and the `migrate` command.                                                                                                                                         |
| `permission/`          | Who may see and change what: `PermissionService` and the visibility SQL. See [Permissions](#permissions).                                                                                                                           |
| `actor/`               | Who sent a request: `ActorGuard`, `@SignedIn()` and the resolver behind them. See [Actor](#actor).                                                                                                                                  |
| `sync/`                | The sync protocol: `POST /api/sync/pull`, `POST /api/sync/push`, the mutation handlers and the change writer. See [Pull](#pull) and [Push](#push).                                                                                  |
| `test/`                | The database test harness, the factories and the leak-test fixture. Not part of the build.                                                                                                                                          |
| `common/`              | Cross-cutting pieces: the validation pipe, the error filter, request IDs and request logging.                                                                                                                                       |
| `health/`              | `GET /api/health`, used by Railway and the smoke test.                                                                                                                                                                              |
| `mail/`                | Every email the API sends, and the two transports (Resend and local).                                                                                                                                                               |
| `auth/`                | Sign-in: `POST /api/auth/sign-in` and the link token and code helpers. See [Sign-in](#sign-in).                                                                                                                                     |
| `rate-limit/`          | `RateLimiter`: fixed-window counters in PostgreSQL. See [Rate limits](#rate-limits).                                                                                                                                                |
| `jobs/`                | Background jobs (pg-boss in this process): `defineJob`, `Jobs.register` and `Jobs.enqueue(tx, …)`, and the scheduled cleanup. See [the setup guide](../../docs/guides/setup.md#background-jobs).                                    |
| `invitation/`          | Invitations: `/api/invitations` for owners, the queued email and the sign-in rule. See [Invitations](#invitations).                                                                                                                 |
| `notification-digest/` | The email digest of unread notifications (P11) and its one-click unsubscribe: the job, the signed token and `POST /api/notifications/unsubscribe`. See [the setup guide](../../docs/guides/setup.md#the-notification-email-digest). |
| `workspace/`           | `POST /api/workspaces`: creating a workspace with its first team. See [Workspaces](#workspaces).                                                                                                                                    |
| `seed/`                | The seed command: a deterministic workspace with 1,000 issues for local development and the performance measurements. See [the setup guide](../../docs/guides/setup.md#seed-data).                                                  |
| `example/`             | A template route with a shared schema and the not-found rule. Delete it once real routes exist.                                                                                                                                     |
| `issue-api/`           | The issue, catalog and notification endpoints for API tokens. See [the API guide](../../docs/guides/api.md).                                                                                                                        |
| `project/`, `team/`    | The plain impact endpoints (what a removal or an access change would do).                                                                                                                                                           |
| `webhook/`             | Webhooks: management and delivery. See [the webhooks guide](../../docs/guides/webhooks.md).                                                                                                                                         |
| `monitoring/`          | Sentry error tracking. See [the monitoring guide](../../docs/guides/monitoring.md).                                                                                                                                                 |
| `leak-suite/`          | The access leak tests. See [the leak suite](../../docs/guides/leak-suite.md).                                                                                                                                                       |

`app.module.ts` imports the modules. `app.ts` has the settings shared by the server and the tests, and the OpenAPI document. `main.ts` starts the server.

A new area (for example `issues/`) gets `issues.module.ts`, a controller and a service, and is imported in `app.module.ts`.

## Routes

- **Validation:** every `@Body`, `@Query` and `@Param` takes a zod schema from `packages/shared`: `@Body({ schema: createExampleSchema })`. A test fails when one is missing.
- **Responses:** describe the success response with its schema: `@ApiOkResponse({ standardSchema: exampleSchema })`. A test fails when one is missing.
- **OpenAPI:** `openapi.json` is generated from the code and committed. Update it with `pnpm --filter @thrustq/api test -u`. `pnpm build` fails when a schema can't be converted to OpenAPI (for example a `.transform()` or `z.date()`), so the contract is never silently incomplete.

## Database

- **Schema:** every table in `database/schema.ts`; the migrations it generates are in `migrations/`. How to change it, and the expand-then-contract rule: [setup guide](../../docs/guides/setup.md#database).
- **Reads:** inject `Database` and use `database.db`.
- **Writes:** always inside `database.transaction(async (tx) => …)`. Functions that write take the `Transaction`, so they can't run outside one. The change log rows ([below](#change-log)) and pg-boss jobs (ADR 0003, `jobs.enqueue(tx, …)`) are written there too, so a change and its side effects commit together.
- **Migrate:** `src/database/migrate.ts` is a standalone script that Node runs from source (`pnpm migrate`) or from `dist` (Railway's pre-deploy step). It reads `DATABASE_URL` itself and imports only packages. After our migrations it creates or upgrades pg-boss's own `pgboss` schema, which Drizzle never sees.

## Tests

`setupTestDatabase()` gives a test file its own database ([setup guide](../../docs/guides/setup.md#tests)). Need more connections than `database.db` has? Use `database.openPool(max)`: the harness closes it, and waits for its connections, before dropping the database. A pool you end yourself with `pool.end()` may still be closing then.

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

## Actor

Every route needs a session (or, on the routes that opt in, an API token) unless it is marked `@Public()` (from `actor/actor.guard.ts`): `ActorGuard` is a global guard (`APP_GUARD` in `AppModule`). A route reads the person with `@SignedIn() user: RequestUser` (`{ userId }`). No valid session is `401 unauthorized`, the same answer for no cookie, an unknown, an expired or a revoked session. The workspace is never part of the actor: it comes from the request (a sync request's `workspace_id`) and is checked against the membership there. Public today: `GET /api/health`, `POST /api/auth/sign-in`, `POST /api/auth/sign-in/link`, `POST /api/auth/sign-in/confirm`, `POST /api/auth/sign-out`, `POST /api/invitations/lookup` and `POST /api/notifications/unsubscribe`; `actor/actor.spec.ts` sends every other route of the contract without a session and expects 401, and lists the public ones, so a new public route has to be added there on purpose.

The guard asks `ActorResolver`, which is `SessionActorResolver` (it reads the session cookie and calls `SessionService.authenticate`); a request with `Authorization: Bearer` skips it and goes to `TokenActorResolver` (API token, below). When that use extended the session, it sends the cookie again with the new expiry and `Cache-Control: no-store`.

Before it, the global `OriginGuard` (`actor/origin.guard.ts`) refuses with `403 forbidden` any request that may change data (not GET, HEAD or OPTIONS) whose `Origin` is not exactly `PUBLIC_APP_URL` (scheme, host and port; `null` and look-alikes included), on public routes too. A request without `Origin` passes only if its `Referer` and `Sec-Fetch-Site`, when present, say the same origin: browsers send `Origin` on such requests, so a request without one is not a cross-site browser request, and the `SameSite=Lax` cookie doesn't travel cross-site anyway.

**Tests:** `src/test/setup.ts` (vitest `setupFiles`) makes every `Test.createTestingModule(…).compile()` use `TestHeaderActorResolver` (`src/test/actor.ts`): the `x-test-user-id` header (`TEST_USER_HEADER`) names the person, and without it the real session resolver answers. It exists only in `src/test`, which the build leaves out; the app itself knows only the cookie. A spec that overrides `ActorResolver` keeps its own, which is how `actor/actor.spec.ts` tests the app exactly as it runs.

### API tokens

A personal access token (`tq_pat_` and 32 random bytes as base64url; only its SHA-256 is in `api_token`) gives a script or an agent the actor of its owner, with a scope: `read` or `read_write`. `ApiTokenService` (`auth/api-token.service.ts`) is `SessionService` again: pattern check before any query, a lookup by hash with a constant-time comparison, `revoked_at` and `expires_at` checked on the database clock, `last_used_at` written at most once a minute, at most 20 active tokens per person.

Tokens are **deny-by-default**, decided by `ActorGuard` (no other global guard), in this order: the person already on the request; `@Public()` (the `Authorization` header is not read); a bearer header (even an empty one), after which the cookie is never consulted: `403` unless the handler has `@AllowApiToken('read' | 'read_write')`, with no lookup and no failure counted; else `TokenActorResolver` looks the token up (`401` with the cookie's body for a malformed, unknown, revoked or expired token or a value that doesn't start with `tq_pat_`; `429` over a limit) and a `read` token on a `read_write` route is `403`; no bearer header: the cookie. `@AllowApiToken` goes on **methods only** and is read with the handler, so a new handler in a controller that has one open route stays closed. Today `GET /api/auth/me`, `GET /api/tokens/self` (`404` for a cookie) the issue endpoints (#405, below) and the notification endpoints (`GET /api/workspaces/{workspaceId}/notifications`, `POST /api/notifications/read`) opt in: every read with `read`, every write with `read_write`. `/api/tokens` (make, list, revoke) is cookie-only.

Failed lookups count against the client IP (`api_token_failure:ip`, 30 per 5 minutes) and the hash of the presented value (`api_token_failure:token`, 10 per 5 minutes). A new route that should open to tokens needs the decorator **and** its `reach` in `src/leak-suite/paths.ts`; `token-reach.spec.ts` fails if the two disagree or a route is missing. Everything else is the permission rule, as for the owner: a token never has more access than the person. A token needs an existing user, so it does not need `SIGN_IN_ALLOWLIST`. The guide is [api-tokens.md](../../docs/guides/api-tokens.md).

Webhooks (`src/webhook/`, #440, delivery #443): `/api/webhooks` makes, lists, changes, deletes and takes over a webhook, rotates its secret, shows its deliveries, sends a test event and redelivers, for owners with the browser session only (no route opts in with `@AllowApiToken`, so a token gets 403). The signing secret is shown once and stored with AES-256-GCM under a key derived by HKDF from `SIGN_IN_CODE_SECRET` (`webhook-secret.ts`), so rotating that variable makes every stored secret unreadable. See [the API guide](../../docs/guides/api.md#webhooks) and [setup](../../docs/guides/setup.md#webhooks).

### Issue endpoints

`src/issue-api/` is the HTTP face of the mutation registry for tokens and agents (#405, guide: [api.md](../../docs/guides/api.md)). Reads (`IssueReader`, `IssueSearch`, `WorkspaceCatalog`) select through `projectVisibleTo` / `teamVisibleTo` and build their answers from the shared schemas in `packages/shared/src/issue-api.ts`. Writes (`IssueWriter`) call `PushService.push` with **one** mutation, in the person's own "client" (`apiClientId`), so the registry's validation, the permission rule, the change log, Activity and the marker are the push's; `Idempotency-Key` becomes the mutation's id (`idempotency.ts`) and a retry meets the stored result. A rejection becomes an HTTP error in `rejections.ts`. The write routes have a 1 MB JSON parser of their own (`app.ts`) and a per-token limit of 60 writes a minute (`API_WRITE_LIMIT`). The search ranking is shared with the web app (`packages/shared/src/issue-search.ts`).

## Pull

`POST /api/sync/pull` (`sync/pull.service.ts`, spec: [sync-protocol.md](../../docs/architecture/sync-protocol.md#pull)). The same request checks as push (401, 400, `upgrade_required`, 503, the body against `pullRequestSchema`, 404 for a person who isn't a current member). Then, in one repeatable-read, read-only transaction (`database.snapshot`):

1. The new cursor is the workspace's `workspace_counter.last_seq`, as a decimal string.
2. A cursor that isn't one (`cursor_invalid`), is above `last_seq` (`cursor_ahead`) or is below `workspace_counter.expired_seq` (`cursor_expired`: changes up to it may be gone; spec decision 28) answers `reset`. Only `pruneChanges` in the change writer deletes changes, and it raises `expired_seq` in the same transaction. The MVP never calls it outside tests.
3. The person's visible projects and teams of the workspace (`projectVisibleTo`, `teamVisibleTo`). `purge` is the held ids not among them (an unknown id or one from another workspace too); `bootstrap` the visible ones not held. With `cursor: null` nothing is held and `bootstrap.workspace` is `true`.
4. Every change after the cursor that passes `scopeVisibleTo` for the person **now** marks its row. Of each marked row the last change in the window is sent: a `delete` as it is, an `upsert` with the current row in wire form (`sync/sync-rows.ts`: exactly the columns of the shared row schema). A last change that doesn't pass the filter is sent as a `delete` (spec decision 27). A row that is missing, or whose scope differs from its change, answers `reset` with `inconsistent` and logs an error. A visible `upsert` in a bootstrapped scope is left to the snapshot; a `delete` there is still sent (spec decision 29).
5. The snapshot: for each synced table in the protocol's entity order, every row whose scope passes `scopeVisibleTo` and names a bootstrapped project (as `project_id` or `ref_project_id`) or team, or every passing row of the workspace on a first sync, ascending by id. Scopes come from `scopeQuery` in `sync/change-scope.ts`, the SQL form of the change writer's rules; the consistency check in step 4 uses the same query, and `change-scope.spec.ts` checks that it agrees with the writer for every entity. A row in the snapshot is dropped from the incremental list.

References of a lost project (an `issue_alias` or `activity_event_ref` naming it) are rows of their own, scoped by `ref_project_id`: the filter keeps them from anyone who can't see that project, and the client's purge deletes the ones it has (spec decision 30).

**Scopes.** Every synced entity is registered in one of the data model's scopes in `syncScopeOf` (`sync/change-scope.ts`): `workspace` (no scope column: every current member), `team` (`team_id`), `project` (`project_id`, with a reference also `ref_project_id`), `user` (`user_id`, and the issue's `project_id` for a row under an issue) or `shared` (a saved view: `user_id` while personal, `team_id`, and for a project view `project_id`, while shared). A feature that adds a synced table (#90, #121, #128) adds its entity to the shared list and its table to `syncTables`, registers its scope there, and writes its change-writer rule and its `scopeQuery`; the pull needs nothing else. Every change target is checked against `scopeColumnRules`, so a rule that sets a column its scope doesn't have fails the write. `pull-scopes.spec.ts` checks over HTTP that a workspace row reaches every current member and nobody else, a team row only the team (and owners), a user row only that person, on first syncs, incremental pulls, and on losing and gaining a team.

**Budget** (spec decision 31). A pull's statements don't grow with the workspace or the request: the snapshot is one statement per entity, and one for all of the user scope, and every list of ids (bootstrapped scopes, rows to read, scopes to check) is **one** array parameter (`isAnyUuid` in `database/database.ts`: `= any($1::uuid[])`), never Drizzle's `inArray`, which binds one parameter per id and fails at PostgreSQL's 65,535. `pull-budget.spec.ts` runs the spike's benchmark against the endpoint: a first sync of 5,000 issues, then 10 changes. It asserts the statement count, the largest statement's parameters and the answer's size exactly, and the time as the fastest of three runs, stretched on a slow machine (`test/budget.ts`, the web client's calibration).

Every read path gets a leak test: `expectNoLeak` from `test/leak.ts`. Return the whole supertest response from the read, not only its body, so the status is checked: an HTTP error other than `404 not_found` fails the test.

## Push

`POST /api/sync/push` (`sync/sync.controller.ts`, spec: [sync-protocol.md](../../docs/architecture/sync-protocol.md#push)). The request checks run in the spec's order: `ActorGuard` (401), `ProtocolVersionInterceptor` (400, `upgrade_required`, 503, before the body is validated), the validation pipe with `pushRequestSchema` (400), then `PushService` checks membership (404) and that the `client_id` has no results of another person (409). Bodies up to 4 MB are accepted on `/api/sync/…` and up to 1 MB on the issue write routes; every other route takes Express's default 100 kB (`configureApp`). A larger body is `400 bad_request`. The body parser runs before the guard, so a body that isn't JSON or is too large answers `400` before `401` (sync-protocol.md, "Every request").

`PushService` runs the mutations one by one, each in its own transaction:

1. An advisory lock on `(client_id, mutation_id)`, then the lookup in `client_mutation_result`. A stored result is answered as it is and nothing runs. Two pushes of the same mutation racing (a retry while the first is still running) wait for each other here, so the second finds the first's result.
2. The order of checks: the name (`unknown_mutation`), the arguments against the registry's schema (`validation_failed`), the person's current membership, read in the transaction (`not_found`); then the handler, in a savepoint.
3. The result, `applied` or `rejected`, is stored in the same transaction. A rejection rolls back the savepoint, so the handler's writes are undone but the rejection is stored.
4. Any other error rolls the whole transaction back, stores nothing, answers `error` and stops the batch. Since nothing is stored, the same mutation sent again runs for the first time, against the data as it is then: its answer may differ from what the failed attempt would have given, and that answer is the one stored and replayed. `checkSyncVector` refuses a vector `retry` of a push with an `error` result for that reason.

Batch semantics (sync-protocol.md, "Batch semantics"):

- **A rejection doesn't stop the batch.** The server tracks no dependencies: a mutation that needs a row an earlier rejected mutation would have created (an edit of a refused `issue.create`) finds no row and is `not_found` on its own. The client drops dependants with its dangling rule.
- **Membership is checked for every mutation**, in its own transaction, before the handler runs, also for a mutation that names no row (`label.create`). A batch that removes the person (their own `workspace_member.remove`) answers `not_found` for everything after it, and no handler runs for it.
- **The vectors** (`packages/shared/sync-vectors`) run against both endpoints in `sync/push-vectors.spec.ts`: each vector is seeded into an empty database, its `push` and `pull` steps are sent and compared, its `expect_server` steps checked. Every `pull` step runs, the first syncs and purges included.

### Writing a mutation handler

Each issue that implements a mutation does this:

1. Write the handler in `sync/handlers/<area>.ts`, typed `MutationHandler<'name'>`. It gets the parsed arguments and `{ tx, actor, permissions }`. `actor` is `{ userId, workspaceId }`, and their membership is already checked.
2. Check in the spec's [order](../../docs/architecture/sync-protocol.md#order-of-checks) with `PermissionService` and `tx`: visibility (`assertCanSee…`, which throws not found), then the role (`assertOwner`, which throws forbidden), then the mutation's own rules. Reject with `throw new MutationRejection(code, message, details?)`; `NotFoundException` and `ForbiddenException` become `not_found` and `forbidden`. Anything else is a bug and answers `error`.
3. Lock the rows it reads to decide (`.for('update')`) before checking them, in the data model's lock order. A [no-op](../../docs/architecture/sync-protocol.md#no-ops) returns its result and writes nothing.
4. Write the rows, the Activity of an issue or comment mutation, then `changes.upsert/delete/issueMoved` last. Return the result of the registry's `result` schema; a result that doesn't match is a bug.
5. In `sync/handlers/index.ts`, remove the name from `notImplementedMutations` and add the handler to `mutationHandlers`. The type of `mutationHandlers` then requires it, and `handlers.spec.ts` checks the two lists cover the registry. Until then a name answers `unknown_mutation`, as for a server that doesn't know it.
6. Test it through the endpoint (`sync/push.spec.ts` shows how): the applied case with its Activity and changes, every rejection code it has, no access with the leak fixture's people.

`issue.set_title` (`sync/handlers/issue.ts`) is the reference. Every mutation of the registry has a handler (`sync/handlers/index.ts` lists them; the layout of a team's cycles is in `sync/handlers/cycle-layout.ts`, which the scheduler of #425 reuses under the same team lock). Code whose answer depends on the date reads `CLOCK` (`common/clock.ts`), never `new Date()`, so a test or a vector can pin the day (`test/fixed-clock.ts`, the `today` of a vector). A mutation that can reduce access applies D9 with `unassignLostAccess` (`sync/handlers/lost-access.ts`) before its changes, then writes them with `writeLostAccessChanges` (or as part of a move's changes).

### Concurrency

- **Membership is read, not locked.** A mutation checks the person's membership in its transaction, but doesn't lock the `workspace_member` row. A removal that commits while a mutation runs doesn't wait for it, so that last mutation may commit just after the removal. That is the same as the mutation running just before it: the person was a member when it was checked, and the change log scopes what it wrote to what each reader can see now. Locking the row (`FOR SHARE`) would make an owner's mutation and a removal by another owner wait for each other: `workspace_member.remove` locks the workspace row, then the member row, while the mutation would hold its own member row first, so two owners removing each other could deadlock. The spec's guarantee is that writes are re-checked when they run and the next pull purges, and that holds.
- **A rule about another person must lock what it relies on.** A handler that checks someone else's access (an assignee, a new team or project member) locks those rows, so the check can't go stale before it commits (the D9 unassign rule depends on it).
- **Reducing access to a project locks the project first.** Every mutation that can reduce who sees a project locks that project's row before its checks and writes. `issue.move` locks its target project, so the two run one at a time; without the lock each misses the other's write, and an issue stays assigned to someone who can't see it (D9). `project_member.remove` does this, and `team_member.remove` locks every project of the team in id order (`lockTeamProjects`); `project.set_access` does too. `team.spec.ts` forces a removal and a move into one of the team's projects in both orders. Lock with `FOR NO KEY UPDATE`: `FOR UPDATE` also blocks the foreign key checks of rows that point at the project, and deadlocks with a move out of it.
- **A team's projects and members change under its row.** `project.create` and every team mutation take the team row `FOR NO KEY UPDATE` (`lockVisibleTeam`), so a project can't be created with a member who is being removed from the team. `team_member.remove` lists and locks the team's projects again once it holds that row: a project created while it waited is not in the first list. `project.spec.ts` forces both orders.
- **One lock order.** A handler takes what it needs in this order, so no two of them can wait for each other:
  0. the workspace's invitation advisory lock (`invitation/invitation-access.ts`), before any row lock: exclusive in `workspace_member.remove`, demotion, `team_member.remove`, `project_member.remove` and `project.set_access` to private, which revoke invitations or close links, and in the accept of a former member; shared where invitations are sent or accepted;
  1. project rows, `FOR NO KEY UPDATE`, several in id order (`issue.move` its target, `project.rename`, `project.archive`, `project.unarchive`, `project.set_overview`, the milestone and project update mutations, `project_member.add` and `remove`, `team_member.remove` every project of the team, `workspace_member.remove` and demotion every project the person sees);
  2. the team row, `FOR NO KEY UPDATE` (`project.create`, `team.rename`, `team.set_cycle_settings`, `cycle.rename`, `team_member.add` and `remove`; the cycle's team in `issue.create` with a `cycle_id`, after its project, and in `issue.set_cycle`, which holds no project row, before its issue);
  3. other people's `workspace_member` rows, `FOR SHARE`, in user id order (`lockCurrentMembers`); a milestone row, also after its project: `FOR UPDATE` in `milestone.update` and `.delete`, `FOR SHARE` in `issue.set_milestone` (which holds no project row), so a deleted milestone gains no issue;
  4. issue rows, `FOR UPDATE`, in id order (`unassignLostAccess`; `issue.move` takes its issue and sub-issues in one statement; `issue_relation.add` and `.remove` take both issues in one statement, and no project, team or member row; `issue.subscribe` and `.unsubscribe` and `notification.mark_read` and `.mark_unread` take their issue, then their own notification or subscription row);
  5. the change counter.

  The one step back is `team_member.remove` locking the team's projects again after the team row. So **a handler that holds a project row never asks for a team row**, except `issue.create` with a `cycle_id`: it asks for the cycle's team after its one project, and `team_member.remove` has locked every project of the team before it takes the team row, so the two wait on the project, not on each other (`issue-set-cycle.spec.ts` races them). One window is left, the one the step back above describes: a project created while `team_member.remove` waited is locked by it only after it holds the team row, so an `issue.create` with a cycle into that brand-new project, in the same few milliseconds, could still deadlock with it. Not reproduced; a client would have to push into a project right after its creation. `project_member.add` doesn't, and needn't: `team_member.remove` locks the project before it deletes anything, so the team membership checked under the project row holds until the commit. `project.set_access` follows the same rule. `workspace_member.remove` and `workspace_member.set_role` to member lock the projects the person sees (every project, for an owner) first, then the workspace row (`FOR NO KEY UPDATE`, as `workspace.rename`), then the person's membership `FOR UPDATE`, and take no team row after it. The workspace row is also what makes D10 hold: two owners demoting or removing each other run one at a time, and the second re-checks that it is still an owner.

- **A move and a member removal lock issues in the same order.** `issue.move` writes its issue and the sub-issues it leaves behind, and a removal from the project it leaves unassigns both. A sub-issue can be older than its parent, so locking the parent first would deadlock with the removal. `project-member.spec.ts` forces it, and the races of `project_member.add` with a removal from the team (both orders) and from the workspace.
- **Moves in opposite directions don't deadlock.** `issue.move` locks its target `FOR NO KEY UPDATE` too. It writes a `from` reference to the project it leaves, whose foreign key takes `KEY SHARE` on that row; with `FOR UPDATE`, a move from A to B and one from B to A would each hold the other's target and one would fail with a deadlock (`error`). `NO KEY UPDATE` lets the key checks through and still makes moves into one project, and a move and a member removal of one project, run one at a time. `mutations.spec.ts` forces both orders.
- **A pull reads one snapshot.** `PullService` runs in `Database.snapshot`, a repeatable-read, read-only transaction: the membership, the visibility, the change log, the rows and the new cursor are all from the moment of its first query. A write that commits while the pull runs is in the next pull, never half in this one. Writers stay at READ COMMITTED.
- **A `client_id` used by two people at once.** The 409 check runs before the batch. If another person's result for the same `client_id` appears during the batch, the push answers 409 at that mutation; the ones before it stay applied and stored, so a client that starts again gets their stored results.

## Mail

Import `MailModule` and inject `MailService`. It has one method per email: `sendSignInEmail`, `sendInvitationEmail`, `sendNotificationDigest` and `sendWebhookDisabledEmail`. For example:

```ts
await mail.sendSignInEmail({ to, link, code, expiresInMinutes: 15 });
```

- `link` is an absolute http(s) URL, `code` a string of 6 digits. It throws `MailDeliveryError` when the email isn't accepted; that error is safe to log.
- Tests run with the local transport. Read what was sent with `src/test/mail.ts`: `lastSignInEmail(app, to)` returns the message, the link and the code.
- Configuration: [setup guide](../../docs/guides/setup.md#email-resend).

## Sign-in

`POST /api/auth/sign-in` with `{ email, redirectPath? }` answers `200 { status: 'email_sent' | 'invite_only' }` (F1).

- **Who gets an email:** an existing user, the first user ever (no user yet), an address on `SIGN_IN_ALLOWLIST`, or an invited one. All four checks run for every address and the answer never says which one matched.
- **Invitations:** the `InvitedAddress` provider (`auth/invited-address.ts`), implemented by `InvitationEligibility` from the `invitation` table: a pending email invitation for the address, or `invitationToken` in the request, the token of a pending link invitation. The request remembers that link (`sign_in_request.invitation_id`), and the confirmation asks again, so a link revoked, used or expired in between lets nobody in. A malformed token is a `400`; an unknown, revoked, used or expired one changes nothing (`invite_only` for an address that isn't otherwise allowed).
- **Stored:** one `sign_in_request` row per address. A new request deletes the earlier ones in the same transaction, under an advisory lock on the address. The row has `hashSignInToken(token)` (SHA-256) and `signInCodeHmac(key, code)` (HMAC-SHA-256 with `SIGN_IN_CODE_SECRET`, injected as `SIGN_IN_CODE_KEY`), from `auth/sign-in-secrets.ts`. Compare them with `sameDigest`.
- **The link** is `PUBLIC_APP_URL/sign-in/confirm#token=…`: the token is in the fragment, which browsers never send to a server.
- **Whose link it is:** anyone can send a link, so `POST /api/auth/sign-in/link` tells the page its address before the person signs in, and a confirmation by link in a browser signed in to another account answers `other_account`, using nothing up, until it says `switchAccount`.
- **Email not accepted:** 503 `service_unavailable`; the person asks again, right away: the address's interval is given back, the other limits keep the hit.
- **Rate limits:** checked first, for every address alike, so a limited answer says nothing about the address: 429 `rate_limited` with `Retry-After`, and no new request, so the email already sent keeps working. Per client IP (`SIGN_IN_IP_LIMIT`), one request per address per `SIGN_IN_EMAIL_INTERVAL_SECONDS`, and `SIGN_IN_EMAIL_LIMIT` per address per window. A request refused by one limit doesn't count against the ones after it (IP, then interval, then window). Values: [setup guide](../../docs/guides/setup.md#rate-limits).

## Invitations

Plain endpoints for owners (F2, D18), in `invitation/`. A member gets `403`, someone in no workspace `404`, and nobody sees another workspace's invitations. A person in several says which with `?workspace_id=` (#716). Online only: invitations don't sync.

- `POST /api/invitations` with `{ emails, teamId?, projectId? }` (up to 50 addresses) answers `201 { results }`, one entry per distinct address, in order: `invited`, `resent`, `invalid_email`, `already_in_scope`, or `in_workspace` (a member of the workspace but not of the team or project: no invitation, they are added with `team_member.add` or `project_member.add`). `inOtherWorkspace` is the F2 hint for an address that belongs to a member of another workspace (D19); the invitation is still sent. A `projectId` gives its team; a `teamId` that disagrees is `400`.
- `POST /api/invitations/link` with the same scope makes a single-use link and answers `201 { invitation, link }`. The link, `PUBLIC_APP_URL/invite#token=…`, is shown once: only the SHA-256 of the token is stored (`invitation-token.ts`).
- `GET /api/invitations?teamId=&projectId=` lists the pending invitations (not accepted, revoked or expired), newest first, up to 500. Never a token or its hash.
- `DELETE /api/invitations/{id}` revokes one, at once and idempotently. An accepted one is `409`.
- **Losing access** (`invitation-access.ts`): removing a person from the workspace, a team or a project revokes the pending email invitations to their address in that scope and closes the pending links to them (they stay open to others). Turning a project private revokes all its pending invitations.
- **Expiry:** 7 days from the database clock, also after a resend. An expired invitation can't be used; inviting its address again revokes it and makes a new one. The cleanup deletes expired invitations that were never accepted.
- **The email is queued in the transaction that creates the invitation** (`jobs.enqueue(tx, sendInvitationEmailJob, { invitationId })`), so the job exists only if the invitation committed. The worker (`InvitationEmailWorker`) acts only on a pending email invitation without a token: it makes the token, stores its hash, then sends. A second run, a revoked or an expired invitation sends nothing; when the provider refuses, the hash is cleared again and the job retries (5 times, backing off). Inviting an address again clears the hash and queues the job again, so the earlier link stops working.
- **Limit:** 100 invitations, resends and links per workspace and hour (`INVITATION_LIMIT`), counted per address; over it, `429 rate_limited` with `Retry-After`. Checked after the role, so a member can't use it up.
- Tests: `invitation.spec.ts` (endpoints, the queue, the worker), `invitation-sign-in.spec.ts` (eligibility), `src/test/mail.ts`'s `lastInvitationEmail`, and `createInvitation` in the factories.

### Looking up and accepting (F3)

For the person who holds a token, not for owners: `invitation-accept.*`. The token goes in the body, never in a URL. Every answer for a token that exists is `200` and says what happened; an unknown token (or one an email resend replaced) is `404`, a malformed one `400`.

- `POST /api/invitations/lookup` with `{ token }` is public. It answers `{ status: 'pending', invitation }` with who invited, the workspace, the role (`member`, or `owner` for an email invitation that says so), the team and the project, and a hint of the invited address (`n***@example.com`, never the whole address). `expired`, `revoked` and `used` come alone, with nothing else. With a session it also says `wrong_account` (an email invitation for another address, D18) and `blocked` (a current member of another workspace, D19) with the same details, so the page can show them before Accept. 60 lookups per client IP and ten minutes (`INVITATION_LOOKUP_LIMIT`), then `429`.
- `POST /api/invitations/accept` with `{ token }` needs a session. `accepted` answers with the `workspace` to open, the `teamId` and the `projectId` to land on (the invited project, the team's Triage project for a team invitation, null for the workspace only). The other answers are `wrong_account`, `expired`, `revoked` and `used`; none of them changes anything, and the invitation stays pending for the person it is meant for.
- **One use:** accepting is `update invitation set accepted_at = now(), accepted_by_id = … where id = … and accepted_at is null and revoked_at is null and expires_at > now() returning …`, so of any number of parallel accepts of one link exactly one gets the membership and the others answer `used`. Sign-in only checks that a link is pending, so several people can still sign in with it; only the first one to accept gets in.
- **One membership:** after the update, an advisory lock per workspace and person makes two accepts of one person into one workspace wait for each other. Being in another workspace is no obstacle (#716).
- **What it writes, in one transaction:** the workspace membership (a new member gets the invitation's role; a former member's row is reused: `removed_at` cleared, the invitation's role; a current member keeps their role), the team membership, and for a private project its member row (a public project has none, D20). Each added row is written to the change log (`user`, `workspace_member`, `team_member`, `project_member`), so the next pull delivers it. Someone already in the scope is fine: the missing parts are added and the invitation is used.
- Tests: `invitation-accept.spec.ts` (lookup, every state, the memberships, the leak test, the races, sign-in then accept) and `invitation-lookup-limit.spec.ts`.

## Workspaces

`POST /api/workspaces` with `{ name, slug?, prefix? }` creates a workspace (F1) and answers `201` with the workspace, its first team and the team's Triage project. A plain endpoint, not a mutation: it runs before the person has a local copy (data-model.md, "Plain endpoints, not mutations"). Renaming is the `workspace.rename` mutation.

- **Who:** someone on `SIGN_IN_ALLOWLIST`, or the first account while no workspace exists yet or it owns one (D17; otherwise `403 forbidden`, F1's invite-only message). There is no limit on how many (#716). `GET /api/auth/me` answers the same rule as `canCreateWorkspace`, and lists the person's `workspaces`.
- **One at a time:** every creation holds `WORKSPACE_CREATION_LOCK` (an advisory lock) for its transaction and checks after taking it, so of several people creating at once only one is the first user, and two workspaces never get one address.
- **What:** in one transaction, the workspace, its `workspace_counter`, the owner's `workspace_member`, the first team (named like the workspace) with the person as its member, and its Triage project (`Triage`, public, D8, D21). Each synced row goes through the change writer, so the first pull delivers it. No other default rows: statuses are a fixed enum and labels are created by people (D22).
- **Slug and prefix:** `slug` defaults to `workspaceSlugFromName`, made unique with `-2`, `-3`…; a chosen one that is taken is `409 conflict`. `workspaceSlugSchema` refuses reserved slugs; the database doesn't know them, so the API is the gate. `prefix` (the Triage project's, fixed, D15) defaults to `projectPrefixFromName`.

## Teams

Creating, renaming and changing the members of a team are sync mutations (`sync/handlers/team.ts`). One plain endpoint helps the remove dialog (F15):

- `GET /api/teams/{teamId}/members/{userId}/removal-impact` answers `{ lostProjects, unassignedIssues }`: what `team_member.remove` would do now. Owners only, in the row's workspace: a member who sees the team gets `403`, anyone who doesn't `404`. It runs the removal's own deletes (`removeFromTeam`) in a transaction that is rolled back and counts with the same D9 rule (`countLostAccess`), so the number shown is the number the removal produces. `team.spec.ts` checks that they agree.
- `team.create` writes the team and its Triage project with the ids the client chose; the team's foreign key to the project is deferred. A taken prefix is `prefix_taken` and a taken id `id_conflict` (the insert waits for a creation that holds it and then finds it), never a 500.
- `team.create` and `team_member.add` lock the new members' `workspace_member` rows (`PermissionService.lockCurrentMembers`, `for share`), so a removal from the workspace waits for them.

## Workspace members

Changing a role and removing a person are sync mutations (`sync/handlers/workspace-member.ts`), owners only (D3), online. The web app needs no list endpoint: the `workspace_member` rows (current and former) and the `user` rows of every member reach every current member through sync, so it reads the list from the local copy (data-model.md, "Sync scopes"). Tokens use `GET /api/workspaces/{workspaceId}/members` (#405).

- `workspace_member.set_role` `{ user_id, role }`. The same role is a no-op. Someone who was never in the workspace is `not_found`; a former member is `membership_invalid`. Demoting the only owner, yourself included, is `last_owner` (D10); promoting reduces nothing. Owner to member applies D9: the issues assigned to the person in projects they no longer see (those they are not in through a team or a private project) are unassigned, each with a `lost_access` Activity entry by the actor, and their markers deleted. Their next pull purges those projects and teams.
- `workspace_member.remove` `{ user_id }` sets `removed_at` (the role stays), deletes the person's team and private project memberships, and unassigns every issue assigned to them (D9, Activity entries). Their comments, Activity and created issues stay; they show as a former member. Removing someone already removed is a no-op. Removing the only owner, yourself included, is `last_owner`; an owner may remove themselves while another remains, and the rest of that push is `not_found`.
- **Sessions are not revoked.** data-model.md ("Sessions stay") and sync-protocol.md decide this: a removed person's session still works, but they are in no workspace. Their next pull or push is `404 not_found`, and the client deletes its local copy and shows the removal notice (F15); `GET /api/auth/me` answers with `workspace: null`. A `401` would make the client keep the local copy until someone signs in, the opposite of F15.
- `GET /api/workspaces/{workspaceId}/members/{userId}/removal-impact` answers `{ lostProjects, lostPrivateProjects, unassignedIssues }`: what `workspace_member.remove` would do now, for the confirm dialog (F15). Owners only: `403` for a member, `404` for anyone who isn't a current member of that workspace. It runs the removal's own writes (`removeFromWorkspace`) in a transaction that is rolled back and counts with the same D9 rule (`countLostAccess`), so the number shown is the number the removal produces. Someone who isn't a current member gets all zero. It doesn't say whether this is the last owner; the client knows that from the synced rows, and the mutation refuses it.
- `workspace-member.spec.ts` lists every implemented mutation as owner-only or open to members, and sends each owner-only one as a member: a new mutation fails that test until it is classified.

## Projects

Creating and renaming a project, changing its access and its members are sync mutations (`sync/handlers/project.ts`, `project-member.ts`), owners only. One plain endpoint helps the access dialog (F5), see below.

- `project.create` writes the project in a team, with the `member_ids` of a private one, who must be in the team (`membership_invalid`). With none, only the owners see it: owners need no membership. A taken prefix is `prefix_taken` with a message that names who has it, a taken id `id_conflict`; both are found by the insert (`insertProject`, shared with `team.create`), also for creations running at the same time.
- `project.rename` renames any project, the Triage project too. The same name is a no-op.
- `project_member.add` and `project_member.remove` change who is in a private project; on a public one both are `membership_invalid` (D20). The person added must be a current member of the workspace and in the team, an owner too. Adding a member and removing a non-member are no-ops. A removal applies D9: the person's issues in the project are unassigned, each with a `lost_access` Activity entry, and their markers deleted. Their next pull purges the project; after an add it bootstraps it.
- `project.set_access` makes a public project private or a private one public. Going private takes `member_ids`, who stays (D20), each of them in the project's team (`membership_invalid`); owners stay without being listed. Everyone else who saw the project loses it: their issues in it are unassigned, each with a `lost_access` Activity entry by the owner who made the change (D9), and their next pull purges the project. Going public deletes the member rows and gives the whole team the project, which each person's next pull bootstraps. The Triage project is `triage_project` for either access (D21). Asking for the access the project already has is a no-op, whatever `member_ids` says: a private project's list changes with `project_member.add` and `remove`. `changeAccess` holds the checks and the rows, and the lock order of every change that reduces access (the project row first, then the listed people's `workspace_member` rows, no team row).
- `POST /api/projects/{projectId}/access-impact` takes the arguments of `project.set_access` besides the project (`{ access: 'public' }` or `{ access: 'private', member_ids }`) and answers `{ lostAccessUserIds, unassignedIssues }`: the people who see the project now and wouldn't after the change (id order), and the issues that would be unassigned. A `POST` because the list can hold 500 ids; it writes nothing. Owners only, in the row's workspace: a member who sees the project gets `403`, anyone who doesn't `404`; `409` for the Triage project and `400` for a listed person who isn't in the team. It runs `changeAccess` in a transaction that is rolled back and counts with the same D9 rule (`countLostAccess`), so the numbers shown are what the mutation then does. Both are zero when the access doesn't change, and when going public. `project-access.spec.ts` checks that they agree for each of the three setups.
- A prefix is fixed (D15), a project stays in its team (D12) and the Triage project is public and stays (D21). `project.spec.ts` lists the project and team mutations and the project routes, and fails on a new one that would change these.

## Rate limits

`RateLimiter` (`rate-limit/rate-limiter.ts`, from `RateLimitModule`) counts in `rate_limit_counter`, one upsert per hit, so parallel requests on any number of instances are counted exactly.

```ts
const limit: RateLimit = { name: 'sign_in:code_ip', limit: 20, windowSeconds: 3600 };
const result = await rateLimiter.hit(limit, subject); // { allowed: true } or { allowed: false, retryAfterSeconds }
await rateLimiter.enforce(limit, subject); // or throw RateLimitedException: 429 `rate_limited` with Retry-After
await rateLimiter.reset(limit, subject); // forget the current window's hits
```

- `name` starts the key (`<name>:<subject>`) and must be unique per limit. Hash anything personal before it becomes a `subject` (sign-in uses the SHA-256 of the address).
- Fixed windows on the database clock, aligned to their length. Every hit counts, allowed or not. Old windows are never read again; a hit deletes those older than a day (so no window is longer than that), at most once an hour.
- **Client IP:** `clientIp(request, config)` in `common/client-ip.ts`, then `ipRateLimitSubject` (IPv4 as is, IPv6 by its /64). It reads only the header the trusted proxy writes (`TRUSTED_CLIENT_IP_HEADER`), or else `X-Forwarded-For` as far as `TRUSTED_PROXY_HOPS` entries from its end, or else nothing; the file explains the production chain.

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

Environment variables are listed in `.env.example` at the repository root and checked by `src/config/config.ts`. Invalid values always stop the server; production also requires `DATABASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `PUBLIC_APP_URL`, `SIGN_IN_CODE_SECRET` and `TRUSTED_CLIENT_IP_HEADER` or `TRUSTED_PROXY_HOPS`. Error messages name the variable, never its value.

## Logs

Nest's logger, as JSON lines in production. Each request gets an ID (kept from an incoming `x-request-id` header if it looks safe, otherwise generated), returned in the `x-request-id` header and in error bodies. One line per request has the method, the path, the status and the duration.

Never log headers, query strings, bodies, tokens or codes (the one exception: the local mail transport, which production can't run). Never put a secret in a path: paths are logged.
