# Thrustq documentation

This folder is the source of truth for product, architecture and design decisions. Documents are plain Markdown, versioned together with the code.

## Structure

| Folder | Contents |
| --- | --- |
| [`product/`](product/) | MVP scope, user flows, glossary |
| [`architecture/`](architecture/) | Tech stack, data model, sync and offline |
| [`architecture/decisions/`](architecture/decisions/) | ADRs: one decision per file |
| [`design/`](design/) | Design tokens, guidelines. Design source: [Figma file](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq) |
| [`guides/`](guides/) | Local setup, conventions, release process |

Folders are created when the first document lands in them.

## Conventions

- **One topic per file.** Short, scannable, linked from here.
- **File names** are lowercase kebab-case (`mvp-scope.md`).
- **ADRs** are numbered: `0001-short-title.md`. Each states context, options considered, decision and consequences. Superseded ADRs are kept and marked as such.
- **Issues ↔ docs.** Planning issues end with a document in this folder (or a Figma link). The issue links to the document, and the document links back to the issue. Issues are in GitHub until the switch date and in Thrustq after it (`#123` is a GitHub issue, `WEB-42` a Thrustq key): [how work is tracked](guides/setup.md#how-work-is-tracked).
- **Language:** English.

## Index

- Roadmap: [MVP roadmap](roadmap-mvp.md) (#46): the ordered issues to the MVP, with dependencies (frozen when planning moves to Thrustq). After the MVP: [post-MVP roadmap](roadmap-post-mvp.md): epics, waves of at most 3 issues, and the product decisions P1 to P20. Build state and where the issues live: [progress](progress-mvp.md). What only Nikodem can do: [needs-nikodem](needs-nikodem.md)
- Release: [release checklist, rollback, smoke test and the proof of each success criterion](guides/release.md) (#145)
- [The release after 2026-12-23: notes, variables and checklist](releases/2026-12-release.md)
- Product: [MVP scope](product/mvp-scope.md) (#7), [user flows](product/user-flows.md) (#8), [glossary](product/glossary.md) (#9), [platform differences](product/platform-differences.md) (#13), [cycles](product/cycles.md) (#147, post-MVP), [issue lifecycle: trash, archive, duplicate](product/issue-lifecycle.md) (#697), [labels and label groups](product/labels.md) (#697), [issue templates and recurring issues](product/issue-templates.md) (#703), [estimates](product/estimates.md) (#702, post-MVP), [initiatives and timeline](product/initiatives.md) (#709, post-MVP), [workflow statuses per team](product/statuses.md) (#714, post-MVP), [triage and SLA](product/triage.md) (#708, post-MVP), [insights and dashboards](product/insights.md) (#711, post-MVP), [documents](product/documents.md) (#710, post-MVP), user model (#10): see the [data model](architecture/data-model.md)
- Architecture: [decision records](architecture/decisions/README.md), [ADR 0001: native apps approach](architecture/decisions/0001-native-apps-approach.md) (#11), [ADR 0002: offline and sync model](architecture/decisions/0002-offline-and-sync-model.md) (#12), [ADR 0003: backend and database](architecture/decisions/0003-backend-and-database.md) (#30), [data model and permission rule](architecture/data-model.md) (#59), [permissions: roles, public teams and sub-teams](architecture/permissions.md) (#715), [sync protocol](architecture/sync-protocol.md) (#150), [saved group collapse state](architecture/group-collapse-state.md) (#41, post-MVP)
- Design: [Figma file](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), [overview](design/README.md), [tokens](design/tokens.md) (#14), [layout and responsive rules](design/layout.md) (#17), [accessibility](design/accessibility.md) (#18), [accessibility checklist](design/accessibility-checklist.md) (#218), [components](design/components.md) (#16), [icons](design/icons.md)
- Guides: [setup, CI and deployment](guides/setup.md) (#32), [the dev environment behind Cloudflare Access](guides/dev-environment.md), [export workspace data](guides/workspace-export.md) (#133), [import from GitHub and Linear in the app](guides/import-in-app.md) (#57), [CSV export and import](guides/csv.md) (#712), [access leak suite](guides/leak-suite.md) (#135), [performance and the bundle budget](guides/performance.md) (#139, the digest scan #500), [security review of the MVP](guides/security-review-mvp.md) (#223), [API tokens](guides/api-tokens.md) (#404), [issue API for tokens and agents](guides/api.md) (#405), [webhooks: what is sent and how to check it](guides/webhooks.md) (#443), [import the GitHub issues](guides/import-github.md) (#407), [import a Linear workspace](guides/import-linear.md) (#454), [import a Jira Cloud site](guides/import-jira.md) (#458), [database backups and the restore drill](guides/backups.md) (#144), [monitoring: error tracking, uptime, logs, alerts and the runbook](guides/monitoring.md) (#143), [MCP server for issues](guides/mcp.md) (#406), [the mobile app](guides/mobile.md), [offline shell: reload without a connection](guides/offline-shell.md) (#457), [GitHub integration: links, status automation, branch names](guides/github.md) (#693; GitLab #707), [GitHub App: issue sync, pull request comments, checks](guides/github-app.md) ([plan](architecture/github-app.md)), [Sentry alerts make issues](guides/sentry.md) (#707), [how work is tracked and the pull request check](guides/setup.md#how-work-is-tracked) (#408), [production variables](guides/setup.md#production-variables) and [the post-deploy smoke test](guides/setup.md#smoke-test) (#142)
