# API tokens

> Issue: [#404](https://github.com/Hagrid862/Thrustq/issues/404), part of the epic [#403](https://github.com/Hagrid862/Thrustq/issues/403) (plan Thrustq in Thrustq). The design follows [sessions in ADR 0003](../architecture/decisions/0003-backend-and-database.md); the table is in the [data model](../architecture/data-model.md#api_token).

A personal access token is a credential for an agent, a script or the MCP server: something that is not a browser with the session cookie. It acts as you, with the access you chose when you made it, until it expires or you revoke it.

## Make a token

1. Open the workspace menu (the workspace name at the top of the sidebar) and choose **API tokens**. Every member has the page: the tokens are yours, not the workspace's.
2. Give it a name that says what uses it ("Claude on my laptop"), choose the access and how long it lasts, and press **Create token**.
3. Copy the token from the box that appears. **It is shown once.** Thrustq keeps only a hash of it, so nobody, you included, can show it again. A lost token needs a new one. Press **I have copied it** when it is safe.

A token looks like `tq_` followed by 43 characters. The `tq_` prefix is public on purpose: secret scanners (GitHub's, for one) can find a token that was committed by mistake.

Send it in the `Authorization` header of every request:

```bash
curl https://thrustq.example.com/api/auth/me -H 'Authorization: Bearer tq_…'
```

Keep it in an environment variable or a secret store, never in a repository, a chat or a log.

## Access

| Access | Can do |
| --- | --- |
| **Read** | Everything a `GET` does, and the `POST`s that only read (`/api/sync/pull`, the access dry run). Every other request is refused with `403 forbidden`. |
| **Read and write** | Everything you can do, except manage tokens. |

A token **never has more access than you**. It sees only what you see: your workspace, your teams, the private projects you are a member of. If you lose access to a project, the token loses it at once, because it is checked on every request, exactly as for the browser. A token of a person who is not in a private project can't read, list, search or change it. The [leak suite](leak-suite.md) sends every route as every kind of person with a token too (`token-paths.spec.ts`).

**A token can't make, list or revoke tokens** (`403`, whatever its access). Otherwise a leaked token could mint a longer-lived one. Manage tokens in the browser.

A token needs an existing account: it doesn't bypass `SIGN_IN_ALLOWLIST` or the invitation rule, because it only exists for someone who has already signed in. Deleting the account deletes its tokens.

## Expiry

Every token expires: 7 days, 30 days, 90 days or 1 year (the API takes 1 to 365 days). There is no token that never expires. When one expires, make a new one; the old one keeps showing in the list, as expired, until it is cleaned up 30 days later.

## What `401` and `429` mean

A malformed, unknown, revoked or expired token all get the same `401 unauthorized`, with the same body, so a caller can't tell which. A request with a bearer header never falls back to the cookie.

Failed lookups are counted per client address (30 in 5 minutes) and per presented value (10 in 5 minutes). Over either limit the answer is `429 rate_limited` with `Retry-After`, instead of `401`. Only failures count: a working token is never slowed down. Making tokens is limited to 20 an hour per person.

## Revoke a leaked token

1. Sign in to the web app, open **API tokens** and press **Revoke** next to the token, then confirm. It stops working on its next request. You don't need to know the secret: tokens are listed by name.
2. If you don't know which one leaked, revoke them all and make new ones. Check **Last used** first: a token that shows a use you don't recognise was probably used by someone else. A `Read and write` token could also have invited people, and that stays after the revoke: check **Members** and the pending invitations, and remove anyone you don't know.
3. Also remove the secret from where it leaked (rewrite the history, rotate the chat, delete the log line). Revoking makes the secret useless, but it is still a secret that belonged to you.

Revoking is final and immediate. There is no "undo".

## For developers

- `POST /api/tokens` `{ name, scope: "read" | "read_write", expiresInDays }` answers `201` with `{ token, secret }`. `GET /api/tokens` lists your tokens that are not revoked. `DELETE /api/tokens/{tokenId}` revokes one (repeating it is fine, a token that is not yours is `404`). All three need the browser session and the usual `Origin` check.
- The API only logs that a token was made or revoked, by its id: `api_token_created`, `api_token_revoked`. The secret and its hash appear in no log, error body or OpenAPI example. `last_used_at` is written at most once a minute per token.
- The guard is `HttpActorResolver` (cookie or bearer) and `TokenScopeGuard`; a new `POST` that only reads must be marked `@Reads()`, or `Read` tokens are refused on it. See [the API README](../../apps/api/README.md#api-tokens).
- The web page is `apps/web/components/api-tokens-page.tsx`. It has no Figma page; it follows `docs/design`.
