# MVP build progress

> Kept by the orchestrator. Order and dependencies: [MVP roadmap](roadmap-mvp.md). Things only Nikodem can do: [needs-nikodem.md](needs-nikodem.md).
>
> **Last updated:** 2026-12-08

Workflow: one branch and one pull request per issue into `dev`, merged by the orchestrator when CI is green, branch deleted after the merge. `main` is never touched.

## Done

| Order | Issue | Pull request | Notes |
| --- | --- | --- | --- |
| 001 | #58 Merge the setup pull requests | #43, #44, #45 | #42 (sync spike) closed without merging; result is in ADR 0002, branch `spike/31-sync-engine` kept as reference |
| 002 | #59 Data model and permission rule | #225 | `docs/architecture/data-model.md` |
| 003 | #60 API skeleton | #226 | |
| 011 | #68 Design tokens in code | #227 | Values from `tokens.md`, not compared with the Figma file |

## In progress

| Order | Issue | Branch |
| --- | --- | --- |
| 004 | #61 Drizzle, migrations and the database test harness | `feat/61-drizzle-migrations` |
| 008.1 | #150 Sync protocol spec document | `feat/150-sync-protocol-spec` |
| 012.1 | #158 Button, icon button, keycap, segmented control | `feat/158-buttons-keycap-segmented` |

## Blocked

None.

## Needs Nikodem

| Order | Issue | State |
| --- | --- | --- |
| 021 | #78 Resend account, sender domain and API key | Waiting for Nikodem; development continues on the local mail transport |
| 084 | #141 Deploy to Railway | Waiting for Nikodem; only the release issues depend on it |
