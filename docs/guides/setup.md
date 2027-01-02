# Setup, CI and deployment

> Issue: [#32](https://github.com/Hagrid862/Thrustq/issues/32). The decisions behind it are in [ADR 0003](../architecture/decisions/0003-backend-and-database.md).

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js. A UI client only (ADR 0001). |
| `apps/api` | NestJS. All business logic and permission checks. |
| `apps/mobile` | The Expo app for iOS and Android. A UI client only, like the web app ([The mobile app](mobile.md)). |
| `packages/shared` | zod schemas used by both. |
| `packages/mcp` | The MCP server for agents, a layer over the issue API, over stdio or hosted by the API at `/api/mcp` ([MCP](mcp.md)). |
| `.railway/railway.ts` | The Railway project as code. |
| `apps/e2e` | The Playwright end-to-end tests ([End-to-end tests](#end-to-end-tests)). |
| `scripts/` | The importers and their shared core, the database backup, the smoke test and the pull request check. |
| `perf/` | The performance measurements ([Performance](performance.md)), outside the workspace. |

pnpm workspaces, with no extra build orchestrator.

## Run it locally

You need Node.js 26 (`.node-version`), pnpm and Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
set -a; source .env; set +a
pnpm --filter @thrustq/api migrate
pnpm dev
```

The web app is on <http://localhost:3000>. It forwards `/api/*` to the API on port 3001, so <http://localhost:3000/api/health> checks the whole chain.

The API starts without a database and reports `"database": "not-configured"`. In production it refuses to start without `DATABASE_URL`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm check` | Everything CI runs on the code: lint, types, tests, build, bundle budget |
| `pnpm smoke` | The post-deploy smoke test of a running deployment: needs `SMOKE_BASE_URL` ([Smoke test](#smoke-test)). Not part of `pnpm check` |
| `pnpm bundle-size` | Compare the built JavaScript with `apps/web/bundle-budget.json` (run after `pnpm build`; see [Performance](performance.md#bundle-budget)) |
| `pnpm run lint` / `pnpm format` | Biome, check / fix |
| `pnpm typecheck` | TypeScript, all packages and the Railway file |
| `pnpm test` | Vitest, all packages. The API tests need `DATABASE_URL` (see [Database](#database)) |
| `pnpm --filter @thrustq/api migrate` | Apply the pending migrations to `DATABASE_URL` |
| `pnpm --filter @thrustq/api db:generate` | Write a migration from changes to the Drizzle schema |
| `pnpm --filter @thrustq/api seed` | Fill an empty local database with a workspace of 1,000 issues (see [Seed data](#seed-data)) |
| `docker compose -f compose.smoke.yaml up -d --build --wait` | Build and start the production images |
| `pnpm --filter @thrustq/e2e e2e` | The end-to-end tests: starts the production images, runs Playwright, stops them (needs Docker, see [End-to-end tests](#end-to-end-tests)) |

## Conventions

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/). CI checks every commit of a pull request.
- **Branches:** work on a branch and open a pull request into `dev`. `main` is what production runs.
- **Lint and format:** Biome, one tool and one config. The NestJS starter's oxlint and Prettier, or ESLint and Prettier, would be two.
- **Tests:** Vitest, next to the code (`*.test.ts`, API `*.spec.ts`). React components use Testing Library. There is no Storybook: the coded components are shown on `/dev/components` ([the catalog](../design/lurt.md#the-component-catalog)).
- **API contract:** `apps/api/openapi.json` is generated from the code and committed. The API tests fail when it is stale. Update it with `pnpm --filter @thrustq/api test -u`.
- **Web API client:** the web app calls the API only through `api` in `apps/web/lib/api/client.ts`: same-origin `/api/*`, typed from the contract, throwing `ApiRequestError`, and sending the person to `/sign-in` on a 401. Its types are generated into `apps/web/lib/api/generated/` and committed. After the contract changes run `pnpm --filter @thrustq/web api-types`; the web build and tests fail when they are stale.
- **Design tokens:** `apps/web/tokens/*.json` is the copy of the Figma variables (values from [tokens](../design/tokens.md)). Style Dictionary turns it into `apps/web/styles/generated/`, which is committed: CSS variables and a [Tailwind 4](https://tailwindcss.com/) theme. After editing the JSON run `pnpm --filter @thrustq/web tokens`; the web build and tests fail when the files are stale. The naming rules are in the [design overview](../design/README.md). In development, <http://localhost:3000/dev/design> lists the tokens and <http://localhost:3000/dev/components> the coded components.

## Sign-in

`POST /api/auth/sign-in` sends the sign-in email (F1, D16). The API needs three settings for it:

- `PUBLIC_APP_URL`: the origin people open, e.g. `https://thrustq.example.com` (the `web` domain). The link in the email points at `/sign-in/confirm` there. Required in production, where it must be `https` (the link carries the sign-in token); locally it defaults to `http://localhost:3000`.
- `SIGN_IN_CODE_SECRET`: the key of the HMAC the database keeps of each sign-in code, at least 32 characters. Required in production, which refuses the example value from `.env.example`. Make one with `openssl rand -base64 48` and set it once: changing it voids the sign-in emails already sent, and the unsubscribe links of the notification emails already sent (their key is derived from it, [below](#the-notification-email-digest)), and makes every webhook secret and the secrets of the [GitHub](github.md) and [Sentry](sentry.md) integrations unreadable ([below](#webhooks)). Outside production, leaving it unset uses a random key per process.
- `SIGN_IN_ALLOWLIST` (optional): comma-separated addresses that may sign in without an account or an invitation, and so create a workspace (D17). The first user ever may always sign in, and may create a workspace while none exists. After the only workspace is deleted, that is still the oldest account, whether or not it was in the workspace at the end: whoever should make the next one belongs in this list. Whoever may create a workspace may create more than one (#716): an allowlisted address, or the first account while it owns one.

Everyone else gets the invite-only answer and no email.

`POST /api/auth/sign-in/link` with `{ "token" }` says whose a link is (`email`, and `signedInAs` for another account this browser is signed in to), without using it up. The page the link opens shows both before the person signs in.

`POST /api/auth/sign-in/confirm` uses the email: `{ "token" }` from the link (the web page at `/sign-in/confirm` reads it from the fragment and sends it when the person presses "Sign in"; opening the link alone signs nobody in), or `{ "email", "code" }`. By link in a browser signed in to another account it answers `other_account` and changes nothing unless the body also has `"switchAccount": true`. It answers 200 with `signed_in` (and the session cookie), `wrong_code`, `expired` or `invite_only`:

- The link and the code are one request: using either one uses both, by one conditional update, so parallel attempts give one session. The fifth wrong code uses the request up. After 20 wrong codes of one address in a day (from midnight UTC, over all its emails) no code of that address is taken until the next day; the link still works.
- The user row is created at the first successful sign-in. New users are created one at a time, and an address that is not a user, not allowlisted and not invited (by email, or by the link invitation its request came with) signs in only while there is no user at all. So of several people who asked for an email before anyone signed in, exactly one becomes the first user; the others get `invite_only`. That is why your own address belongs in `SIGN_IN_ALLOWLIST` in production.
- `expired` also answers an address that has no sign-in at all, so the answer doesn't tell whether one was asked for.

### Sessions

A session is a random token in a cookie; the database keeps only its SHA-256 (`session` table). It lasts 30 days and each use pushes the end out to 30 days again (written at most once an hour), but never past 90 days after the session was created (`session.created_at`, P19): then it answers 401 like an expired one, the web app sends the person to sign in, and the cleanup deletes it. Signing in again in the same browser revokes the session it had. The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, without `Domain`. When `PUBLIC_APP_URL` is `https` (always in production) it is also `Secure` and named `__Host-thrustq_session`, so only this exact origin can set it; on a local `http://localhost` app it is `thrustq_session` without `Secure`. Nothing to configure.

Every API route needs a session unless it is public (the health check, sign-in, its confirmation, sign-out, the invitation lookup and the one-click unsubscribe); without a valid one it answers 401, whatever the reason. An [API token](api-tokens.md) reaches only `GET /api/auth/me`, `GET` and `DELETE /api/tokens/self` and the [issue API](api.md), notifications included; every other route answers a token 403. `GET /api/auth/me` answers the person and their workspace with their role (`workspace: null` before they have one), and `POST /api/auth/sign-out` revokes the session and clears the cookie, also when there was no valid session. Both answers are `Cache-Control: no-store`.

Requests that may change data (anything but GET, HEAD and OPTIONS) must come from `PUBLIC_APP_URL`: an `Origin` header that differs from it in scheme, host or port, or is `null`, is refused with 403. So open the app at exactly that origin locally too (`http://localhost:3000`, not `http://127.0.0.1:3000`). A request without `Origin` (not a browser) passes unless its `Referer` or `Sec-Fetch-Site` names another origin.

### Rate limits

Sign-in requests are limited per address and per client IP, confirmations per client IP, and signed-in requests per person (`person_request:<user id>` for the browser, `person_token_request:<user id>` for API tokens, one-minute windows), with counters in PostgreSQL (`rate_limit_counter`, fixed windows). Over a limit, the API answers 429 `rate_limited` with a `Retry-After` header. For sign-in it also sends nothing and leaves the last email working. The limits apply to every address alike, so the answer never tells an account from an invite-only address. When the mail provider does not accept an email (503), the address's interval is given back so the person can retry right away, but the request still counts against the per-window limits of the address and the IP.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SIGN_IN_EMAIL_INTERVAL_SECONDS` | `60` | At most one request per address in each window of this many seconds. `0` turns it off. |
| `SIGN_IN_EMAIL_LIMIT` | `5` | Requests per address per window. |
| `SIGN_IN_EMAIL_WINDOW_MINUTES` | `60` | That window. |
| `SIGN_IN_IP_LIMIT` | `30` | Requests per client IP per window: an IPv4 address, or an IPv6 /64. |
| `SIGN_IN_IP_WINDOW_MINUTES` | `60` | That window. |
| `SIGN_IN_CONFIRM_IP_LIMIT` | `60` | Confirmations (link or code) per client IP per `SIGN_IN_IP_WINDOW_MINUTES`. Code guessing is capped separately: 5 wrong codes use the email up, and 20 wrong codes of one address stop its codes until the next day (UTC). |
| `PERSON_REQUEST_LIMIT` | `600` | Requests per minute of one signed-in person, over every route that needs a session (`sync/push` and `sync/pull` too). The browser and API tokens are counted apart, each up to this number, so a token that polls hard never stops the web app, where it can be revoked. Over it the API answers 429 `rate_limited` with `Retry-After`; other people are not affected. All API tokens of one person share one counter: more tokens do not raise the limit. A valid token refused for its scope counts as well. Public routes and requests with no valid session are not counted here. No variable is needed in production: the default applies. |
| — | `20` | Pictures one person may upload in ten minutes, avatar and workspace logos together (`picture_upload:user`). Not configurable. |
| — | `60` | Files one person may attach in ten minutes (`attachment_upload:user`). Not configurable. |
| — | `120` | Pages of a workspace's list of files one owner may ask for in ten minutes (`attachment_list:user`). Not configurable. |
| `TRUSTED_CLIENT_IP_HEADER` | unset | The one header the proxy in front of us writes the client's address in, replacing what the client sent. Set, `X-Forwarded-For` is not read. |
| `TRUSTED_PROXY_HOPS` | `0` | For a proxy that only appends to `X-Forwarded-For`: how many entries at its end were written by proxies we trust. Production sets this or `TRUSTED_CLIENT_IP_HEADER`. |

Windows are fixed, not sliding: they start at multiples of their length, so up to twice a limit can pass around a boundary. Counters older than a day are deleted by the API. An address is counted trimmed and lowercased; `+tags` and dots are not folded.

The client IP: the API's peer is `web`, which passes the request headers on unchanged, and Railway's edge writes the client's address in `X-Real-IP`, replacing whatever the client sent. So production on Railway uses `TRUSTED_CLIENT_IP_HEADER=x-real-ip` on `api` and `web` (set in `.railway/railway.ts`). `X-Forwarded-For` is not used there: on Railway it ends with a node of Railway's own network, so counting from its end would count everyone near that node as one. Behind a proxy that appends to `X-Forwarded-For` and writes no header of its own, leave `TRUSTED_CLIENT_IP_HEADER` unset and set `TRUSTED_PROXY_HOPS` to the number of proxies. Name only a header your proxy always overwrites: otherwise a client chooses its own address. Locally, set neither: every request counts as the connection's address.

Only the sign-in, sign-in link, confirmation, invitation, unsubscribe, integration webhook and failed-token routes use the address, always through `clientIp` (`apps/api/src/common/client-ip.ts`); the web app's error tunnel reads the same header. Tests: `client-ip.spec.ts`, `sign-in-limits.spec.ts` (a real request counts the named header and ignores `X-Forwarded-For`; with nothing configured no header is read) and `apps/web/lib/api-proxy-forwarding.test.ts`, which pins the hop between `web` and `api`: Next's rewrite proxy (next 16.5.0, httpxy without `xfwd`) passes both headers on unchanged. What no test can show is what Railway's edge writes; [needs-nikodem](../needs-nikodem.md#172-check-the-client-ip-behind-railway-once-deployed) has the live check.

### First syncs at once

A first sync (a pull with no cursor) reads the whole workspace and holds a database connection, so the API builds only a few at a time, and a pull with a cursor that reads about as much waits with them ([decisions 58 and 60](../architecture/sync-protocol.md#decisions-made-here); figures in the [performance guide](performance.md#first-syncs-at-once)). The counts are per API instance. No variable is needed in production.

A finished answer waits for its reader compressed, and past 128 kB in a temporary file (`os.tmpdir()`, so `TMPDIR`), up to 1 GB for all of them. The files have no name once open and go with the process. Give the API a writable temporary directory with that much room. When a file can't be written (a full or read-only disk), the answer waits in memory instead and the error is reported once for it; no other answer is built while 256 MB wait that way.

A `first_sync_cut` warning in the log is an answer cut off because its reader was too slow while others waited for room ([decision 58](../architecture/sync-protocol.md#decisions-made-here)). The client asks again.

| Variable | Default | What it does |
| --- | --- | --- |
| `FIRST_SYNC_CONCURRENCY` | `2` | First syncs built at once, 1 to 20. A higher number answers a crowd sooner and takes more memory: about 0.2 GB for each while it is built. |
| `FIRST_SYNC_WAIT_SECONDS` | `15` | How long one waits for its turn before `503` with `Retry-After`, 0 to 25. |

## Installable web app

[#699](https://github.com/Hagrid862/Thrustq/issues/699). The web app has a manifest (`apps/web/app/manifest.ts`, served as `/manifest.webmanifest`), so a browser offers to install it; it then opens in a window of its own. The icons are our own drawing, the lines of `brand/mark` on the accent square: `app/icon.svg` (the tab), `app/apple-icon.png` (iOS home screen) and `public/icon-*.png` (the manifest, one of them maskable). The production image copies `public/` (`apps/web/Dockerfile`); a file there is served from the root, so give it a name with a dot, which no workspace can have. Offline, the installed app's `/` opens the start page the [offline shell](offline-shell.md) kept.

## Security headers

Issue [#222](https://github.com/Hagrid862/Thrustq/issues/222). The web app and the API each set their own headers. The API's reach the browser unchanged, because the web app forwards `/api/*` as it is.

**Web pages** (`apps/web/proxy.ts`, `lib/security-headers.ts`, `next.config.ts`):

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | Built per request with a fresh nonce, see below |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` (the policy's `frame-ancestors 'none'` for browsers that read only this one) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Permissions-Policy` | camera, microphone, geolocation, payment and USB off |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`, in production only. No `preload`: it can't be taken back, so it is the owner's call |

The framework's `X-Powered-By` is off.

**Content Security Policy.** `script-src 'self' 'nonce-…' 'strict-dynamic'`: a script runs only with the nonce of its own response, so a script or an `onclick=` an attacker gets into the page does nothing. Next.js reads the nonce from the request's policy and puts it on its own scripts and styles, which only works when the page is rendered for each request: the root layout is `dynamic = 'force-dynamic'` and `proxy.ts` runs on every page (not on `/api`, built files or prefetches). Everything else (`font-src`, `connect-src`, `worker-src`, `default-src`) is this origin; `img-src` also allows `data:` and `blob:` (the preview of a picture that was just picked); `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. The exceptions, all of them:

1. `style-src-attr 'unsafe-inline'`: a `style="…"` that the server renders can't have a nonce. The sidebar's remembered width (a cookie, `sidebar-dock.tsx`) is one. A style attribute can't run script, and `<style>` elements still need the nonce.
2. Development only: `'unsafe-eval'` in `script-src` (React's debugging information) and `'unsafe-inline'` in `style-src` (the dev server's hot-reload `<style>` elements have no nonce).

Markdown never renders raw HTML, and renders only the images attached to this instance (`/api/attachments/…`, see [Attachments](#attachments)), so no image host needs to be allowed. If a later feature has to load something from another origin (uploads, an avatar CDN), add that origin to the one directive that needs it in `lib/security-headers.ts`, and list it here.

**API** (`apps/api/src/common/security-headers.ts`): every response, errors and 404s too, has `Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`, the same `Permissions-Policy`, and `Strict-Transport-Security` when `PUBLIC_APP_URL` is https. `X-Powered-By` is off.

**Cookies.** The session cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, without `Domain`, and over https `Secure` and `__Host-` prefixed ([Sessions](#sessions)); sign-out clears it with the same attributes. The only other cookies are the sidebar's width and collapsed state: plain UI preferences, `SameSite=Lax`, and `Secure` on an https page.

**Tests.** `apps/api/src/common/security-headers.spec.ts` (headers on a success, a 401, a 404, a refused Origin and a 400; HSTS only over https; the cookie's flags), `apps/web/lib/security-headers.test.ts` (the policy, the nonce, the proxy, the matcher, `next.config`), and the smoke job in CI, which fetches a page and an API route from the production images. To check the policy in a browser, run the app, open the main screens with the console open and look for "violates the following Content Security Policy"; there should be none.

## Attachments

Files attached to issues and comments ([data model](../architecture/data-model.md#attachment-attachment_blob-attachment_trash)) are at most 10 MB each. By default their bytes are in the database, so the database's backups hold them. With an S3-compatible bucket (AWS S3, Cloudflare R2, MinIO) new files go to the bucket instead; files stored before stay in the database. The bucket stays **private**: files are only read through the API, which checks who asks. The database's [backup](backups.md) does not hold the bucket's files.

The API takes EXIF and other metadata, the place a photo was taken included, out of JPEG, PNG, WebP and GIF files before storing them; other types, such as HEIC and video, are stored as sent. Files no text ever linked to are removed after 30 days by the cleanup job. Owners see the workspace's files, and delete them, in **Settings → Files**.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ATTACHMENT_WORKSPACE_LIMIT_MB` | `1024` | The most one workspace keeps, in MB. |
| `S3_ENDPOINT` | — | The bucket's endpoint, such as `https://<account>.r2.cloudflarestorage.com` or `https://s3.eu-central-1.amazonaws.com`. Addressed path-style. |
| `S3_BUCKET` | — | The bucket. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | — | A key that may put, get and delete objects of that bucket, and nothing more. |
| `S3_REGION` | `auto` | The region to sign for. `auto` suits R2; AWS needs the bucket's region. |

The endpoint, the bucket and both keys are set together, or the API refuses to start. Removing them later leaves the files in the bucket unreadable until they are set again.

## Database

PostgreSQL 18 with [Drizzle](https://orm.drizzle.team/) (ADR 0003). The schema is `apps/api/src/database/schema.ts`. Migrations are plain SQL files in `apps/api/migrations`, generated by `drizzle-kit` and committed.

### Change the schema

1. Edit `schema.ts`.
2. Run `pnpm --filter @thrustq/api db:generate --name <what-changed>`, for example `--name add-issue-labels`. It writes `migrations/NNNN_<what-changed>.sql` and updates `migrations/meta`.
3. Read the SQL. Edit it if needed (a data backfill, say), but never edit a migration that is already on `dev`: add a new one. A migration that locks more than one existing table against writes (two `alter table`s, say, or a foreign key to another table) must take those locks up front: add it to `MIGRATION_LOCKS` in `apps/api/src/database/migrate.ts`. `migrate-runner.spec.ts` fails until you do.
4. Run `pnpm --filter @thrustq/api migrate` to apply it to your local database, then `pnpm test`.
5. Commit the schema and the migration together. CI fails when the schema has changes without a migration.

If two branches both add migration `NNNN`, the second to merge deletes its own migration, rebases, and generates it again.

### Expand, then contract

Every migration must work with the API version that is running while it is applied, and with every client version still supported (ADR 0002). So a breaking change takes several releases:

1. **Expand:** add the new table or column, nullable or with a default. Keep the old one.
2. **Migrate:** the code writes both and reads the new one; backfill old rows in a migration.
3. **Contract:** drop the old column or table in a later release, once no running code or supported client uses it.

Never rename or drop a column, or add a `NOT NULL` column without a default, in the same release as the code that stops using it.

### Where migrations run

Each of these also creates or upgrades pg-boss's schema ([Background jobs](#background-jobs)).

- **Locally:** `pnpm --filter @thrustq/api migrate`, by hand.
- **CI:** applies them to an empty PostgreSQL 18, checks they match the schema, then the tests apply them again to their own databases.
- **Railway:** `node dist/database/migrate.js` is the pre-deploy step of `api`, so a failed migration stops the deploy. The smoke test (`compose.smoke.yaml`) runs the same command.

Each pending migration runs in a transaction of its own, oldest first, and is recorded with it. A migration that fails leaves the ones before it applied, and the next run goes on from there. A migration waits at most 2 s for a lock, then lets go of everything and is run again, for up to a minute. So every migration must work with the running API [on its own](#expand-then-contract), not only together with the others of its release.

After the migrations, `migrate.js` fills in the [search's folded texts](../architecture/data-model.md#issue_search-comment_search) (#615) of the rows that are older than their triggers, 50 rows per transaction, while the running API keeps writing. Only the first run after that migration has anything to do: one to four minutes, and 250 MB of disk, for 50,000 issues with 2 KB descriptions and 65,000 comments. If it stops, the deploy stops, and the next run takes up what is left. It records that it has finished, and [`health`](#smoke-test) answers `pending` until then. The migration needs the `pg_trgm` extension, which a database owner may create. On a database that already holds these texts, migration 0035 gives them their workspace and indexes them in one transaction, and writes of issues and comments wait for it: 15 to 40 seconds for 50,000 issues and 70,000 comments, by the machine and the length of the texts. With many writers, requests can fail meanwhile for want of a database connection, so deploy it when few people write.

### Tests

The API tests never touch the data of the database in `DATABASE_URL`. A run creates a template database, migrates it, and gives each test file its own copy, dropped when the file finishes. So the `DATABASE_URL` user needs the `CREATEDB` right (the Compose and CI users have it).

```ts
describe.runIf(hasTestDatabase)('issues', () => {
  const database = setupTestDatabase();

  it('creates an issue', async () => {
    const team = await createTeam(database.db);
    // ...
  });
});
```

In CI the server of the `test-api` jobs has `fsync`, `synchronous_commit` and `full_page_writes` off: the database goes with the runner, and the database tests take about half as long. The [push budget](performance.md#push-budget) times the server, so it runs in the `check` job instead, alone and on a database that waits for the disk.

Factories in `apps/api/src/test/factories.ts` create valid rows with unique defaults. Tests in one file share its database, so don't count on an empty table. Without `DATABASE_URL`, the database tests are skipped locally and fail in CI.

A run uses at most 4 Vitest workers (`apps/api/vitest.config.ts`), because every test file holds several connection pools and the Compose database accepts 100 connections. One run peaks at about 40 connections, so two runs at once (two worktrees, say) still fit.

### Seed data

`pnpm --filter @thrustq/api seed` ([#219](https://github.com/Hagrid862/Thrustq/issues/219)) fills an **empty** database with one workspace, `seed` ("Seed workspace"), for trying the app with real volume and for the [performance measurements](https://github.com/Hagrid862/Thrustq/issues/220). It builds the API (`nest build`) and runs `dist/seed/main.js`, so it needs `DATABASE_URL` and a migrated database:

```bash
set -a; source .env; set +a
pnpm --filter @thrustq/api migrate
pnpm --filter @thrustq/api seed
```

It takes under a second and prints who to sign in as. The people have the addresses `ada@seed.example.test` (the owner), `ben@`, `chloe@`, `dev@`, `eli@`, `fay@`, `gus@` and `hana@seed.example.test`. Sign in with one of them at <http://localhost:3000/sign-in>; with the default `MAIL_TRANSPORT=local` the code is in the API's log.

What it writes, by default:

| What | How many |
| --- | --- |
| People | 8: one owner, seven members |
| Teams | 3: Web (5 people), Platform (5), Mobile (3) |
| Projects | 11 in all: three are Triage projects; eight are public; `DS` and `INF` are private with half their team; `SEC` is private with the owner only (the three setups of success criterion 3) |
| Labels | 12, in the five label colours |
| Issues | 1,000, weighted over the projects (the largest, `APP` and `API`, get about 200 each), in all six statuses and five priorities, 70 % assigned, about 8 % sub-issues (one level), 15 % of the open ones with a due date |
| Comments | about 1,200: half the issues have none, a few have a thread of 7 to 12 |
| Activity | about 3,900 entries: `issue_created`, `label_added`, `status_changed` and `comment_created` |
| Cycles | 36: 12 a team, each 4 weeks (the longest allowed) from Monday 5 January 2026. **Every team has cycles turned off** ([P3](../roadmap-post-mvp.md#decisions): they stay readable): the hourly cycle job skips a team with cycles off, so it never rolls the seeded issues over, and the seed needs no clock. The cycle pages open by their address (`/seed/team/<id>/cycles`); "Current cycle" is not in the sidebar. 85 % of the issues are in the cycle of their team that holds their creation date |
| Relations | about 80, 8 % of the issues on each project, between two issues of one project: `blocks` (50 %), `related` (35 %) and `duplicate_of` (15 %) |
| Notifications | 600: 500 for the owner and 100 for Ben (`commented`, `assigned` and `status_changed`, about 30 % unread), each about an issue the person sees and none left for the email digest. Half of them come with a subscription of that person to the issue |

Every person, assignee and commenter can see the project the issue is in (the [permission rule](../architecture/data-model.md#the-permission-rule)). Aliases, the project counters (`next_issue_number`), assignment markers and the change log are written as an `issue.create` would leave them, so a pull from nothing returns the whole workspace a person may see, and a pull from a cursor returns the same rows as changes. Each row is written through the change writer in one transaction: a failed seed leaves nothing behind.

Options (pass them after the command; pnpm needs no `--`):

| Option | Default | Meaning |
| --- | --- | --- |
| `--issues <n>` | `1000` | How many issues, 0 to 100,000 |
| `--seed <n>` | `1` | The seed of the random source. **The same options give the same workspace**, ids and dates included: nothing reads the clock or the machine. Another number gives other titles, assignees and threads |
| `--reset` | off | Empties the database first (every workspace, person and row; pg-boss's schema stays). Only for `localhost`, `127.0.0.1` and `db`: any other host is refused |

```bash
pnpm --filter @thrustq/api seed --issues 5000 --seed 7 --reset
```

Guards: the command refuses to run when `NODE_ENV=production` or a Railway variable (`RAILWAY_ENVIRONMENT`, `RAILWAY_PROJECT_ID`, …) is set, and when the database already has a person or a workspace (an error that names `--reset`). The production image contains the file, but a deployed service refuses it for those two reasons. `nest build` empties `dist`, so don't run it while `pnpm dev` is running.

The data is made in `apps/api/src/seed/seed-data.ts` from the seeded random source in `src/common/random.ts`; [Performance](performance.md#measured-success-criteria-6-and-7) says how it is used to measure the success criteria. `seed.spec.ts` checks that it is deterministic, that nobody is given a project they can't see, and that a pull as the owner returns every row. The cycles, relations, notifications and subscriptions ([#459](https://github.com/Hagrid862/Thrustq/issues/459)) are made after the issues, from a random source of their own (the seed mixed with a constant), so the 1,000 issues, their comments and their ids are exactly the ones the [performance guide](performance.md) was first measured on; only the `cycle_id` of the issues is new.

### Property-based sync tests

`apps/api/src/sync/sync-properties.spec.ts` ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md#testing), #208) runs seeded random sessions against the real `push` and `pull` endpoints: several people push every kind of mutation (also hostile ones that name another workspace), change access and membership, pull from their own local copy and from scratch, send bad cursors and replay pushes. After every step it checks, over the whole database, the five invariants of the ADR (nothing outside the puller's visible projects, the local copy equals "server state ∩ visible", a replayed push is a no-op, issue numbers are unique and never reused, every change has Activity by its author) and the rules that span tables. The oracle (`apps/api/src/test/sync-world.ts`) is written from the permission rule in the [data model](../architecture/data-model.md#the-permission-rule), not from the SQL views the server uses, and `sync-world.spec.ts` checks that each checker can fail.

CI runs seeds 1 to 16 with 75 steps each, so the runs are the same every time. A failure prints the seed, the command that replays it and the last steps:

```bash
SYNC_PROPERTY_SEED=7 SYNC_PROPERTY_STEPS=100 pnpm --filter @thrustq/api test src/sync/sync-properties.spec.ts
SYNC_PROPERTY_SEED=100,101,102 pnpm --filter @thrustq/api test src/sync/sync-properties.spec.ts   # several seeds
SYNC_PROPERTY_RUNS=100 SYNC_PROPERTY_STEPS=150 pnpm --filter @thrustq/api test src/sync/sync-properties.spec.ts   # search longer
SYNC_PROPERTY_TRACE=1 …   # print every step of every run
```

A seed gives the same plans in the same order. The one thing it cannot fix is the timing of a "burst", several people pushing at the same moment: which of two conflicting pushes wins can change the plans after it. Add `SYNC_PROPERTY_SEQUENTIAL=1` to send a burst's pushes one after the other (an exact replay); a failure that only comes back without it is a race. To cover a new mutation, add a maker to `apps/api/src/test/sync-plan.ts`; the last test of the file fails when a mutation with a handler is never applied by the default seeds.

### Fault injection on the web sync engine

`apps/web/lib/sync/faults.test.ts` ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md#testing), #209) puts the real sync engine (with its local database, store and queue) behind a network that drops requests, loses responses, delivers a request twice, answers late and closes the tab in the middle of a push, in front of a small in-memory server (`model-server.ts`) that keeps the protocol's promises: change log, stored results per `(client_id, mutation_id)`, numbers from a counter, collapse, purge and bootstrap. After each fault the engine syncs over a good connection and the test compares both sides: the confirmed copy in IndexedDB, the one in the store and the view equal what the server holds and the person may see, the queue is empty, the cursor is the server's, and no mutation ran twice on the server.

The named scenarios cover one fault each. The `chaos` test mixes all of them with the person's edits, other people's edits, access changes, a second tab without a lock and reloads, from a seed. CI runs seeds 1 to 40 with 80 steps; a failure prints the seed and the command that replays it:

```bash
SYNC_FAULT_SEED=7 SYNC_FAULT_STEPS=80 pnpm --filter @thrustq/web test lib/sync/faults.test.ts
SYNC_FAULT_RUNS=300 SYNC_FAULT_STEPS=150 pnpm --filter @thrustq/web test lib/sync/faults.test.ts   # search longer
```

## Background jobs

[pg-boss](https://github.com/timgit/pg-boss) 12 (ADR 0003): a queue and cron schedules in the same PostgreSQL, no Redis. The worker runs **inside the API process** (`apps/api/src/jobs/`); there is no separate service.

### pg-boss's schema

pg-boss keeps its tables in its own schema, `pgboss`, and creates and upgrades it itself:

- `pnpm --filter @thrustq/api migrate` (and so Railway's pre-deploy step and the smoke test) applies our migrations, then starts pg-boss once without workers, which creates `pgboss` on an empty database or upgrades it to the installed pg-boss version.
- The API does the same when it starts, so a database that skipped `migrate` still works. pg-boss takes an advisory lock for this, so several instances at once are safe.
- Drizzle never sees `pgboss`: `drizzle.config.ts` reads only `schema.ts`, so `db:generate` and CI's "migrations match the schema" check are unaffected. Never put pg-boss tables in `schema.ts` or a migration.
- Upgrading pg-boss is a dependency bump (it is pinned exactly); its schema migration then runs in the next pre-deploy step.

### Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `JOBS_RUNNER` | `on` (`off` under `NODE_ENV=test`) | `on` runs the workers and schedules in this API process. With `off` nothing runs and enqueueing throws. |
| `JOBS_STOP_TIMEOUT_SECONDS` | `25` | On SIGTERM the API stops fetching jobs and lets running ones finish for this long; the rest are failed, so another instance retries them. Keep it below the host's grace period (`RAILWAY_DEPLOYMENT_DRAINING_SECONDS`, set to 30 in `.railway/railway.ts`). |
| `CLEANUP_CRON` | `0 * * * *` | When the cleanup runs: five cron fields. |
| `CLEANUP_TIME_ZONE` | `UTC` | The IANA time zone `CLEANUP_CRON` is read in. |

### Adding a job

```ts
// Declared once: queue name, payload, retries, timeout.
export const sendInvitationEmail = defineJob({
  name: 'invitation.send-email',
  payload: z.strictObject({ invitationId: z.uuid() }),
  retry: { limit: 5, delaySeconds: 30, backoff: true },
  timeoutSeconds: 60,
  concurrency: 'standard',
});

// In the owning module's provider: register the handler in onModuleInit.
this.jobs.register(sendInvitationEmail, async ({ invitationId }) => { /* … */ });

// Enqueue in the transaction of the write that needs it: the job exists only if it commits.
await this.database.transaction(async (tx) => {
  const invitation = await createInvitation(tx, input);
  await this.jobs.enqueue(tx, sendInvitationEmail, { invitationId: invitation.id });
});
```

- The payload is validated when enqueued and again when run. It is stored as plain JSON, so it carries ids, never tokens or other secrets.
- **Jobs run at least once, so handlers must be idempotent.** A job can run again after its work was done: the process died before the job was marked complete, it ran past its timeout, or a stop failed it. Check the state the job is about to change (the invitation already has its email, say) before acting.
- A handler that throws is retried by the job's `retry` policy; after the last retry the job is kept as failed (pg-boss deletes finished jobs after 7 days). A payload that doesn't validate fails at once, without retries.
- With several API instances, each job runs on one of them, and each scheduled occurrence is sent once (pg-boss claims it in the database). `concurrency: 'singleton'` also keeps two runs of one job from overlapping.
- A job may be scheduled when its payload is empty: `jobs.register(job, handler, { cron, timeZone })`.

### The cleanup

`maintenance.cleanup` removes what the [data model](../architecture/data-model.md#deletion) says the cleanup job removes, nothing else: sign-in requests past their expiry (used or not), sessions past their expiry or older than 90 days (a revoked session stays until then), API tokens that expired or were revoked more than 30 days ago, invitations past their expiry that were never accepted, client mutation results older than 30 days, entries of the webhooks' delivery log older than 30 days (#527), notifications older than 90 days (P10; a snoozed one counts from the end of its snooze), and records of due date notices older than 90 days. It also removes a workspace whose deletion date has passed, whole, in one transaction (#700, [deletion](../architecture/data-model.md#deletion)). A notification is a synced row, so it goes in batches that each write a `delete` change in the same transaction and a client holding it drops it. Rate limit counters are deleted by the rate limiter, and the change log is kept for the whole MVP. It deletes in batches of 1,000 rows, each its own short statement, skips rows another transaction holds, and stops after 100 batches per table, leaving the rest to the next run.

### The cycle job

`cycle.rollover` (P1 and P3, [#425](https://github.com/Hagrid862/Thrustq/issues/425), `apps/api/src/jobs/cycle-rollover.ts`) runs every hour at minute 7, UTC (`CYCLE_ROLLOVER_CRON`; not a variable), one run at a time. For every team with cycles on it:

- **creates the missing cycles**, so the team has the current cycle and the next two (it lays out the same way as turning cycles on does, and writes nothing when everything is in place);
- **moves the issues of every cycle that ended** and are not Done or Canceled to the next cycle (the running one, or on a day that belongs to no cycle the next to start), through the change writer, each with a `cycle_rollover` Activity entry whose actor is `team.cycle_settings_by` (the web app shows it as "Moved to Cycle 5 (rollover)"). Issues in archived projects stay where they are, and so does everything of a team with cycles off. It writes no notification.

The day is the UTC date of the API's clock, so a run is at most an hour after a cycle ends. It is idempotent and catches up: a run after downtime creates every missing cycle and moves the issues of every cycle that ended meanwhile, to that cycle in one step, one entry per issue. On a day between two cycles (after a start day was changed) it only adds the cycles that are missing at the end and leaves the planned ones as they are. With several API instances, pg-boss claims each occurrence once, and the team row's lock keeps two runs that overlap from moving an issue twice. Each team has its own transactions (500 issues at most in one), so a team that fails doesn't hold back the others: the failure is logged and the run ends as failed, and pg-boss retries it (twice, then the next hour's run). A team that has cycles on but no `cycle_settings_by` (it is set whenever cycles are turned on) gets its cycles but no rollover, and a warning in the log.

### The recurring issues job

`template.recur` ([#703](https://github.com/Hagrid862/Thrustq/issues/703), `apps/api/src/jobs/recurring-issues.ts`) runs every 15 minutes, UTC (`RECURRING_ISSUES_CRON`; not a variable), one run at a time. For every issue template with a schedule whose next date is today or earlier it makes the issue and its sub-issues and moves the date on, both in one transaction, so a run that repeats or overlaps makes nothing twice. After downtime it makes one issue per schedule, not one per date missed. It passes a date over, with a warning in the log, while the project is archived or the person who saved the schedule can't see it, and leaves a workspace scheduled for deletion alone ([data model](../architecture/data-model.md#issue_template)).

### The lifecycle job

`issue.lifecycle` ([#697](https://github.com/Hagrid862/Thrustq/issues/697), `apps/api/src/jobs/issue-lifecycle.ts`, [issue lifecycle](../product/issue-lifecycle.md)) runs every hour at minute 23, UTC (`ISSUE_LIFECYCLE_CRON`; not a variable), one run at a time. It:

- **closes and archives** for the teams that turned it on: it cancels open issues, and archives done or canceled ones without an open sub-issue, that nobody has touched for the team's number of months. Each gets an Activity entry with `reason: "auto"`, as the owner who last changed the settings, and no notification. Archived projects are left alone;
- **purges the trash**: issues deleted 30 days ago or more are removed with their comments, Activity, relations, notifications and favorites. Only a favorite gets a change: it was still in its person's local copy, which dropped everything else when the issue was deleted. Issues of archived projects stay, and one that fails to go is logged and does not stop the others.

It takes 200 issues in a transaction, skips the ones another transaction holds (they wait for the next run) and catches up after downtime. A team that fails doesn't hold back the others or the purge: the run ends as failed and pg-boss retries it.

### The notification email digest

`notification.email-digest` (P11, [#445](https://github.com/Hagrid862/Thrustq/issues/445)) runs every 5 minutes (`*/5 * * * *`, `DIGEST_CRON` in `src/notification-digest/digest.job.ts`; not a variable). It emails each person at most one digest per 15 minutes, listing the notifications that are **unread, not yet emailed, at least 15 minutes old** and whose **type has the email switch on** (the person's row for that workspace and type, else the default of P11: on for `assigned` and `mentioned`). Per row it says the issue ID and title, what happened ("Ada commented") and a link; never comment text.

- **One email per person, grouped by workspace.** Switches are per workspace and the digest is per person, so rows of every workspace the person is in go in one email, one group each with its own Inbox link and unsubscribe links.
- **A row is looked at again at send time:** the person must still see its issue (P8, the visibility view), its type must still have email on, it must still be unread. A row that fails stays as it is and is not marked.
- **At most once.** Per person, one transaction takes a lock, checks the 15-minute pause (no row of the person was emailed less than 15 minutes ago), locks up to 50 rows and sets `emailed_at`; the email goes out after the commit. A retry of the job or a second API instance never selects those rows again. If the send fails, the rows are put back and the next run (5 minutes later) tries again, with no limit on attempts (a row stops being tried when it is read, when it is 24 hours old, or when the cleanup deletes it). If the process dies between the commit and the send, that email is lost. A notification that stays unread for days is emailed once and never again.
- **Only recent rows.** A notification older than 24 hours is never emailed, so the first run after a deploy, or a person turning an email switch on, does not email a backlog. More than 50 ready rows go in the next digest.
- **In development** the email, with its `List-Unsubscribe` headers, is written to the API's log (local transport); the unsubscribe links point at `PUBLIC_APP_URL`. Without `SIGN_IN_CODE_SECRET` the key of the links is random per process, so a link in an email from before a restart stops working.
- **Unsubscribe.** Every link carries a signed token (`v1.<user>.<workspace or all>.<type or all>.<MAC>`). The MAC is HMAC-SHA-256, keyed with a key derived (HKDF-SHA-256) from `SIGN_IN_CODE_SECRET` with its own purpose label, so no new variable is needed and the key differs from the sign-in code key and from the webhook key (#440). The body's links open `/unsubscribe#token=…` (the token in the fragment), whose button POSTs it; the `List-Unsubscribe` header's URL is `POST /api/notifications/unsubscribe?token=…`, which a mail provider calls with `List-Unsubscribe=One-Click` (RFC 8058). The route is public (no session, no API token is read), POST only (a GET changes nothing, since mail scanners open links), limited to 300 requests per IP and 10 minutes, and answers 404 to any token the API did not sign. It turns the **email** switch off for the person and scope in the token and records a `notification_preference` change; it never touches the in-app switch.

### Reminders and due date notices

Three jobs of `apps/api/src/jobs/inbox-notices.ts` (#704, #708), with fixed schedules in UTC:

- `notification.reminders`, every minute, turns each due `issue_reminder` into a `reminder` notification and deletes the reminder.
- `notification.due-dates`, every hour at minute 37, tells an issue's subscribers that it is due today or tomorrow ("due soon") or was due in the last 3 days ("overdue"), once per issue, person, date and kind. Only open issues (not Done or Canceled), not archived or in the trash, in projects that are not archived. Days are UTC dates.
- `notification.triage`, every minute, tells whoever snoozed an issue in [triage](../product/triage.md) that the snooze ended (a `reminder`), and tells an issue's subscribers that its running SLA is at risk or breached (a `due_soon`), once per state and deadline. At most 500 of each per run.

All respect the person's switches for the type and whether they can still see the issue.

### In tests

`NODE_ENV=test` defaults to `JOBS_RUNNER=off`, so the many test apps don't each run pg-boss and its connections. A test that enqueues or runs jobs sets `JOBS_RUNNER: 'on'` in its `loadConfig` call (see `src/jobs/jobs.spec.ts`), or drives a `JobRunner` directly on `database.openPool(2)` (`src/jobs/job-runner.spec.ts`). The test template database already has the `pgboss` schema. Closing the app stops the runner and waits until its connections have closed, so the harness can drop the database.

## End-to-end tests

`apps/e2e` (`@thrustq/e2e`, #213) runs [Playwright](https://playwright.dev/) in Chromium against the **production Docker images**, the ones CI's `images` job builds and Railway runs: Next.js `web`, NestJS `api`, PostgreSQL 18. Unit tests and the API tests stay with the code; this package holds the flows a person goes through, signed in as real people in real browsers ([user flows](../product/user-flows.md)).

```bash
pnpm install
pnpm --filter @thrustq/e2e exec playwright install chromium   # once per machine
pnpm --filter @thrustq/e2e e2e                                 # builds and starts the images, runs the tests, stops them
```

It needs Docker and nothing else running on port 3200 (the web app of the test stack; `E2E_PORT` changes it). The first run builds the images (a few minutes); later runs use Docker's layer cache.

| What | How |
| --- | --- |
| Keep the images running between runs | `E2E_KEEP_STACK=1 pnpm --filter @thrustq/e2e e2e`: the next run starts in seconds. Stop them with `docker compose -f compose.smoke.yaml -f compose.e2e.yaml down --volumes`. |
| Use images you started yourself | `E2E_STACK=external`: the global setup and teardown do nothing. CI does this. |
| Two checkouts on one machine | Each needs its own stack: `E2E_PORT=3214 COMPOSE_PROJECT_NAME=thrustq-e2e-214 pnpm --filter @thrustq/e2e e2e`. Without that, a run takes down the images of the other. Give the same two variables to every `docker compose` command you run by hand. |
| One test, or a look at it | `pnpm --filter @thrustq/e2e e2e -g "wrong code"`, add `--headed` or `--ui`. |
| A failed test | `playwright-report/` (open with `pnpm --filter @thrustq/e2e e2e:report`) and `test-results/` hold the trace, screenshot and error context of failed tests only. In CI they are the `playwright-<n>` artifact of the job that failed. |

**The test stack** is `compose.e2e.yaml` laid over `compose.smoke.yaml`: the same images, with these changes, each for a reason:

- The API runs with `NODE_ENV=development` and `MAIL_TRANSPORT=local`. The image's `NODE_ENV=production` refuses the local transport, because it writes sign-in links and codes to the log. The tests need that: `support/mailbox.ts` reads the email a person would get from the API's log, with the link and the code.
- `PUBLIC_APP_URL` is `http://localhost:3200` (`E2E_PORT`), the origin the browser opens, and the web app is published on that port. The API checks the `Origin` of every write against it.
- The sign-in rate limits are raised, because every test signs in from the one address of `web`. The limits themselves are tested in the API.

**Rules for the tests** (so they stay stable):

- **Every test starts as a fresh install.** An automatic fixture (`support/fixtures.ts`) empties every table of the app's schema before each test, so the first address to sign in creates the workspace (D17). So the tests run one after the other (`workers: 1`), and each uses addresses of its own (`newAddress()`), which keeps its emails apart in the log.
- **Wait for conditions, never for time.** No `waitForTimeout` and no sleeps: assert on what the person would see (`expect(...).toBeVisible()`, `toHaveURL`), and for what is not on the page, such as an email, poll with `expect.poll` (`mailbox.waitFor`). Retries are off: a test that needs a second try is flaky and should fail.
- **Two people are two browser contexts** (`newPerson()` in `support/people.ts`): their own cookies, storage and local database. The second person sees a change after a pull, without a reload: the app pulls on focus, after each push and every 30 seconds, so `expectAfterPull()` (`support/pull.ts`) asks for a pull by sending the focus event and looks again until the assertion holds. It never waits out the 30 seconds.
- **Keyboard-only is proved, not assumed:** the keyboard test (`tests/issue-keyboard.spec.ts`) starts `guardAgainstMouse()` (`support/mouse-guard.ts`) in the page after the admin set-up, and ends by asserting that no `mousedown`, `pointerdown`, positioned `click` or similar event happened. A key press that activates a button sends a `click` with no position, which the guard ignores. A second test makes sure the guard sees a real click. The page is not reloaded in between, because the guard lives in it. Shortcuts are pressed with `Control` (`Control+k`, `Control+Enter`), not `ControlOrMeta`: the test browser says it is Windows, so the app listens for `Ctrl`.
- **A key pressed into a page that is not listening yet is lost,** so the helpers in `support/issue-flows.ts` (`pressUntilOpen`, `openCommandMenu`, `selectIssue`, `choose`) look before each press and press again only until the dialog or the selection is there.
- **A path with a promise is counted:** `Steps` (`support/steps.ts`) records each thing a person does and the time since the start, and the test asserts both (the invitation of success criterion 4: at most 10 steps for owner and invited person together, under 2 minutes).
- **Find things as a person (or a screen reader) does:** by role and name, then label, then text. No CSS selectors, no test ids.
- A test that finds a real bug in the app fixes it in the same pull request, with a test of its own.
- **A new screen or state a spec reaches is checked with axe** (#217, below).
- Helpers that need no browser (the log parser) have Vitest tests next to them and run with `pnpm test`.
- **Connection loss has two simulations** (`support/connection.ts`): `goOffline(context)` is a real drop (`navigator.onLine` is false, the `offline` event fires, every request fails), and `blockSync(context)` is a flaky connection (pages load, every `/api/sync/*` request fails, the browser still says it is online). The app has a service worker that keeps the pages of the workspace ([offline shell](offline-shell.md), #457), so after `expectShellKept(page)` (`support/shell.ts`) a page that was opened online reloads or opens in a new tab offline; a page not opened yet cannot. A test that closes the tab and opens it again with the queue still full uses `blockSync`, which keeps the page loadable and the browser online. Closing a tab is `page.close()` and a new page of the same context: the local database and its queue belong to the context.

**Accessibility checks (axe).** `support/axe.ts` runs [axe-core](https://github.com/dequelabs/axe-core) (`@axe-core/playwright`) with the WCAG 2.0 to 2.2 A and AA rules on the screen as it is, once in the light mode and once in the dark mode (`page.emulateMedia({ colorScheme })`, the app follows `prefers-color-scheme`), and fails the test on any **serious or critical** finding. Minor and moderate ones are not failures; the [testing checklist](../design/accessibility.md#testing-checklist) reviews them. `tests/accessibility.spec.ts` walks the sign-in screens, the first run and the workspace (list, board, issue view, relations and sub-issues, pickers, filters with any or all, "is not" and the new fields, saved views, command menu, create dialogs, settings, API tokens, not found) and the unsubscribe page. The specs of the post-MVP screens scan their own: the Inbox (`inbox.spec.ts`), cycles (`cycles.spec.ts`), notification preferences (`notification-preferences.spec.ts`) and the `@` picker (`mention-picker.spec.ts`); [the accessibility checklist](../design/accessibility-checklist.md#the-screens-added-after-the-mvp) lists which screen is in which spec. `tests/bulk-edit.spec.ts` does bulk edit from the keyboard alone (the list and the board) and scans both with issues selected, and a picker over three issues.

- A new spec that reaches a new screen or state calls `await expectNoSeriousAxeViolations(page, 'Name of the screen')` there. The name is what the failure message shows. The failure is soft, so one run lists the findings of every screen; each finding gives the rule, the impact, the colour mode, the element's selector and HTML, and the rule's help page.
- Fix a finding in the app, in the same pull request. No axe rule is disabled now. `label-content-name-mismatch` (Label in Name, WCAG 2.5.3, #391) is on: a control's name starts with its visible text. A decorative shortcut hint is drawn by a pseudo-element with an empty text alternative (`ShortcutHint`), and a group header's name is "In Progress 0 issues". Disabling a rule needs a reason next to it in `support/axe.ts`.
- Axe ignores pseudo-elements, so a hit area made with `::before` (the `touch-target` utility) is not seen: a control that must be 24 px (WCAG 2.5.8) is 24 px itself, with negative margins if the layout needs it.
- Axe checks what the DOM and CSS say, not whether the page reads well, so it does not replace the manual checklist.

The global setup also builds `packages/mcp` (`pnpm --filter '@thrustq/mcp...' build`), because `tests/mcp.spec.ts` starts the built server over stdio ([MCP](mcp.md#for-developers)).

CI runs the suite in four `e2e` jobs side by side, with traces kept for failed tests. A change to the suite is merged only after it passed three times in a row, to catch flakiness.

**How the suite is split.** The tests share one database, so a runner runs them one at a time, and the suite is spread over runners, each with images of its own. `tests/accessibility.spec.ts` holds the walk through the screens, one test several times longer than any other, so it has a job to itself (`e2e (screens)`). The other files are split in three by Playwright's `--shard`, which hands out whole files in order, by their number of tests. A new spec file is picked up by itself. To run one part as CI does:

```bash
pnpm --filter @thrustq/e2e e2e --grep-invert accessibility.spec.ts --shard=2/3
```

**What it costs.** On 2026-12-31 one job ran all 65 tests and took 15.5 minutes (median of 25 runs: 2 minutes to build and start the images, 13 for the tests). Split in four, the parts took 2 to 3 minutes each on a fast laptop (2027-01-02). Record the times of the jobs here once CI has run the split a few times, and look at the split again when one part is far slower than the others.

## CI

`.github/workflows/ci.yml` runs on pull requests and on pushes to `dev` and `main`. Its jobs run side by side, so a pull request waits for the slowest one.

- **check:** commit messages, lint, types, migrations against a real PostgreSQL, the tests of every package but the API and the web app, the [push budget](performance.md#push-budget), build, the [JavaScript bundle budget](performance.md#bundle-budget).
- **test-api** (2 jobs) and **test-web** (2 jobs): the Vitest tests of `apps/api`, against a real PostgreSQL, and of `apps/web`, split in two by Vitest's `--shard`. Apart, so that neither suite takes the other's processors, which made tests run into their time limits.
- **images:** builds both Docker images, starts them with PostgreSQL, calls the API through the web app and checks that the API's job runner started.
- **e2e** (4 jobs): builds the same images with `compose.e2e.yaml` and runs a part of the Playwright tests of `apps/e2e` against them ([End-to-end tests](#end-to-end-tests)).
- **Pull request body** (`.github/workflows/pr-body.yml`, a workflow of its own): fails a pull request whose body names no issue, see [Pull request check](#pull-request-check).

## How work is tracked

GitHub holds the code, the pull requests and CI. The issues move from GitHub Issues to Thrustq itself ([#408](https://github.com/Hagrid862/Thrustq/issues/408), epic [#403](https://github.com/Hagrid862/Thrustq/issues/403)) on a **switch date** that Nikodem sets after the [production import](import-github.md), in the line `Planning moved to Thrustq on:` of [progress-mvp.md](../progress-mvp.md#how-work-is-tracked). The table there is the rule; this page only says how the pieces fit.

- **Until the date:** a GitHub issue is read with `gh issue view`, a pull request says `Closes #N`, the orchestrator closes the issue on GitHub. Nothing about Thrustq is needed.
- **From the date:** an issue is a Thrustq issue with a key (`WEB-42`: the prefix of its project and a number). A worker is started with the key, reads the issue with the [MCP server](mcp.md) (`get_issue`, the read-only server `thrustq`), and puts the key in the pull request title and body. The orchestrator, through a second server with a **Read and write** token (`thrustq-write`), closes the issue after the merge (`set_issue_status` `done`, then `add_comment` with the pull request link) and creates the issues the workers report (`create_issue`). Agents no longer use `gh issue` for planning.
- **The old work:** the [import](import-github.md) copies every GitHub issue, open or closed, with its comments into Thrustq. Each starts with `Imported from GitHub #N · <link>`, so the GitHub issue stays one click away and `search_issues` finds the Thrustq issue of a GitHub number. Open issues come as Todo with the import; they are not moved by hand. The GitHub issues and the [roadmap](../roadmap-mvp.md) stay readable; on the date Nikodem locks new GitHub issues and leaves a note ([steps](../needs-nikodem.md#408-switch-planning-from-github-issues-to-thrustq)). Nothing is deleted.
- **The MCP and tokens:** set up as in [the MCP guide](mcp.md); tokens as in [API tokens](api-tokens.md). A token is a secret: never in the repository, a prompt, a pull request or a log.

### Pull request check

`.github/workflows/pr-body.yml` runs `scripts/check-pr-body/` on every pull request (opened, edited, pushed to, reopened), apart from the release pull request (`dev` into `main`). It passes when the body contains one of:

- a Thrustq key: 2 to 5 capital letters, a dash and digits (`WEB-42`, `PLT-7`);
- a GitHub reference with a keyword: `Closes #123`, `Fixes #123`, `Resolves #123` or `Part of #123` (any case), so nothing breaks before the switch date;
- the words `No issue`, for a change with none (a typo, a dependency bump).

Otherwise the job fails and its log says what to add. Editing the body re-runs only this check, not the build. The check is a reminder, not proof: the key pattern also matches `UTF-8` or `SHA-256`, and the reviewer reads the body. The body reaches the script through an environment variable (`PR_BODY`), never inside the shell command, because it is text from whoever opened the pull request. To try it: `PR_BODY='Closes #1' node scripts/check-pr-body/src/main.ts`. Tests: `pnpm --filter @thrustq/check-pr-body test` (part of `pnpm check`). Nobody has to make the check required; Nikodem may add it to the branch protection of `dev` ([steps](../needs-nikodem.md#408-switch-planning-from-github-issues-to-thrustq)).

## Production variables

Every variable a deployment reads. Set the ones marked **you** in the Railway dashboard (or `railway variables`); `.railway/railway.ts` sets the rest and marks yours with `preserve()`, so `railway config apply` never overwrites them. The API refuses to start in production when a required one is missing or bad, and its log names the variable, never the value. `.env.example` lists the same names, and a test (`scripts/smoke/src/variables.test.ts`) fails when a name in the config, the Railway file or the backup script is missing from it or from this guide.

| Service | Variable | Set by | What it is |
| --- | --- | --- | --- |
| `api` | `NODE_ENV` | the image | `production`. Turns on the production checks below. |
| `api` | `PORT` | `railway.ts` | `3001`. |
| `api` | `DATABASE_URL` | `railway.ts` | A reference to the `postgres` service. Required. |
| `api` | `RESEND_API_KEY`, `EMAIL_FROM` | **you** | The mail provider ([Email](#email-resend)). Required; `MAIL_TRANSPORT` defaults to `resend` and `local` is refused. |
| `api` | `PUBLIC_APP_URL` | **you** | The `web` domain, `https`, an origin only ([Sign-in](#sign-in)). Required. |
| `api` | `SIGN_IN_CODE_SECRET` | **you** | The HMAC key, 32 characters or more, made once ([Sign-in](#sign-in)). Required. Also the root of the keys of the unsubscribe links and of the webhook secrets: changing it rotates every webhook secret ([Webhooks](#webhooks)) and voids the [GitHub](github.md) and [Sentry](sentry.md) integrations'. |
| `api` | `SIGN_IN_ALLOWLIST` | **you** | Optional. Addresses that may sign in and create a workspace without an invitation (D17). Your own belongs here. |
| `api`, `web` | `TRUSTED_CLIENT_IP_HEADER` | `railway.ts` | `x-real-ip` ([Rate limits](#rate-limits)). |
| `api` | `TRUSTED_PROXY_HOPS` | `railway.ts` | `1`, not read while the header is set ([Rate limits](#rate-limits)). |
| `api` | `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `railway.ts` | `30`, the time between SIGTERM and SIGKILL ([Background jobs](#settings)). |
| `api` | `LOG_LEVEL`, `MAIL_TRANSPORT`, `SIGN_IN_EMAIL_INTERVAL_SECONDS`, `SIGN_IN_EMAIL_LIMIT`, `SIGN_IN_EMAIL_WINDOW_MINUTES`, `SIGN_IN_IP_LIMIT`, `SIGN_IN_IP_WINDOW_MINUTES`, `SIGN_IN_CONFIRM_IP_LIMIT`, `PERSON_REQUEST_LIMIT`, `FIRST_SYNC_CONCURRENCY`, `FIRST_SYNC_WAIT_SECONDS`, `JOBS_RUNNER`, `JOBS_STOP_TIMEOUT_SECONDS`, `CLEANUP_CRON`, `CLEANUP_TIME_ZONE` | nobody | Optional, with defaults that production uses ([Rate limits](#rate-limits), [First syncs at once](#first-syncs-at-once), [Background jobs](#settings)). Set one only to change it. |
| `api`, `web`, `db-backup` | `RAILWAY_DOCKERFILE_PATH` | `railway.ts` | The Dockerfile each service builds. |
| `web` | `API_URL` | `railway.ts` | `http://${{api.RAILWAY_PRIVATE_DOMAIN}}:3001`, read when `web` is built (`next.config.ts`). |
| `api` | `ATTACHMENT_WORKSPACE_LIMIT_MB`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | **you** | Optional: the room for attached files and their bucket ([Attachments](#attachments)). |
| `api` | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | **you** | Optional: the key pair that turns on web push ([Web push](#web-push)). Without it push is off. |
| `api` | `APNS_PRIVATE_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `FCM_SERVICE_ACCOUNT` | **you** | Optional: the keys that turn on push to the mobile app ([Mobile push](#mobile-push)). Without them nothing is sent to a device. |
| `api`, `web` | `SENTRY_DSN` | **you** | Optional: the DSN of the service's own project in Sentry ([Monitoring](monitoring.md#error-tracking)). Without it nothing is sent. `web` reads it when it is built. |
| `api` | `GITHUB_APP` | **you** | Optional, `off`. `on` turns on the [GitHub App](github-app.md#turning-it-on); without it nothing of it can be used. |
| `api` | `GITHUB_API_URL` | nobody | Optional, `https://api.github.com`: where the [GitHub App](github-app.md) asks. Only for another GitHub server; https in production. |
| `api`, `web` | `GITHUB_WEB_URL` | nobody | Optional, `https://github.com`: where the app is registered and people sign in. `web` allows posting the registration form there. |
| `api`, `web` | `RAILWAY_GIT_COMMIT_SHA`, `RAILWAY_ENVIRONMENT_NAME` | Railway | The release and the environment of an error ([Monitoring](monitoring.md#error-tracking)). |
| `db-backup` | `DATABASE_URL` | `railway.ts` | A reference to the `postgres` service. |
| `db-backup` | `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | **you** | The R2 bucket the dumps go to ([backups](backups.md#variables-of-the-db-backup-service)). Required. |
| `db-backup` | `BACKUP_AGE_RECIPIENT`, `BACKUP_ALLOW_UNENCRYPTED` | **you** | Encrypt the dump, or say plain text is fine. One of them is required. |
| `db-backup` | `BACKUP_MONITOR_URL` | **you** | Optional: the check-in URL of the cron monitor in Sentry ([Monitoring](monitoring.md#backup-monitor)). Without it a failed or missing backup sends nothing. |
| `db-backup` | `R2_ENDPOINT`, `BACKUP_PREFIX` | nobody | Optional. The endpoint is made from `R2_ACCOUNT_ID`; the prefix of the dump names is `daily`. |
| `cloudflared` | `TUNNEL_TOKEN` | **you** | The `dev` environment only: the token of its Cloudflare Tunnel ([dev environment](dev-environment.md)). |
| `cloudflared` | `TUNNEL_METRICS` | `railway.ts` | The `dev` environment only: where `cloudflared` answers the health check. |

The pre-deploy step (`node dist/database/migrate.js`) reads `DATABASE_URL` of `api` and nothing else.

## Web push

Push notifications to a browser (devices of the mobile app are [Mobile push](#mobile-push)) ([#704](https://github.com/Hagrid862/Thrustq/issues/704)) are off until the server has a VAPID key pair. Nothing requires one: without it the API starts as before, sends nothing, and **Notifications** shows no push switch. Make a pair once:

```bash
node -e "const e=require('node:crypto').createECDH('prime256v1');e.generateKeys();console.log('VAPID_PUBLIC_KEY='+e.getPublicKey('base64url'));console.log('VAPID_PRIVATE_KEY='+e.getPrivateKey('base64url'))"
```

| Variable | Default | What it is |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY` | none | What browsers subscribe with. Public. |
| `VAPID_PRIVATE_KEY` | none | Signs each request to a push service. Secret. |
| `VAPID_SUBJECT` | `PUBLIC_APP_URL` | A `mailto:` or `https:` address a push service can reach you at. Some services (Apple) refuse a `localhost` one. |

Set both keys or neither: half a pair, or keys that do not belong together, stop the API at start. Changing the pair makes existing subscriptions unusable; a browser subscribes again when the person next opens the app.

- **The person opts in per browser**, on the **Notifications** page. Push follows the **in-app** switch of each type. It needs the app's service worker, so it works in a production build only, over `https` or on `localhost`.
- **Sending.** `notification.push` runs every minute and sends what was made in the last 10 minutes and is still unread, not snoozed and visible to the person. A notification is tried once. More than 3 at a time for one workspace become one message with their number. That message names the workspace, and so does each single one to someone who is in several (#716). A send waits 5 seconds at most, people take turns, a push service that does not answer is left for the rest of the run, and what a run had no time to try waits for the next one.
- **Signing out stops it.** A subscription belongs to the session it was made in and gets nothing once that session ends.
- **The address is the browser's, so it is not trusted.** A request goes through the same guard as a [webhook](#webhooks): public addresses only, `https` in production, no redirects. An address the push service says is gone (`404`, `410`) is removed.

## Mobile push

Push notifications to the [mobile app](mobile.md#push-notifications), through Apple (APNs) and Google (Firebase Cloud Messaging). Off until the server has the keys of one of them: without them the API starts as before and sends nothing to a device. What you have to get from Apple and Google, and how to build the app for it, is in the [mobile guide](mobile.md#turning-it-on).

| Variable | Default | What it is |
| --- | --- | --- |
| `APNS_PRIVATE_KEY` | none | The text of the `.p8` key file, with its line breaks (or `\n` written out). Secret. |
| `APNS_KEY_ID` | none | The key's 10 characters. |
| `APNS_TEAM_ID` | none | Your Apple team's 10 characters. |
| `APNS_BUNDLE_ID` | `com.hagrid862.thrustq` | The app's bundle identifier, if you changed it. |
| `FCM_SERVICE_ACCOUNT` | none | The JSON of a Firebase service account key, or base64 of it. Secret. |

The three `APNS_` variables go together: a part of them, or a key that can't be read, stops the API at start. iOS and Android are on separately.

- **Registering.** The app sends the token Apple or Google gave the device to `PUT /api/push/devices` with its API token, which has to be able to write. A device belongs to that token: it hears only about the token's workspace, and nothing once the token is revoked or expired. A person keeps the newest 10.
- **Sending** is the job of [web push](#web-push), `notification.push`, with the same rules: every minute, what is new, unread, not snoozed and visible, with more than 3 at once as one message.
- **What Apple and Google see.** Unlike web push, which is encrypted to the browser, they can read a message: the issue's key and title, what happened, who did it and, for someone in several workspaces, the workspace's name.
- **Failures.** A token the service says is gone is removed. Others are logged as `push_failed` with the service's own words, for example `InvalidProviderToken` for a wrong key or team id.

## Webhooks

> Issues: [#440](https://github.com/Hagrid862/Thrustq/issues/440) and [#443](https://github.com/Hagrid862/Thrustq/issues/443), decisions P12 to P14 of the [post-MVP roadmap](../roadmap-post-mvp.md#decisions). The routes are in the [API guide](api.md#webhooks), what is delivered and how a receiver checks it in the [webhooks guide](webhooks.md), and the data in the [data model](../architecture/data-model.md).

- **No new variable.** The signing secret of a webhook is stored encrypted (AES-256-GCM). The key is derived (HKDF-SHA-256) from `SIGN_IN_CODE_SECRET` with a purpose label of its own (`thrustq webhook-secret v1`), so it differs from the sign-in code key and from the unsubscribe key. Production already requires `SIGN_IN_CODE_SECRET`.
- **Rotating `SIGN_IN_CODE_SECRET` rotates every webhook secret (P14).** The key changes, so no stored secret can be decrypted any more: the old ciphertexts fail to open (they never open to a wrong value). Delivery treats such a webhook as one it cannot sign for: **it turns it off** (`enabled: false`, `disabledReason` says the secret can't be read), sends nothing, and emails the workspace's owners. After changing the variable, an owner opens **Webhooks** in the workspace menu and chooses **Rotate secret** (or calls `POST /api/webhooks/{id}/rotate-secret`) for **each** webhook and gives the new secret to its receiver. Webhooks are not lost: their url, events and team stay. There is no way to read the old secrets back, so there is nothing to migrate. Plan the change together with the receivers.
- **Outside production without `SIGN_IN_CODE_SECRET`** the key is random per process: a secret made before a restart can't be read afterwards. Set the variable in `.env` to keep webhooks across restarts in development.
- **The url rule at save time:** `https`, at most 2,048 characters, and `http://localhost` when `NODE_ENV` is not `production`.
- **Delivery runs inside the API** (#443): the scheduled job `webhook.dispatch` (pg-boss, every 10 seconds, one run at a time across every API instance) reads the change log after each webhook's cursor, queues `webhook_delivery` rows, sends the due ones (8 requests in flight at most across webhooks, one per webhook, 10 seconds each) and records the result. It needs the job runner (`JOBS_RUNNER` is on by default outside tests) and **no new variable**. A deploy or a restart loses nothing: a request that was in flight keeps its lease (2 minutes) and is sent again after it, so a receiver may see an event twice (it deduplicates on the `id` of the body, [the guide](webhooks.md#the-events)). Several instances are fine: the job is a singleton and every row is claimed with a lease.
- **The network.** The API must be able to reach the public internet on any port of the receivers' addresses over `https`. It refuses private, loopback, link-local, CGNAT, metadata and Railway-internal addresses itself, at every attempt ([the rules](webhooks.md#which-addresses-thrustq-will-call-the-ssrf-guard)), so no firewall rule is needed for that, but an egress filter on the platform is a second line. **Outside production** (`NODE_ENV` is not `production`) loopback is allowed for `http://localhost` receivers, which is a request to the API's own machine: every deployed environment, a preview or a staging copy included, must run the image's `NODE_ENV=production`, which never allows it. The request ignores `HTTP_PROXY` and similar variables.
- **Email.** When the server turns a webhook off, the owners are emailed through the same transport as every other email (`MAIL_TRANSPORT`, [Email](#email-resend)); the email names the host, never the whole address.
- **Looking at it.** `webhook_delivery` has one row per attempt: `status_code`, a fixed `error` (`http_500`, `timeout`, `connection_refused`, `tls_error`, `blocked:address_not_allowed`, or `skipped:…` when nothing was sent because the owner can't see the issue, the comment is gone or the webhook is off), `duration_ms`, `next_attempt_at` (null once delivered or given up). The log of the API says that a webhook was turned off, by id. It never holds a secret, a signature, a body or an answer. The cleanup job deletes a row 30 days after it was made.

## Secrets

- Local: `.env`, ignored by git. `.env.example` lists the names.
- Production: Railway variables. Set them in the dashboard, never in `.railway/railway.ts`.
- CI needs no secrets.

## Deploy to Railway (one-time, by the owner)

There is also a [dev environment](dev-environment.md) of the `dev` branch, behind Cloudflare Access.

Production is deployed: <https://thrustq.hagrido.com>, live since 2026-12-14 ([#141](https://github.com/Hagrid862/Thrustq/issues/141)), Railway project `successful-stillness`. Later releases follow [the release guide](release.md). The steps below are for a new environment; creating a project starts billing.

1. Production builds from `main`, so what you want to run must be there.
2. Have a Railway account on the Hobby plan. Set the workspace's default region to EU West (Amsterdam), so the database lands there too.
3. In Railway, give the GitHub app access to `Hagrid862/Thrustq`.
4. Install the Railway CLI, then in the repository run `railway login`.
5. Create an empty project named `thrustq` and link it: `railway init --name thrustq`.
6. Preview with `railway config plan --environment production`. Check that it lists `postgres`, `api`, `web` and `db-backup`, then run `railway config apply --environment production`. Set the `db-backup` variables ([backups](backups.md#variables-of-the-db-backup-service)) before its first 03:00 UTC run, or that run fails.
7. Give `web` a domain (service, Settings, Networking, Generate Domain). Do **not** give `api` one.
8. Open `https://<domain>/api/health`. It should answer `{"status":"ok","database":"ok","migrations":"current"}`.
9. Back up `postgres` before real data goes in: the `db-backup` cron service dumps it to Cloudflare R2 every night (Hobby has no volume backups). Setup and the restore drill: [database backups](backups.md).
10. Optional: turn on pull request environments (project settings). They are billed like production.

If `plan` rejects the region name or the `API_URL` reference, fix it in `.railway/railway.ts`.

Railway's older `railway.json` files are deprecated and new services can't use them ([Railway docs](https://docs.railway.com/config-as-code)), hence the TypeScript file.

## Smoke test

`pnpm smoke` is a script that checks a running deployment with a few requests and prints one line for each. Run it after a deploy, from your machine. It is not the `smoke` job of CI: that one starts the production images with `compose.smoke.yaml` and checks them before merge. This one checks the real deployment (#142).

```bash
SMOKE_BASE_URL=https://thrustq.example.com SMOKE_WEB_URL=https://thrustq.example.com pnpm smoke
```

| Variable | Needed | What it does |
| --- | --- | --- |
| `SMOKE_BASE_URL` | yes | The origin where `/api` answers. In production that is the **web** domain, because `api` has no public domain and `web` forwards `/api/*` to it. `https`, an origin only. |
| `SMOKE_WEB_URL` | no | The web origin. Adds `web` (the page answers 2xx) and, when it differs from `SMOKE_BASE_URL`, `web-proxy` (`/api/health` through `web` reaches a healthy API). |
| `SMOKE_EMAIL` | no, **off by default** | Adds `sign-in`: asks for a sign-in email for this address. **That sends a real email** and counts against the [rate limits](#rate-limits) of the address (one a minute) and the IP. The check passes on `email_sent` and fails on `invite_only`, so the address must be allowed to sign in (it can be your `SIGN_IN_ALLOWLIST` address). It does not read the inbox: look there yourself. |
| `SMOKE_SESSION_COOKIE` | no, **off by default** | Adds `pull`: reads `GET /api/auth/me` for the person's workspace, then one `POST /api/sync/pull` from the start and checks the answer against the shared schema (`type: "changes"`). It reads and writes nothing else. Take the value from the browser's developer tools (Application, Cookies, `__Host-thrustq_session`) of a signed-in session, or sign in by hand and copy it. Use the token alone or `name=token`. |

The checks, in order: `health` (`GET /api/health` is 200 and `database` is `ok`), `migrations` (the same answer says `migrations` is `current`, see below), `web`, `web-proxy`, `sign-in` and `pull`. A check that is not asked for says `skip` and why. A failing check does not stop the others. The exit code is 0 when everything that ran passed, 1 when a check failed, and 2 when a setting is wrong (nothing is sent then).

```text
smoke: API at https://thrustq.example.com, web at https://thrustq.example.com
ok    health      HTTP 200, database ok (84 ms)
ok    migrations  every migration of the running API is applied (0 ms)
ok    web         GET / answers HTTP 200 (61 ms)
skip  web-proxy   SMOKE_BASE_URL is already the web origin
skip  sign-in     SMOKE_EMAIL is not set; set it to send a real sign-in email to that address
skip  pull        SMOKE_SESSION_COOKIE is not set; set it to run one sync pull
smoke: 3 passed, 0 failed, 3 skipped
```

Secrets:

- The cookie and the address are read from the environment, never from an argument, and are not printed. Set the cookie with `read -rs SMOKE_SESSION_COOKIE && export SMOKE_SESSION_COOKIE`, so it is not in the shell history.
- A line holds a status, a name and a short reason. No response body is printed, and anything that would repeat the cookie or the address is replaced with `[redacted]`.
- With `SMOKE_EMAIL` or `SMOKE_SESSION_COOKIE` set, `SMOKE_BASE_URL` must be `https` (plain `http` only for `localhost`), and the script follows no redirect of the API, so neither goes anywhere else.
- A session cookie works like a password for its 30 days. Sign out in the browser when you are done (that revokes it), or use a session you made for this.

**Migrations.** `GET /api/health` answers `migrations`: `current` when every migration shipped in the running API's `apps/api/migrations` is recorded in the database and `migrate.js` has finished the backfill after them, `pending` when not, `unknown` when that could not be read. The route is public, so it names no migration and gives no count. The status stays 200 either way, so Railway's health check and uptime monitoring are not affected; the smoke test is what fails. It says nothing about a newer version whose deploy stopped: if the pre-deploy step fails, the old version keeps serving and reports `current`, so look at the deployment's status in Railway too. The script also requires the `migrations` field, so against an image from before [#509](https://github.com/Hagrid862/Thrustq/issues/509) (after a rollback, say) `health` fails with `unexpected answer`.

## Email (Resend)

The API's `mail/` module has two transports, chosen by `MAIL_TRANSPORT`:

- `local` (the default outside production): nothing is sent. The email, sign-in link and code included, is written to the API's log.
- `resend` (the default in production): sends through Resend. It needs `RESEND_API_KEY` and `EMAIL_FROM`.

Production refuses to start with `local`, or without `RESEND_API_KEY` and `EMAIL_FROM`. So set both **before the first deploy** of `api`:

1. Create a Resend account.
2. Add a domain you own, and add the DNS records Resend shows (SPF, DKIM). Leave click tracking off (the default): it would send the sign-in link, and the links in the notification email that carry a token in `#token=…` (the unsubscribe page's), through a redirect that hands the whole link to the tracking server. RFC 8058 wants the `List-Unsubscribe` and `List-Unsubscribe-Post` headers of the notification digest covered by the DKIM signature: after the first real digest, look at the received message's `DKIM-Signature` header and check that its `h=` tag lists both ([needs-nikodem](../needs-nikodem.md)); Gmail and Yahoo show the one-click unsubscribe button only then.
3. Create an API key with sending access only.
4. Set `RESEND_API_KEY` and `EMAIL_FROM` on the `api` service in Railway. To send real email from your machine, add both and `MAIL_TRANSPORT=resend` to your local `.env`.
