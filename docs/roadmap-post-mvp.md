# Post-MVP roadmap

> **Status:** planned on 2026-12-14 by the planner, after the MVP and the epic [#403](https://github.com/Hagrid862/Thrustq/issues/403) were merged. 43 new issues and 2 new epics (7 epics in all, five of them the old placeholders), in 15 waves, plus the open follow-up #391. Every issue can be built by an agent without Nikodem; what only Nikodem can do is at the [end](#left-for-nikodem) and in [needs-nikodem.md](needs-nikodem.md).

The issues live in GitHub until the switch date in [progress](progress-mvp.md), then in Thrustq (the importer brings them over with their `> Part of #N` line). Build state goes into [progress](progress-mvp.md) as for the MVP. The [MVP roadmap](roadmap-mvp.md) is not changed.

## How to read this

- **One issue, one worker, one pull request** into `dev`. Size S, M or L as in the MVP. Every issue states Context, Scope, Acceptance criteria, Technical notes and Dependencies, and starts with `> Part of #<epic> · Wave N`.
- **Waves** hold at most 3 issues that do not depend on each other and do not touch the same hot files, so three workers can run at once. A wave can start when the issues it needs are merged; a later wave may start early when its own dependencies are met.
- **Migrations:** at most one issue that adds a migration per wave (the last one on `dev` today is `0015_add-api-token.sql`). If two still collide, the second to merge deletes its migration, rebases and generates it again ([setup](guides/setup.md)).
- **Hot files:** `packages/shared/src/sync/registry.ts`, `mutations.ts`, `rows.ts`, the sync vectors, the numbered decisions in the sync protocol, `apps/api/src/issue-api/`, `packages/mcp`, and the generated `openapi.json` and web client. The waves keep issues that change the same one apart.
- **Rules every feature issue repeats:** a sync vector per new mutation (the #210 guard fails without one), a leak suite path and `@AllowApiToken` decision per new route (`coverage.spec.ts` fails without them), the mutations table in the data model and the next decision number in the sync protocol. An older client ignores unknown synced entities, so new tables need a local schema version bump, not a protocol version.

## Epics

| Epic | What | Issues |
| --- | --- | --- |
| [#147](https://github.com/Hagrid862/Thrustq/issues/147) Cycles | Team cycles with rollover, pages, API and MCP | [#419](https://github.com/Hagrid862/Thrustq/issues/419), [#421](https://github.com/Hagrid862/Thrustq/issues/421), [#425](https://github.com/Hagrid862/Thrustq/issues/425), [#426](https://github.com/Hagrid862/Thrustq/issues/426), [#427](https://github.com/Hagrid862/Thrustq/issues/427), [#432](https://github.com/Hagrid862/Thrustq/issues/432) |
| [#149](https://github.com/Hagrid862/Thrustq/issues/149) Advanced filters and views | Any or all, negation, more fields, the same in the API, shared views, saved group state | [#420](https://github.com/Hagrid862/Thrustq/issues/420), [#422](https://github.com/Hagrid862/Thrustq/issues/422), [#433](https://github.com/Hagrid862/Thrustq/issues/433), [#428](https://github.com/Hagrid862/Thrustq/issues/428), [#444](https://github.com/Hagrid862/Thrustq/issues/444), [#449](https://github.com/Hagrid862/Thrustq/issues/449) |
| [#148](https://github.com/Hagrid862/Thrustq/issues/148) Notifications | Inbox, subscriptions, mentions, preferences, email digest, API and MCP | [#431](https://github.com/Hagrid862/Thrustq/issues/431), [#434](https://github.com/Hagrid862/Thrustq/issues/434), [#436](https://github.com/Hagrid862/Thrustq/issues/436), [#437](https://github.com/Hagrid862/Thrustq/issues/437), [#438](https://github.com/Hagrid862/Thrustq/issues/438), [#442](https://github.com/Hagrid862/Thrustq/issues/442), [#445](https://github.com/Hagrid862/Thrustq/issues/445), [#439](https://github.com/Hagrid862/Thrustq/issues/439) |
| [#56](https://github.com/Hagrid862/Thrustq/issues/56) API and webhooks | Signed webhooks with retries, settings page; MCP gaps | [#440](https://github.com/Hagrid862/Thrustq/issues/440), [#443](https://github.com/Hagrid862/Thrustq/issues/443), [#446](https://github.com/Hagrid862/Thrustq/issues/446), [#448](https://github.com/Hagrid862/Thrustq/issues/448) |
| [#57](https://github.com/Hagrid862/Thrustq/issues/57) Import | Shared importer core, Linear, Jira | [#452](https://github.com/Hagrid862/Thrustq/issues/452), [#454](https://github.com/Hagrid862/Thrustq/issues/454), [#455](https://github.com/Hagrid862/Thrustq/issues/455), [#458](https://github.com/Hagrid862/Thrustq/issues/458) |
| [#417](https://github.com/Hagrid862/Thrustq/issues/417) Relations, sub-issues and bulk edit | Blocks, related, duplicate of; pick existing sub-issues; multi-select | [#424](https://github.com/Hagrid862/Thrustq/issues/424), [#429](https://github.com/Hagrid862/Thrustq/issues/429), [#430](https://github.com/Hagrid862/Thrustq/issues/430), [#451](https://github.com/Hagrid862/Thrustq/issues/451), [#453](https://github.com/Hagrid862/Thrustq/issues/453) |
| [#416](https://github.com/Hagrid862/Thrustq/issues/416) Hardening | Security, accessibility, review follow-ups, offline reload, search highlighting, E2E for the new screens | [#391](https://github.com/Hagrid862/Thrustq/issues/391), [#423](https://github.com/Hagrid862/Thrustq/issues/423), [#418](https://github.com/Hagrid862/Thrustq/issues/418), [#441](https://github.com/Hagrid862/Thrustq/issues/441), [#447](https://github.com/Hagrid862/Thrustq/issues/447), [#450](https://github.com/Hagrid862/Thrustq/issues/450), [#456](https://github.com/Hagrid862/Thrustq/issues/456), [#435](https://github.com/Hagrid862/Thrustq/issues/435), [#457](https://github.com/Hagrid862/Thrustq/issues/457), [#459](https://github.com/Hagrid862/Thrustq/issues/459), [#460](https://github.com/Hagrid862/Thrustq/issues/460) |

## Waves

Recommended execution order. "Needs" lists only issues from earlier waves; **M** marks the one issue of the wave that adds a migration.

| Wave | Issues | Needs |
| --- | --- | --- |
| 1 | [#419](https://github.com/Hagrid862/Thrustq/issues/419) Cycles: tables, team settings, creation **M** · [#420](https://github.com/Hagrid862/Thrustq/issues/420) Filters v2: shared model · [#418](https://github.com/Hagrid862/Thrustq/issues/418) Sessions: absolute lifetime, per-person limit | none |
| 2 | [#421](https://github.com/Hagrid862/Thrustq/issues/421) Cycles: `issue.set_cycle` · [#422](https://github.com/Hagrid862/Thrustq/issues/422) Filters v2: panel and chips · [#391](https://github.com/Hagrid862/Thrustq/issues/391) Label in name | [#419](https://github.com/Hagrid862/Thrustq/issues/419), [#420](https://github.com/Hagrid862/Thrustq/issues/420) |
| 3 | [#424](https://github.com/Hagrid862/Thrustq/issues/424) Relations: table, mutations, sync **M** · [#425](https://github.com/Hagrid862/Thrustq/issues/425) Cycles: scheduler and rollover · [#423](https://github.com/Hagrid862/Thrustq/issues/423) Figma differences from #373 | [#421](https://github.com/Hagrid862/Thrustq/issues/421) |
| 4 | [#426](https://github.com/Hagrid862/Thrustq/issues/426) Cycles: settings and picker · [#427](https://github.com/Hagrid862/Thrustq/issues/427) Cycles: cycle pages · [#428](https://github.com/Hagrid862/Thrustq/issues/428) Filters v2 in the API and MCP | [#421](https://github.com/Hagrid862/Thrustq/issues/421), [#420](https://github.com/Hagrid862/Thrustq/issues/420) |
| 5 | [#431](https://github.com/Hagrid862/Thrustq/issues/431) Notifications: tables and sync **M** · [#429](https://github.com/Hagrid862/Thrustq/issues/429) Relations: issue view and `⌘K` · [#430](https://github.com/Hagrid862/Thrustq/issues/430) Relations: prompt, export, API, MCP | [#424](https://github.com/Hagrid862/Thrustq/issues/424), [#428](https://github.com/Hagrid862/Thrustq/issues/428) |
| 6 | [#434](https://github.com/Hagrid862/Thrustq/issues/434) Notifications: producers · [#433](https://github.com/Hagrid862/Thrustq/issues/433) Filters: more fields · [#432](https://github.com/Hagrid862/Thrustq/issues/432) Cycles in the API and MCP | [#431](https://github.com/Hagrid862/Thrustq/issues/431), [#422](https://github.com/Hagrid862/Thrustq/issues/422), [#421](https://github.com/Hagrid862/Thrustq/issues/421), [#428](https://github.com/Hagrid862/Thrustq/issues/428) |
| 7 | [#436](https://github.com/Hagrid862/Thrustq/issues/436) Inbox page · [#437](https://github.com/Hagrid862/Thrustq/issues/437) Mentions: parse and notify · [#435](https://github.com/Hagrid862/Thrustq/issues/435) Editor: backslash in pasted links | [#434](https://github.com/Hagrid862/Thrustq/issues/434) |
| 8 | [#440](https://github.com/Hagrid862/Thrustq/issues/440) Webhooks: table and management **M** · [#438](https://github.com/Hagrid862/Thrustq/issues/438) Mentions: editor picker · [#439](https://github.com/Hagrid862/Thrustq/issues/439) Notifications in the API and MCP | [#437](https://github.com/Hagrid862/Thrustq/issues/437), [#434](https://github.com/Hagrid862/Thrustq/issues/434) |
| 9 | [#443](https://github.com/Hagrid862/Thrustq/issues/443) Webhooks: delivery · [#442](https://github.com/Hagrid862/Thrustq/issues/442) Subscribe and preferences page · [#441](https://github.com/Hagrid862/Thrustq/issues/441) Sync indicator in every layout | [#440](https://github.com/Hagrid862/Thrustq/issues/440), [#436](https://github.com/Hagrid862/Thrustq/issues/436) |
| 10 | [#446](https://github.com/Hagrid862/Thrustq/issues/446) Webhooks: settings page · [#445](https://github.com/Hagrid862/Thrustq/issues/445) Email digest · [#444](https://github.com/Hagrid862/Thrustq/issues/444) Shared views **M** | [#443](https://github.com/Hagrid862/Thrustq/issues/443), [#434](https://github.com/Hagrid862/Thrustq/issues/434), [#420](https://github.com/Hagrid862/Thrustq/issues/420) |
| 11 | [#449](https://github.com/Hagrid862/Thrustq/issues/449) Saved group collapse state **M** · [#447](https://github.com/Hagrid862/Thrustq/issues/447) Command menu follow-ups · [#448](https://github.com/Hagrid862/Thrustq/issues/448) MCP: label and status tools | [#422](https://github.com/Hagrid862/Thrustq/issues/422), [#439](https://github.com/Hagrid862/Thrustq/issues/439) |
| 12 | [#452](https://github.com/Hagrid862/Thrustq/issues/452) Import core · [#451](https://github.com/Hagrid862/Thrustq/issues/451) Pick existing sub-issues · [#450](https://github.com/Hagrid862/Thrustq/issues/450) List and board follow-ups | [#449](https://github.com/Hagrid862/Thrustq/issues/449) |
| 13 | [#454](https://github.com/Hagrid862/Thrustq/issues/454) Import from Linear · [#455](https://github.com/Hagrid862/Thrustq/issues/455) Jira ADF to Markdown · [#453](https://github.com/Hagrid862/Thrustq/issues/453) Bulk edit | [#452](https://github.com/Hagrid862/Thrustq/issues/452), [#450](https://github.com/Hagrid862/Thrustq/issues/450) |
| 14 | [#458](https://github.com/Hagrid862/Thrustq/issues/458) Import from Jira · [#456](https://github.com/Hagrid862/Thrustq/issues/456) Project member removal impact · [#457](https://github.com/Hagrid862/Thrustq/issues/457) Offline reload (service worker) | [#452](https://github.com/Hagrid862/Thrustq/issues/452), [#455](https://github.com/Hagrid862/Thrustq/issues/455) |
| 15 | [#459](https://github.com/Hagrid862/Thrustq/issues/459) E2E, axe and budgets for the new screens · [#460](https://github.com/Hagrid862/Thrustq/issues/460) Search: highlight matched words | [#444](https://github.com/Hagrid862/Thrustq/issues/444), [#427](https://github.com/Hagrid862/Thrustq/issues/427), [#442](https://github.com/Hagrid862/Thrustq/issues/442), [#446](https://github.com/Hagrid862/Thrustq/issues/446), [#429](https://github.com/Hagrid862/Thrustq/issues/429), [#453](https://github.com/Hagrid862/Thrustq/issues/453) |

Dependency chains, for when a wave is skipped or reordered:

- Cycles: [#419](https://github.com/Hagrid862/Thrustq/issues/419) → [#421](https://github.com/Hagrid862/Thrustq/issues/421) → [#425](https://github.com/Hagrid862/Thrustq/issues/425), [#426](https://github.com/Hagrid862/Thrustq/issues/426), [#427](https://github.com/Hagrid862/Thrustq/issues/427); [#421](https://github.com/Hagrid862/Thrustq/issues/421) + [#428](https://github.com/Hagrid862/Thrustq/issues/428) → [#432](https://github.com/Hagrid862/Thrustq/issues/432); [#421](https://github.com/Hagrid862/Thrustq/issues/421) + [#422](https://github.com/Hagrid862/Thrustq/issues/422) → [#433](https://github.com/Hagrid862/Thrustq/issues/433).
- Filters: [#420](https://github.com/Hagrid862/Thrustq/issues/420) → [#422](https://github.com/Hagrid862/Thrustq/issues/422) → [#447](https://github.com/Hagrid862/Thrustq/issues/447); [#420](https://github.com/Hagrid862/Thrustq/issues/420) → [#428](https://github.com/Hagrid862/Thrustq/issues/428); [#420](https://github.com/Hagrid862/Thrustq/issues/420) → [#444](https://github.com/Hagrid862/Thrustq/issues/444). [#449](https://github.com/Hagrid862/Thrustq/issues/449) stands alone.
- Notifications: [#431](https://github.com/Hagrid862/Thrustq/issues/431) → [#434](https://github.com/Hagrid862/Thrustq/issues/434) → [#436](https://github.com/Hagrid862/Thrustq/issues/436) → [#442](https://github.com/Hagrid862/Thrustq/issues/442); [#434](https://github.com/Hagrid862/Thrustq/issues/434) → [#437](https://github.com/Hagrid862/Thrustq/issues/437) → [#438](https://github.com/Hagrid862/Thrustq/issues/438); [#434](https://github.com/Hagrid862/Thrustq/issues/434) → [#445](https://github.com/Hagrid862/Thrustq/issues/445); [#434](https://github.com/Hagrid862/Thrustq/issues/434) → [#439](https://github.com/Hagrid862/Thrustq/issues/439).
- Webhooks: [#440](https://github.com/Hagrid862/Thrustq/issues/440) → [#443](https://github.com/Hagrid862/Thrustq/issues/443) → [#446](https://github.com/Hagrid862/Thrustq/issues/446).
- Import: [#452](https://github.com/Hagrid862/Thrustq/issues/452) → [#454](https://github.com/Hagrid862/Thrustq/issues/454); [#452](https://github.com/Hagrid862/Thrustq/issues/452) → [#455](https://github.com/Hagrid862/Thrustq/issues/455) → [#458](https://github.com/Hagrid862/Thrustq/issues/458).
- Relations: [#424](https://github.com/Hagrid862/Thrustq/issues/424) → [#429](https://github.com/Hagrid862/Thrustq/issues/429), [#430](https://github.com/Hagrid862/Thrustq/issues/430). [#451](https://github.com/Hagrid862/Thrustq/issues/451) and [#453](https://github.com/Hagrid862/Thrustq/issues/453) stand alone ([#453](https://github.com/Hagrid862/Thrustq/issues/453) after [#450](https://github.com/Hagrid862/Thrustq/issues/450), same selection code).
- Standalone: [#460](https://github.com/Hagrid862/Thrustq/issues/460), [#423](https://github.com/Hagrid862/Thrustq/issues/423), [#418](https://github.com/Hagrid862/Thrustq/issues/418), [#456](https://github.com/Hagrid862/Thrustq/issues/456), [#435](https://github.com/Hagrid862/Thrustq/issues/435), [#457](https://github.com/Hagrid862/Thrustq/issues/457), #391, [#440](https://github.com/Hagrid862/Thrustq/issues/440), [#452](https://github.com/Hagrid862/Thrustq/issues/452), [#431](https://github.com/Hagrid862/Thrustq/issues/431), [#424](https://github.com/Hagrid862/Thrustq/issues/424), [#419](https://github.com/Hagrid862/Thrustq/issues/419), [#420](https://github.com/Hagrid862/Thrustq/issues/420), [#449](https://github.com/Hagrid862/Thrustq/issues/449).

## Decisions

Product rules decided by the planner for this plan. Issues cite them by number; a worker who needs a rule that is not here writes it as an open point in the pull request. Each rule moves into the product or architecture document named by its first issue.

### Cycles (#147)

Written out, with the layout of the dates and the open points: [cycles](product/cycles.md).

- **P1.** A cycle belongs to one team. An owner turns cycles on per team in team settings, with a length of 1 to 4 weeks and a start day. Thrustq keeps the current cycle and the next two. Cycles are numbered per team (Cycle 1, 2, …) and may have a name. Start and end are whole days in UTC.
- **P2.** An issue is in at most one cycle, and only in a cycle of the team that owns its project. Any member who can see the issue sets it. Moving the issue to a project of another team clears its cycle, recorded in Activity (like D9 for the assignee).
- **P3.** When a cycle ends, its issues that are not Done or Canceled move to the next cycle (rollover), by a pg-boss job. Activity has a person on every entry (`actor_id` is required), so, as for D9, the entry names the person whose action caused it: the owner who last changed the team's cycle settings. It has its own kind (`cycle_rollover`) and reads "Moved to Cycle 5 (rollover)", not as that owner's own change. No new column on `activity`, no protocol change. Turning cycles off keeps past cycles readable and removes upcoming cycles that have no issues.

### Filters and views (#149)

- **P4.** Filters v2: the whole filter matches **all** or **any** of its conditions, and each condition can be negated ("is not", "is none of", "is empty"). No nested groups (calm UI). Old URLs and saved views keep working, read as "all" without negation. The web app and the issue API use the same model.
- **P5.** A saved view can be shared with its team. Only its creator edits, shares or deletes it. Team members see it; issues in it still follow the permission rule.
- **P6.** The collapsed groups of the issue list are saved per account, as designed in [group collapse state](architecture/group-collapse-state.md) (#41).

### Notifications (#148)

- **P7.** A notification belongs to one person (user scope, like saved views) and shows in the **Inbox**. Types: assigned to you, mentioned, new comment on an issue you are subscribed to, status change of an issue you are subscribed to. You are subscribed to issues you created, are assigned to, commented on or were mentioned in, and can subscribe or unsubscribe by hand (a manual unsubscribe wins). Your own changes never notify you. The "new" marker (D24) stays.
- **P8.** Visibility is checked when a notification is made and when it is read: a notification about an issue you can no longer see never shows. A mention notifies only a person who can see the issue, and the mention picker lists only them.
- **P9.** A mention is stored in Markdown as `[@Name](mention:<user id>)` and shown with the person's current name.
- **P10.** A notification is unread or read; "Mark all as read" exists. The cleanup job deletes notifications older than 90 days.
- **P11.** Email goes through the existing mail module (Resend in production, #78): a digest of notifications still unread after 15 minutes, at most one email per person per 15 minutes. Per type an in-app and an email switch; email defaults on for "assigned" and "mentioned", off for the others. Every email has a one-click unsubscribe. No push in P11 itself; [#704](https://github.com/Hagrid862/Thrustq/issues/704) later added optional [web push](guides/setup.md#web-push), off unless the server has VAPID keys. Native push comes with the native apps.

### Webhooks and API (#56)

- **P12.** Owners manage webhooks in workspace settings. A webhook covers the workspace or one team and a chosen list of events (`issue.created`, `issue.updated`, `issue.moved`, `comment.created`, `comment.updated`, `comment.deleted`). It acts with its creator's visibility, checked at delivery time, like a token. If the creator stops being an owner or a member, the webhook is disabled.
- **P13.** Delivery is at least once, from the change log, signed with HMAC-SHA256 (`Thrustq-Signature: t=…,v1=…`), retried with backoff for about 24 hours. After 20 events in a row fail every attempt, the webhook is disabled and the owners get an email. An SSRF guard allows only public addresses, checked on the resolved address at every attempt, `https` only in production, no redirects.
- **P14.** The signing secret is shown once (create and rotate). It is stored encrypted with a key derived from `SIGN_IN_CODE_SECRET`, so production needs no new variable; rotating that variable means rotating every webhook secret.

Decided by the owner on 2026-12-22 ([#527](https://github.com/Hagrid862/Thrustq/issues/527)), adding to P12 and P13:

- **The delivery log is kept 30 days.** The cleanup job deletes `webhook_delivery` rows older than that.
- **A webhook turned off because its creator stopped being an owner** is revived by another owner turning it on, and that owner becomes its creator: from then on it acts with their visibility. A webhook whose creator is an owner when it is turned on keeps that creator.
- **A URL with a username or a password** (`https://user:pw@host`) is refused when it is saved.

### Relations and bulk edit

- **P15.** Relations: **blocks** (shown as "blocked by" on the other side), **related**, **duplicate of**. Allowed across projects and teams. A relation shows only to people who can see both issues. "Mark as duplicate of" also cancels the issue (since #708 it gives it the status Duplicate, [triage](product/triage.md#duplicate)). Relations join Copy prompt (D26), the export, Activity, the issue API and the MCP.
- **P16.** Bulk edit: several issues can be selected in a list or board (`X`, `Shift+J/K`, `Shift+click`, `⌘A`) and changed at once with the usual keys and commands; each change is the normal mutation per issue, so offline and permissions work as for one issue. No undo. [#702](https://github.com/Hagrid862/Thrustq/issues/702) adds the due date, cycle, parent and subscription to the commands of the marked issues; they have no keys.

### Import

- **P17.** Importers are command-line scripts like the GitHub importer (#407), run by a person with their own source credentials, which are never stored. They are built and tested on recorded fixtures, so no account is needed to build them; running them for real is Nikodem's step. An in-app import screen for GitHub and Linear was added on 2026-12-31 ([guide](guides/import-in-app.md)): it keeps the token encrypted only while the import is open; the scripts stay.

### Hardening

- **P18.** From [#373](https://github.com/Hagrid862/Thrustq/issues/373): fixed to match Figma: the issue title and description inset and the auth preview cards ([#423](https://github.com/Hagrid862/Thrustq/issues/423)). Kept as built: the "Create issue" button in the header (no "More" menu has content yet), the sidebar team row as a link with its actions, the always visible sidebar toggle, the group header "+" hidden on phones, and the team and project settings form layout. Left to Nikodem: the pixel comparison of the frames #373 did not reach. The sign-in wording, first left to Nikodem too, was decided on 2026-12-22: the sign-in screen keeps the app's words, not Figma's ([components.md](design/components.md#onboarding-members-and-settings-29)).
- **P19.** From the [security review](guides/security-review-mvp.md): a session ends 90 days after it was created however often it is used, and signed-in routes have a per-person limit (600 requests a minute by default). The first-user rule (D17) stays Nikodem's decision.
- **P20.** #391: the group header's name starts with its visible text ("In Progress 0 issues"), the shortcut hint of the create dialog chips moves out of the button's text content, and the axe rule `label-content-name-mismatch` is turned on again.

### Not planned

- **Issue templates, custom workflows and custom fields:** non-goals in the [MVP scope](product/mvp-scope.md) ("the configuration maze Thrustq exists to avoid").
- **Web push and native push:** see P11.
- **A hosted remote MCP server, OAuth apps, more token scopes:** not needed while agents use the local server (#403).
- **Unarchiving projects:** a product decision for Nikodem (below). Deleting issues was decided later and built in [#697](product/issue-lifecycle.md).
- **Native apps, public sign-up, billing:** Later in the MVP scope and need Nikodem. (Several workspaces per user was built later, [#716](https://github.com/Hagrid862/Thrustq/issues/716).)

## Left for Nikodem

Nothing here blocks the waves. Details are in [needs-nikodem.md](needs-nikodem.md#post-mvp-plan).

- Decide: whether issues of an archived project leave My issues and search, and whether archived projects can be listed and unarchived; the first-user rule (D17).
- Look: the new screens have no Figma frames (inbox, cycles, webhooks, notification settings, relations, bulk bar, filter controls). Draw them or accept the build; the remaining pixel comparison of #373 needs the Figwright plugin open.
- Run: the Linear and Jira importers against real accounts, with your own keys, if you want that data.
- Production: nothing new. Email notifications use the Resend setup of #78; webhooks derive their key from `SIGN_IN_CODE_SECRET`.
