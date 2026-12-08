# MVP build progress

> Kept by the orchestrator. Order and dependencies: [MVP roadmap](roadmap-mvp.md). Things only Nikodem can do: [needs-nikodem.md](needs-nikodem.md).
>
> **Last updated:** 2026-12-08, paused at Nikodem's request (30 pull requests merged)

Workflow: one branch and one pull request per issue into `dev`, merged by the orchestrator when CI is green, branch deleted after the merge. `main` is never touched.

## Done

| Order | Issue | Pull request | Notes |
| --- | --- | --- | --- |
| 001 | #58 Merge the setup pull requests | #43, #44, #45 | #42 (sync spike) closed without merging; result is in ADR 0002, branch `spike/31-sync-engine` kept as reference |
| 002 | #59 Data model and permission rule | #225 | `docs/architecture/data-model.md` |
| 003 | #60 API skeleton | #226 | |
| 011 | #68 Design tokens in code | #227 | Values from `tokens.md`, not compared with the Figma file |
| 004 | #61 Drizzle, migrations and the database test harness | #228 | Railway `preDeploy` not verified until #141 |
| 005 | #62 Schema: users, workspace, teams, projects | #231 | |
| 008.1 | #150 Sync protocol spec document | #230 | `docs/architecture/sync-protocol.md`, protocol version 1 |
| 012.1 | #158 Button, icon button, keycap, segmented control | #229 | Not compared with Figma by eye |
| 012.2 | #159 Avatar, status and priority icons, chips | #232 | Not compared with Figma by eye |
| 047.1 | #185 Safe Markdown renderer | #234 | |
| — | Review follow-ups for the foundation PRs | #235 | Findings of the automated reviews |
| 006 | #63 Schema: issues, aliases, labels, comments, activity | #239 | |
| 007 | #64 Visibility views and permission service | #242 | Checks don't lock rows; #153 decides the locking |
| 008.2 | #151 Sync zod schemas, mutation registry, test vectors | #236 | No runner executes the vectors until #152–#157 |
| 013.1 | #160 Headless library (Base UI), inputs, field, checkbox, toggle | #237 | |
| 013.2 | #161 Generic picker | #243 | `J`/`K` not supported in pickers (focus is in the filter); docs corrected |
| 015 | #72 Toast, skeleton, empty and error states | #238 | First-run empty state and optimistic-success announcement not built |
| 016 | #73 Web API client and route protection | #240 | No page is gated until #169 and #82 |
| 017.1 | #164 Local database (Dexie) | #245 | Multi-tab lock left to #166–#168 |
| 022 | #79 Mail module | #241 | Production needs `RESEND_API_KEY` and `EMAIL_FROM` to start |
| — | Review follow-ups for the sync schemas | #244 | |
| 009.1 | #152 Change log, workspace counter, change writer | #248 | |
| 014.1 | #162 Overlay layer: popover, tooltip, confirmation dialog | #246 | Checked in headless Chromium |
| 023.1 | #171 Sign-in request endpoint | #247 | Rate limits (#172) must land before any deploy |
| — | Flaky API test teardown | #252 | Pools are closed before the test database is dropped |
| 017.2 | #165 In-memory indexes and reactive selectors | #249 | |
| 014.2 | #163 Dropdown and context menu | #250 | Keyboard users cannot read `disabledReason`; needs a design decision |
| 009.2 | #153 Push endpoint and mutation handler framework | #251 | Review notes (global 4 MB body limit, 400 before 401, test actor switch, membership per mutation) go into #154 |
| — | Review follow-ups for the store, menu and test pool | #253 | |
| 019.1 | #169 Shell C layout, routes, Not found, error boundary | #254 | Not compared against Figma |
| 023.2 | #172 Sign-in rate limits | #255 | Production needs `TRUSTED_PROXY_HOPS` (1 on Railway) |
| 009.3 | #154 Push batch semantics, push vectors, first handlers | #256 | |
| 019.2 | #170 Sidebar collapse, peek, tablet overlay, phone drawer | #257 | Not compared against Figma |
| 024 | #81 Sign-in confirmation and sessions | #258 | Session row cleanup belongs to the cleanup job |
| 018.1 | #166 Sync engine: mutate, shared mutators, queue | #259 | Offline issue has number 0 until the server answers |
| 010.1 | #155 Pull endpoint: cursor, visibility, version | #260 | First sync is unbounded until #156 |
| 020 | #77 Shortcut registry and selection model | #261 | Not tested on non-US keyboards, Windows, screen readers |
| 025 | #82 Session guard, Origin check, me, sign-out | #262 | A request with no `Origin` passes; tighten with a token client |
| — | Review follow-ups: shortcut double binding, reportError guard, timing tests | #263 | |
| 026.1 | #173 Auth layout and sign-in email screen | #264 | Not compared against Figma; copy is the worker's; tablet uses the phone layout |
| 028 | #85 Workspace API: create, rename, first team, Triage | #265 | Rules for who may create, slug and prefix to review |
| 026.2 | #174 Code entry, resend link, magic-link page | #266 | Not compared against Figma |
| 010.2 | #156 Pull: purge, bootstrap, reset, redacted references | #267 | |
| 029 | #86 First run: name the workspace | #268 | Address and prefix not editable (F1 has one field); `?first-run` flag until #108; Create buttons do nothing until #105 / #181 |
| 010.3 | #157 Pull scopes, leak tests, first-sync budget | #269 | First sync stays one answer without paging (decision 31) |
| 018.2 | #167 Sync engine: pull loop, rebase, bootstrap, reset | #270 | Read-only until `/api/auth/me` confirms the person (decision 34) |
| 030 | #87 Teams API | #271 | |
| 031 | #88 Projects API: create, rename | #272 | Flow docs: `WEB2` prefix suggestion and preselected creator do not fit the rules |
| 032.1 | #175 Private project members: add, remove | #273 | Remove dialog's unassign count (F15) has no issue yet |
| 047.2 | #186 Multi-line Markdown editor | #274 | `readOnly` not respected yet (follow-up); shortcuts, max height and preview default to review |
| 018.3 | #168 Sync engine: rejections, backoff, 401, sync status | #275 | A sync error shows as the offline line |
| 039.1 | #183 Background jobs: pg-boss, worker, cleanup | #276 | After the first deploy check the log for `Job runner started` |

## In progress

Nothing. Stopped for the night on 2026-12-08; no open pull requests, no unfinished worker.

Next, in order: #176 (make private / public with the impact dry run), #177 and #178 (organization data in sync and the local copy), #84 (sign out and local data removal), #91 (sidebar data), #94 (workspace members API), #184 (invitations), #100 (issue creation).

Follow-ups collected from reviews, for one small pull request:

- Markdown editor: `readOnly` is not respected by shortcuts, list continuation and link paste; link paste does not escape `)` or `]`.
- Sync notices: a comment change whose comment was purged says "this comment was deleted" where the person lost access.
- Config: `CLEANUP_CRON` is validated only as five fields; a wrong expression crashes at start with a pg-boss stack trace.
- First run: the Create issue and Create project buttons look live but do nothing until #105 and #181.

## Blocked

None.

## Open points for the review at the end

- UI components have not been compared with Figma by eye; a visual pass with screenshots is planned after #162 and #163.
- Umbrellas closed so far: #65, #69, #70.

## Needs Nikodem

| Order | Issue | State |
| --- | --- | --- |
| 021 | #78 Resend account, sender domain and API key | Waiting for Nikodem; development continues on the local mail transport. Must be done before #141: the production API does not start without the two variables |
| 084 | #141 Deploy to Railway | Waiting for Nikodem; only the release issues depend on it |
