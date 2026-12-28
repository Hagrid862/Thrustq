# Release after 2026-12-23: notes and checklist

> The general rules are in the [release guide](../guides/release.md). This page is what is specific to this release: `dev` into `main`, after the releases of 2026-12-17 (#535) and 2026-12-23 (#654, monitoring only). Merging into `main` deploys to production, so only the owner merges.

## Notes

### New

- **Issues:** delete and restore, archive, duplicate, auto-close and auto-archive; issue templates and recurring issues; attachments and pasted images; estimates per team; due dates everywhere; triage queues, SLA rules and a duplicate status.
- **Teams and workspaces:** workflow statuses per team; admin and guest roles, public teams and sub-teams; several workspaces per person; leaving and deleting a workspace; avatars and logos; a list of your sessions.
- **Projects and planning:** project overview, milestones and updates; initiatives with a timeline and sub-initiatives; longer cycles with cooldown and charts; insights and shared dashboards.
- **Documents:** documents with comments, history and templates.
- **Finding and working:** nested filters, saved views with display options, a search page, favorites, a context menu, a shortcut sheet, peek, themes and an installable app.
- **Comments and inbox:** threads, resolve, reactions; snooze, reminders, due date notices; web push (off until its keys are set).
- **Integrations:** GitHub and GitLab linking, Sentry alerts, webhooks to Slack, Discord and Teams, CSV import and export, more of the API for tokens and the MCP server, the MCP server also over HTTP.
- **Operations:** the migration state in `/api/health`. Error tracking and the backup monitor ping are in production since 2026-12-23.

### Fixed and faster

- Many fixes in sync, offline work, the editor, the phone layout, keyboard and screen reader use, the importers and webhooks.
- Faster first load, first sync, search and lists on large workspaces; smaller JavaScript.

The full list: `git log --first-parent --oneline origin/main..origin/dev`.

## What changes in production

| | |
| --- | --- |
| Database | Migrations `0026` to `0064` run in the `api` pre-deploy step. No table or column is dropped or renamed, no type changes, no `CHECK` narrows, and every new `NOT NULL` column has a default. |
| Services | No new service: `postgres`, `api`, `web`, `db-backup` as before. |
| Required variables | None new. |
| `.railway/railway.ts` | Only adds `preserve()` lines for the web push and file variables below. Merging does not apply it, and the release works without `railway config apply`. |

Optional variables, all off while unset ([production variables](../guides/setup.md#production-variables)):

| Service | Variables | Turns on |
| --- | --- | --- |
| `api` | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push. Both keys or neither: half a pair stops the API at start ([web push](../guides/setup.md#web-push)) |
| `api` | `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Attached files in a private bucket. Unset, they are stored in the database (up to `ATTACHMENT_WORKSPACE_LIMIT_MB`, default 1024 per workspace), which makes the database and each dump larger. The database backup does not hold the bucket ([attachments](../guides/setup.md#attachments)) |

`SENTRY_DSN` (`api`, `web`) and `BACKUP_MONITOR_URL` (`db-backup`) were set in Railway for #654; leave them.

`FIRST_SYNC_CONCURRENCY` and `FIRST_SYNC_WAIT_SECONDS` have defaults that need no change.

## Checklist

Do the steps in order. The [release guide](../guides/release.md) explains each rule.

### Before

1. - [ ] The release pull request is green (`check`, `images`, `e2e`) and its head is the commit you reviewed.
2. - [ ] Nothing else is being merged into `dev` until the release is merged.
3. - [ ] In Railway, look at the free space of the `postgres` volume. A test database grew from 348 to 746 MB in the upgrade; leave at least as much free as the database takes now, and more for a restore.
4. - [ ] Optional: set the variables above (`api`). If you apply `.railway/railway.ts`, run `railway config plan` from a checkout of `dev` first and apply only if it removes nothing.
5. - [ ] Make a backup and see it in the bucket: `railway cron run --service db-backup` ([run a backup now](../guides/backups.md#run-a-backup-now)).
6. - [ ] Write down the commit production runs: `git fetch && git rev-parse origin/main`.

### Deploy: `api` first, then `web`

The two halves also work in the other order (the [release guide](../guides/release.md#migrations)); this order keeps the window shortest for people. The Railway steps were not tried by the agent that wrote this.

Tabs open from before the release reload once, by themselves, after `web` is deployed. Nothing has to be switched on for it.

7. - [ ] Railway, service `web`, Settings: turn automatic deploys from GitHub off (**Disable**, [docs](https://docs.railway.com/guides/github-autodeploys)). Leave `api` on.
8. - [ ] Merge with a merge commit: `gh pr merge <number> --merge --match-head-commit <reviewed sha>`.
9. - [ ] Wait for the `api` deployment to succeed. The pre-deploy log lists the migrations. Expect about a second to half a minute for a small database, a few minutes for tens of thousands of issues. If it fails, the old API keeps serving: read the log ([migrations](../guides/release.md#migrations)) and do not deploy `web`.
10. - [ ] Service `web`: Command Palette (`⌘K`) → **Deploy Latest Commit**. Check it deploys the merge commit.
11. - [ ] Turn automatic deploys of `web` back on (**Enable**).
12. - [ ] Check `db-backup` deployed too.

### After

13. - [ ] Give the API tokens made during the deploy their workspace: the previous API, still serving while the migrations ran, wrote none, and such a token reaches nothing. Run this once, with the time the deploy started, in UTC:

    ```sql
    update api_token t set workspace_id = (
      select m.workspace_id from workspace_member m
      where m.user_id = t.user_id and m.removed_at is null order by m.created_at, m.id limit 1
    ) where t.workspace_id is null and t.revoked_at is null and t.created_at >= '2027-01-01 00:00:00+00';
    ```

14. - [ ] Rebuild every local MCP server, on each machine that has one: `git pull` on `main`, `pnpm --filter '@thrustq/mcp...' build`, then restart the client ([MCP guide](../guides/mcp.md)). A build from before the release can't read the new statuses.
15. - [ ] `SMOKE_BASE_URL=https://thrustq.hagrido.com SMOKE_WEB_URL=https://thrustq.hagrido.com pnpm smoke` ([smoke test](../guides/release.md#smoke-test)).
16. - [ ] `curl https://thrustq.hagrido.com/api/health` says `"database":"ok"` and `"migrations":"current"`.
17. - [ ] Sign in, create an issue with `C`, reload, and see it still there. The first load after the release downloads the workspace again.
18. - [ ] On your phone, open the app and reload once.
19. - [ ] The `api` log has `Job runner started` and no new errors.
20. - [ ] Send the [test errors](../guides/monitoring.md#test-error) and see them in Sentry.
21. - [ ] After the next 03:00 UTC, the new backup is in the bucket.

## If something is wrong

Fix forward when you can. The [rollback section](../guides/release.md#rollback) has the steps; in short:

| What is broken | Do |
| --- | --- |
| The migration step | Nothing to undo: the old API keeps serving. Fix and deploy again. |
| `web` only | Roll back `web`. No SQL. |
| `api` only | Run [`api.sql`](../../scripts/rollback-0025/api.sql), roll back `api` and keep the new `web`, run `api.sql` again. |
| Both | `api.sql`, roll back `api`, `api.sql` again, [`back.sql`](../../scripts/rollback-0025/back.sql), then roll back `web`. Without `back.sql` the previous web app can stop syncing. |
| Going forward again | Once the new `api` is live, run [`forward.sql`](../../scripts/rollback-0025/forward.sql). |
| Damaged data | Last resort, loses everything written since the dump: [restore into production](../guides/backups.md#restore-into-production). |

Do not roll `api` back once a workspace has guests: the previous API does not know the role, and `api.sql` refuses. What no script makes safe is listed in the [rollback section](../guides/release.md#rollback). Railway keeps a replaced image for 72 hours on the Hobby plan.

## Measured before this release

`perf/measure.ts` on 2026-12-25 on a local production build with the seed data (Apple M3 Ultra): every budget of both profiles passed. Scrolling was measured headless only, which says little about real frames ([performance](../guides/performance.md)).

## Not checked before this release

- Anything on Railway: deploy order, timing, the Rollback button, how to run SQL there.
- Production's data size and free disk space.
- Real R2 backups and encryption, real email, web push to a real device, an S3 bucket, GitHub and Sentry connections.
- Safari and real phones.
