# Monitoring

> Issue: [#143](https://github.com/Hagrid862/Thrustq/issues/143). Production: [setup](setup.md), [backups](backups.md). This page describes the setup; what is still to be turned on in production is in [needs-nikodem](../needs-nikodem.md#143-turn-on-monitoring).

## Error tracking

Errors go to [Sentry](https://sentry.io), organization `hagrido`, EU region (`de.sentry.io`), one project per service:

| Project | What reports to it |
| --- | --- |
| `thrustq-api` | Unhandled errors and 5xx answers, failed background jobs, sync, webhook and export errors, a crash of the process. |
| `thrustq-web` | Errors in the browser, and errors of the web server while it renders. |

Each event has the release (the commit Railway built) and the environment. There is no tracing and no session replay.

### Turning it on

Set `SENTRY_DSN` on the `api` and `web` services in Railway, each with the DSN of its own project (Sentry, project settings, Client Keys). `web` inlines it into the browser's JavaScript, so it takes effect with the next build. A DSN only lets a sender add events; it reads nothing. Without the variable nothing is sent, which is how development, tests and CI run.

### What is sent

`scrubEvent` (`packages/shared/src/monitoring.ts`) builds every event anew from a list of fields: the error's type, message and stack, the release, the environment and a few tags (the route's pattern, the method, the status, the request ID, the job). Everything else an SDK collects is dropped, the request (URL, headers, cookies, query, body), the user and breadcrumbs included. From messages it removes email addresses, the query and fragment of URLs (sign-in and invitation tokens), quoted text, long keys and IDs, and long numbers. A failed database query is sent without its parameters. Both projects also have "Prevent storing of IP addresses" and the data scrubbers on.

A message the code builds from a name or a title, without quotes, would get through. Don't put what a person typed into an error message.

### The quota

The free plan has 5,000 errors a month for the whole organization. What one running process sends at most:

| Sender | An hour | A day |
| --- | --- | --- |
| API | 20, each kind of error once | 50 |
| Web server | 10, each kind of error once | 20 |
| Browser tunnel | 30 events; 10 requests from one address | 60 events |

The browser also sends each error once per session and at most 5 per page load, and skips requests with no answer, chunks that did not load, aborts, errors thrown on the server, 401, 404 and 5xx answers from the API. Two errors are the same kind when the type, the message after cleaning and the line that threw match.

The limits are counted in memory, so they start again after every restart and deploy: a process that keeps crashing can send more. Sentry's own rate limit per key needs a Business plan, so the plan's monthly quota is the last limit.

### The browser's tunnel

The browser posts to `/error_tunnel` on the app's own origin, so the Content Security Policy stays `connect-src 'self'`. The web server takes the error event out, scrubs it again and sends it to its own project only. It reads at most 10 requests an hour from one address (one /64 of IPv6 is one address), and at most 64 KiB of each. The address is the one in the header `TRUSTED_CLIENT_IP_HEADER` names ([rate limits](setup.md#rate-limits)); without it, all requests share that count. The limits for everyone count only error events about to be sent (an event id and an exception or a message). The Sentry SDK is loaded on the first error, not with the page. Stack traces from the browser name the built (minified) files: source maps are not uploaded.

### Test error

After a deploy, check that both projects get an event, with the release and without the address:

```bash
railway ssh --service api node dist/monitoring/test-error.js
```

In the browser, on the production site, open the console and run `reportError(new Error('Test error from the browser for someone@example.com'))`.

Sentry emails the project's members about a new high priority issue.

## Uptime

A Sentry uptime monitor, "Thrustq /api/health" (project `thrustq-api`), requests <https://thrustq.hagrido.com/api/health> every minute and opens an issue after 3 failures in a row. The health check goes through `web` to `api` and asks the database, so it covers all three services: a database that does not answer gives 503.

## Backup monitor

The Sentry cron monitor `thrustq-db-backup` expects a run at 03:00 UTC. `backup.sh` reports the start, then `ok` or `error`. An issue is opened when a run fails, has not started an hour after its time, or has not ended an hour after it started. It starts watching after the first report.

`BACKUP_MONITOR_URL` of the `db-backup` service is the monitor's check-in URL without a query: `https://o<organization id>.ingest.de.sentry.io/api/<project id>/cron/thrustq-db-backup/<public key>/`. The IDs and the key are the parts of the `thrustq-api` DSN (`https://<public key>@o<organization id>.ingest.de.sentry.io/<project id>`).

The free plan has one uptime monitor and one cron monitor in use here.

## Setting the monitors up again

They live in Sentry, not in this repository. In organization `hagrido`, project `thrustq-api`:

| Monitor | Settings |
| --- | --- |
| Uptime "Thrustq /api/health" | `GET https://thrustq.hagrido.com/api/health`, every 60 s, timeout 10 s, environment `production`, down after 3 failures, recovered after 1. |
| Cron `thrustq-db-backup` | Crontab `0 3 * * *`, UTC, check-in margin (grace period) 60 min, maximum runtime 60 min, an issue after 1 failure, resolved after 1 success. Keep the schedule equal to `cronSchedule` in `.railway/railway.ts`. |
| Alert "Thrustq backup: email on every failed or missed run" | Connected to the cron monitor only. Trigger: every new event of its issue; action: email to the issue's owners, else active members; at most once every 12 hours. Without it a second failed night is silent, because Sentry's default alert speaks when an issue appears, not each time it repeats. |

A new project also gets Sentry's default alert for high priority issues, which covers errors and the uptime monitor.

## Alerts

Everything goes by email.

| What | Sent by |
| --- | --- |
| A new high priority error, the site down | Sentry, to the members of the organization. |
| Each failed or missing backup | Sentry, the same. |
| A failed or crashed deployment | Railway, to the project's members, when deployment emails are on in the account's notification settings. |
| Spending over a soft limit | Railway, when a limit is set (Workspace, Usage). |

Railway's alerts on CPU, memory and disk (monitors) need the Pro plan, so on Hobby nothing warns that the database volume is filling up. Look at it now and then ([the database is full](#the-database-is-full)).

## Logs

Railway keeps the logs of each service for 7 days on Hobby. The API writes JSON lines with a request ID, which is also in the `x-request-id` header and in the body of every error answer, so a report from a person can be found.

```bash
railway link                       # once, project successful-stillness
railway logs --service api --since 1h
railway logs --service web --lines 200
railway logs --service db-backup --lines 50
```

The dashboard (the service, Logs, or the Observability tab) searches them too.

## Runbook

### Sign-in emails fail

People see "The sign-in email could not be sent", or no email arrives.

1. Search the `api` logs for `sign_in_email_not_sent`. The line has Resend's answer. `invitation_email_not_sent` is the same for invitations.
2. `HTTP 401` or `403`: the key or the sender's domain. Check `RESEND_API_KEY`, `EMAIL_FROM` and the domain in Resend ([Email](setup.md#email-resend)). `HTTP 429`: Resend's limit is used up; its dashboard shows which. `did not answer` or `could not be reached`: look at <https://resend-status.com>.
3. No such line, but no email: find `Email accepted by Resend` and look its `emailId` up in Resend's dashboard (delivered, bounced, spam).
4. `sign_in_rate_limited`: the person or their address asked too often ([Rate limits](setup.md#rate-limits)); it passes by itself. 
5. The person sees "Thrustq is invite-only for now": the address has no account or invitation and is not in `SIGN_IN_ALLOWLIST`, so no email is sent and nothing is logged. Invite them, or add the address to `SIGN_IN_ALLOWLIST` on `api`.

### Sync errors rise

1. In Sentry, `thrustq-api`, look under two sets of tags. `source:sync_push` is a mutation that failed, and `source:sync_pull` a change log that disagrees with the tables. A push or pull request that fails as a whole (a 500) has `source:http` and the `route` of the sync endpoint. The release says which deploy it started with.
2. In the `api` logs, a failed push has `mutationId`, `name` (the kind of change) and the error. It was rolled back and the client sends it again, so a fault in one mutation blocks that person's queue until it is fixed.
3. A `reset` with reason `inconsistent` means the change log and the tables disagree: a bug. The client loads everything again. `cursor_expired`, `cursor_ahead` and `cursor_invalid` are ordinary after a long absence or a restore of the database.
4. Started with a deploy: roll `api` back in Railway (Deployments, the three dots of the previous one, **Rollback**; "Redeploy" builds that deployment's code again, which is not needed here), then fix. Hobby keeps an old image for 72 hours; after that, revert the commit and release. Migrations only add first (ADR 0002), so the previous version runs on the new schema.
5. 503 or connection errors at the same time: look at `postgres` before looking at sync.

### The database is full

Signs: Sentry errors with `No space left on device` (PostgreSQL code `53100`), the uptime monitor failing, `postgres` restarting.

1. Look at the volume of `postgres` in Railway (the service, Metrics). On Hobby a volume has 5 GB.
2. 5 GB is the limit on Hobby: for more room, move the workspace to Pro, then grow the volume (the volume's settings). It cannot be shrunk again.
3. Then find what takes the space:

`railway connect` needs `psql` on your machine (`brew install libpq`, then add its `bin` to `PATH`). The database has no public address, so it tunnels over SSH.

```bash
railway connect postgres
```

```sql
select pg_size_pretty(pg_database_size(current_database()));
select schemaname, relname, pg_size_pretty(pg_total_relation_size(relid))
from pg_catalog.pg_statio_user_tables order by pg_total_relation_size(relid) desc limit 10;
```

4. Expired rows are deleted every hour by the `maintenance.cleanup` job, and pg-boss deletes old jobs. A large table of those means the job is failing: filter Sentry by the tag `source:job`.
5. Do not delete rows by hand without a fresh backup ([backups](backups.md#run-a-backup-now)).
