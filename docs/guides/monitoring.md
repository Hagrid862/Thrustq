# Monitoring

> Issue: [#143](https://github.com/Hagrid862/Thrustq/issues/143). Production: [setup](setup.md), [backups](backups.md).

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
| Browser tunnel | 30 requests, 10 from one address | 60 |

The browser also sends each error once per session and at most 5 per page load, and skips requests with no answer, chunks that did not load, aborts, errors thrown on the server, 401, 404 and 5xx answers from the API. Two errors are the same kind when the type, the message after cleaning and the line that threw match.

The limits are counted in memory, so they start again after every restart and deploy: a process that keeps crashing can send more. Sentry's own rate limit per key needs a Business plan, so the plan's monthly quota is the last limit.

### The browser's tunnel

The browser posts to `/error_tunnel` on the app's own origin, so the Content Security Policy stays `connect-src 'self'`. The web server counts the request against the limits, then takes the error event out, scrubs it again and sends it to its own project only. The Sentry SDK is loaded on the first error, not with the page. Stack traces from the browser name the built (minified) files: source maps are not uploaded.

### Test error

After a deploy, check that both projects get an event, with the release and without the address:

```bash
railway ssh --service api node dist/monitoring/test-error.js
```

In the browser, on the production site, open the console and run `reportError(new Error('Test error from the browser for someone@example.com'))`.

Sentry emails the project's members about a new high priority issue.
