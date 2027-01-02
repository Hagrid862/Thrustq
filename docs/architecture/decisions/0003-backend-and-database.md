# 0003. Backend framework and database

> Issue: [#30 Decide backend framework and database](https://github.com/Hagrid862/Thrustq/issues/30) · Builds on: [ADR 0001](0001-native-apps-approach.md), [ADR 0002](0002-offline-and-sync-model.md)
>
> **Status:** Accepted · **Date:** 2026-12-07
>
> **Approved by the owner:** framework, database, ORM, validation and OpenAPI, auth.
> **Decided in #30 on the owner's behalf, for the final review:** [background jobs](#background-jobs) and [hosting](#hosting).

## Context

- The backend is a separate API service and the only place for business logic and permission checks. Next.js is a UI client only (ADR 0001).
- Requirements: [inputs from ADR 0001](0001-native-apps-approach.md#inputs-for-the-backend-adr) and [requirements from ADR 0002](0002-offline-and-sync-model.md#requirements-for-the-backend-adr-0003).
- A solo hobby project: a few hours a week, a lot of the code written by AI agents.
- Sign-in is passwordless: one email with a magic link **and** a sign-in code (D16), sent through Resend (D25). Workspace creation and invitations are restricted (D17, D18).

## Decision drivers

1. **No leaks:** access rules and sign-in are correct and tested.
2. **Few languages and moving parts** for one person.
3. **Shared validation** between the web client's optimistic updates and the server (ADR 0002).
4. **One OpenAPI contract** generated from code (ADR 0001 rule 2).
5. **Cheap hosting** and mainstream tools that AI agents know well.

## Options considered

### Framework

| Option | For | Against |
| --- | --- | --- |
| **NestJS** (chosen) | Same language as Next.js. Mutation validators are shared with the web client. | Auth is ours to assemble. |
| ASP.NET Core 10 | Built-in auth and OpenAPI, mature transactions in EF Core, LTS until November 2028. | A second language. Validation is written twice. |

The full comparison is in [ADR 0001](0001-native-apps-approach.md#inputs-for-the-backend-adr).

### Database

| Option | For | Against |
| --- | --- | --- |
| **PostgreSQL** (chosen) | Row locks for the sync counters (ADR 0002). Logical replication if the sync engine ever needs it. Every host sells it. Also holds the job queue, so no Redis. | A server to run, locally too. |
| SQLite on the API server | No database service. | One writer and one machine. No logical replication, so it rules out PowerSync later. |

### Auth

| Option | For | Against |
| --- | --- | --- |
| **Own small module** (chosen) | Fits D16 and the token path of ADR 0001 rule 5 exactly. Endpoints are part of our OpenAPI contract. Small surface: no passwords, no OAuth. | Security bugs are ours to find and fix. |
| Better Auth | Sessions, rate limiting and plugins ready made. | Magic link and email code are separate plugins; no documented way to link them into one single-use sign-in. The bearer plugin documents one session token, no access + refresh pair. The NestJS integration is a package on a personal account and needs Nest's body parser turned off. |
| Hosted service (e.g. Clerk, Auth0) | Least code. | Sessions live outside our backend (ADR 0001 expects the backend to own them). Another vendor and possible cost. |

### Background jobs

The jobs are invitation emails (Resend), cleanup of expired rows, and push notifications later.

| Option | For | Against |
| --- | --- | --- |
| **pg-boss** (chosen) | Queue and cron schedules in PostgreSQL. A `fromDrizzle` adapter enqueues inside our own transaction, so a job exists only if the change committed. MIT, released often. | Polls the database. |
| graphile-worker | PostgreSQL too, wakes on `LISTEN/NOTIFY`, jobs added by a SQL function. | Still 0.x, and no ready adapter for Drizzle. |
| BullMQ | The common NestJS choice. | Needs Redis, one more service. Enqueueing can't join a database transaction. |
| No queue, send in the request | Least code. | No retries, and invitations to several people block the request. |

### Hosting

| Option | For | Against |
| --- | --- | --- |
| **Railway** (chosen) | Web, API and PostgreSQL in one project with a private network. Deploys from GitHub. Optional pull request environments. EU region. About $5 a month on the Hobby plan for a small app. | Usage-based, so the bill can exceed $5. Pull request environments cost the same as production. |
| Vercel for the web, Railway for the rest | The most polished Next.js previews. | Two vendors and two sets of settings. A same-site cookie needs a custom domain from the first day. |
| Fly.io | A $4 a month development PostgreSQL plan was announced in November 2026. | Deploys need a token in CI and more setup. The owner has no Fly.io setup. |
| A VPS with Docker Compose | Cheapest and fully ours. | Updates, backups and TLS are our job. |

## Decision

| Area | Choice |
| --- | --- |
| Framework | **NestJS 12** |
| Database | **PostgreSQL** |
| Data access and migrations | **Drizzle** (`drizzle-orm`, SQL migrations from `drizzle-kit`) |
| Validation and API contract | **zod** schemas shared with the web client, passed to NestJS route decorators (Standard Schema). `@nestjs/swagger` generates the OpenAPI contract from them. |
| Auth | **Own module**, described below |
| Background jobs | **pg-boss**, a queue in the same PostgreSQL |
| Hosting | **Railway**, described below |
| Runtime | **Node.js 26** (Active LTS), **PostgreSQL 18** |

The build must fail if a schema can't be converted to OpenAPI: the contract is never allowed to be silently incomplete.

### Sign-in

- **One sign-in request, one row:** a hash of the link token (long and random) and an HMAC of the 6-digit code with a server secret. Link and code therefore share one expiry, and using either one uses up both (D16).
- **Expiry:** 15 minutes. **Code attempts:** 5. A new email invalidates the previous request.
- **Single use is atomic:** consuming a request is one conditional update, so two parallel attempts can't both succeed.
- **The link opens a page with a "Sign in" button.** Opening the link alone signs nobody in, because mail scanners follow links and would use up the token. The page names the address the link signs in, and in a browser signed in to another account it asks before switching: a link someone else sent must not change the account unnoticed.
- **Rate limits** per email address and per IP, with counters in PostgreSQL. The numbers are set during implementation.
- Tokens, codes and session secrets come from Node's `crypto`. No home-made cryptography.
- The allowlist (D17) and invitations (D18) are ordinary application logic on top of sign-in.

### Sessions

- A **random opaque token**, not a JWT. The database stores only its hash.
- **30 days**, extended while in use, but ending 90 days after it was created however often it is used (P19, #418). A session can be revoked at any time.
- **Web:** an `HttpOnly`, `Secure`, `SameSite=Lax` cookie, plus an `Origin` check on requests that change data. The web app and the API must therefore be on the same site.

### Token path for other clients (designed, not built)

- The same session record, with a different transport (ADR 0001 rule 5).
- A short-lived **access token** sent as a bearer token, and a **refresh token** kept in the Keychain.
- The refresh token rotates on every use. Reuse of an old one revokes the session.
- The [sync spike](0002-offline-and-sync-model.md#addendum-spike-result-2026-12-07) chose our own protocol, so sync needs no JWTs. If we ever switch to PowerSync, the backend has to issue signed JWTs with a JWKS endpoint.

### Background jobs

- The worker runs inside the API process. It becomes a separate service only if jobs slow down requests.
- **The sign-in email is sent directly from the request, not queued.** A queued job would have to store the raw link token and code, and the database stores only their hashes. If sending fails, the person asks for a new email.
- Invitation emails are queued in the same transaction that creates the invitation. The job carries the invitation ID only. The worker makes the token, stores its hash and sends the email.
- Add pg-boss with the first queued job, not before.

### Hosting

- **One Railway project, four services:** `web` (Next.js), `api` (NestJS), PostgreSQL and `db-backup` (a nightly cron service), in the EU region.
- **One public origin.** Only `web` has a public domain. It forwards `/api/*` to `api` over Railway's private network. `up.railway.app` is on the [Public Suffix List](https://publicsuffix.org/), so two generated Railway domains would count as two sites and the `SameSite=Lax` cookie would not be sent. One origin also means no CORS and works before a custom domain exists. Native clients later call the same `/api` paths.
- The forwarding is plain configuration. It holds no business logic, so ADR 0001 still holds.
- Because the API sits behind a proxy, check during implementation that it reads the real client IP, or the per-IP rate limit counts everyone as one.
- **Environments:** `local` (PostgreSQL in Docker) and `production` (deployed from `main`). Pull request environments are an optional switch, off by default because they cost money. Since 2026-12-26 there is also `dev` (deployed from `dev`), reachable only through Cloudflare Access, with no Railway domain ([dev environment](../../guides/dev-environment.md)).
- **Migrations** run as a pre-deploy step of `api`, and follow expand, then contract (ADR 0002).
- **Backups:** back up before real data goes in. Railway's volume backups need the Pro plan, so on Hobby a cron service runs `pg_dump` every night into a Cloudflare R2 bucket, kept 30 days ([database backups](../../guides/backups.md)). On Pro, volume backups become a second layer.
- **Secrets** live in Railway variables and in a local `.env` file that git ignores. Never in the repository.

### Required auth tests

- A used link or code doesn't work again, and using one disables the other.
- An expired link or code is refused.
- Guessing the code stops after 5 attempts, and the rate limits hold.
- Two parallel attempts with the same request create one session.
- A revoked or expired session is refused.

## Consequences

**Good**
- One language across web and backend, and one set of validators.
- No auth library or vendor between the product rules and the database.
- No Redis and no extra service for auth or jobs. One database to back up.
- One host, one bill, one origin.

**Bad**
- We own the auth code, much of it written by AI agents. The tests above are mandatory.
- The "Sign in" button adds one click to F1, and its page has no prototype yet.
- `drizzle-orm` is still below 1.0, so expect breaking changes on upgrade.
- All API traffic passes through the `web` service, so the API is down when `web` is down.
- A paid host from the start of deployment.

**Revisit if**
- Social sign-in (e.g. Google) or passkeys become a goal: reconsider an auth library.
- Drizzle can't express what sync needs (row locks, the visibility query) without constant raw SQL.
- Railway's bill grows well past a few dollars a month: compare Fly.io or a VPS again. The services are ordinary Docker images and a plain PostgreSQL, so moving is cheap.

## What I verified

Checked on 2026-12-07 against package registries, package sources and docs. Nothing was run for this ADR. Prices change, so check them again before paying.

| Claim | Source |
| --- | --- |
| NestJS is at 12.x, with Standard Schema (zod) validation in route decorators | [npm](https://www.npmjs.com/package/@nestjs/core), [v12.0.0 release](https://github.com/nestjs/nest/releases/tag/v12.0.0) |
| `@nestjs/swagger` 12.1.3 converts Standard Schemas to OpenAPI 3.0 | Package source (`standard-schema-openapi.converter.js`) |
| `drizzle-orm` latest is 0.45.4; PostgreSQL selects support row locks (`.for(...)`); `drizzle-kit generate` writes SQL migrations | [npm](https://www.npmjs.com/package/drizzle-orm), package types, [drizzle-kit docs](https://orm.drizzle.team/docs/kit-overview) |
| Better Auth 1.7.30: magic link and email code are separate plugins; bearer uses one session token | [magic link](https://better-auth.com/docs/plugins/magic-link), [email OTP](https://better-auth.com/docs/plugins/email-otp), [bearer](https://better-auth.com/docs/plugins/bearer) |
| Better Auth's NestJS integration and its body parser requirement | [ThallesP/nestjs-better-auth](https://github.com/ThallesP/nestjs-better-auth) |
| `pg-boss` 12.41.0 is MIT and exports `fromDrizzle` for enqueueing in a transaction | Package source (`dist/adapters/drizzle.d.ts`), [npm](https://www.npmjs.com/package/pg-boss) |
| `graphile-worker` is at 0.18.1 | [npm](https://www.npmjs.com/package/graphile-worker) |
| Node.js 26 is Active LTS since 2026-10-28 | [Release schedule](https://github.com/nodejs/Release) |
| `up.railway.app` is on the Public Suffix List | [The list](https://publicsuffix.org/list/public_suffix_list.dat) |
| Railway Hobby is $5 a month with $5 of usage included; pull request environments are billed as usage | [Pricing plans](https://docs.railway.com/pricing/plans) |
| Fly.io announced a $4 a month Managed Postgres plan (its main pricing table still showed $38 as the lowest) | [Changelog](https://fly.io/changelog/highly-available-managed-postgres-for-4-a-month/) |
