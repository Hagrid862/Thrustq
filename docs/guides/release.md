# Release

> Issue: [#145](https://github.com/Hagrid862/Thrustq/issues/145). Production, CI and the deployment are described in the [setup guide](setup.md); this page is the order of a release and what proves the MVP works.

A release is a pull request from `dev` into `main`. Production runs `main` at <https://thrustq.hagrido.com>.

## The rule

**Nothing is merged into `main` and nothing is released to production unless the owner asks for it.** Green CI, a finished issue or an agent's own judgement is not a request. An agent opens the release pull request only when the owner asks for that, and merges it only when the owner asks for that too: asking for the first is not asking for the second.

Two facts make the rule matter:

- **Merging is deploying.** Railway builds `api`, `web` and `db-backup` from `main` and starts as soon as the commit lands. It does **not** wait for CI on `main`: in the release of 2026-12-17 (#535) all three services were deployed about 8 minutes before the `e2e` job on that commit ended. The last gate is CI on the release pull request.
- **Nothing enforces it.** Neither `main` nor `dev` has branch protection or a ruleset (checked 2026-12-22), so GitHub lets a red or unrequested pull request be merged.

## Before the release

- [ ] The owner asked for this release.
- [ ] CI is green on the head commit of `dev` ([what must be green](#what-must-be-green)).
- [ ] What ships is listed: `git fetch && git log --first-parent --oneline origin/main..origin/dev`.
- [ ] The new migrations are read ([migrations](#migrations)).
- [ ] New variables are known. `git diff origin/main...origin/dev -- .env.example .railway/railway.ts` shows them. Set the values in Railway **before** the merge ([production variables](setup.md#production-variables)).
- [ ] If `.railway/railway.ts` changed: merging does **not** apply it. The owner runs `railway config plan`, then `railway config apply`, from a checkout of the commit being released (`dev`): both read the local `.railway/railway.ts`, not the one on GitHub ([Railway docs](https://docs.railway.com/infrastructure-as-code)). The pull request says whether that happens before or after the merge.
- [ ] With a migration in the release, a fresh backup exists ([run a backup now](backups.md#run-a-backup-now)).
- [ ] If lists, search, filters or the sync engine changed, the [performance script](performance.md#measure-again) was run. CI does not run it.
- [ ] The commit production runs now is written down (`git rev-parse origin/main`), for a [rollback](#rollback).

## What must be green

The [CI workflow](../../.github/workflows/ci.yml) runs on the release pull request. All its jobs must pass.

| Job | What it proves |
| --- | --- |
| `check` | Lint, types, migrations apply to an empty PostgreSQL and match the schema, the tests of the packages and scripts, the push budget, build, [JavaScript bundle budget](performance.md#bundle-budget). Commit messages are not linted on the release pull request: each was in its own pull request. |
| `test-api`, `test-web` | All Vitest tests of the API and the web app. |
| `images` | The production images start, the web app reaches the API and the database, the security headers are there, the job runner starts. |
| `e2e` | The [end-to-end tests](setup.md#end-to-end-tests) against the production images, the automated axe checks included. |

Inside them:

- **The leak suite:** [server](leak-suite.md) (`apps/api/src/leak-suite`) and [client](leak-suite-client.md) (`apps/web/lib/leak-suite`), both part of `pnpm test`.
- **Budgets:** the bundle size, how the work grows with the data (`filters-budget.test.tsx`, `bulk-budget.test.tsx`, `inbox-budget.test.ts`) and the server's first sync (`pull-budget.spec.ts`). Timings in a real browser are **not** in CI ([performance](performance.md#budgets)).

The `Pull request body` check is skipped for `dev` into `main`. Do not merge on a red job. Read the log before running a failed job again.

## Release

1. Open the pull request from `dev` into `main`, titled `chore(release): …`. The body says what goes to production, which migrations run, what changes in the configuration, and what to check after the merge (#535 is an example).
2. Wait for CI on it.
3. `dev` can move while the pull request is open, and the pull request takes every new commit. Before the merge, check that its head is still the commit that was reviewed and passed CI, or hold merges into `dev` until the release is merged.
4. The owner merges it, or asks for it to be merged, **with a merge commit**, not squash or rebase, so the history of `dev` stays on `main`. This refuses when the head has moved:

   ```bash
   gh pr merge <number> --merge --match-head-commit <reviewed sha>
   ```

5. In Railway, check that the deployments of `api`, `web` and `db-backup` for the merge commit succeeded. The services deploy independently: until `api` is done, the new web app talks to the old API. If `api` fails and `web` succeeds, [roll `web` back](#rollback).
6. Run the [smoke test](#smoke-test).

## Migrations

`api` runs `node dist/database/migrate.js` as its pre-deploy step, before the new version takes traffic ([where migrations run](setup.md#where-migrations-run)). The old API keeps serving and writing while it runs.

**One ordinary deploy is enough, however many migrations are pending.** Do not release in stages and do not stop writes. Each migration runs in a transaction of its own, so it never waits while it holds the locks of an earlier one ([#631](https://github.com/Hagrid862/Thrustq/issues/631)). One that can't get its locks lets go of what it has and is run again, for up to a minute, so writes wait for it instead of failing.

**If the step fails,** the deploy stops and the old API keeps serving. Read the `api` deployment's pre-deploy log:

- `Migration <name> was not applied: …`: that migration left nothing behind. The ones before it stay applied, which the old API works with, since each follows expand, then contract on its own. For a lock that timed out, deploy again: the step goes on from that migration. For anything else, fix it first.
- A failure after the migrations, in the [backfill of the search texts](setup.md#where-migrations-run) (#615): deploy again, and the backfill takes up the rows that are left. Until it has finished, `health` of the new version answers `migrations: pending`, so a version that serves without it does not pass the [smoke test](#smoke-test).

Every migration follows [expand, then contract](setup.md#expand-then-contract): the API that is running while it is applied, and the one you would roll back to, must still work. Read the new SQL before the release:

```bash
git diff origin/main...origin/dev -- 'apps/api/migrations/*.sql'
```

Stop and ask the owner when it drops or renames anything, adds a `NOT NULL` column without a default, changes a column's type or narrows a `CHECK` constraint. `create index` blocks writes to its table while it builds. A release with a contract step (a drop) cannot be rolled back past the last version that used what was dropped.

The two services deploy on their own, and `api` runs its migrations first, so `web` is usually live before it. Both orders work:

- **The new `web` on the old `api`:** people read and write as before. A change only the new API knows is refused with a notice and undone. A device that downloaded its copy in this window has no team statuses; it downloads the workspace again, by itself, with the first change after the new API is live.
- **The old `web`, on the new `api`, while the new `web` is not deployed:** goes on syncing. The API answers such a build in the values it knows (`apps/api/src/sync/earlier-build.ts`): an issue in Triage shows in Backlog, a duplicate as Canceled, and history of new features is left out.
- **Tabs left open, once the new `web` is deployed:** a tab of the release from migration `0025` reloads once, by itself, at its next sync. It must not go on: it runs old code on the local database that a new tab has upgraded. The new `web` answers its sync requests `upgrade_required` itself (`apps/web/proxy.ts`), so this starts with the deployment of `web` and ends with a rollback of `web`, with no switch to turn. Queued changes and comment drafts stay. Text in a form that was not sent, such as a comment being edited, is lost.

### Measured upgrade under writes

The upgrade from migration `0025` through `0033` in one step, with the API of `0025` writing through the sync push and the REST API during all of it. Measured on 2026-12-23 on PostgreSQL 18 in Docker on the development machine: 50,000 issues with 2 KB descriptions, 65,000 comments, 450,000 change rows, 200,000 stored mutation results and 100,000 notifications (about 400 MB), seven runs with 8 or 16 writers.

| | |
| --- | --- |
| Deadlocks, failed requests | none in any run |
| The whole step | 64 to 84 s (38 s with nobody writing), most of it the search backfill |
| A request during it | 99 in 100 answered within 250 ms; the slowest of each run waited 3 to 9 s |

The whole way from `0025` to `0064`, measured the same way on 2026-12-25: 1,000 issues took 0.8 s with nobody writing and 21 s with 8 writers; 50,000 issues took 86 s and 145 s. No write was lost, 99 in 100 requests were answered within 450 ms and the slowest waited 7 s. The database grew from 348 to 746 MB, so check the free space of the volume first.

Measure again when a release has a migration that builds an index on a large table or locks several tables.

## Rollback

Roll back the **code**, not the database. Nothing here rolls a migration back.

**Roll back one service, not both.** Each half of the release works with the other half of the one before. For the release from migration `0025` to `0064`, the SQL is in [`scripts/rollback-0025/`](../../scripts/rollback-0025):

| What is broken | Roll back | SQL |
| --- | --- | --- |
| `web` | `web` alone | none |
| `api` | `api` alone, keep the new `web` | [`api.sql`](../../scripts/rollback-0025/api.sql), before and after |
| both | fix forward if you can; else both | `api.sql` before and after, then [`back.sql`](../../scripts/rollback-0025/back.sql) once the new `api` has stopped |

Each script is one transaction, run against the production database from a checkout of the release:

```bash
psql "<production database URL>" -v ON_ERROR_STOP=1 -f scripts/rollback-0025/api.sql
```

**`api.sql` comes first, whenever `api` goes back.** Run it before you press **Rollback**, and once more when the new `api` has stopped, for what was written in between. It stops with `There are guests` when a workspace has guests: the previous API does not know the role, so do not roll `api` back. If the second run says so, remove those guests in the app, then run it again. It puts aside, in the schema `kept_0025`, what the previous API would get wrong:

| What | Why | Seen while rolled back |
| --- | --- | --- |
| API tokens of people who are in another workspace than the token's | The previous API does not read a token's workspace | The token is refused |
| Open guest invitations, and invitation links that no longer work for someone | The previous API reads neither an invitation's role nor whom a link leaves out | The invitation is refused |
| Reactions, and the milestone of every issue | With them a comment could not be deleted, nor an issue moved to another project | No reactions or milestones |

It also makes every device download the workspace again: the previous `api` answers `500` to a device whose cursor is from before a change of an entity it has no table for, such as a reaction or a document. Queued changes stay.

**`back.sql`, when `web` goes back too.** The previous `web` reads a new value in a closed list (an Activity `kind`, a status, a role) as invalid and its **whole pull fails**, and the previous `api` sends such rows as they are. The new API writes some without anybody using a new feature: a due date near is a `due_soon` notification, made hourly. `back.sql` puts these rows aside: triage and duplicate issues show as backlog and canceled, admins are members, cycles are at most 4 weeks.

**What no script makes safe** while the previous `api` runs, whichever `web` is live:

- A token made meanwhile is not limited to one workspace.
- Deleted issues are back in the lists, archived ones look active, and a workspace set to be deleted can be used.
- It does not know the roles `admin` and `guest`: an admin has a member's rights.
- A change only the new API knows is refused with a notice and undone.

**Going forward again.** When the new `api` is live, run [`forward.sql`](../../scripts/rollback-0025/forward.sql), after either rollback of `api`. It gives back what was set aside, except where the row was changed meanwhile (someone removed and invited again keeps the role of the new invitation, a deleted comment keeps no reactions), gives the API tokens made meanwhile a workspace, and makes every device download the workspace again. Invitation links that `api.sql` revoked stay revoked: make new ones. The API tokens it revoked work again, also one its owner meant to revoke during the rollback, which the previous API no longer lists: tell people to check their tokens.

For a later release, check what it wrote before relying on this. `<previous>` is the commit written down before the release. A new value in a closed list of a synced row needs a line in `earlier-build.ts`, and a new column of an entity that is out needs a default (`packages/shared/src/sync/rows.test.ts`):

```bash
git diff <previous>..origin/main -- packages/shared/src
```

Then:

1. In Railway, open the service, then Deployments, and use **Rollback** in the menu of the last good deployment. It restores that deployment's image and variables ([Railway docs](https://docs.railway.com/deployments/deployment-actions)). The order for `api` is `api.sql`, **Rollback**, `api.sql` again. When both go back, then run `back.sql`, then roll back `web`.
2. On the Hobby plan Railway keeps a replaced deployment's image for **72 hours** ([plans](https://docs.railway.com/pricing/plans)). After that there is no Rollback button, but **Redeploy** on the older deployment rebuilds it from its source, with its original variables.
3. Run the [smoke test](#smoke-test).
4. Fix or revert on `dev`, and release that. Do not revert the merge commit on `main`: a later release would not bring the reverted work back. Until then merge nothing into `main`, because any new commit there deploys again.

**Reverting a change that brought a migration:** revert only the code. A plain `git revert` of the squashed commit also deletes the SQL file and its entry in `migrations/meta`, while production keeps the tables. Keep the migrations, `schema.ts`, and any new values in `packages/shared` (`schema.ts` builds `CHECK` constraints from them, and production may hold rows with them):

```bash
git revert --no-commit <sha>
git restore --source=HEAD --staged --worktree -- apps/api/migrations apps/api/src/database/schema.ts
# then put back the new values in packages/shared, run pnpm check, and commit
```

**Restoring a backup is the last resort**, only for damaged data, and the owner's decision: it loses everything written since the dump (up to 24 hours). The steps are in [restore into production](backups.md#restore-into-production). They were rehearsed locally, never in production.

## Smoke test

After every release and every rollback, from your machine:

```bash
SMOKE_BASE_URL=https://thrustq.hagrido.com SMOKE_WEB_URL=https://thrustq.hagrido.com pnpm smoke
```

[The setup guide](setup.md#smoke-test) says how to add the sign-in email and sync pull checks, which are off by default. Its `migrations` check speaks for the running `api` only: if the pre-deploy step failed, the old version keeps serving and reports `current`, so look at the deployment's status in Railway too. After a rollback to an image from before [#509](https://github.com/Hagrid862/Thrustq/issues/509), `health` fails with `unexpected answer`.

Then by hand:

- [ ] Sign in, create an issue with `C`, reload, and see it still there.
- [ ] The `api` log has `Job runner started` and no new errors.
- [ ] Without a session nothing is served: `curl -s -o /dev/null -w '%{http_code}\n' https://thrustq.hagrido.com/api/auth/me` prints `401`.
- [ ] Whatever the release pull request listed to check.
- [ ] After the next 03:00 UTC, the new [backup](backups.md) is in the bucket.

**Monitoring** ([guide](monitoring.md)): after the release that first ships it, and after one that changes it or its variables, send the [test errors](monitoring.md#test-error). Errors, a site that is down and a failed backup are reported by email once set up ([alerts](monitoring.md#alerts)). When something breaks, start with the [runbook](monitoring.md#runbook).

## Success criteria

The [MVP success criteria](../product/mvp-scope.md#success-criteria) and what proves each. **CI** means a test that runs on every pull request; **manual** means a person has to do it, and CI being green says nothing about it. The table names the proof; it does not say the criterion is met today.

| # | Criterion | Proof | Kind |
| --- | --- | --- | --- |
| 1 | Dogfooding: 2 or more people, 2 weeks | [#146](https://github.com/Hagrid862/Thrustq/issues/146): the dates and the people, written there | **Manual** |
| 2 | Access is right, tested | `apps/api/src/leak-suite/` and `apps/web/lib/leak-suite/leak.test.tsx` (the [leak suite](leak-suite.md)), `apps/e2e/tests/access-loss.spec.ts` | CI |
| 3 | All three project setups work | `apps/e2e/tests/project-setups.spec.ts`; `apps/api/src/sync/handlers/project-access.spec.ts`, "the three setups of success criterion 3" | CI |
| 4 | An invited newcomer sees the project in under 2 minutes | `apps/e2e/tests/invitations.spec.ts`, "an owner invites someone who never used Thrustq to a project…" (at most 10 steps, under 120 s) | CI. **Manual:** a real invitation email arrives in production, since the test reads it from the log |
| 5 | Keyboard-complete, and the README table is accurate | `apps/e2e/tests/issue-keyboard.spec.ts`, `apps/web/components/shortcut-scopes.test.tsx`, `apps/web/lib/shortcuts/definitions.test.ts` ("has the README table the registry generates") | CI. **Manual:** by keyboard, edit the title and description of an existing issue, and edit and delete your comment (the end-to-end run does not) |
| 6 | Quick create takes under 3 seconds | `apps/web/components/quick-create.engine.test.tsx` (jsdom); `perf/measure.ts` in a real browser, results in [performance](performance.md#quick-create-criterion-6) | CI. **Manual:** the browser measurement |
| 7 | Core actions under 100 ms, search as you type, 1,000 issues | `perf/measure.ts`, results in [performance](performance.md#measured-success-criteria-6-and-7). CI only guards how the work grows (the budget tests [above](#what-must-be-green)) | **Manual** |
| 8 | IDs are stable | `apps/api/src/sync/handlers/issue-move.spec.ts` ("keeps every old ID…"), `apps/web/components/issue-view.test.tsx` ("replaces an old ID by the current one…"), `apps/web/lib/issue/search.test.ts` ("old IDs (D4)"), `apps/e2e/tests/issue-keyboard.spec.ts` | CI |
| 9 | No data loss, every change in Activity with its author | `apps/e2e/tests/connection-loss.spec.ts` and `offline-reload.spec.ts`, `apps/web/lib/sync/faults.test.ts`, `apps/api/src/sync/sync-properties.spec.ts` | CI |
| 10 | Deployed at a stable URL, behind sign-in | The [smoke test](#smoke-test) against production, signing in in a browser, and `/api/auth/me` without a cookie answering 401 (the [checklist](#smoke-test)); `apps/api/src/actor/actor.spec.ts` holds the 401 in CI | **Manual** |
| 11 | Everything Must is shipped | The Must rows of the [scope](../product/mvp-scope.md#scope) against what is closed (`gh issue list --label mvp --state open`, after the switch date in Thrustq). Each dropped Should item has a post-MVP issue | **Manual** |

A test named here that is renamed or removed takes its row with it: update the table in the same pull request.
