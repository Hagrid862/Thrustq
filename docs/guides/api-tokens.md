# API tokens

> Issue: [#404](https://github.com/Hagrid862/Thrustq/issues/404), part of the epic [#403](https://github.com/Hagrid862/Thrustq/issues/403) (plan Thrustq in Thrustq). The design follows [sessions in ADR 0003](../architecture/decisions/0003-backend-and-database.md); the table is in the [data model](../architecture/data-model.md#api_token); the review is in the [security review](security-review-mvp.md#api-tokens-added-with-404).

A personal access token is a credential for a script, an AI agent or the MCP server: something that is not a browser with the session cookie. It acts as you, with the access you chose when you made it, until it expires or you revoke it.

## Make a token

1. Open the workspace menu (the workspace name at the top of the sidebar) and choose **Settings**, then **API tokens**. Every member has the page: the tokens are yours, not the workspace's.
2. Press **Create token**. Name it for what uses it ("Claude on my laptop"), choose the access (**Read only**, the default, or **Read and write**) and when it expires (7, 30, 90 or 365 days; 30 is chosen), and press **Create token**.
3. Copy the token from the same dialog. **It is shown once.** Thrustq keeps only a hash of it, so nobody, you included, can show it again. A lost token needs a new one. Only **Done** closes that step (`Esc` and a click outside do nothing), so a stray key can't lose it.

A token looks like `tq_pat_` followed by 43 characters. The prefix is public on purpose: secret scanners can find a token that was committed by mistake, and it says what kind of credential it is.

Send it in the `Authorization` header:

```bash
curl https://thrustq.example.com/api/tokens/self -H 'Authorization: Bearer tq_pat_…'
```

Keep it in an environment variable or a secret store, never in a repository, a chat or a log.

You can have at most **20 active tokens** (not revoked and not expired); the 21st is refused with `409` until you revoke one. Making tokens is also limited to 20 an hour.

## What a token can reach

Tokens are **deny-by-default**. A request with `Authorization: Bearer` is refused with `403 forbidden` on every route unless that route opted in with `@AllowApiToken(...)`. Three routes are for the token itself; the rest are the [issue endpoints](api.md) of [#405](https://github.com/Hagrid862/Thrustq/issues/405) and [everything around issues](api.md#everything-around-issues) of [#713](https://github.com/Hagrid862/Thrustq/issues/713):

| Route | Opens to |
| --- | --- |
| `GET /api/auth/me` | any valid token: who the token acts as |
| `GET /api/tokens/self` | any valid token: its own `name`, `scope`, `expiresAt`, `lastUsedAt` (never the secret) |
| `DELETE /api/tokens/self` | any valid token: revokes itself and nothing else (what a client's sign-out calls) |
| `GET /api/workspaces/{workspaceId}/issues`, `…/teams`, `…/projects`, `…/members`, `…/labels`, `…/statuses`, `…/cycles`, `…/notifications`, `…/search`, `GET /api/issues/{idOrKey}` with `…/comments` and `…/activity` | any valid token (**read**) |
| `POST /api/workspaces/{workspaceId}/issues`, `POST /api/workspaces/{workspaceId}/labels`, `PATCH /api/issues/{idOrKey}`, `POST` and `DELETE` on `/api/issues/{idOrKey}/labels` and `…/relations`, `POST …/comments`, `POST /api/notifications/read` | a token made with **Read and write** |
| Initiatives, documents, projects, milestones, project updates, teams, team and project members, cycles, labels, templates, saved views, dashboards, files and the trash ([the list](api.md#everything-around-issues)) | reads with any valid token, writes with **Read and write** |

Everything else stays with the browser session: the sync protocol (pull and push), the workspace export, invitations, workspace roles and removing people from the workspace, changing who sees a team or project, webhooks and integrations (an owner manages them with the session, [#440](https://github.com/Hagrid862/Thrustq/issues/440)), creating a workspace, the impact routes, emptying the trash, sign-in and sign-out, and `/api/tokens` itself. **A token can't create or list tokens, or revoke another one** (only itself, `DELETE /api/tokens/self`), so a leaked token can't mint a longer-lived one. A `Read and write` token does with content what you can do with it: it creates, changes, archives and deletes issues, documents and the other rows above, and, where your role allows it, changes a team's workflow settings, statuses and cycles. If you are an owner or admin it also makes projects and teams, archives projects, changes who of the workspace is in a team or private project, and deletes and merges labels. It can't bring anyone into the workspace, holds no secret and sends no data anywhere.

The scope narrows an opted-in route: `read` is any valid token, `read_write` asks for a token made with that scope (a `read` token gets `403 "This API token can only read"`). The route says which it wants; it is never guessed from the HTTP method. A client that wants to know what its token may do asks `GET /api/tokens/self` and reads `scope`, instead of parsing messages.

A token **never has more access than you**. Inside a route that opted in, your workspace membership, role, private projects and the rest of the permission rule are checked on every request, as for your browser: nothing is cached per token. If you lose access to a project or a team, the token loses it on its next request. If you are removed from its workspace, or leave it, the token is revoked: joining again does not bring it back.

**A token is for one workspace**, the one you make it in (#716). Everything else is `404` for it, your other workspaces too: make one token per workspace a script works in. The tokens page lists all of yours with their workspace. Sign-out does not revoke tokens: revoke them on the tokens page. A token needs an existing account, so it does not bypass `SIGN_IN_ALLOWLIST` or the invitation rule. Deleting the account or the workspace deletes its tokens.

## Expiry

Every token expires: 1 to 365 days (the page offers 7, 30, 90 and 365; there is no token that never expires). When one expires, make a new one. An expired or revoked token shows in the list (as **Expired**) until it is cleaned up 30 days later.

## What `401`, `403` and `429` mean

| Answer | When |
| --- | --- |
| `401 unauthorized` | A malformed, unknown, revoked or expired token, and any bearer value that does not start with `tq_pat_`. One body for all of them, the same as for the cookie, so a caller can't tell which. A bearer header never falls back to the cookie. |
| `403 forbidden` | The route is not open to tokens ("This route needs a browser session, not an API token"; nothing is looked up), or the token is `read` and the route needs `read_write` ("This API token can only read"). |
| `429 rate_limited` | Too many failed lookups: 30 in 5 minutes per client address, 10 in 5 minutes for the same presented value. `Retry-After` says when. Only failures count; a working token is never slowed down by them. Separately, more than 600 requests a minute from one person, with all tokens and the web app together ([API limits](api.md#limits)). |

The [hosted MCP endpoint](mcp.md#hosted-connect-to-the-address), `POST /api/mcp`, takes a token and nothing else: a tool call there is a request to the API with that same token, so it can do what the token can do and no more.

A token request needs no `Origin` (curl, Node and MCP clients send none). A foreign `Origin` on a `POST`, `PUT`, `PATCH` or `DELETE` is `403` before anything is looked up: tokens are not for browser pages, and the API has no CORS. The web app itself never sends an `Authorization` header.

## Revoke a leaked token

1. Sign in to the web app, open **API tokens** and press **Revoke** next to the token, then confirm. It stops working on its next request. You don't need to know the secret: tokens are listed by name.
2. If you don't know which one leaked, revoke them all and make new ones. Check **Last used** first: a token that shows a use you don't recognise was probably used by someone else. A `Read and write` token may have changed issues, comments, labels and assignees that stay after the revoke: look at the Activity of the issues it touched (the actor is you) and at **Members** and the pending invitations. Tokens can't invite anyone to the workspace or change roles, so those need no check for a token. A token of an owner or admin can change who is in a team or private project: check those lists too.
3. Also remove the secret from where it leaked (rewrite the history, rotate the chat, delete the log line). Revoking makes the secret useless, but it is still a secret that belonged to you.

Revoking is final and immediate. There is no "undo".

## For developers

- `POST /api/tokens` `{ name, scope: "read" | "read_write", expiresInDays }` answers `201` with `{ token, secret }` (`Cache-Control: no-store`), the only time the secret is ever sent. `GET /api/tokens` lists your tokens that are not revoked. `DELETE /api/tokens/{tokenId}` revokes one (repeating it is fine, a token that is not yours is `404`). `GET /api/tokens/self` is the calling token's metadata and `DELETE /api/tokens/self` revokes the calling token (`404` for a cookie request; the [mobile app](mobile.md) signs out with it). The first three need the browser session and the usual `Origin` check.
- Only the SHA-256 of the whole token (prefix included) is stored, as 32 bytes, looked up by its unique value and compared in constant time. `last_used_at` is written at most once a minute per token.
- The log has `api_token_created`, `api_token_revoked` (by id) and `api_token_rate_limited`. The secret, the `Authorization` header and any hash appear in no log, error body or OpenAPI example. Examples use the placeholder `tq_pat_…`.
- A route opens to tokens with `@AllowApiToken('read' | 'read_write')` on the method, never on the class, and an entry with the same reach in `apps/api/src/leak-suite/paths.ts`; the issue endpoints do (see [the issue API](api.md)). `leak-suite/token-reach.spec.ts` fails if the two disagree with each other or with the OpenAPI contract, and sends a token to every route that is not open to prove each answers `403` and changes nothing. See [the API README](../../apps/api/README.md#api-tokens).
- A later "deactivate a person" feature must revoke that person's tokens. There is no such state today, and deleting a user deletes their tokens (`ON DELETE CASCADE`).
- The web page is `apps/web/components/api-tokens-page.tsx`. It has no Figma frame; it follows `docs/design`.
