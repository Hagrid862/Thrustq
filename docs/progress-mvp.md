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

## In progress

Paused on 2026-12-08 at Nikodem's request. Workers were stopped; nothing is waiting to be merged. On restart: continue each item from its branch or worktree, do not start over.

| Order | Issue | Pull request | State when paused |
| --- | --- | --- | --- |
| 023.2 | #172 Sign-in rate limits | none | Branch `feat/172-sign-in-rate-limits` is pushed (four commits); a merge of dev exists only in the local worktree `work/172`. Left: check against the issue, migration number, security review, open the pull request |
| 019.1 | #169 Shell C layout, routes, Not found, error boundary | none | Worker stopped mid-task; uncommitted work in the local worktree of `feat/169-shell-layout` (not pushed) |
| 009.3 | #154 Push batch semantics and the push vectors | none | Worker stopped at the start; nothing written yet. The brief includes the review notes from #251 |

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
