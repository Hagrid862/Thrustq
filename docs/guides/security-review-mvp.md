# Security review of the MVP

> Issue: [#223](https://github.com/Hagrid862/Thrustq/issues/223), part of [#140](https://github.com/Hagrid862/Thrustq/issues/140). Reviewed on 2026-12-13 against `dev` at the commit before this change. The headers and the CSP are [#222](https://github.com/Hagrid862/Thrustq/issues/222) and are in [setup, Security headers](setup.md#security-headers).

What was reviewed: the code by reading it (the `/security-review` skill, then every item below by hand), `pnpm audit`, a scan of the repository and its history for secrets, and the existing tests against the required auth tests of [ADR 0003](../architecture/decisions/0003-backend-and-database.md#required-auth-tests). It was not a penetration test: nothing was attacked on a deployed system, and the production setup on Railway (the proxy chain, `TRUSTED_PROXY_HOPS`) is still to be checked once, as [needs-nikodem](../needs-nikodem.md) says.

## Findings

Severity is for the MVP as designed: invite-only, a handful of people per workspace, no uploads. **Fixed** means fixed in the pull request of this review, with a test. **Open** means a decision or later work, owner in the last column.

| # | Severity | Finding | Status |
| --- | --- | --- | --- |
| 1 | Medium | **The first person to sign in becomes the first user, whoever they are** (D17: "the first user ever may always sign in"). Until the owner has signed in, a stranger who finds the sign-in page and has an email address gets an account and can create the workspace. `SIGN_IN_ALLOWLIST` does not close this: it lets the owner in too, but the first-user rule stays open for everyone else while there is no user. | **Open, owner decision.** Today: sign in yourself right after the first deploy, before the address is public. Option: switch the first-user rule off as soon as `SIGN_IN_ALLOWLIST` is not empty, so only the listed addresses can be first. That changes D17, so it is not done here. |
| 2 | Low | **Failed queries logged their parameters.** An unexpected error (a 500) was logged with its stack, and Drizzle puts the query and its values in the message: email addresses and token hashes. No usable credential (raw tokens and codes are never query parameters) but personal data in the log. | **Fixed.** `errorForLog` in `common/errors.ts` logs the database error's code and message and the call frames only (`errors.spec.ts`). |
| 3 | Low | **The scaffold `POST /api/examples` was live.** Any signed-in person could store as many examples as they liked in the API's memory. The route is only the pattern the web client's tests are typed from. | **Fixed** by a cap of 1,000 (`example.service.spec.ts`). **Open:** remove the scaffold when the web client tests stop using it (`lib/api/client.test.ts`). |
| 4 | Low | **The invitation lookup limit counted single IPv6 addresses.** One machine with a /64 could rotate through addresses and never hit the limit. A token is 256 random bits, so guessing was never in reach; this protects the database from a free endpoint. | **Fixed:** counted by /64 like every other per-IP limit (`invitation-lookup-limit.spec.ts`). |
| 5 | Low | **Six advisories in dev tools** (`pnpm audit`): `minimatch` and `glob` under Style Dictionary and the Nest CLI, `esbuild` 0.18 under drizzle-kit. None is in the production images (`pnpm audit --prod` is clean) and none is reachable from a request. | **Fixed** with overrides in `pnpm-workspace.yaml`, to the fixed releases. Remove an override when its parent moves on. Tokens, API types and migrations still generate. |
| 6 | Low | **The sign-in answer says whether an address may sign in** (`email_sent` or `invite_only`), and the second returns faster because it sends nothing. Anyone can learn which addresses are users, allowlisted or invited. | **Accepted** by design (D17, an invite-only product has to tell the person why nothing came). The 5 per hour per address and 30 per hour per IP limits keep it from being a bulk lookup. |
| 7 | Low | **A session has no absolute end and no "sign out everywhere".** It lasts 30 days from its last use, and a stolen cookie lives as long as it is used. A person can end only the session of the browser they are in. | **Open, post-MVP.** Candidates: an absolute 90 days, a list of sessions in settings. |
| 8 | Low | **No per-person rate limit on authenticated routes.** Sync is bounded by the 4 MB body, the mutation count per push and membership; the export by a concurrency limit; invitations by 100 per workspace per hour. A member can still send many valid pushes. | **Open, post-MVP.** Add when there is real traffic to size it from. |
| 9 | Info | **The `Origin` check lets a request with no `Origin`, `Referer` or `Sec-Fetch-Site` through.** Only a client outside a browser sends such a request. A browser always sends `Origin` on a change, and the cookie is `SameSite=Lax` and `__Host-` prefixed, so a foreign page can't make the browser send it with a POST. | **Accepted**, documented in `origin.guard.ts` and [setup](setup.md#sessions). |
| 10 | Info | **The local mail transport writes the sign-in link and code to the log.** Production refuses to start with it (`loadConfig`), and a test covers the logs of the real transport. | **Accepted.** |
| 11 | Info | **`style-src-attr 'unsafe-inline'` in the CSP.** The server renders the sidebar's remembered width as a style attribute, which can't carry a nonce. A style attribute can't run script. | **Accepted**, listed in [setup](setup.md#security-headers). Remove it when the sidebar width is set from the client. |

Nothing at High or Critical was found.

## What was checked, area by area

**Sign-in and sessions.** Tokens and codes come from `node:crypto` (256 bits, and a 6-digit code compared as an HMAC in constant time). The database keeps hashes only, the raw link is in the URL fragment (no server, proxy or `Referer` sees it) and the page takes it out of the address bar before anything else. Use is one conditional update, so parallel attempts give one session and the link and code die together. Five wrong codes use the request up (the row is locked, so a parallel burst gets five). The `redirectPath` is validated twice, by the shared schema and by the web app's `safeReturnTo`, so it can't leave the site. Sessions: `HttpOnly`, `SameSite=Lax`, `Secure` and `__Host-` over https, token pattern checked before a query, revoked on sign-in again and on sign-out. A `401` never says why.

**Required auth tests (ADR 0003).** All five exist and pass:

| ADR 0003 | Tests |
| --- | --- |
| A used link or code doesn't work again, and using one disables the other | `sign-in-confirm.spec.ts`, "single use" (link then code, code then link, a replaced email) |
| An expired link or code is refused | `sign-in-confirm.spec.ts`, "refuses an expired link and code", `actor.spec.ts` for an expired session |
| Guessing stops after 5 attempts, and the rate limits hold | `sign-in-confirm.spec.ts`, "code attempts" (also a parallel burst); `sign-in-limits.spec.ts`; `rate-limiter.spec.ts`; `invitation-lookup-limit.spec.ts` |
| Two parallel attempts with the same request create one session | `sign-in-confirm.spec.ts`, "creates one session from parallel attempts" |
| A revoked or expired session is refused | `actor.spec.ts` ("answers the same 401 for no, unknown, expired and revoked sessions"), `sign-in-confirm.spec.ts` (session service) |

**CSRF.** Every change (`POST`, `PUT`, `PATCH`, `DELETE`) needs an exact `Origin` match with `PUBLIC_APP_URL`, on public routes too, before the session is looked up. There is no `GET` that changes data. No CORS is enabled: the API has one origin. Tested in `actor.spec.ts`.

**Authorization and sync.** Every route needs a session unless it is `@Public()`; a test walks the whole contract to prove it. Membership is checked per request, and what a person can see is decided in one place (the permission rule and its views). That is what the access leak suites ([server](leak-suite.md), [client](leak-suite-client.md)) and the property tests of sync try to break; the review found no path around them. Not-found is one body for "missing" and "not yours".

**Invitations.** The token is 256 bits, stored as a hash, sent in a body, never in a URL; a link works for one person; lookups are limited per IP (finding 4); the invitation email is queued with the invitation's ID only.

**Rate limits.** Counters in PostgreSQL by upsert, exact across instances; subjects are hashes for addresses and `/64`s for IPv6 (finding 4); the same answer for every address. `TRUSTED_PROXY_HOPS` is required in production and the header is ignored at 0. **Still to verify once on the deployed app:** that Railway's edge writes the client address at the end of `X-Forwarded-For` (the issue is in needs-nikodem).

**Export.** Owners only, the workspace comes from the person's own membership, the filename is built from a validated slug and a date, `no-store`, `nosniff`, streamed with back pressure and an abnormal end on failure so a half file never looks complete.

**Markdown and XSS.** `react-markdown` renders to React elements, never to an HTML string; there is no `dangerouslySetInnerHTML`, `innerHTML` or `eval` anywhere in the web app. Raw HTML shows as text, only listed elements render, each gets only the props picked for it, URLs pass `safeUrl` (only `http`, `https`, `mailto` and relative), images are never loaded (they become links), external links have `rel="noopener noreferrer nofollow ugc"`. The CSP is a second layer: no inline script without a nonce. Emails escape the values they put in HTML (`escapeHtml`).

**Error messages and logs.** One error body; unexpected errors answer a generic message and a request ID and log the cause (finding 2). The request log has the method, the path without the query, the status and the duration: no headers, cookie or body. Tests assert that no token, code, address or session value reaches the log through sign-in, confirmation, a limited request and a failed delivery.

**Secrets.** `.env` and `.env.*` are ignored; only `.env.example` is committed and its sign-in secret is development-only (production refuses it, and a short one). A scan of the tree and of the history for key patterns (Resend, OpenAI-style, AWS, GitHub, private keys, Slack) found nothing, and no `.env`, `.pem` or credentials file was ever added. Railway holds the secrets as `preserve()`d variables set in the dashboard. CI has `contents: read` and uses no secrets. Both images run as `node`, not root; `api` has no public domain.

**Dependencies.** `pnpm audit`: 6 advisories before (all dev tools, finding 5), none after; `pnpm audit --prod` was clean throughout. Run `pnpm audit` before each release.

## API tokens (added with #404)

Personal access tokens are a second credential on the session design, reviewed on their own ([guide](api-tokens.md)):

- **Secret.** `tq_` and 32 random bytes from `node:crypto` (256 bits), shown once in the answer to `POST /api/tokens`. Only the SHA-256 is stored (`api_token.token_hash`, unique), looked up by hash with a constant-time comparison. The prefix is public so scanners can find a leak. No JWT. Tests: `api-token.spec.ts` ("stores only its hash"), the list never has the secret or hash.
- **No secret in logs, errors or the contract.** The log has `api_token_created` and `api_token_revoked` with the token's id and owner, never the secret or hash; the rate limit counter keys hold a hash of a presented value, never the value. `api-token.spec.ts` captures the log lines and scans the OpenAPI document.
- **Same 401, rate limited.** A malformed, unknown, revoked or expired token gets one `401` body. Failed lookups are limited per IP (30 per 5 minutes) and per presented value (10 per 5 minutes) to `429`. A bearer header never falls back to the cookie, so a stolen cookie can't be used to hide a failing token. Only the failures count, so a client with a good token is not locked out by someone else's guesses from the same address.
- **Never more than the owner.** The actor is the owner's `userId`, so the permission rule, roles and private projects apply unchanged. The access leak suite sends pull, the export, the invitations, the dry run and a hostile push as every kind of person with a `read` and a `read_write` token and compares each answer with the session's (`leak-suite/token-paths.spec.ts`).
- **Scope fails safe.** The global `TokenScopeGuard` lets a `read` token through only on `GET`, `HEAD`, `OPTIONS` and routes marked `@Reads()`; every other method is `403`. A new route that changes data is protected without anyone remembering to mark it. A new `POST` that only reads is refused to `read` tokens until it is marked.
- **A token can't manage tokens.** `/api/tokens` is `@SessionOnly()`: `403` for every token, so a leaked token can't mint a longer-lived one or revoke the owner's other tokens. A token can still do what its owner can do elsewhere (for example invite people, with `read_write`); that is the owner's access, not an escalation.
- **Expiry and revocation.** Required and at most 365 days (a database check allows 366 for a leap year); no token lasts forever. Revocation applies on the next request: the check and the `last_used_at` write both test `revoked_at` and `expires_at` on the database clock, so a token revoked in between stays revoked. The cleanup job deletes a token 30 days after it expired or was revoked.
- **CSRF.** A request with a bearer header can't be forged by a page, because a browser never adds that header on its own and the API has no CORS. The `Origin` check still applies and passes a request with no `Origin`, as for any client outside a browser.
- **Open point.** A token is a long-lived password to everything its owner can reach. There is no IP restriction and no per-workspace scope: both are out of scope of #403. Prefer `Read` and a short expiry for anything that doesn't write.

## Next

Finding 1 is the one to decide before the first deploy. Findings 3 (the removal), 7 and 8 are good first issues after the MVP. Run the `/security-review` skill again after the next large feature (uploads, an API for other clients, a second sign-in method).
