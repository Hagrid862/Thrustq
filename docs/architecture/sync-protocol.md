# Sync protocol

> Issue: [#150 Sync protocol spec document](https://github.com/Hagrid862/Thrustq/issues/150) · Parent: [#65](https://github.com/Hagrid862/Thrustq/issues/65) · Builds on: [ADR 0002](decisions/0002-offline-and-sync-model.md), [data model](data-model.md), [API errors](../../apps/api/README.md#errors), [ADR 0001](decisions/0001-native-apps-approach.md)
>
> **Status:** implemented. **Protocol version 1.** Implemented by the shared schemas and test vectors ([#151](https://github.com/Hagrid862/Thrustq/issues/151)), server push ([#152](https://github.com/Hagrid862/Thrustq/issues/152)–[#154](https://github.com/Hagrid862/Thrustq/issues/154)), server pull ([#155](https://github.com/Hagrid862/Thrustq/issues/155)–[#157](https://github.com/Hagrid862/Thrustq/issues/157)), the web sync engine ([#164](https://github.com/Hagrid862/Thrustq/issues/164)–[#168](https://github.com/Hagrid862/Thrustq/issues/168)) and later the Swift client.

The wire contract between a client and the API for keeping a local copy in sync: two endpoints, every field of every message, what the server does with them and what the client must do with the answer. Two implementers who read only this document and the [data model](data-model.md) must produce clients and servers that work together.

The model behind it (what works offline, the conflict rules, the access-loss guarantee) is fixed in [ADR 0002](decisions/0002-offline-and-sync-model.md). Tables, scope columns and mutation names are fixed in the [data model](data-model.md). This document adds the messages and their exact meaning. Where the earlier documents left something open, it decides, and lists it under [Decisions made here](#decisions-made-here).

**MUST**, **MUST NOT** and **SHOULD** are used as in RFC 2119. Nothing here assumes a programming language: types are JSON types, and the examples are plain JSON.

**In code**, this document is the zod schemas and the mutation registry in [`packages/shared/src/sync`](../../packages/shared/src/sync), which are also the `Sync*` components of the OpenAPI contract, and the [test vectors](#test-vectors). A unit test checks every JSON example below against those schemas, so a change here that the schemas don't follow fails the build.

## Contents

- [Conventions](#conventions)
- [Overview](#overview)
- [Every request](#every-request)
- [Pull](#pull): [request](#pull-request), [what the server does](#what-the-server-does-on-pull), [rows on the wire](#rows-on-the-wire), [responses](#pull-responses), [what the client does](#what-the-client-does-with-a-pull)
- [Push](#push): [request](#push-request), [batch semantics](#batch-semantics), [responses](#push-responses), [what the client does](#what-the-client-does-with-push-results)
- [Mutations](#mutations): [arguments and results](#arguments-and-results), [order of checks](#order-of-checks), [no-ops](#no-ops)
- [Rejection codes](#rejection-codes) with an example each
- [Request errors](#request-errors) with an example each
- [Client obligations](#client-obligations): [local database](#the-local-database), [queue](#the-queue), [description saves and drafts](#description-saves-and-drafts), [optimistic changes](#optimistic-changes), [dangling mutations](#dangling-mutations), [a refused change](#a-refused-change)
- [Versioning](#versioning)
- [Coverage of ADR 0002](#coverage-of-adr-0002): [conflict table](#conflict-table), [access-loss guarantee](#access-loss-guarantee)
- [Test vectors](#test-vectors)
- [Decisions made here](#decisions-made-here)
- [Left open](#left-open)

## Conventions

- **Transport.** HTTPS, `POST`, request and response bodies are JSON in UTF-8 with `Content-Type: application/json`, except a [first sync asked for as lines](#a-first-sync-as-lines). Responses MAY be compressed (`Content-Encoding: gzip`) when the client sends `Accept-Encoding`.
- **Field names** in protocol messages and rows are `snake_case`, the column names of the [data model](data-model.md). The one exception is the API-wide error body (`apiErrorSchema`), which keeps its `requestId`.
- **Strict requests, lenient responses.** The server rejects unknown keys in a request. A client MUST ignore keys it doesn't know in a response, and changes for entities it doesn't know (see [Versioning](#versioning)).
- **Optional and null.** "Optional" means the key may be absent. `null` is allowed only where a type says `| null`. An optional key is never sent as `null` unless its type allows it.

Types used below:

| Type | JSON | Rule |
| --- | --- | --- |
| `uuid` | string | Canonical lowercase form, 36 characters: `0193a000-0000-7000-8000-000000000101`. Servers reject uppercase |
| `uuid7` | string | A `uuid` whose version nibble is `7` and whose variant is RFC 9562's (the 17th hex digit is `8`, `9`, `a` or `b`): UUID v7, ADR 0001 rule 4. Every ID a client makes is one |
| `timestamp` | string | RFC 3339 in UTC with a `Z` and exactly three fractional digits: `2026-12-08T09:00:00.000Z`. The server truncates to milliseconds |
| `date` | string | `YYYY-MM-DD`, no time zone |
| `integer` | number | A whole number. Every integer in this protocol fits in 53 bits |
| `cursor` | string | Opaque. See [Pull](#pull) |
| `name` | string | 1–80 characters after trimming. The server stores it trimmed |
| `title` | string | 1–255 characters after trimming. Stored trimmed |
| `text` | string | 0–100,000 characters. Markdown. Not trimmed |
| `body` | string | 1–100,000 characters, not empty after trimming. Markdown. Not trimmed |
| `relation_type` | string | `blocks`, `related`, `duplicate_of` |
| `status` | string | `triage`, `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, `duplicate` |
| `priority` | string | `urgent`, `high`, `medium`, `low`, `none` |
| `color` | string | `red`, `blue`, `purple`, `orange`, `green` |
| `prefix` | string | `^[A-Z]{2,5}$` |
| `access` | string | `public`, `private` |
| `role` | string | `owner`, `admin`, `member`, `guest` |
| `team_access` | string | `public`, `private` |

A length counts Unicode code points, not bytes or UTF-16 units, so every language counts the same way. A `name`, `title`, `text` or `body` is well-formed Unicode without U+0000: a lone surrogate or U+0000, which the database can't store, is `validation_failed`.

**Example IDs.** The examples share one cast: workspace Acme `…0001`, Nora (owner) `…00a0`, Ana `…00a1`, Ben `…00a2`, team Web `…00b1`, projects WEB (public, the team's Triage project) `…00c1`, SEC (private, Ana is a member) `…00c2` and OPS (private, then made public) `…00c3`, issues `…00d*`, comments `…00e*`, labels `…00f*`, Ana's client `…c1a1`. The full IDs start with `01939000-0000-7000-8000-`.

## Overview

| Endpoint | What |
| --- | --- |
| `POST /api/sync/pull` | Everything that changed since the client's cursor, filtered by what the person can see **now**, plus `purge` and `bootstrap` |
| `POST /api/sync/push` | An ordered batch of named mutations. Each is applied once, in its own transaction |

Both are authenticated by the session (the web's cookie; a native token later, ADR 0003). Both are in the OpenAPI contract. `GET /api/live` only tells a client when a pull is worth making ([Live updates](#live-updates)).

The client keeps two things apart:

- **The confirmed copy**: rows exactly as the last pull left them. Only pulls change it.
- **The queue**: named mutations not yet confirmed, in the order they were stored: the order the person made them, except for a change [recovered](#the-queue) from a page that went away. The UI shows the confirmed copy with the queue replayed on top (rebase, ADR 0002).

One sync round:

```mermaid
sequenceDiagram
  participant C as Client
  participant S as API
  C->>S: POST /api/sync/push (queued mutations, oldest first)
  S-->>C: one result per mutation (applied / rejected)
  Note over C: applied: keep until the next pull<br/>rejected: roll back, drop dependants
  C->>S: POST /api/sync/pull (cursor, held scopes)
  S-->>C: purge, bootstrap, changes, new cursor
  Note over C: one local transaction:<br/>purge, apply changes, save cursor,<br/>drop dangling mutations, rebase
```

A round runs on focus, when the connection comes back, after each local change (debounced), when the server says the person's own rows have changed, and every 30 seconds while the app is visible (ADR 0002). Push comes first when the queue is not empty, so the pull that follows contains the pushed changes. With an empty queue a round is only a pull.

### Live updates

`GET /api/live?workspace_id=…` is a stream of server-sent events for a signed-in member (the session cookie only, no API token; anyone else gets `401` or `404`). Its events carry no data: `ready` once the connection is watched, and `changed` when a change row scoped to **this person** (`user_id`: a notification, a preference, a subscription, a reminder and the like) has been committed. A change to anything else, such as an issue another person edited, is told to nobody, so the stream says nothing about a team or project; it arrives with the next pull. The server looks at the change log once a second while somebody is connected, so every writer and every API process is covered. A comment line every 15 s keeps proxies from cutting the connection, the server ends it after 5 minutes (the client reconnects and membership is checked again), and one person has at most 8, the oldest ended first.

The web client holds one stream while the tab is visible and runs a pull on `changed`, and on `ready` after a lost connection. Nothing depends on it: without it the 30 second pull finds the same rows.

## Every request

Both endpoints check, in this order. The first that fails answers.

| # | Check | Fails with |
| --- | --- | --- |
| 1 | A valid session, within 600 requests a minute per person. With the `x-thrustq-user` header (a `uuid`: the person the client syncs for), the session is that person's ([decision 57](#decisions-made-here)) | `401 unauthorized`, `429 rate_limited` |
| 2 | `protocol_version` is an integer | `400 validation_failed` |
| 3 | `protocol_version` is supported | Older than the oldest supported: `200` with `type: "upgrade_required"`. Newer than the current: `503 service_unavailable` |
| 4 | The body matches the request schema of this version | `400 validation_failed` |
| 5 | The person is a **current** member of `workspace_id` | `404 not_found`. A workspace that doesn't exist answers the same |

Then pull or push does its work. Every non-200 answer has the API's one error body ([Request errors](#request-errors)). Protocol outcomes the client acts on (`reset`, `upgrade_required`, rejected mutations) are `200` responses, told apart by `type`, so a client never parses an error body to keep syncing.

The server checks step 3 before step 4 because an old client's body may not match the current schema. It reads only `protocol_version` first.

The server reads the body only after step 1, so a request without a valid session gets `401` whatever it carries. A body that isn't JSON, or is over the limit (4 MB for the sync endpoints), is then answered `400 bad_request`; a compressed one is `415`. A client treats a `400` here like any other ([Request errors](#request-errors)).

## Pull

### Pull request

```json
{
  "protocol_version": 1,
  "workspace_id": "01939000-0000-7000-8000-000000000001",
  "cursor": "1042",
  "held": {
    "teams": ["01939000-0000-7000-8000-0000000000b1"],
    "projects": ["01939000-0000-7000-8000-0000000000c1", "01939000-0000-7000-8000-0000000000c2"]
  }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `protocol_version` | `integer` | `1` for this document |
| `workspace_id` | `uuid` | The workspace this local copy is for |
| `cursor` | `cursor \| null` | The cursor of the last applied pull. `null` on the first sync and after a `reset` |
| `held.teams` | `uuid[]` | Every team whose rows the confirmed copy holds. Unique |
| `held.projects` | `uuid[]` | Every project whose rows the confirmed copy holds. Unique |

- With `cursor: null`, both `held` lists MUST be empty. Otherwise `400 validation_failed`.
- The workspace scope and the person's user scope are implied: a client with a cursor holds them. A saved view shared with a team is in the team's scope (and, for a view of a project, the project's), so it is held with them; a dashboard shared with a team is in the team's scope.
- **The cursor is opaque.** A client stores the string it got and sends it back unchanged. It never compares, parses or does arithmetic on it. Protocol version 1 servers use the decimal `seq` of the workspace's change log, but that is the server's business.

First sync:

```json
{
  "protocol_version": 1,
  "workspace_id": "01939000-0000-7000-8000-000000000001",
  "cursor": null,
  "held": { "teams": [], "projects": [] }
}
```

### What the server does on pull

All of it in **one repeatable-read, read-only transaction** (spike result), so visibility, rows and the new cursor come from the same moment. A pull with `cursor: null`, and one with a cursor that reads about as much, first waits for its turn, and may be answered `503` with `Retry-After` instead ([decisions 58 and 60](#decisions-made-here)).

1. **Read the new cursor:** `last_seq` of `workspace_counter` for the workspace. Writers hold that row locked until commit, so every change with `seq ≤ last_seq` is visible in this snapshot and none above it is.
2. **Check the cursor.** Answer [`reset`](#reset) if it can't be parsed (`cursor_invalid`), if it is greater than `last_seq` (`cursor_ahead`), or if it is older than the oldest change still kept (`cursor_expired`: below `workspace_counter.expired_seq`, decision 28; not possible in the MVP, which keeps the whole log).
3. **Visibility:** the set `VP` of visible projects from `visible_project` and `VT` of visible teams from `visible_team`, for this person. Nothing else decides it (ADR 0002 guarantee, point 1).
4. **Purge:** `purge.projects = held.projects − VP`, `purge.teams = held.teams − VT`. A held ID that doesn't exist, or belongs to another workspace, is purged too: the client can't tell, and doesn't need to.
5. **Bootstrap:** `bootstrap.projects = VP − held.projects`, `bootstrap.teams = VT − held.teams`. With `cursor: null`, `bootstrap.workspace` is `true` and the lists are all of `VP` and `VT`.
6. **Incremental changes** (only when `cursor` is not `null`): every `change` row with `cursor < seq ≤ last_seq` that passes the [pull filter](data-model.md#sync-scopes), and whose `project_id`, `ref_project_id` and `team_id` are not in the bootstrap lists (those scopes come as a snapshot instead). A row whose last change is a `delete` is sent even in a bootstrapped scope (decision 29). A change of an entity the server does not know, which only a rollback leaves in the log, is passed over, and the answer then keeps the request's `cursor` instead of `last_seq`: a client that holds that entity gets the change once the server knows it again.
7. **Collapse:** take each `(entity, entity_id)` with at least one of those changes, and each row the client may hold (below), and keep only its last change in `cursor < seq ≤ last_seq` (highest `seq`), counting the changes that don't pass the filter too.
   - Last is `delete`: send a [`delete`](#rows-on-the-wire).
   - Last is `upsert`: read the current row and send it. If the row is missing, or its scope now differs from the scope of that change, the log and the tables disagree: answer [`reset`](#reset) with `inconsistent`, never a guess (ADR 0002 guarantee, point 6).
   - Last doesn't pass the filter: send a `delete`. The row has left what the person can see; its ID is one they were allowed to receive.

   **A row the client may hold** (decision 55) is one whose last change in the window is a `delete`, or a `saved_view`, a `dashboard`, an `issue_template`, a `document` or a `document_comment`, and whose newest change with `seq ≤ cursor` is an `upsert` that passes the filter now. It is taken also when no change of it in the window passes the filter, and then gets a `delete`.
8. **Snapshot** of the bootstrap: every current row whose scope passes the pull filter and touches the bootstrap. Exactly: a row is in the snapshot when its scope columns pass the filter **and** at least one of them (`project_id`, `ref_project_id`, `team_id`) is in a bootstrap list, or, when `bootstrap.workspace` is `true`, every row whose scope passes. A row's scope is what the change writer would write for an upsert of it now; the server uses one function for both.
9. **Merge:** an `(entity, id)` in the snapshot is dropped from the incremental list. Each `(entity, id)` appears at most once in a response.

The snapshot of a project therefore includes the rows that only *name* it: `activity_event_ref` and `issue_alias` rows of visible issues in other projects that point at the newly visible project. That is how gaining access re-sends references (spike finding 3).

### Rows on the wire

Each element of `changes` is one of:

```json
{ "entity": "issue", "id": "01939000-0000-7000-8000-0000000000d1", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d1", "project_id": "01939000-0000-7000-8000-0000000000c1", "number": 1, "title": "Login button does nothing", "description": "", "description_version": 0, "status": "in_progress", "priority": "high", "assignee_id": "01939000-0000-7000-8000-0000000000a1", "creator_id": "01939000-0000-7000-8000-0000000000a2", "parent_id": null, "due_date": null, "cycle_id": null, "milestone_id": null, "created_at": "2026-12-08T09:00:00.000Z", "updated_at": "2026-12-08T10:15:00.000Z" } }
```

```json
{ "entity": "comment", "id": "01939000-0000-7000-8000-0000000000e1", "op": "delete" }
```

| Field | Type | Meaning |
| --- | --- | --- |
| `entity` | string | The table name, from the list below |
| `id` | `uuid` | The row's `id` |
| `op` | string | `upsert`: insert or replace the whole row. `delete`: remove it if present; a delete of a row the client doesn't have is a no-op. A `delete` of an `issue` also removes every row under it (`issue_alias`, `issue_label`, `comment`, `reaction`, `activity_event` with its `activity_event_ref` rows, `assignment_marker`, `notification`, `issue_subscription`, `issue_git_link`) and every `issue_relation` that names it on either end: the server sends only the issue's delete when an issue moves to a project the person can't see |
| `row` | object | Only for `upsert`. Every column below, always all of them, nullable ones as `null`. `row.id` equals `id` |

Synced entities and the columns sent. Types follow the [data model](data-model.md): `uuid`, `text` as string, `integer`, `timestamptz` as `timestamp`, `date`, `jsonb` as an object.

| `entity` | Scope | Columns |
| --- | --- | --- |
| `workspace` | workspace | `id`, `name`, `slug`, `logo_id` (#700), `delete_after` (#700), `created_at`, `updated_at` |
| `user` | workspace | `id`, `email`, `name`, `avatar_id` (#700) only |
| `workspace_member` | workspace | `id`, `workspace_id`, `user_id`, `role`, `removed_at`, `created_at`, `updated_at` |
| `label` | workspace | `id`, `workspace_id`, `name`, `color`, `description`, `parent_id`, `is_group` ([labels](../product/labels.md)), `created_at`, `updated_at` |
| `team` | team | `id`, `workspace_id`, `name`, `default_project_id`, `cycles_enabled`, `cycle_length_weeks`, `cycle_start_weekday`, `cycle_settings_by`, `cycle_cooldown_weeks`, `cycle_auto_add`, `auto_close_months`, `auto_archive_months`, `lifecycle_settings_by`, `estimate_scale` ([estimates](../product/estimates.md)), `triage_enabled`, `sla_urgent_hours`, `sla_high_hours`, `sla_medium_hours`, `sla_low_hours` ([triage and SLA](../product/triage.md)), `created_at`, `updated_at` |
| `cycle` | team | `id`, `workspace_id`, `team_id`, `number`, `name`, `starts_on`, `ends_on`, `description`, `created_at` |
| `team_member` | team | `id`, `team_id`, `user_id`, `created_at` |
| `team_status` | team | `id`, `workspace_id`, `team_id`, `category`, `name`, `color`, `position`, `created_at`, `updated_at` |
| `project` | project | `id`, `workspace_id`, `team_id`, `name`, `prefix`, `access`, `archived_at`, `description`, `icon`, `color`, `status`, `priority`, `lead_id`, `start_date`, `target_date`, `created_at`, `updated_at`. **Not** `next_issue_number` |
| `project_member` | project | `id`, `project_id`, `user_id`, `created_at` |
| `milestone` | project | All columns |
| `project_update` | project | All columns |
| `project_update_comment` | project | All columns |
| `project_update_reaction` | project | All columns |
| `initiative` | workspace ([decision 76](#decisions-made-here)) | All columns |
| `initiative_project` | project | All columns |
| `initiative_update` | workspace | All columns |
| `issue` | project | All columns, `cycle_id` ([cycles](../product/cycles.md), P2), `milestone_id`, `archived_at`, `estimate` ([estimates](../product/estimates.md)), `sla_started_at`, `sla_breaches_at`, `sla_completed_at`, `completed_at` and `snoozed_until` ([triage and SLA](../product/triage.md)) included. **Not** `deleted_at`, `deleted_by` or `detached_parent_id`: an issue in the trash is not sent at all |
| `issue_alias` | project, plus `ref_project_id` when `project_id` differs from the issue's | All columns |
| `issue_label` | project | All columns |
| `issue_relation` | project, plus `ref_project_id` when the project of `related_issue_id` differs from that of `issue_id` | All columns |
| `comment` | project | All columns: `parent_id` names the first comment of the thread of a reply, and `resolved_at` and `resolved_by` are set on a resolved thread's first comment ([decision 64](#decisions-made-here)) |
| `reaction` | project | All columns |
| `activity_event` | project | All columns |
| `activity_event_ref` | project and `ref_project_id` | All columns |
| `assignment_marker` | user and project | All columns |
| `saved_view` | user while personal, team (and project, for a view of one) while shared ([decision 53](#decisions-made-here)) | All columns, `shared_with_team_id` included |
| `dashboard` | user while personal, team while shared ([decision 81](#decisions-made-here)) | All columns, `shared_with_team_id` and `charts` included |
| `notification` | user and project | All columns except `emailed_at`, the email digest's own record |
| `page_notification` | user, plus the place (project, else team) of a document's ([decision 82](#decisions-made-here)). About a document in the trash, none | All columns but `emailed_at` and `pushed_at`. A client keeps it as a `notification` with `issue_id: null` |
| `page_subscription` | as `page_notification` | All columns |
| `issue_subscription` | user and project | All columns |
| `notification_preference` | user | All columns |
| `group_collapse` | user | All columns |
| `favorite` | user ([decision 67](#decisions-made-here)) | All columns |
| `issue_git_link` | project | All columns |
| `git_settings` | workspace | All columns |
| `issue_template` | project when it names one, else team, else workspace ([decision 73](#decisions-made-here)) | All columns |
| `document` | project when it names one, else team, else workspace ([decision 79](#decisions-made-here)). In the trash, none | All columns but `deleted_at`, `deleted_by` and `deleted_root_id` |
| `document_comment` | its document's. A deleted one, or one of a document in the trash, none | All columns but `deleted_at` |
| `document_template` | team when it has one, else workspace ([decision 83](#decisions-made-here)) | All columns |

**An issue in the trash** ([issue lifecycle](../product/issue-lifecycle.md)) is in no scope. A snapshot leaves it and every row under it out, and any change written for one of those rows while the issue is in the trash is a `delete`, whatever wrote it. So no client gets a deleted issue back, from any pull.

The scope of a row under an issue is always the issue's **current** project. Taking an issue number (`project.next_issue_number`) is not a change of the `project` row: it doesn't touch `updated_at` and writes no `change`, so creating or moving an issue doesn't re-send its project. Not synced: `sign_in_request`, `session`, `rate_limit_counter`, `invitation`, `workspace_counter`, `change`, `client_mutation_result`, `api_token`, `webhook`, `webhook_delivery`, `github_integration`, `github_pull_request`, `team_git_automation`, `issue_search`, `comment_search`, `document_version`.

**Order of `changes`.** Incremental entries first, ascending by the `seq` of their last change. Then the snapshot, grouped by entity in the order of the table above, each group ascending by `id` (compared as strings). A client applies them in array order inside one local transaction; with each `(entity, id)` at most once, the order only matters for readability and test vectors.

### Pull responses

Every `200` pull response has a `type`: `changes`, `reset` or `upgrade_required`.

#### `changes`

Ana pulls. Since her last pull: Nora removed her from SEC, made OPS public, Ben set WEB-1 to In Progress, and Ana deleted her comment on another device. The third mutation of the [push example](#push-request) was hers too: a status change on SEC-1 (`…00d2`), rejected because she lost SEC.

```json
{
  "type": "changes",
  "cursor": "1057",
  "purge": {
    "teams": [],
    "projects": ["01939000-0000-7000-8000-0000000000c2"]
  },
  "bootstrap": {
    "workspace": false,
    "teams": [],
    "projects": ["01939000-0000-7000-8000-0000000000c3"]
  },
  "changes": [
    { "entity": "comment", "id": "01939000-0000-7000-8000-0000000000e1", "op": "delete" },
    { "entity": "issue", "id": "01939000-0000-7000-8000-0000000000d1", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d1", "project_id": "01939000-0000-7000-8000-0000000000c1", "number": 1, "title": "Login button does nothing", "description": "", "description_version": 0, "status": "in_progress", "priority": "high", "assignee_id": "01939000-0000-7000-8000-0000000000a1", "creator_id": "01939000-0000-7000-8000-0000000000a2", "parent_id": null, "due_date": null, "cycle_id": null, "milestone_id": null, "created_at": "2026-12-08T09:00:00.000Z", "updated_at": "2026-12-08T10:15:00.000Z" } },
    { "entity": "activity_event", "id": "01939000-0000-7000-8000-0000000000d9", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d9", "issue_id": "01939000-0000-7000-8000-0000000000d1", "actor_id": "01939000-0000-7000-8000-0000000000a2", "kind": "status_changed", "data": { "from": "todo", "to": "in_progress" }, "comment_id": null, "created_at": "2026-12-08T10:15:00.000Z" } },
    { "entity": "project", "id": "01939000-0000-7000-8000-0000000000c3", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000c3", "workspace_id": "01939000-0000-7000-8000-000000000001", "team_id": "01939000-0000-7000-8000-0000000000b1", "name": "Ops", "prefix": "OPS", "access": "public", "archived_at": null, "description": "", "icon": null, "color": null, "status": "backlog", "priority": "none", "lead_id": null, "start_date": null, "target_date": null, "created_at": "2026-12-01T08:00:00.000Z", "updated_at": "2026-12-08T10:20:00.000Z" } },
    { "entity": "issue", "id": "01939000-0000-7000-8000-0000000000d3", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d3", "project_id": "01939000-0000-7000-8000-0000000000c3", "number": 1, "title": "Rotate the database password", "description": "", "description_version": 0, "status": "todo", "priority": "medium", "assignee_id": null, "creator_id": "01939000-0000-7000-8000-0000000000a0", "parent_id": null, "due_date": null, "cycle_id": null, "milestone_id": null, "created_at": "2026-12-02T08:00:00.000Z", "updated_at": "2026-12-02T08:00:00.000Z" } },
    { "entity": "issue_alias", "id": "01939000-0000-7000-8000-0000000000d6", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d6", "issue_id": "01939000-0000-7000-8000-0000000000d3", "project_id": "01939000-0000-7000-8000-0000000000c3", "number": 1, "created_at": "2026-12-02T08:00:00.000Z" } },
    { "entity": "activity_event", "id": "01939000-0000-7000-8000-0000000000da", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000da", "issue_id": "01939000-0000-7000-8000-0000000000d3", "actor_id": "01939000-0000-7000-8000-0000000000a0", "kind": "issue_created", "data": {}, "comment_id": null, "created_at": "2026-12-02T08:00:00.000Z" } }
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `cursor` | `cursor` | Send it with the next pull. Always present, also when nothing changed |
| `purge.teams`, `purge.projects` | `uuid[]` | Held scopes the person can't see any more. Delete them ([below](#what-the-client-does-with-a-pull)) |
| `bootstrap.workspace` | boolean | `true` only for `cursor: null`: the workspace and user scopes are in the snapshot |
| `bootstrap.teams`, `bootstrap.projects` | `uuid[]` | Scopes that are newly held. Their full snapshot is in `changes` |
| `changes` | array | [Rows on the wire](#rows-on-the-wire) |

A first sync (`cursor: null`) answers the same shape. Ben's, shortened to one row of each kind (a real one has every visible row):

```json
{
  "type": "changes",
  "cursor": "1057",
  "purge": { "teams": [], "projects": [] },
  "bootstrap": {
    "workspace": true,
    "teams": ["01939000-0000-7000-8000-0000000000b1"],
    "projects": ["01939000-0000-7000-8000-0000000000c1", "01939000-0000-7000-8000-0000000000c3"]
  },
  "changes": [
    { "entity": "workspace", "id": "01939000-0000-7000-8000-000000000001", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-000000000001", "name": "Acme", "slug": "acme", "logo_id": null, "delete_after": null, "created_at": "2026-12-01T08:00:00.000Z", "updated_at": "2026-12-01T08:00:00.000Z" } },
    { "entity": "user", "id": "01939000-0000-7000-8000-0000000000a2", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000a2", "email": "ben@example.com", "name": "Ben", "avatar_id": null } },
    { "entity": "workspace_member", "id": "01939000-0000-7000-8000-0000000000a5", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000a5", "workspace_id": "01939000-0000-7000-8000-000000000001", "user_id": "01939000-0000-7000-8000-0000000000a2", "role": "member", "removed_at": null, "created_at": "2026-12-01T08:00:00.000Z", "updated_at": "2026-12-01T08:00:00.000Z" } },
    { "entity": "label", "id": "01939000-0000-7000-8000-0000000000f1", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000f1", "workspace_id": "01939000-0000-7000-8000-000000000001", "name": "Bug", "color": "red", "created_at": "2026-12-01T08:00:00.000Z", "updated_at": "2026-12-01T08:00:00.000Z" } },
    { "entity": "team", "id": "01939000-0000-7000-8000-0000000000b1", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000b1", "workspace_id": "01939000-0000-7000-8000-000000000001", "name": "Web", "default_project_id": "01939000-0000-7000-8000-0000000000c1", "cycles_enabled": false, "cycle_length_weeks": 2, "cycle_start_weekday": 1, "cycle_settings_by": null, "created_at": "2026-12-01T08:00:00.000Z", "updated_at": "2026-12-01T08:00:00.000Z" } },
    { "entity": "team_member", "id": "01939000-0000-7000-8000-0000000000b3", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000b3", "team_id": "01939000-0000-7000-8000-0000000000b1", "user_id": "01939000-0000-7000-8000-0000000000a2", "created_at": "2026-12-01T08:00:00.000Z" } },
    { "entity": "project", "id": "01939000-0000-7000-8000-0000000000c1", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000c1", "workspace_id": "01939000-0000-7000-8000-000000000001", "team_id": "01939000-0000-7000-8000-0000000000b1", "name": "Triage", "prefix": "WEB", "access": "public", "archived_at": null, "description": "", "icon": null, "color": null, "status": "backlog", "priority": "none", "lead_id": null, "start_date": null, "target_date": null, "created_at": "2026-12-01T08:00:00.000Z", "updated_at": "2026-12-01T08:00:00.000Z" } },
    { "entity": "issue", "id": "01939000-0000-7000-8000-0000000000d1", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d1", "project_id": "01939000-0000-7000-8000-0000000000c1", "number": 1, "title": "Login button does nothing", "description": "", "description_version": 0, "status": "in_progress", "priority": "high", "assignee_id": "01939000-0000-7000-8000-0000000000a1", "creator_id": "01939000-0000-7000-8000-0000000000a2", "parent_id": null, "due_date": null, "cycle_id": null, "milestone_id": null, "created_at": "2026-12-08T09:00:00.000Z", "updated_at": "2026-12-08T10:15:00.000Z" } },
    { "entity": "issue_alias", "id": "01939000-0000-7000-8000-0000000000d5", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d5", "issue_id": "01939000-0000-7000-8000-0000000000d1", "project_id": "01939000-0000-7000-8000-0000000000c1", "number": 1, "created_at": "2026-12-08T09:00:00.000Z" } },
    { "entity": "activity_event", "id": "01939000-0000-7000-8000-0000000000d8", "op": "upsert", "row": { "id": "01939000-0000-7000-8000-0000000000d8", "issue_id": "01939000-0000-7000-8000-0000000000d1", "actor_id": "01939000-0000-7000-8000-0000000000a2", "kind": "issue_created", "data": {}, "comment_id": null, "created_at": "2026-12-08T09:00:00.000Z" } }
  ]
}
```

Ben never receives SEC, its issues, their aliases or any Activity reference to it (spike case 1).

#### A first sync as lines

A whole workspace with its history can be longer than one string can be (about 512 MB in the browsers' engine and in the server's), so a client SHOULD ask for a first sync one change a line ([decision 59](#decisions-made-here)). It sends, with `cursor: null`:

```text
Accept: application/x-ndjson, application/json
```

The server then MAY answer `200` with `Content-Type: application/x-ndjson`: one JSON value a line, each line ended by `\n`, and no line break inside a value. A line MAY start with spaces.

| Line | Value |
| --- | --- |
| First | The `changes` response without `changes`: `type`, `cursor`, `purge`, `bootstrap` |
| Every other but the last | One element of `changes`, in the same order |
| Last | `{ "end": integer }`, the number of lines between the first and this one |

```text
{"type":"changes","cursor":"1057","purge":{"teams":[],"projects":[]},"bootstrap":{"workspace":true,"teams":[],"projects":[]}}
{"entity":"label","id":"01939000-0000-7000-8000-0000000000f1","op":"delete"}
{"end":1}
```

A client MUST read the answer by its `Content-Type`: any other answer is `application/json`, also from a server that doesn't know this form. An answer without its end line, or with another number of lines than the end line says, is cut short: the client applies nothing of it and retries, as after a network failure. Everything else is as for the JSON answer: one transaction on the server, one local transaction on the client, and changes of unknown entities are ignored. The JSON answer to the same request is unchanged.

A first sync is sent while its rows are read, without `Content-Length`, in either form. A failure after the status has gone out closes the connection before the answer ends.

#### `reset`

```json
{ "type": "reset", "reason": "cursor_ahead" }
```

| `reason` | When |
| --- | --- |
| `cursor_invalid` | The cursor can't be parsed |
| `cursor_ahead` | The cursor is greater than the workspace's `last_seq`, e.g. after the database was restored from a backup |
| `cursor_expired` | The cursor is older than the oldest kept change: below the workspace's `expired_seq` (decision 28). Also for a guest whose copy has to be built again because the people they may know of could have changed (decision 77) |
| `inconsistent` | The server found the log and the tables disagree (step 7). Logged as an error |

`reason` is for logs only. The client acts the same on every reason: see [below](#what-the-client-does-with-a-pull). A reset never carries rows.

#### `upgrade_required`

```json
{ "type": "upgrade_required", "min_protocol_version": 2 }
```

`min_protocol_version` is the oldest version the server still accepts. The same message answers a push. The client keeps its local copy and its queue; the web reloads the page to get the new code, a native app shows "Update Thrustq" and stops syncing until it is updated.

The web app sends the same message itself, before the API sees the request, to a push or a pull without the `x-thrustq-user` header (`apps/web/proxy.ts`). Only a web build from the release of migration `0025` or before sends none: a tab of it left open across a deploy runs old code on a local database that a newer tab has upgraded, and must reload before it writes. The API itself still serves such a request, so nothing is refused until the new web app is deployed, or after it is rolled back.

### What the client does with a pull

On `changes`, in **one local transaction**:

1. **Purge.** For each project in `purge.projects`, delete: the `project` row, its `project_member`, `milestone`, `project_update` and `initiative_project` rows, every `issue_template` that names it, every `document` of it with its `document_comment`, `page_subscription` and notification rows, every `issue` with that `project_id`, and every row under those issues (`issue_alias`, `issue_label`, `comment`, `reaction`, `activity_event`, `activity_event_ref`, `assignment_marker`, `notification`, `issue_subscription`, `issue_git_link`), and every `issue_relation` whose `issue_id` or `related_issue_id` is one of those issues. Then delete the **references**: every `activity_event_ref` and every `issue_alias` whose `project_id` is a purged project, wherever its issue is (spike finding 1). For a purged project, also delete the saved views of it that are shared with a team. For each team in `purge.teams`, delete the `team` row, its `team_member`, `issue_template`, `document_template`, `document` (with their `document_comment` rows), its `cycle` rows and the saved views and dashboards shared with it. The server always lists a team's projects in `purge.projects` too, so the client never infers them.
2. **Apply `changes`** in array order. A `delete` of an issue takes the rows under it along ([rows on the wire](#rows-on-the-wire)).
3. **Save** the new `cursor`, and the held sets: `held = (held − purge) ∪ bootstrap`, for teams and projects.
4. **Drop dangling mutations** from the queue ([rule](#dangling-mutations)), each with a notice (F15).
5. **Remove applied mutations** whose result arrived before this pull was sent ([queue](#the-queue)).
6. **Rebase:** rebuild what the UI shows from the confirmed copy plus the remaining queue.

Purge happens before the changes because a change may legitimately re-add a row the purge deleted: an issue moved from a lost project into a visible one arrives as an upsert under the new project, with all its rows.

**What shows before the transaction commits** (#610). Writing a large workspace takes several times as long as reading its answer, so a client may show the answer of a pull sent with `cursor: null` as soon as it has it, with the queue replayed on top, while the transaction runs. The web does. Nothing else changes: the cursor and the held sets are saved only by that transaction, and if it fails, the next pull sends what the database holds. Until a transaction commits, the answer stays on screen, a later answer to `cursor: null` replaces it whether or not it can be stored, and reading the database, which holds no copy, takes nothing off screen. Once one commits, the client shows what the database holds.

On `reset`: delete the confirmed copy, the cursor and the held sets at once, but keep the queue and the `client_id`. Then pull with `cursor: null` and empty `held`, and handle that response as above. Deleting first keeps the guarantee: after any pull the device holds nothing the person can't see, even if the follow-up pull fails.

On `upgrade_required`: see [above](#upgrade_required).

## Push

### Push request

```json
{
  "protocol_version": 1,
  "workspace_id": "01939000-0000-7000-8000-000000000001",
  "client_id": "01939000-0000-7000-8000-00000000c1a1",
  "mutations": [
    {
      "mutation_id": "0193a000-0000-7000-8000-000000000101",
      "name": "issue.create",
      "args": { "id": "01939000-0000-7000-8000-0000000000d4", "project_id": "01939000-0000-7000-8000-0000000000c1", "title": "Dark mode flickers on load", "priority": "low" }
    },
    {
      "mutation_id": "0193a000-0000-7000-8000-000000000102",
      "name": "comment.create",
      "args": { "id": "01939000-0000-7000-8000-0000000000e2", "issue_id": "01939000-0000-7000-8000-0000000000d4", "body": "Only in Safari." }
    },
    {
      "mutation_id": "0193a000-0000-7000-8000-000000000103",
      "name": "issue.set_status",
      "args": { "issue_id": "01939000-0000-7000-8000-0000000000d2", "status": "in_review" }
    }
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `protocol_version` | `integer` | `1` |
| `workspace_id` | `uuid` | The workspace of the local copy. Every mutation acts in it; a target in another workspace is `not_found` |
| `client_id` | `uuid7` | The client installation: made once when the local database is created, kept as long as its queue ([below](#the-queue)) |
| `mutations` | array | 1 to 100 mutation envelopes, oldest first |

**The mutation envelope** is `(client_id, mutation_id, name, args)`. `client_id` is written once per push for all of them.

| Field | Type | Meaning |
| --- | --- | --- |
| `mutation_id` | `uuid7` | Made by the client when the person acts. Never reused, also not after a rejection |
| `name` | string | A [mutation name](#mutations), 1–64 characters. An unknown name is a per-mutation rejection, not a request error |
| `args` | object | The arguments. `{}` for a mutation without arguments. Checked per mutation, so bad arguments reject one mutation, not the request |

The request schema checks only the envelope. A request body larger than 4 MB is answered `400 bad_request`. A client keeps each push under 1 MB by sending fewer mutations; a single mutation is always under it, since the largest argument is 100,000 characters.

### Batch semantics

The server handles the mutations **one by one, in array order**, each in its own transaction:

1. **Look up** `(client_id, mutation_id)` in `client_mutation_result`.
   - Found, same person: return the stored result. Nothing runs again. A duplicate `mutation_id` inside one push gets the result of its first occurrence the same way.
   - Found under **another person** in any row of this `client_id`: the whole push is answered `409 conflict` and nothing in it runs. A `client_id` belongs to one person.
2. **Run** the mutation: the [checks](#order-of-checks), then its writes, its `change` rows and its Activity.
3. **Store** the result (`applied` or `rejected`, with what the response carries) in `client_mutation_result` **in the same transaction**, then commit. A result is stored if and only if the mutation's effects are committed, or it was rejected.

Consequences, all of which implementers MUST keep:

- **Idempotent.** Sending the same mutation again returns the stored result and changes nothing. A rejected mutation is rejected the same way on retry.
- **A rejection doesn't stop the batch.** The next mutation runs normally (ADR 0002: a rejected mutation doesn't block the queue).
- **Membership is checked per mutation.** The request's membership check passes once, but the person can stop being a member during the batch (their own `workspace_member.remove` or set by another owner meanwhile). Each mutation re-checks it in its own transaction ([step 3](#order-of-checks)), so every mutation after that is rejected `not_found` and stored as usual. The client rolls them back; its next pull gets `404 not_found` and deletes the local copy ([F15](#request-errors)).
- **The server does not track dependencies.** A mutation that needs a row an earlier rejected mutation would have created fails on its own, with `not_found`, because the row doesn't exist. The client handles dependants ([dangling mutations](#dangling-mutations)).
- **An unexpected failure stops the batch.** If a mutation fails for a reason that isn't a rejection (a bug, a lost database connection, a deadlock), its transaction rolls back, nothing is stored for it, and the server answers with the results so far plus one `error` result for it. Later mutations are not run and not listed. A client sends them again in the next push. Because nothing was stored, the `error` mutation sent again is not a replay: it runs for the first time, against the data as it is then, and its answer (`applied` or any rejection) is the one stored and replayed from then on. It may differ from what it would have been at the first attempt (the project was archived meanwhile, say). That is correct because an `error` means the mutation had no effect, exactly as if the earlier push had never reached the server. Only `applied` and `rejected` are idempotent.
- **Every push answers in the order sent**, one result per mutation run, so `results[i]` belongs to `mutations[i]`.

### Push responses

Every `200` push response has a `type`: `results` or `upgrade_required` (the [same message](#upgrade_required) as pull).

```json
{
  "type": "results",
  "results": [
    { "mutation_id": "0193a000-0000-7000-8000-000000000101", "status": "applied", "result": { "number": 7 } },
    { "mutation_id": "0193a000-0000-7000-8000-000000000102", "status": "applied", "result": {} },
    { "mutation_id": "0193a000-0000-7000-8000-000000000103", "status": "rejected", "code": "not_found", "message": "Not found" }
  ]
}
```

A batch stopped by an unexpected failure:

```json
{
  "type": "results",
  "results": [
    { "mutation_id": "0193a000-0000-7000-8000-000000000101", "status": "applied", "result": { "number": 7 } },
    { "mutation_id": "0193a000-0000-7000-8000-000000000102", "status": "error", "code": "internal_error", "message": "Something went wrong" }
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `results` | array | One per mutation run, in order. Shorter than `mutations` only when its last entry is an `error` |
| `mutation_id` | `uuid7` | Echoed |
| `status` | string | `applied`, `rejected` (both final and stored) or `error` (not stored, send again) |
| `result` | object | Only for `applied`. The mutation's [result](#arguments-and-results), `{}` for most |
| `code` | string | Only for `rejected` (a [rejection code](#rejection-codes)) and `error` (always `internal_error`) |
| `message` | string | Only for `rejected` and `error`. English, for logs. The UI chooses its text from `code` |
| `details` | object | Optional, only for `rejected`. Per code, see [Rejection codes](#rejection-codes) |

### What the client does with push results

- **`applied`:** the mutation is confirmed. Store `result` (e.g. the issue `number`, so `WEB-?` becomes `WEB-7` at once). Keep the entry in the queue, marked applied and not sent again, until the next pull that was sent after this result arrived has been applied ([queue](#the-queue)).
- **`rejected`:** remove it from the queue, roll back by rebasing without it, and run the [dangling rule](#dangling-mutations) so mutations that depend on it go too. Show one notice per issue, not per mutation (ADR 0002). What the notice says depends on the [code](#rejection-codes). A `description_conflict` also keeps the text as a [draft](#description-saves-and-drafts).
- **`error`:** keep it at the head of the queue and push again with backoff. After **5** `error` results in a row for the same `mutation_id`, drop it with a notice ("Couldn't save …") and run the dangling rule. That is safe: an `error` means it was never applied. This keeps one broken mutation from blocking the queue forever.
- **A result for a mutation no longer in the queue** (dropped locally meanwhile) is ignored.
- **No response** (network failure, timeout, a 5xx error body): send the same mutations again later. Idempotency makes that safe.

## Mutations

The names, owners and offline column are in the [data model](data-model.md#named-mutations). This section fixes their argument types and results.

### Arguments and results

`?` marks an optional key. A key not listed is a `validation_failed` rejection. IDs that a mutation creates are `uuid7`; IDs it refers to are `uuid`. Arrays of IDs are unique and hold at most 100 entries (500 for `member_ids`). The arrays inside saved view `filters` follow the same rule, and a key of `filters` that the data model doesn't list is refused. `filters` is either shape listed there, the v2 filter (`version: 2`) or the MVP one: a new optional shape of the same argument, so `saved_view.create` and `saved_view.update` keep their names (see [Versioning](#versioning)).

Issues, comments, labels, markers:

| Mutation | `args` | `result` |
| --- | --- | --- |
| `issue.create` | `id: uuid7`, `project_id: uuid`, `title: title`, `description?: text`, `status?: status`, `priority?: priority`, `assignee_id?: uuid \| null`, `label_ids?: uuid[]`, `due_date?: date \| null`, `parent_id?: uuid \| null`, `cycle_id?: uuid \| null`, `estimate?: estimate \| null` (an integer from 1 to 100 on the team's scale), `milestone_id?: uuid \| null` (of the issue's project), `created_at?: datetime` (when an imported issue was written; a later time is read as now), `references?: boolean` (`false` when nobody is writing the text now: the IDs in it [relate nothing](data-model.md)), `attachment_copies?: {id: uuid7, source_id: uuid}[]` (up to 50; a duplicate's [files](data-model.md#attachment-attachment_blob-attachment_trash): the description links to each `id`, and the server rewrites the link of a source the actor can't read back to `source_id`) | `{ "number": integer, "estimate_dropped"?: true, "milestone_dropped"?: true }` |
| `issue.set_title` | `issue_id: uuid`, `title: title` | `{}` |
| `issue.set_description` | `issue_id: uuid`, `description: text`, `base_version: integer` | `{ "description_version": integer }` |
| `issue.set_status` | `issue_id: uuid`, `status: status`, `status_id?: uuid` | `{}` |
| `issue.snooze` | `issue_id: uuid`, `until: timestamp \| null`. Only an issue in triage is changed; one that left it meanwhile is a [no-op](#no-ops) | `{}` |
| `issue.mark_duplicate` | `issue_id: uuid`, `duplicate_of_id: uuid`: the status `duplicate` and the `duplicate_of` relation | `{}` |
| `issue.set_priority` | `issue_id: uuid`, `priority: priority` | `{}` |
| `issue.set_assignee` | `issue_id: uuid`, `assignee_id: uuid \| null` | `{}` |
| `issue.add_label` | `issue_id: uuid`, `label_id: uuid` | `{}` |
| `issue.remove_label` | `issue_id: uuid`, `label_id: uuid` | `{}` |
| `issue.set_due_date` | `issue_id: uuid`, `due_date: date \| null` | `{}` |
| `issue.set_parent` | `issue_id: uuid`, `parent_id: uuid \| null` | `{}` |
| `issue.set_estimate` | `issue_id: uuid`, `estimate: estimate \| null` | `{}` |
| `issue_relation.add` | `issue_id: uuid`, `related_issue_id: uuid`, `type: relation_type` (`blocks`, `related`, `duplicate_of`) | `{}` |
| `issue_relation.remove` | `issue_id: uuid`, `related_issue_id: uuid`, `type: relation_type` | `{}` |
| `issue.set_cycle` | `issue_id: uuid`, `cycle_id: uuid \| null` | `{}` |
| `issue.set_milestone` | `issue_id: uuid`, `milestone_id: uuid \| null` | `{}` |
| `issue.move` | `issue_id: uuid`, `project_id: uuid` | `{ "number": integer }`, the number in the new project |
| `issue.delete` | `issue_id: uuid` | `{}` |
| `issue.restore` (online) | `issue_id: uuid` | `{}` |
| `issue.archive` | `issue_id: uuid` | `{}` |
| `issue.unarchive` | `issue_id: uuid` | `{}` |
| `comment.create` | `id: uuid7`, `issue_id: uuid`, `body: body`, `parent_id?: uuid \| null` (a reply), `references?: boolean` (as for `issue.create`) | `{}` |
| `comment.edit` | `comment_id: uuid`, `body: body` | `{}` |
| `comment.delete` | `comment_id: uuid` | `{}` |
| `comment.set_resolved` | `comment_id: uuid`, `resolved: boolean` | `{}` |
| `reaction.add` | `id: uuid7`, `issue_id: uuid`, `comment_id?: uuid \| null` (none: the description), `emoji: emoji` | `{}` |
| `reaction.remove` | `issue_id: uuid`, `comment_id?: uuid \| null`, `emoji: emoji` | `{}` |
| `label.create` | `id: uuid7`, `name: name`, `color: color`, `description?`, `parent_id?: uuid \| null`, `is_group?: boolean` (a group has no parent) | `{}` |
| `label.update` (online) | `label_id: uuid`, and at least one of `name?`, `color?`, `description?`, `parent_id?: uuid \| null` | `{}` |
| `label.delete` (online, owners) | `label_id: uuid` | `{}` |
| `label.merge` (online, owners) | `label_id: uuid`, `into_label_id: uuid` | `{}` |
| `assignment.mark_seen` | `issue_id: uuid` | `{}` |
| `assignment.mark_all_seen` | none: `{}` | `{}` |

Notifications (the person's own rows, offline):

| Mutation | `args` | `result` |
| --- | --- | --- |
| `notification.mark_read` | `notification_id: uuid` | `{}` |
| `notification.mark_unread` | `notification_id: uuid` | `{}` |
| `notification.mark_all_read` | none: `{}` | `{}` |
| `notification.snooze` | `notification_id: uuid`, `until: timestamp \| null` | `{}` |
| `notification.delete` | `notification_id: uuid` | `{}` |
| `notification.delete_all` | `read_only: boolean`, `before: timestamp` | `{}` |
| `notification.set_archived` | `notification_id: uuid`, `archived: boolean` | `{}` |
| `notification.archive_all` | `read_only: boolean`, `before: timestamp` | `{}` |
| `issue.set_reminder` | `issue_id: uuid`, `remind_at: timestamp \| null` | `{}` |
| `issue.subscribe` | `issue_id: uuid` | `{}` |
| `issue.unsubscribe` | `issue_id: uuid` | `{}` |
| `notification_preference.set` | `type: "assigned" \| "mentioned" \| "commented" \| "status_changed" \| "reacted" \| "reminder" \| "due_soon"`, and at least one of `in_app?: boolean`, `email?: boolean` | `{}` |
| `preference.set_group_collapsed` | `status: status`, `collapsed: boolean` | `{}` |
| `favorite.add` | `kind: "issue" \| "project" \| "view" \| "cycle" \| "document"`, `target_id: uuid` | `{}` |
| `favorite.remove` | `kind`, `target_id` | `{}` |
| `favorite.move` | `kind`, `target_id`, `before_target_id: uuid \| null` | `{}` |

Saved views:

| Mutation | `args` | `result` |
| --- | --- | --- |
| `saved_view.create` | `id: uuid7`, `name: name`, `scope: "project" \| "team" \| "my_issues"`, `project_id?: uuid` (exactly when `scope` is `project`), `team_id?: uuid` (exactly when `scope` is `team`), `filters: object` ([data model](data-model.md#saved_view), [filters v2](data-model.md#filters-v2)), `layout: "list" \| "board"` | `{}` |
| `saved_view.update` | `saved_view_id: uuid`, and at least one of `name?: name`, `filters?: object`, `layout?: "list" \| "board"` | `{}` |
| `saved_view.set_display` | `saved_view_id: uuid`, `display: object \| null` (the view's [display options](data-model.md#display-options); `null` is the default). [#694](https://github.com/Hagrid862/Thrustq/issues/694), [decision 62](#decisions-made-here) | `{}` |
| `saved_view.delete` | `saved_view_id: uuid` | `{}` |
| `saved_view.set_sharing` | `saved_view_id: uuid`, `team_id: uuid \| null` (the team the view is shared with; `null` makes it personal again). Post-MVP (P5, #444) | `{}` |

Dashboards ([#777](https://github.com/Hagrid862/Thrustq/issues/777), [decision 81](#decisions-made-here)). A chart is a string of at most 4,000 characters, the query of a chart's address; `charts` holds at most 12, each once:

| Mutation | `args` | `result` |
| --- | --- | --- |
| `dashboard.create` | `id: uuid7`, `name: name`, `charts: string[]` | `{}` |
| `dashboard.rename` | `dashboard_id: uuid`, `name: name` | `{}` |
| `dashboard.add_chart` | `dashboard_id: uuid`, `chart: string` | `{}` |
| `dashboard.remove_chart` | `dashboard_id: uuid`, `chart: string` | `{}` |
| `dashboard.set_sharing` | `dashboard_id: uuid`, `team_id: uuid \| null` (`null` makes it personal again) | `{}` |
| `dashboard.delete` | `dashboard_id: uuid` | `{}` |

The person's own account (any member, online):

| Mutation | `args` | `result` |
| --- | --- | --- |
| `user.set_name` | `name: person name` (a name on one line with something to see in it, without control or direction characters) | `{}` |

Project overview, milestones and updates (anyone who can see the project, online):

| Mutation | `args` | `result` |
| --- | --- | --- |
| `project.set_overview` | `project_id: uuid`, and at least one of `description?: text`, `icon?: project icon \| null`, `color?: color \| null`, `status?: project status`, `priority?: priority`, `lead_id?: uuid \| null`, `start_date?: date \| null`, `target_date?: date \| null` (not before the start date) | `{}` |
| `milestone.create` | `id: uuid7`, `project_id: uuid`, `name: name`, `target_date?: date \| null`, `description?: text` | `{}` |
| `milestone.update` | `milestone_id: uuid`, and at least one of `name?: name`, `target_date?: date \| null`, `description?: text` | `{}` |
| `milestone.delete` | `milestone_id: uuid` | `{}` |
| `project_update.create` | `id: uuid7`, `project_id: uuid`, `health: "on_track" \| "at_risk" \| "off_track"`, `body: body` | `{}` |
| `project_update.edit` | `project_update_id: uuid`, and at least one of `health?`, `body?` (the author only) | `{}` |
| `project_update.delete` | `project_update_id: uuid` (the author, or an owner) | `{}` |
| `project_update_comment.create` | `id: uuid7`, `project_update_id: uuid`, `body: body` | `{}` |
| `project_update_comment.edit` | `comment_id: uuid` (of a project update; the author only), `body: body` | `{}` |
| `project_update_comment.delete` | `comment_id: uuid` (of a project update; the author, an owner or an admin) | `{}` |
| `project_update_reaction.add` | `id: uuid7`, `project_update_id: uuid`, `comment_id?: uuid \| null` (a comment of the update), `emoji: emoji` | `{}` |
| `project_update_reaction.remove` | `project_update_id: uuid`, `comment_id?: uuid \| null`, `emoji: emoji` | `{}` |

Initiatives (any member but a guest, online; [decision 76](#decisions-made-here)):

| Mutation | `args` | `result` |
| --- | --- | --- |
| `initiative.create` | `id: uuid7`, `name: name`, `description?: text`, `icon?: project icon \| null`, `color?: color \| null`, `status?: "planned" \| "active" \| "completed"`, `owner_id?: uuid \| null`, `target_date?: date \| null`, `parent_id?: uuid \| null` | `{}` |
| `initiative.update` | `initiative_id: uuid`, and at least one of the other arguments of `initiative.create`, `id` excepted | `{}` |
| `initiative.delete` | `initiative_id: uuid` (its creator, an owner or an admin) | `{}` |
| `initiative.subscribe`, `initiative.unsubscribe` | `initiative_id: uuid` | `{}` |
| `initiative.add_project` | `initiative_id: uuid`, `project_id: uuid` (who sees the project) | `{}` |
| `initiative.remove_project` | `initiative_id: uuid`, `project_id: uuid` (who sees the project) | `{}` |
| `initiative_update.create` | `id: uuid7`, `initiative_id: uuid`, `health: "on_track" \| "at_risk" \| "off_track"`, `body: body` | `{}` |
| `initiative_update.edit` | `initiative_update_id: uuid`, and at least one of `health?`, `body?` (the author only) | `{}` |
| `initiative_update.delete` | `initiative_update_id: uuid` (the author, an owner or an admin) | `{}` |

Issue templates (online; a workspace template by an owner, a team template by anyone who sees the team and the project it names). `template fields` are all sent, on create and on update: `name: name`, `title` (0 to 255 characters, stored trimmed), `description: text`, `status` or `null`, `priority` or `null`, `assignee_id: uuid \| null`, `label_ids: uuid[]`, `project_id: uuid \| null`, `due_in_days` (0 to 365) or `null`, `status_id?: uuid \| null` (a status of the template's team), `sub_issues` (at most 20 of `{ title, description, status, status_id?, priority, assignee_id, label_ids }`), and `repeat: { unit: "day" \| "week" \| "month" \| "year", every: 1 to 99, from: date } \| null`:

| Mutation | `args` | `result` |
| --- | --- | --- |
| `issue_template.create` | `id: uuid7`, `team_id: uuid \| null`, template fields | `{}` |
| `issue_template.update` | `template_id: uuid`, template fields | `{}` |
| `issue_template.delete` | `template_id: uuid` | `{}` |

Documents and their comments (#710, [documents](../product/documents.md); anyone who sees the place of the document; offline unless marked). A document is the workspace's (no `team_id` or `project_id`), a team's or a project's, never both:

| Mutation | `args` | `result` |
| --- | --- | --- |
| `document.create` | `id: uuid7`, `title`, `content?: text`, `team_id?: uuid \| null`, `project_id?: uuid \| null`, `parent_id?: uuid \| null` (a document of the same place) | `{}` |
| `document.set_title` | `document_id: uuid`, `title`, `base_title` (the title the person replaced) | `{}` |
| `document.set_content` | `document_id: uuid`, `content: text`, `base_version: integer`, `new_version?: boolean` (don't fold into the last version of the history) | `{ "content_version": n }` |
| `document.set_appearance` | `document_id: uuid`, `icon?: a project icon \| null`, `color?: a label color \| null` (at least one) | `{}` |
| `document.react` | `document_id: uuid`, `emoji`, `reacted: boolean` | `{}` |
| `document.move` (online) | `document_id: uuid`, `team_id: uuid \| null`, `project_id: uuid \| null`, `parent_id: uuid \| null` | `{}` |
| `document.delete` | `document_id: uuid` | `{}` |
| `document.restore` (online) | `document_id: uuid` | `{}` |
| `document.subscribe`, `document.unsubscribe` (online) | `document_id: uuid` | `{}` |
| `document_template.create` (online) | `id: uuid7`, `team_id: uuid \| null`, `name: name`, `title`, `content: text`, `icon: a project icon \| null`, `color: a label color \| null` | `{}` |
| `document_template.update` (online) | `template_id: uuid`, `name`, `title`, `content`, `icon`, `color` | `{}` |
| `document_template.delete` (online) | `template_id: uuid` | `{}` |
| `document_comment.create` | `id: uuid7`, `document_id: uuid`, `body: body`, `parent_id?: uuid \| null` (a first comment of the same document) | `{}` |
| `document_comment.edit` | `document_comment_id: uuid`, `body: body` (the author only) | `{}` |
| `document_comment.delete` | `document_comment_id: uuid` (the author only) | `{}` |
| `document_comment.set_resolved` | `document_comment_id: uuid`, `resolved: boolean` | `{}` |
| `document_comment.react` | `document_comment_id: uuid`, `emoji`, `reacted: boolean` | `{}` |

Workspace, teams, projects, members (online; owners only, except `workspace.leave`, which is any member's):

| Mutation | `args` | `result` |
| --- | --- | --- |
| `workspace.rename` | `name: name` (the workspace is `workspace_id` of the push) | `{}` |
| `workspace.delete` (#700) | `name: string` (at most 200 characters): the workspace's name, as typed | `{}` |
| `workspace.restore` (#700) | none | `{}` |
| `workspace.leave` (#700) | none | `{}` |
| `workspace_member.set_role` | `user_id: uuid`, `role: role` | `{}` |
| `workspace_member.remove` | `user_id: uuid` | `{}` |
| `team.create` | `id: uuid7`, `name: name`, `default_project: { "id": uuid7, "prefix": prefix }`, `member_ids: uuid[]`, `access?: team_access`, `parent_id?: uuid \| null` | `{}` |
| `team.set_access` (#715) | `team_id: uuid`, `access: team_access` | `{}` |
| `team.set_parent` (#715) | `team_id: uuid`, `parent_id: uuid \| null` | `{}` |
| `team.join` (#715) | `team_id: uuid` | `{}` |
| `team.leave` (#715) | `team_id: uuid` | `{}` |
| `team.rename` | `team_id: uuid`, `name: name` | `{}` |
| `team_member.add` | `team_id: uuid`, `user_id: uuid` | `{}` |
| `team_member.remove` | `team_id: uuid`, `user_id: uuid` | `{}` |
| `team.set_cycle_settings` | `team_id: uuid`, and at least one of `cycles_enabled?: boolean`, `cycle_length_weeks?: 1..8`, `cycle_start_weekday?: 0..6` | `{}` |
| `team.set_lifecycle_settings` | `team_id: uuid`, and at least one of `auto_close_months?`, `auto_archive_months?`: `1`, `3`, `6`, `9`, `12` or `null` (off) | `{}` |
| `cycle.rename` | `cycle_id: uuid`, `name: name \| null` | `{}` |
| `team.set_cycle_options` | `team_id: uuid`, and at least one of `cooldown_weeks?: 0..4`, `auto_add?: boolean` | `{}` |
| `cycle.set_description` | `cycle_id: uuid`, `description: text` | `{}` |
| `cycle.set_dates` | `cycle_id: uuid`, `starts_on: date`, `ends_on: date` (not before `starts_on`, at most 56 days) | `{}` |
| `cycle.end` | `cycle_id: uuid` | `{}` |
| `team.set_estimate_scale` | `team_id: uuid`, `scale: estimate_scale` (`none`, `exponential`, `fibonacci`, `linear`, `tshirt`) | `{}` |
| `team.set_triage` | `team_id: uuid`, `enabled: boolean` | `{}` |
| `team.set_sla_rules` | `team_id: uuid`, and at least one of `urgent?`, `high?`, `medium?`, `low?`: hours from 1 to 8760, or `null` (no rule) | `{}` |
| `team_status.create` | `id: uuid7`, `team_id: uuid`, `category: status` (not `triage` or `duplicate`), `name: text` (1 to 40), `color?: label_color \| null` | `{}` |
| `team_status.update` | `id: uuid`, and at least one of `name?`, `color?` | `{}` |
| `team_status.delete` | `id: uuid`, `move_to_id?: uuid` | `{}` |
| `team_status.reorder` | `team_id: uuid`, `category: status`, `ids: uuid[]` | `{}` |
| `project.create` | `id: uuid7`, `team_id: uuid`, `name: name`, `prefix: prefix`, `access: access`, `member_ids?: uuid[]` (only when `access` is `private`) | `{}` |
| `project.rename` | `project_id: uuid`, `name: name` | `{}` |
| `project.set_access` | `project_id: uuid`, `access: access`, `member_ids?: uuid[]` (required when `access` is `private`, absent when `public`) | `{}` |
| `project.archive` | `project_id: uuid` | `{}` |
| `project.unarchive` | `project_id: uuid` | `{}` |
| `project_member.add` | `project_id: uuid`, `user_id: uuid` | `{}` |
| `project_member.remove` | `project_id: uuid`, `user_id: uuid` | `{}` |

The client applies offline mutations to its view at once (optimistic). It doesn't apply online mutations optimistically: they go through the same queue and the same push, the UI shows progress until the result arrives, and the change appears with the pull that follows. The UI only lets a person start an online mutation while connected (ADR 0002 offline table).

### Order of checks

Every mutation checks in this order; the first failure decides the code. Test vectors rely on it.

1. **Name** known to this server, else `unknown_mutation`.
2. **Arguments** match the schema of the name, else `validation_failed`. Pure shape checks, no database.
3. **Visibility:** the person is a current member of `workspace_id`, read in this mutation's transaction, also for a mutation that names no row (`label.create`); then every row the arguments name (issue, comment, project, team, label, saved view, parent, cycle, move target) is visible through `visible_project` / `visible_team` and in `workspace_id`; else `not_found`. A row that doesn't exist answers the same.
4. **Role:** owner-only mutations need an owner; comment edits and deletes need the author, as editing a project update does, and deleting one needs its author or an owner; changing, sharing or deleting a saved view that is shared with the person needs its creator (but an owner may delete one whose creator lost access to it); else `forbidden`.
5. **Archived:** issue, comment, project overview, milestone and project update mutations in an archived project, and a move into or out of one, are `archived`.
6. **Mutation rules:** conflicts, people, uniqueness and shape rules, each with its own code below.

**Deleted comments** are the one exception to step 3. A deleted comment has no row, so for `comment.edit`, `comment.delete` and `comment.set_resolved` a missing comment is looked up as a `comment_deleted` Activity event with that `comment_id` on an issue the person can see. If there is one, `comment.edit` and `comment.set_resolved` are rejected `comment_deleted`, and `comment.delete` is the [no-op](#no-ops) when the event's actor (the author) is the person, else `forbidden`. If there is none, it is `not_found` as usual.

The shape check runs first because it touches no data and reveals nothing.

### No-ops

These are `applied` with `{}` (or their usual result) and write no `change` and no Activity:

- Setting a field to the value it already has (`issue.set_status` to the current status, and so on).
- `issue.set_cycle` to the cycle the issue already has, or to `null` for an issue in no cycle. It is checked after the issue and the cycle are found and the project isn't archived, so it hides nothing.
- `issue.add_label` of a label the issue has; `issue.remove_label` of one it doesn't have. `label.update` that changes nothing.
- `issue.set_parent` to the parent the issue already has, or to `null` for a top-level issue. It is checked after the issue and the parent are found and the project isn't archived, so it hides nothing.
- `issue_relation.add` of a relation that exists (also one added at the same moment by someone else); `issue_relation.remove` of one that is not there. Both are checked after the issues are found, so they hide nothing.
- `comment.delete` of a comment that is already deleted, when the person was its author (two devices deleting the same comment).
- `comment.set_resolved` to the state the thread already has.
- `reaction.add` of a reaction the person already has on that target; `reaction.remove` of one that is not there, also when its comment was deleted.
- `assignment.mark_seen` when the person has no unseen marker on the issue; `assignment.mark_all_seen` with none.
- `team_member.add` / `project_member.add` of a current member; `team_member.remove` / `project_member.remove` of a non-member.
- `team.join` of a team one is in, `team.leave` of one one isn't in, `team.set_access` and `team.set_parent` to what the team has (#715).
- `workspace_member.set_role` to the role the person already has; `workspace_member.remove` of a former member.
- `workspace.delete` of a workspace already scheduled for deletion (the date doesn't move); `workspace.restore` of one that isn't.
- `user.set_name` with the name the person already has.
- `team.set_cycle_settings` that leaves every setting as it is; `cycle.rename` to the name the cycle already has; `team.set_cycle_options`, `cycle.set_description` and `cycle.set_dates` that change nothing.
- `issue.set_estimate` to the estimate the issue has; `team.set_estimate_scale` to the scale the team has.
- `project.set_overview`, `milestone.update` and `project_update.edit` that leave every value as it is; `issue.set_milestone` to the milestone the issue has; `project.unarchive` of a project that is not archived.
- `document.set_title` to the title the document has; `document.set_content` with the current `base_version` and the text it has; `document.move` to where it is; `document.delete` of a document in the trash already; `document.restore` of one that isn't; `document.set_appearance` to what the document has; `document.react` that changes nothing; `document_comment.edit` to the same body; `document_comment.delete` of a deleted one by its author; `document_comment.set_resolved` to the state the thread has; `document_comment.react` that changes nothing.
- `project_update_comment.edit` to the text the comment has; `project_update_reaction.add` of a reaction the person already has on that target; `project_update_reaction.remove` of one that is not there.
- `issue.delete` of an issue in the trash already; `issue.restore` of one that isn't; `issue.archive` of an archived one and `issue.unarchive` of one that isn't; `team.set_lifecycle_settings` that changes nothing.

## Rejection codes

A rejected result is stored and final. Every rejection rolls the mutation back on the client; the table says what else it does.

| Code | When | Client does |
| --- | --- | --- |
| `unknown_mutation` | The server doesn't know the name: too new for this server, or retired | Notice "Couldn't save …". Report to the error tracker |
| `validation_failed` | The arguments don't match the schema of the name; or the `name` of `workspace.delete` isn't the workspace's (at step 6, #700). `details.issues` as in the API error body | Report to the error tracker: the client's own validation should have caught it. For `workspace.delete`, say the name doesn't match |
| `not_found` | A row the arguments name doesn't exist, isn't visible to the person, or is in another workspace. Covers lost access, an issue moved to a project the person can't see, an assignee or label check on a row that's gone, and a mutation whose creating mutation was rejected | Notice per issue ("You no longer have access to WEB-12" or "… was not found"). The next pull purges what is gone |
| `forbidden` | Visible, but the role doesn't allow it: a mutation for owners and admins by a member or a guest, an owner-only one by anybody else ([permissions](permissions.md)), a comment edit or delete by someone other than its author, a project update edit by someone other than its author, or a delete by a member who is not its author | Notice "You can't change this" |
| `archived` | An issue, comment, project overview, milestone or project update mutation in an archived project, or a move into or out of one | Notice "This project is archived" |
| `description_conflict` | `issue.set_description` with `base_version` ≠ the issue's `description_version`; `document.set_content` with `base_version` ≠ the document's `content_version`; `document.set_title` of a title that is no longer `base_title`. `details.current_version` | Keep the person's text as a local draft, show "… changed this description while you were editing" with Compare / Use mine / Discard. "Use mine" queues a new `issue.set_description` with the new `base_version`. A document's text is kept the same way, and "Use mine" sends `document.set_content` with `new_version: true`; a refused rename is told in a notice |
| `comment_deleted` | `comment.edit` or `comment.set_resolved` of a comment that was deleted (its `comment_deleted` Activity exists on a visible issue); a reply or a reaction to one. The same for a comment on a document, which the server keeps as an empty row | Notice "This comment was deleted" |
| `assignee_no_access` | `issue.create` or `issue.set_assignee` with an assignee who isn't a current workspace member or can't see the project (D9), or `project.set_overview` with such a lead | Notice "… can't see this project" |
| `id_conflict` | A created `id` is already in use. (An ID that isn't a `uuid7` fails the argument check first: `validation_failed`) | Report to the error tracker. Notice "Couldn't save …" |
| `invalid_parent` | `issue.create` or `issue.set_parent`: the parent is in another project, is the issue itself, has a parent, or the issue has sub-issues. That is also every cycle: sub-issues are one level, so an issue can't be above itself. Also `comment.create` whose `parent_id` is a reply, and `comment.set_resolved` of a reply: threads are one level. Also the same for `document_comment.create` and `.set_resolved`, and `document.create` or `document.move` under a document of another place, under itself, or deeper than 10 levels | Notice "Can't make this a sub-issue", or what was refused for a comment |
| `invalid_cycle` | `issue.create` or `issue.set_cycle` with a cycle of another team than the one that owns the issue's project (P2). Only for a cycle of a team the person can see (an owner, or someone in both teams): a cycle of a team they can't see is `not_found`, like one that doesn't exist. Also `cycle.set_dates` and `cycle.end` for a cycle in the wrong state (decision 71) | Notice "Couldn't save …: that cycle belongs to another team" |
| `label_name_taken` | `label.create` or `label.update` with a name already used in the workspace, ignoring case | Show it inline in the label dialog |
| `status_name_taken` | `team_status.create` or `.update` with a name the team already has, ignoring case | Show it inline |
| `last_status` | `team_status.delete` of the only status of a category | Say that the category keeps one |
| `invalid_label` | A `parent_id` that is not a group; a group moved into a group; a label moved into a group of which some issue would then have two; `label.merge` of a label into itself or with a group | Show it inline in the dialog |
| `prefix_taken` | `team.create` or `project.create` with a prefix already used in the workspace | Show it inline in the dialog |
| `last_owner` | `workspace_member.set_role`, `workspace_member.remove` or `workspace.leave` would leave no current owner (D10) | Show it inline in the dialog |
| `triage_project` | `project.set_access` or `project.archive` on a team's Triage project (D21) | Show it inline in the dialog |
| `membership_invalid` | A person can't take that membership: `team_member.add` of someone who isn't a current workspace member; `project_member.add` (or `member_ids`) with someone not in the project's team; any `project_member` mutation on a public project; `team.set_access` to private by an admin who isn't in the team | Show it inline in the dialog |
| `invalid_team` | `team.create` or `team.set_parent` that would make a second level of sub-teams or make a team its own parent; a public sub-team of a private team (`team.create`, `team.set_parent`, `team.set_access`) | Show it inline in the dialog |

Examples, one per code, as the mutation sent and its result. Ana sends them after losing SEC (`…00d2`), except `assignee_no_access`, `invalid_cycle`, `last_owner` and `triage_project`, which Nora sends (`…00e9` is a cycle of another team). `…00e3` is Ben's comment, `…00d7` an issue in an archived project.

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000201", "name": "issue.set_status_v9", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d1", "status": "done" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000201", "status": "rejected", "code": "unknown_mutation", "message": "Unknown mutation issue.set_status_v9" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000202", "name": "issue.set_title", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d1", "title": "   " } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000202", "status": "rejected", "code": "validation_failed", "message": "The arguments are not valid", "details": { "issues": [{ "path": ["title"], "message": "Too small" }] } } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000203", "name": "issue.set_status", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d2", "status": "done" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000203", "status": "rejected", "code": "not_found", "message": "Not found" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000204", "name": "comment.edit", "args": { "comment_id": "01939000-0000-7000-8000-0000000000e3", "body": "Fixed the typo." } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000204", "status": "rejected", "code": "forbidden", "message": "Only the author can edit a comment" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000205", "name": "issue.set_priority", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d7", "priority": "urgent" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000205", "status": "rejected", "code": "archived", "message": "The project is archived" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000206", "name": "issue.set_description", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d1", "description": "Steps: open /login, click Sign in.", "base_version": 3 } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000206", "status": "rejected", "code": "description_conflict", "message": "The description changed", "details": { "current_version": 4 } } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000207", "name": "comment.edit", "args": { "comment_id": "01939000-0000-7000-8000-0000000000e1", "body": "Only in Safari 18." } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000207", "status": "rejected", "code": "comment_deleted", "message": "The comment was deleted" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000208", "name": "issue.set_assignee", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d2", "assignee_id": "01939000-0000-7000-8000-0000000000a2" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000208", "status": "rejected", "code": "assignee_no_access", "message": "The assignee can't see the project" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000209", "name": "comment.create", "args": { "id": "01939000-0000-7000-8000-0000000000e3", "issue_id": "01939000-0000-7000-8000-0000000000d1", "body": "Same here." } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000209", "status": "rejected", "code": "id_conflict", "message": "The id is already in use" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-00000000020a", "name": "issue.set_parent", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d1", "parent_id": "01939000-0000-7000-8000-0000000000d3" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-00000000020a", "status": "rejected", "code": "invalid_parent", "message": "The parent is in another project" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000210", "name": "issue.set_cycle", "args": { "issue_id": "01939000-0000-7000-8000-0000000000d1", "cycle_id": "01939000-0000-7000-8000-0000000000e9" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000210", "status": "rejected", "code": "invalid_cycle", "message": "The cycle belongs to another team than the issue's project" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-00000000020b", "name": "label.create", "args": { "id": "01939000-0000-7000-8000-0000000000f3", "name": "bug", "color": "orange" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-00000000020b", "status": "rejected", "code": "label_name_taken", "message": "A label with this name exists" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-00000000020c", "name": "project.create", "args": { "id": "01939000-0000-7000-8000-0000000000c4", "team_id": "01939000-0000-7000-8000-0000000000b1", "name": "Website", "prefix": "WEB", "access": "public" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-00000000020c", "status": "rejected", "code": "prefix_taken", "message": "The prefix is in use" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-00000000020d", "name": "workspace_member.set_role", "args": { "user_id": "01939000-0000-7000-8000-0000000000a0", "role": "member" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-00000000020d", "status": "rejected", "code": "last_owner", "message": "A workspace needs an owner" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-00000000020e", "name": "project.archive", "args": { "project_id": "01939000-0000-7000-8000-0000000000c1" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-00000000020e", "status": "rejected", "code": "triage_project", "message": "The Triage project can't be archived" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-00000000020f", "name": "project_member.add", "args": { "project_id": "01939000-0000-7000-8000-0000000000c1", "user_id": "01939000-0000-7000-8000-0000000000a2" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-00000000020f", "status": "rejected", "code": "membership_invalid", "message": "The project is public" } }
```

```json
{ "mutation": { "mutation_id": "0193a000-0000-7000-8000-000000000211", "name": "team.set_parent", "args": { "team_id": "01939000-0000-7000-8000-0000000000b1", "parent_id": "01939000-0000-7000-8000-0000000000b1" } },
  "result": { "mutation_id": "0193a000-0000-7000-8000-000000000211", "status": "rejected", "code": "invalid_team", "message": "A team can’t be its own parent" } }
```

The transient per-mutation result is not a rejection: `{ "status": "error", "code": "internal_error" }`, shown [above](#push-responses).

**No code reveals a row the person can't see.** Everything invisible is `not_found`, the same as missing, as in the API's [not-found rule](../../apps/api/README.md#errors). `forbidden` is only for rows the person can see. `assignee_no_access` and `membership_invalid` name people, who are all visible in the workspace scope, and projects the actor can see.

Two codes say that something exists, and are accepted exceptions. `prefix_taken`: prefixes are unique per workspace (D4), private projects included, so the prefix must be refused; only owners get past the role check to it, and they see every project anyway. `id_conflict`: an ID is unique across the database, so a taken one must be refused; it reveals only that a random UUID v7 is in use, which a client meets only by reusing or guessing one, and nothing about the row.

## Request errors

Errors of the whole request use the API's one error body, `apiErrorSchema`. They never carry rows or results.

| HTTP | `code` | When | Client does |
| --- | --- | --- | --- |
| 400 | `validation_failed` | No integer `protocol_version`, or the body doesn't match the request schema (bad envelope, too many mutations, non-empty `held` with a `null` cursor) | A client bug. Report it, stop syncing until the app reloads. For a push whose issues are all about mutations: [a refused change](#a-refused-change) |
| 400 | `bad_request` | The body isn't JSON, or is over 4 MB | Same. For a push: [a refused change](#a-refused-change) |
| 401 | `unauthorized` | No valid session, or the session is not of the person in `x-thrustq-user` | Stop syncing, keep the local copy and the queue but don't show them, also after a reload, until the session is confirmed again; ask the person to sign in. Signed in again as the **same** person: continue. As someone else: delete the local database first |
| 404 | `not_found` | The person isn't a current member of `workspace_id`, or it doesn't exist | Delete the whole local database, queue included, and show the removal notice (F15). Only for a `404` whose body is a valid error body from a sync endpoint, never for a network or proxy error |
| 409 | `conflict` | Push only: `client_id` has results stored for another person | Stop syncing and check the session again. While it still names the person the local database belongs to, delete the database, queue included, say so, and start again with a new `client_id`; otherwise keep it and show nothing of it. It can only happen if a database survived a sign-out |
| 429 | `rate_limited` | Too many requests | Wait for `Retry-After` (seconds), then retry |
| 500 | `internal_error` | Unexpected failure before any mutation ran, or in pull | Retry with backoff |
| 503 | `service_unavailable` | The server is starting or stopping, `protocol_version` is newer than the server's (a deploy in progress), or it is answering as many large pulls as it takes at once ([decisions 58 and 60](#decisions-made-here); with `Retry-After`) | Retry with backoff, not before `Retry-After` (seconds) when it is sent |

Backoff: wait 1 s, then double each time up to 60 s, plus up to 20% random jitter. A successful round resets it.

Examples, one per row:

```json
{ "code": "validation_failed", "message": "The request is not valid", "issues": [{ "path": ["held", "projects"], "message": "Must be empty when cursor is null" }], "requestId": "3f0c9a52" }
```

```json
{ "code": "bad_request", "message": "The request body is not valid JSON", "requestId": "3f0c9a53" }
```

```json
{ "code": "unauthorized", "message": "Sign in to continue", "requestId": "3f0c9a54" }
```

```json
{ "code": "not_found", "message": "Not found", "requestId": "3f0c9a55" }
```

```json
{ "code": "conflict", "message": "This client belongs to another person", "requestId": "3f0c9a56" }
```

```json
{ "code": "rate_limited", "message": "Too many requests", "requestId": "3f0c9a57" }
```

```json
{ "code": "internal_error", "message": "Something went wrong", "requestId": "3f0c9a58" }
```

```json
{ "code": "service_unavailable", "message": "Try again in a moment", "requestId": "3f0c9a59" }
```

## Client obligations

Everything a client must do for the guarantees to hold. The web engine (#164–#168) and the Swift client both follow it.

### The local database

- Holds the confirmed copy, the queue, the [description drafts](#description-saves-and-drafts), the cursor, the held sets, the `client_id`, the [time before which nothing is pushed](#retries) and a **local schema version**. All of it is per person and workspace.
- **One sync loop per local database.** Several tabs share one database on the web; only one of them pushes and pulls at a time. At most one push or pull is in flight, and a pull is never sent while a push is.
- **Several tabs, one copy** (web, #610). A tab whose pull was applied by another one brings what it shows up to the database: the tab that pulled hands the others what it applied (a `BroadcastChannel` named `<database name>:pulls`, up to 10,000 changes), and they apply the same to what they show. A tab that was handed only part of it, or nothing (too large, an older build, a `reset`), reads the copy again.
  The web client holds an exclusive [Web Lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API) named `<database name>:sync` around each push (read the `pending` entries, send, store the results in one local transaction) and each pull. A tab reads the queue only once it holds the lock, so an entry another tab just pushed is already `applied` and is not sent again, and pushes of two tabs never interleave out of order. Where the browser has no Web Locks the lock covers one tab only; two tabs may then send the same mutations, which the server answers from its stored results, so only the request is wasted.
- **Sync only for the person the server confirms.** A client may show the local copy of the person signed in last time before the session is checked (the web reads it at start, read-only), but it pushes and pulls only once the session names that same person and workspace. Until then nothing of the queue is sent and no answer is written into that database. If the session names someone else, the previous person's copy is never synced: it goes off screen and is deleted, as after a `401` (decision 34). Every push and pull names that person in `x-thrustq-user`.
- **Only the confirmed person's data stays.** Once the session is confirmed, the client deletes every local database, queue and draft of anyone else, and of a workspace the person is no longer in (a person can be in several, #716: each has a database of its own, and all of them stay). A person who had unsent changes in such a workspace is told ([decision 57](#decisions-made-here)).
- **Sign-out** sends the queue first if online, then deletes the whole local database. Unsent changes and description drafts are lost, and the sign-out dialog counts both (ADR 0002 guarantee, point 3).
- **A local schema version mismatch** after an app update: keep the queue, the description drafts and the `client_id`, delete everything else, pull with `cursor: null`. A pull reads the two versions in the transaction that writes its answer, and writes nothing into a database that is no longer of its own: a tab of a rolled back build, left open while the newer build came back and rewrote the database, stops as for an upgrade (next bullet).
- **A database taken from under a running client** (another tab of the web). When a newer build upgrades it, the old code stops for good: it first puts text a field still holds into the queue (and does the same before the reload on `upgrade_required`), then closes the database, never reopens it, sends and writes nothing more, and reloads the page once (when online). When another tab deletes it (sign-out, removal, someone else signing in), the client stops the same way, takes the copy off screen and does not create the database again. A connection the platform closed by itself is checked the same way when it reopens (`apps/web/lib/local-db/watch.ts`). A database that is already newer than the code when it is opened, as after a rollback, is not such a case: it is reset and used, as for any schema mismatch. Where the database can't be opened at all, the client says so and tries again when asked and on the next wake-up, never leaving the person with a loading state for ever.
- **What one tab queues, the others show**, also without a server: after a change is stored the web client tells the other tabs, which replay the queue as stored (`apps/web/lib/sync/queue-channel.ts`).

### The queue

- Each entry: the envelope (`mutation_id`, `name`, `args`), its state (`pending` or `applied`), the result once known, and an `error` count.
- **Push** sends the `pending` entries, oldest first, at most 100 at a time, and at most one `issue.set_description` per issue ([why](#description-saves-and-drafts)). `applied` entries are never sent.
- An `applied` entry stays in the queue, still replayed on top of the confirmed copy, until a pull **sent after its result arrived** has been applied. That pull contains its effect, so removing it then causes no flicker and replays nothing twice.
- Entries are applied to the view in queue order; replaying an entry must be a pure function of the view and the entry, so a client rebuilds the same view every time.
- **A change that shows before it is stored must survive the app going away in between.** The web client's IndexedDB write is asynchronous and can wait behind a pull's transaction, so in the same step that shows the change it also writes the envelope (and the text of a description draft) synchronously to `localStorage`, removes that copy once the write committed, and moves what a page left behind into the queue on the next start and before a push (`apps/web/lib/local-db/journal.ts`). **A recovered entry is appended where the queue ends when it is found**, not where the person made it: if another open tab queued a change to the same field in between, the recovered, older value is pushed after it and wins. It keeps its `mutation_id`, so it is never applied twice. The copy is deleted with its database. It is best effort: nothing is kept where storage is blocked or full, and a browser or device crash can lose it.

### Description saves and drafts

`issue.set_description` is the one mutation that depends on an earlier one: a second save of an issue is written against the version the first one makes. The server tracks no dependencies, and after a refused first save the second one could land on exactly the version someone else's edit made, and replace their text. So a client:

- **Sends at most one `issue.set_description` per issue in a request.** The next goes in the next request, after the answer to the first (the push loop continues until the queue is empty).
- **Keeps a refused save as a draft** ([`description_conflict`](#rejection-codes)): one per issue, in the local database, with the text, the `base_version` it was written against and the `current_version` the server answered. The draft is written in the same local transaction that removes the refused entry from the queue, and shown before the rollback shows the other text, so the text is never in neither (if the write fails, the entry stays and the push is tried again). A save refused while there is a draft already is folded into it, as below.
- **Folds saves queued behind a refused one into the draft.** While an issue has a draft, a `pending` `issue.set_description` of it is never sent: it leaves the queue, rolled back without a notice of its own, and its text is folded into the draft. The push goes on with what is queued after them.
- **Loses no view's text in a draft.** A client keeps with each queued save the text it was typed on (local only, never sent). Folding a save puts its text in the place of that one, so a person's later saves replace their earlier ones; also when other texts were folded in after it, and by a merge of paragraphs when part of it changed meanwhile. That merge removes a paragraph only where the folded text removed it: one the draft lacks is kept, because the draft may never have had it, so a paragraph the draft rewrote can show in both versions. A save typed on text the draft doesn't hold (a second tab that hadn't seen the first one's) is added after the draft's, a blank line between them, and so is the draft's own text when "Use mine" is refused while another is waiting. Text typed into a field that never showed the draft is added the same way. A longer draft counts as holding the text of "Use mine" only when the person typed it on at the end of that text, so a text cut short on purpose is not dropped. A save queued by a build that recorded nothing is added the same way when it was written against the version the draft was, since it is from another stay in the field. The draft keeps the parts apart so each view goes on replacing only its own.
- **Shows a draft everywhere at once.** Where several views share one database (web tabs), each follows the drafts as another one makes, edits or discards them, and has a new draft before it shows the text that refused it, so nobody edits the other person's text without seeing that their own is waiting. An open field nobody typed in follows the draft, and only typed text is written into it. "Use mine" sends nothing for a draft discarded or used meanwhile.
- **Never queues a save against a draft's version by itself.** While a draft exists the client edits the draft. "Use mine" queues `issue.set_description` with the draft's text and the `description_version` the person can see now, and deletes the draft in the same local transaction; if the server refuses it again, that is a new draft. "Discard" deletes the draft.
- **Drops the draft with its issue.** After a pull that purged or deleted the issue, its draft is deleted ([access loss](#access-loss-guarantee)). Sign-out and removal delete it with the rest of the database.
- **Bases a save on the version the person started from, not on the latest pull.** The base is the issue's `description_version` when they started editing, plus one for each save of their own. A pull that brings someone else's version while they type must not move it, or their next save would replace that text without a conflict.

### Optimistic changes

What a client shows for an offline mutation before the server confirms it. The mutators are shared (`optimisticMutators` in `packages/shared`), one per offline name; online mutations have none.

- **Pure.** A mutator reads the view (the confirmed copy plus the entries before it) and the entry: its arguments (as the shared schema parses them), its `mutation_id`, its result once known, and the person and workspace. No clock, no randomness, so a rebase rebuilds the same rows every time.
- **Times** of rows and values it writes (`created_at`, `updated_at`, `edited_at`, `assignment_seen_at`) are the time inside the `mutation_id`, a `uuid7`: when the person acted. The server's own times replace them with the next pull.
- **Issue numbers.** An issue created offline has `number: 0` until the `applied` result brings its number. No server row has `0` (numbers start at 1), so it means "not numbered yet": the UI shows `WEB-?`, lookups by key leave it out, and it is never sent. Once the result is stored, the replay uses its number, so `WEB-?` becomes `WEB-7` before the next pull. `issue.set_description` likewise takes `description_version` from its result, or `base_version + 1` before it.
- **Only what the client can know.** A mutator writes the rows the person sees change: the issue, its labels, a comment, markers marked seen, a saved view. It writes no Activity entries, aliases or markers: the server writes those with IDs and rules of its own, and they arrive with the pull. A label row added optimistically has the local ID `<mutation_id>:<label_id>`; the pull's row replaces it.
- **A missing target** (an issue deleted or purged meanwhile, a create that was dropped) makes the mutator do nothing. The [dangling rule](#dangling-mutations) then removes the entry.
- **Values the server keeps** are kept too: setting a field to its value, adding a label the issue has, writes nothing ([no-ops](#no-ops)).

### Dangling mutations

After every applied pull and after every rejection or local drop, the client (while it has a confirmed copy, that is a stored cursor) walks the queue in order, keeping a set `C` of IDs created by the entries it keeps (`id` of `issue.create`, `comment.create`, `label.create`, `saved_view.create`, `dashboard.create`, `team.create` and its `default_project.id`, `project.create`, `milestone.create`, `project_update.create`, `initiative.create`, `initiative_update.create`).

An entry is **dangling** when one of its **anchors** is neither in the confirmed copy nor in `C`. A dangling entry is dropped, rolled back, and its notice shown (one per issue). Anchors are the IDs in its arguments that name an issue, comment, notification, project, team, cycle or saved view: `issue_id`, `related_issue_id`, `comment_id`, `notification_id`, `project_id`, `team_id`, `cycle_id`, `saved_view_id`, `dashboard_id`, `parent_id` when not null, `milestone_id` (except on `issue.create`: the server keeps that issue and leaves a deleted milestone out, `milestone_dropped`), `project_update_id`, `initiative_id`, `initiative_update_id`. Not anchors: label and user IDs (the server checks those; a label's `parent_id` is one of them, it names its group), the IDs an entry creates, `team_id: null`, and `project_id` / `team_id` of `saved_view.create` (a view of a lost project simply matches nothing). `notification.delete` has none either: a row another device deleted is a no-op, not a lost change. `issue.delete` and `issue.restore` have no anchors at all: the delete's own optimistic change takes the issue out of the view, and an issue being restored is in no copy, so the server alone decides. The `team_id` of `saved_view.set_sharing` is one: a person who lost the team can't share a view with it.

Without a confirmed copy (before the first pull, after a `reset` or a schema change) every anchor would look missing, so the rule does not run: a rejection removes only the rejected entry, the server answers `not_found` for its dependants, and the next pull runs the rule.

This one rule covers three cases:

- **Purge** (ADR 0002 guarantee, point 2): queued mutations for a lost project lose their anchor with the purge and are dropped with the F15 notice.
- **Dependants** (ADR 0002 conflict table, last row): a comment on an issue whose `issue.create` was rejected loses its anchor when the create leaves the queue.
- **Deleted comments:** an edit queued on one device for a comment deleted on another.

### Retries

- Network failures and 5xx: same request again with [backoff](#request-errors). Same `mutation_id`s, so nothing applies twice.
- **Nothing is pushed before the retry time**, after a failed push or an `error` result: not for a new change, a wake-up, another tab or a reload (the web client keeps the time in the local database). So five `error` results take at least 15 seconds. A `Retry-After` given to a pull holds pushes as well. Coming back online, or signing out, ends the backoff after a failed request, never a `Retry-After` or the wait after an `error` result. A shorter `Retry-After` doesn't shorten a longer one that is running.
- A failed push and a failed pull are retried separately: a pull that works does not cancel the retry of a push.
- A pull that fails changes nothing locally. The next one sends the same cursor and held sets.

### A refused change

A push answered `400` sends nothing and stores nothing, and the same queue gets the same answer after a reload. When the answer is about the mutations, the client finds the one and lets the person decide (#678). This is client behaviour only: no message changes, so it works with any server build ([Versioning](#versioning) says what a later change to the request must keep in mind).

**Which answer counts.** The API's own error body with `bad_request` (the body was refused, and between two pushes only the mutations in it differ), or with `validation_failed` where every issue's `path` starts with `"mutations"` and an index. Nothing else is put on a mutation: not a `400` about the request's own fields, not a proxy's body, not any other status, not a missing answer. Those follow [Request errors](#request-errors).

**Finding it.** After such an answer the client sends the mutations of that request again **one per request**, in order. The server checks a request before it runs anything, so what is ahead of the refused one is applied as usual. The mutation answered with such a `400` when sent alone is the refused one: it was refused at least twice. The client marks it in the queue and stops syncing. Nothing after it is sent, and nothing is dropped.

**What the person sees** (web): "Sync stopped. A change couldn't be sent.", and from it what the change is, on which issue, the text they typed with a way to copy it, and **Discard**. The offer is for a marked mutation only.

**Reload and tabs.** The mark is in the queue, so it shows again after a reload, and every tab stops and goes on together. A reloaded client sends the marked mutation once more, alone: a server that takes it now (after a fix) clears the mark, and sync goes on.

**Discard** removes the marked mutation and what cannot be sent without it, after telling the person which: the entries the [dangling rule](#dangling-mutations) would drop for want of an ID only the removed ones create, and uses of a label they create. An `issue.create` that only carried such a label stays, without it. A later `issue.set_description` of the same issue stays, with its `base_version` lowered by one, since the save it was counted on is gone. Everything else in the queue is then pushed.

## Versioning

- **Protocol version** in every request. The server supports the current version and the one before it (ADR 0002); this is version 1, so it supports only 1. A newer server answers older clients in the shape of their version.
- **A new value in a closed list** (a status, a role, an Activity `kind`) fails the whole pull of a web build from before it. The API tells the build of the release before by the headers it does not send, and answers it with values it knows, or leaves the row out (`apps/api/src/sync/earlier-build.ts`). A new list value needs a line there.
- **A later build names itself** with `x-thrustq-build` (`SYNC_BUILD`, now `2`: the `pull_request` notification type), so what it doesn't know can still be left out of its answers. No header means build 1, or an older one told apart as above. A new list value raises `SYNC_BUILD` and gets a line in `earlier-build.ts`.
- **A new version is needed** for any change an older client would misread: a changed field, a changed meaning, a new required field, a new `type`, a new rejection code. Adding an optional response key is not one (clients ignore unknown keys).
- **New synced entities and columns** come with a local schema version bump in the client. An old client ignores an unknown entity or key. The updated client re-downloads ([above](#the-local-database)), so it gets what it skipped. **A new column of an entity that is already out has a default in its row schema:** the newer client can reach an older server, and one missing column fails the whole pull. A copy downloaded from a server from before team statuses is dropped and downloaded again at the first change that names a status (`apps/web/lib/local-db/old-server-copy.ts`).
- **A push carries only what the server it may reach knows.** During a deploy a newer client can reach an older server, which answers a key it does not know with a `400`. Where that points into `mutations`, the client takes it for [a refused change](#a-refused-change) and offers to discard what the person did. So a new key of a mutation or its arguments, optional ones too, is sent only once every server that may answer accepts it.
- **Mutation names are stable.** A changed meaning gets a new name, `_v2` appended: `issue.set_status` → `issue.set_status_v2`. The server keeps the old handler for one more protocol version, so queued mutations survive an app update. After that the old name answers `unknown_mutation`.

## Coverage of ADR 0002

### Conflict table

| ADR 0002 row | In the protocol |
| --- | --- |
| Status, priority, assignee, title: per-field last write wins | One mutation per field (`issue.set_status`, …). Applied in arrival order, each in its own transaction, so the later one wins. Both write Activity. The losing client sees the winner on its next pull: the confirmed copy has it, and its own entry has left the queue |
| Labels: add / remove operations | `issue.add_label` and `issue.remove_label`, each a [no-op](#no-ops) when already true. There is no "set labels" mutation |
| Description: detect, don't overwrite | `base_version` in `issue.set_description`; `description_conflict` with `details.current_version`; the client keeps a draft |
| Comments: append-only, author only, delete wins | `comment.create` with a client `id`; `forbidden` for non-authors; `comment_deleted` for an edit after a delete; a second delete is a no-op |
| Assignee without access | `assignee_no_access`. The server also unassigns on lost access (D9) in the same transaction as the change that caused it |
| Edit to a moved issue | Mutations name the issue's UUID, so they still apply after a move. If the person can't see the new project: `not_found`, and the next pull purges the issue (a `delete` under the old project) |
| Ordering and dependencies | Per-client FIFO: [batch semantics](#batch-semantics) and one sync loop per client. A rejection doesn't stop the batch. Dependants: the [dangling rule](#dangling-mutations) on the client, `not_found` on the server |

### Access-loss guarantee

| ADR 0002 point | In the protocol |
| --- | --- |
| Never a row, Activity entry, alias or count the person can't see at the moment of the pull | Pull reads visibility in the same snapshot as rows and cursor; every change and snapshot row passes the filter on all its scope columns; an alias that names another project carries `ref_project_id`; pull sends no counts |
| 1. One visibility query | `visible_project` and `visible_team` decide purge, bootstrap, the change filter and the push checks |
| 2. Purge on every pull | `purge` in every `changes` response; the client deletes rows and references; queued mutations go by the dangling rule |
| 3. Sign-out and removal delete everything | Sign-out deletes the local database; removal answers `404 not_found`, which deletes it too |
| 4. Writes re-checked | Every mutation checks visibility in its own transaction when it runs, not when it was queued: `not_found` |
| 5. Activity redaction | `activity_event_ref` and cross-project `issue_alias` rows reach only people who see both projects. `activity_event.data` never names another project (data model) |
| 6. Reset on doubt | `reset` with `inconsistent` whenever the log and the tables disagree. The client deletes its copy before anything else |

## Test vectors

The shared vectors are JSON files in [`packages/shared/sync-vectors`](../../packages/shared/sync-vectors), run by the server tests and later by every client. Each holds a starting state, steps (mutations from several clients, membership changes, pulls) and the expected responses and local states. The format is described in that folder's README and checked by `syncVectorSchema` in a unit test. The examples in this document are written to be lifted into them. The five [spike cases](decisions/0002-offline-and-sync-model.md#spike-own-protocol-vs-powersync) are the first vectors: first sync without the private project, a queued change sent twice and applied once, removal purging rows, references and queued mutations, a move into a private project removing the issue and its Activity for people who can't see it, and concurrent status changes.

Invariants the property-based tests check, besides those in ADR 0002:

- Every `(entity, id)` appears at most once in a pull response.
- Applying a pull to the confirmed copy gives exactly "server rows ∩ visible to the person" for the held scopes.
- Pulling twice with the same cursor and held sets gives the same response, if nothing was written in between.
- A push sent twice gives the same `results`, and the second writes no `change`.
- `results[i].mutation_id` equals `mutations[i].mutation_id`.

## Decisions made here

Open points the earlier documents left, decided for protocol version 1.

1. **Pull is `POST /api/sync/pull` with a JSON body**, not `GET /sync/pull?cursor=N` as ADR 0002 sketched. The held lists can be long, and every route lives under `/api`.
2. **The cursor is an opaque string.** Version 1 servers put the decimal `seq` in it, but clients never look inside, so the format can change (epochs, compaction) without a new protocol version.
3. **Protocol outcomes are `200` responses with a `type`** (`changes`, `reset`, `upgrade_required`, `results`). Request failures keep the API's one error body. A client never parses an error to keep syncing.
4. **A protocol version newer than the server's is `503 service_unavailable`**, a transient state during a deploy.
5. **Snake_case everywhere in the protocol**, matching the data model's columns. Only the API error body keeps `requestId`.
6. **`client_id` is sent once per push**, not in every envelope. The envelope is still `(client_id, mutation_id, name, args)`.
7. **Pull snapshot and incremental changes are one `changes` list**: incremental first in `seq` order, then the snapshot in a fixed entity order. One `(entity, id)` at most once. No paging in version 1: a first sync is one consistent snapshot, fine at our size.
8. **Purge before changes, in one local transaction.** An issue moved out of a lost project into a visible one survives.
9. **A server inconsistency is a `reset`**, and the client deletes its copy before the follow-up pull, so even a failed pull leaves nothing it shouldn't.
10. **Push runs mutation by mutation and stops at the first unexpected failure**, returning the results so far and an `error` for the failing one. Rejections never stop it. The result is stored in the mutation's own transaction.
11. **The server doesn't track dependencies between mutations.** Missing rows give `not_found`; the client drops dependants by one [dangling rule](#dangling-mutations), the same rule that drops queued mutations after a purge.
12. **An `applied` entry stays in the queue until the next pull**, so the view doesn't flicker between the result and the pull.
13. **Five `error` results in a row drop a mutation**, so a server bug can't block a queue forever. Safe because `error` is never applied.
14. **A closed set of rejection codes**, listed above, with a fixed order of checks. Shape validation runs before visibility.
15. **Setting a value to what it is, and repeated adds and removes, are no-ops** that write no change and no Activity.
16. **An alias that names another project carries `ref_project_id`**, like `activity_event_ref`, and both are purged as references and re-sent on bootstrap. The data model sent such aliases to everyone who sees the issue, which would show a project ID and number from a project the person can't see; ADR 0002 forbids that for aliases. The [data model](data-model.md#sync-scopes) is updated to match.
17. **A `401` keeps the local copy** behind the sign-in screen, so an expired session loses no queued work; a different person signing in deletes it. A `404` on the workspace deletes it (F15).
18. **Online mutations use the same queue and push**, without optimistic apply.
19. **Limits:** 100 mutations and 4 MB per push; 100 IDs per array argument, 500 for `member_ids`; timestamps in milliseconds.
20. **Retired mutation names get a `_v2` suffix**, e.g. `issue.set_status_v2`.
21. **A `uuid7` also has the RFC 9562 variant**, and an ID of the wrong shape is `validation_failed`, not `id_conflict` (found while writing the schemas, #151).
22. **Deleting an issue on the client deletes the rows under it.** A move out of sight sends only the issue's `delete`; without this rule its aliases and Activity would stay behind (#151).
23. **Taking an issue number doesn't change the `project` row**, so issue creates and moves don't re-send the project (#151).
24. **An issue created offline has `number: 0` until its result arrives** (#166). The row type stays the wire's, and `0` can't be a server number. See [optimistic changes](#optimistic-changes).
25. **Optimistic times come from the `mutation_id`** (a `uuid7`), so replaying an entry is pure (#166).
26. **The web client pushes and pulls under one Web Lock per local database** (#166), so two tabs don't send the same mutations or reorder them. See [the local database](#the-local-database).
27. **The collapse looks at every change of a row in the window, not only the visible ones** (step 7). A move writes a `delete` only for the issue; the rows under it get an `upsert` under the new project. For a person who sees only the old project, a comment's last *visible* change is an upsert whose scope is no longer the row's, which would answer a false `inconsistent`, and sending the row would leak it. The last change overall is the invisible one, so the comment is sent as a `delete`, which is a no-op after the issue's own `delete` (#155).
28. **`cursor_expired` is decided by a watermark**, `workspace_counter.expired_seq`: changes with `seq` up to it may have been deleted, so a cursor below it answers `reset` with `cursor_expired`; a cursor equal to it is fine, every change after it is kept. Whatever deletes changes raises it in the same transaction, under the counter's row lock. It is read with `last_seq` from the same row, in the pull's snapshot. A watermark rather than "the oldest `seq` left in the log", so a compaction that keeps some old changes can't make a cursor look whole (#156). Such a compaction must keep each row's newest change up to the watermark, which the pull reads (decision 55).
29. **A `delete` in a bootstrapped scope is still sent** (step 6 leaves out the bootstrap's scopes). Its row is gone, so the snapshot can't carry it, and the client may hold the row from another scope: a row moved out of a held project into the newly visible one and then deleted there. A `delete` of a row the client doesn't have is a no-op. A visible `upsert` there is left out, as step 6 says: its current row is in the snapshot (#156).
30. **Redaction is by rows, not by rewriting.** "A kept Activity entry that names a lost project is re-sent redacted" (ADR 0002) needs no re-send: `activity_event.data` never names a project, and every name of another project is a row of its own (`activity_event_ref`, a cross-project `issue_alias`) scoped by `ref_project_id`. On purge the client deletes those rows and keeps the entry; the pull filter never sends them to someone who can't see the named project; and the snapshot of a project gained re-sends them. The `issue.move` and `project_member.remove` vectors (3 and 4) check it end to end (#156).
31. **The first sync is one answer, held to a budget** (#157). Decision 7 stands: no paging in version 1. Measured against the real endpoint with the spike's benchmark, 5,000 issues over 10 projects, each with its alias and `issue_created` entry, and 1,000 comments: 16,020 rows, 6.9 MB of JSON, 21 SQL statements, about 140 ms on an idle laptop (the spike's own protocol took 45 ms for bare issues); 10 changes afterwards take about 10 ms. The budget, checked on every run: 1 s (stretched on a slower machine), 8 MB, 27 statements (25 until the git links and settings of #693 were added; one read per synced entity, except the user scope, which is one read for all its entities since #484, so a new one adds none; [performance guide](../guides/performance.md#the-pulls-statements)), and at most 12 bind parameters in any statement, whatever the size of the workspace or of the held lists: a list of ids is one array parameter, never one parameter per id. A workspace that outgrows one string gets the same one answer sent as lines, not pages ([decision 59](#decisions-made-here)), and the reads of the large entities go through cursors, so the statements grow by one for every 2,000 of their rows.
32. **A pull answer is applied only to the state it was asked from** (#167). The client applies a `changes` answer only while its stored cursor and held sets are still those the request sent; otherwise another pull was applied in between (two web tabs without Web Locks, a late answer) and the answer is dropped unwritten. The cursor is still never compared, only checked for equality with what was sent.
33. **A hidden web tab doesn't pull** (#167). The timer pulls only while the tab is visible; showing the tab, focus and coming back online run a round. A `reset` that answers the follow-up `cursor: null` pull too ends that pull; the next round tries again, so a broken server can't make the client loop.
34. **Sync starts only after the session is confirmed** (#167). The web opens the remembered person's local copy at start without waiting for the network, but read-only: no `mutate`, no push, no pull, until `GET /api/auth/me` names the same person and workspace. A different person: the remembered copy is never synced, every other person's local database is deleted (the `401` row of [request errors](#request-errors)) and the confirmed person's own copy opens. A `401`: the copy is hidden and stays on disk. A person signed in to another workspace, or to none: the copy is hidden, and deleted as [decision 57](#decisions-made-here) says. Offline: the copy stays on screen, read-only, and the session is checked again on the next wake-up and, while the browser says it is online but the server can't be reached, with the backoff of [request errors](#request-errors); the indicator shows the offline line meanwhile. Offline editing after a reload waits for that check. Without it, a queue could be pushed under someone else's session and their pull written into the wrong database.
35. **The dangling rule skips `applied` entries** (#168). An entry the server already applied is never dropped or noticed ("Couldn't save" would be false); its mutator does nothing without its target, and it leaves with the next pull. Its creates still count in `C`. The web client runs the rule after every push answer that rejected or dropped something, and inside the pull's local transaction, so a purge removes the rows and the pending mutations for them together.
36. **One notice per issue and batch** (#168). A batch is one push answer or one pull. An issue's notice gives the reason of its first refused mutation; dependants dropped with it add nothing. Changes about no issue share one notice; codes the dialogs show inline raise none.
37. **A failure has no text of its own** (#168). Online but unable to sync (a failure, retried with backoff, or sync stopped) is `error` in the status the UI reads, and the indicator shows it as "Offline, changes will sync": to the person it is the same situation. The exception is a sync that only a reload starts again (a client error, or an upgrade one reload didn't bring): nothing syncs meanwhile, so the indicator and the issue's fields say to reload (#671). A request that failed while the connection changed isn't counted as a failure: the round the change triggers decides.
38. **`issue.create` takes its number from the project's counter in the push transaction** (#100). The project row is locked first, so creates and moves into one project run one after the other, and a rejected create rolls its number back: no gaps from rejections, and a number is never given twice. The checks run in the [usual order](#order-of-checks): project visible, parent and labels found, project not archived, then `id_conflict`, `assignee_no_access`, `invalid_parent`. A parent or label the person can't see, or that doesn't exist, is `not_found`. It writes the issue, its first `issue_alias`, `issue_created` Activity and, for what it was given, `issue_label` rows and the assignee's "new" marker (none that shows when the creator assigns themselves). The first assignee and labels are part of the issue, so they have no `assignee_changed` or `label_added` entries. The project row isn't written to the log.
39. **Issue field mutations** (#101). `issue.set_title`, `set_status`, `set_priority`, `set_assignee` and `set_due_date` are last write wins: each locks the issue row, so two people changing different fields both win and two changing the same one are applied in arrival order, both in Activity. `issue.set_description` is the exception: a `base_version` other than the issue's `description_version` is `description_conflict` with `details.current_version` and writes nothing, and the check comes before the [no-op](#no-ops) (a stale write is always rejected, even with the text the issue already has). A write on the current version with the current text is a no-op that answers the current version. Otherwise the version goes up by one, the result carries it, and `description_changed` has `{ version }`. `issue.set_assignee` checks the assignee after the issue (`assignee_no_access`), and unassigning needs no check. It replaces the "new" marker: the old row is deleted (a `delete` change for the old assignee) and a new one is written for the new assignee, already seen when they assign themselves; unassigning only deletes it. Its Activity is `assignee_changed` with `reason: null`. When assigning someone it locks the issue's project first (`no key update`, like every change that reduces access), so it can't commit an assignment a concurrent loss of access (D9) has already looked past.
40. **Labels: `label.create`, `issue.add_label`, `issue.remove_label`** (#102). `label.create` is online, open to every current member, and names no row: the push's membership check is all it needs. A name used in the workspace, ignoring case and surrounding spaces, is `label_name_taken` and the existing label is left as it is; the unique index on `(workspace_id, lower(name))` decides, so two people creating one name at once get one label and one rejection. The client reads the existing label from its local copy (`selectLabelByName`) before it offers "create". `id_conflict` is checked first. A label writes one `label` change and no Activity. `issue.add_label` and `issue.remove_label` check the issue visible, then the label in the workspace (both `not_found`), then the project not archived. Each locks the issue row, so a concurrent `issue.move` has committed before the checks run; two people adding different labels to one issue write different rows and keep both. A label the issue has, or doesn't have, is a [no-op](#no-ops). An add writes the `issue_label` row and `label_added`; a remove deletes it and writes `label_removed`, each with `{ label_id }`. The issue row itself isn't written.
41. **Comments: `comment.create`, `comment.edit`, `comment.delete`** (#119). All three lock the comment's issue row first, so a concurrent `issue.move` has committed before the checks read the issue's project, and a delete and an edit of one comment run one after the other (the edit then finds no row). They check the issue visible, the author (`forbidden`, an owner included), then the project not archived. A comment that doesn't exist, or is on an issue the person can't see, is `not_found` before `forbidden`, so nobody learns that it exists. The author is the person, never an argument. `comment.create` is `id_conflict` for an `id` a comment has or had: a deleted comment's id is still in its `comment_deleted` entry, so a deleted comment can't come back, and "delete wins" holds. A comment on an issue whose own creation was rejected is `not_found`: there is no issue row. An edit with the text the comment has is a [no-op](#no-ops): no `edited_at`, no entry; the body is compared as sent, not trimmed. The deleted-comment lookup (step 3's exception) reads `activity_event` by `comment_id`, so there is an index for it (`activity_event_comment_id_idx`). For a deleted comment, `comment.edit` is `comment_deleted` whoever sends it and `comment.delete` is a no-op for the author and `forbidden` for anyone else, as the exception says: neither looks at the archived state, because nothing is written. Each of the three writes one Activity entry (`comment_created`, `comment_edited`, `comment_deleted`, `data: {}`, `comment_id` set), with a change for the entry and one for the comment (an `upsert`, or a `delete` for a deleted comment).
42. **`issue.set_parent`** (#202). Sub-issues are one level in one project, and the rule is checked on the server's current rows, never on what the client saw. Checks, in the [usual order](#order-of-checks): the issue and the parent visible (`not_found`: a parent in a project the person can't see answers like one that doesn't exist, so the answer never says that it exists; a parent they can see in another project is `invalid_parent`), the issue's project not archived, the [no-op](#no-ops), then `invalid_parent` for a parent that is the issue itself, is in another project, has a parent, or an issue that has sub-issues. A cycle is always one of those, so there is no walk up the tree. It writes the issue's `parent_id` and one `parent_changed` entry with `{ from, to }` (issue IDs, `null` for none); the parent's row is not written, it holds no list of its sub-issues. The mutation locks the issue and the parent together, `for update` in id order (the order `issue.move` locks an issue and its sub-issues in), and reads after the locks. Every change the rule depends on locks one of the two rows: another `issue.set_parent`, `issue.move` of either (or of a sub-issue of the issue, which `issue.move` locks too) and `issue.create` under the parent (`for share`). So A under B and B under A at once give one `applied` and one `invalid_parent`; a sub-issue joining an issue while that issue goes under another can't build a second level; a parent that moved away meanwhile is `invalid_parent`, never a foreign key error. When a parent or a sub-issue is moved (F14), `issue.move` clears the parent of the moved issue and of its sub-issues (decision 15 of the data model), so the sub-issue can't follow: the client gets `invalid_parent` for a stale `issue.set_parent` and the person sets the parent again after moving the sub-issue too. The client's mutator leaves the view alone for a change the server would reject for these reasons, so a screen never shows a sub-issue across projects or on a second level. Vector 9 shows the cycle, the other project and the move.

43. **Description drafts** (#107). The rules are in [Description saves and drafts](#description-saves-and-drafts). The draft is a table of the local database (`drafts`, key `issue_id`), not a synced entity: it holds text the person wrote and the server refused, never sent by itself. Adding it bumped the local schema version to 2, and a schema change keeps drafts like it keeps the queue. One `issue.set_description` per issue in a request costs a round trip per saved text when several are queued (a long offline edit); the autosave sends after a second without typing, so that is a few, not hundreds.

44. **Saved views: `saved_view.create`, `saved_view.update`, `saved_view.delete`** (#128). Offline, personal, in the user scope: the change has `user_id` and no project or team, so only the owner's devices receive it, in a first sync and in every pull after. A view of anybody else's is `not_found` for update and delete, the same answer as for one that doesn't exist, so an id says nothing about other people's views (amended by [decision 53](#decisions-made-here): not for a view shared with a team the person sees, which is `forbidden`). `create` needs the named project or team to be visible (`not_found` otherwise, also for one in another workspace) and answers `id_conflict` for an id in use, whoever owns it. `update` takes `name`, `filters` and `layout`; the scope and its project or team never change. Values the view already has are a no-op that writes no change (the filters are compared as stored, whatever the order of their keys; an MVP filter and the v2 filter that means the same are different values). `filters` is the v2 filter or the MVP shape (#420): the server validates the shape and stores it as sent, and a pull sends it as stored, so an MVP view stays one until its owner updates it. [`17-saved-view-filters-v2.json`](../../packages/shared/sync-vectors/17-saved-view-filters-v2.json) is the vector. The server checks nothing about a project or team after the create: a view whose project the person lost is still delivered (the purge of the project doesn't touch it) and editable, and the client matches the issues it can see, which for a lost project is none. A second delete of a view is `not_found`: the no-ops above don't list it.
45. **`project.archive`** (#204). Online, owners only. Checks, in the [usual order](#order-of-checks): the project visible (`not_found`), the actor an owner (`forbidden`), then `triage_project` for a team's Triage project (D21). It takes the project row's lock like every change to a project, so an issue mutation that holds the row commits first and the next one is `archived`. It sets `archived_at` and writes one `project` change, nothing else: issues, comments, members and assignees are untouched, and the project and its issues stay in every pull for the people who see them (data model: archiving only stops writes). So the issues stay in My issues and in search, and open by their address. Archiving an archived project is a [no-op](#no-ops) that keeps the first `archived_at`. Nothing brings a project back and nothing lists archived ones: not designed (F20), listed as post-MVP in the roadmap.
46. **Marking as seen: `assignment.mark_seen`, `assignment.mark_all_seen`** (#196). Both are offline and write no Activity. `assignment.mark_seen` locks the issue row (as `issue.set_assignee` does, so a reassignment is either before it, and the marker is gone, or after it, and deletes the row it updated), checks the issue visible (`not_found`, step 3), and sets `assignment_seen_at` on the person's own unseen marker of that issue, with one `upsert` of the marker. No marker, a seen one, or the marker of another assignee is a [no-op](#no-ops): the answer never tells who an issue is assigned to or whether they saw it. It does not check the archived state (step 5): seeing an assignment is not an edit, and an issue in a project archived after it was assigned must lose its dot. `assignment.mark_all_seen` names no row: it locks the person's unseen markers in this workspace in id order, sets them all and writes one `upsert` each; none left is a no-op. The marker is in its owner's user scope (decision 7 of the data model), so these changes reach that person's devices only and no one else's pull names the marker, seen or not. The marker is created by `issue.create` and `issue.set_assignee` (a new row, so a reassignment is a `delete` for the old assignee and an `upsert` for the new one; assigning yourself writes it already seen) and deleted by an unassignment or a loss of access, as before. [`11-assignment-markers.json`](../../packages/shared/sync-vectors/11-assignment-markers.json) is the vector.
47. **Cycles: `team.set_cycle_settings` and `cycle.rename`** (#419). Both are online and owners only, so they run under the usual checks: the team (or the cycle's team) visible (`not_found`: a person outside the team, and a cycle that doesn't exist, can't tell them apart), then owner (`forbidden`). `cycle` is a synced entity in the **team scope**: the change has `team_id` and no project, so the team's members and the owners receive it in a first sync, in a bootstrap and in every pull, and a team's purge takes its cycles with it. The `team` row carries the settings (`cycles_enabled`, `cycle_length_weeks`, `cycle_start_weekday`, `cycle_settings_by`); `issue.cycle_id` exists in the database but not on the wire until #421. A client that doesn't know `cycle` ignores it, as it ignores any unknown entity, so the protocol version stays 1, and the web client's local schema version went up so a person's copy is downloaded again with the cycles in it. `team.set_cycle_settings` locks the team row (`for no key update`, like every team mutation) and then derives the cycles from the **server's date in UTC** (`Clock`, not a column of the request), so two owners turning cycles on at once get one set of cycles. The dates are the server's choice, which is why a vector that shows them names the day it runs on: the optional `today` of the [vector format](../../packages/shared/sync-vectors/README.md#format). A setting that is already as asked, and a name that is already the cycle's, are no-ops that write no change (decision 15). Cycle rows are created by the database (`uuidv7()`), never by a client `id`. Rules and layout: [cycles](../product/cycles.md).
48. **Relations: `issue_relation.add` and `issue_relation.remove`** (#424, P15). Both are offline, and open to any member who can see **both** issues (`not_found` for either one, the answer of an issue that does not exist, so an id says nothing about issues the person can't see) in projects that are not archived (`archived`). `issue_id` blocks, or is a duplicate of, `related_issue_id`; the same arguments name the relation for the add and for the remove, so a client that never saw the row's id can remove it, and the row's own `id` is made by the server, never sent. `related` has no direction: the server stores the pair in id order, and the web client's mutator does the same, so `A related B` and `B related A` are one row. An issue related to itself is refused by the argument schema (`validation_failed`) and by a database check, so there is no new rejection code and no protocol version change. The pair and type are unique, so two people adding the same relation at once write one row, and the second is a no-op (decision 15) that still answers `applied`. `issue_relation` is a synced entity in the **project scope with a reference**: the change has `project_id` of `issue_id`'s issue and `ref_project_id` of `related_issue_id`'s when that is another project, so the pull's filter gives the row to people who see both projects and to nobody else, and the snapshot of a project gained brings the relations that name it, as it does for `issue_alias`. The scope follows the issues' **current** projects: `issue.move` writes the issue's relations (either end) again with the new scope. A client that no longer sees both ends gets the issue's `delete` (or its project's purge), which takes every relation on either end along, so the server sends no `delete` of the relation in that case. A client that doesn't know the entity ignores it, so the protocol version stays 1, and the web client's local schema version went up so a person's copy is downloaded again with the relations in it. The two new Activity `kind`s and the new `other` side of `activity_event_ref` are values of existing columns, which an older client's row schema does not know: it reads such a row as invalid and its pull fails until the app is updated. The roadmap treats a new Activity kind as no protocol change (P3, `cycle_rollover`), and the web client, the only one today, is served from the same deploy as the API, so this is left as it is. It is an open point for a native client, which would have to read unknown kinds and sides leniently. Each change writes one `relation_added` or `relation_removed` entry on **each** issue: `data` is `{ type }`, how that issue reads the relation (`blocks` or `blocked_by`, `duplicate_of` or `duplicated_by`, `related`), and the other issue is an `activity_event_ref` with side `other` (its project and number), so a person who sees only one side reads "another issue" and no id, name or number of the other (decision 30). "Mark as duplicate of" also cancelling the issue (P15) is **not** part of `issue_relation.add`: the screen of #429 sends `issue_relation.add` and `issue.set_status` as two normal mutations. [`19-relations.json`](../../packages/shared/sync-vectors/19-relations.json) is the vector.
49. **`issue.set_cycle`, `issue.create` with a cycle, and the cycle cleared by `issue.move`** (#421). `issue.set_cycle` is offline and last write wins: it locks the issue row, so two people setting different cycles both win in arrival order and both are in Activity (`cycle_changed` with `{ from, to }`, the cycle ids; `null` is no cycle). Checks, in the [usual order](#order-of-checks): the issue visible (`not_found`), the cycle in the workspace and its team visible to the person (`not_found`: a cycle of a team they can't see can't be told from one that doesn't exist, as for a parent in decision 42), the project not archived, then the no-op (the cycle it already has, or `null` without one), then `invalid_cycle` (step 6) for a cycle of a team the person can see that is not the team of the issue's project. `issue.create` takes the same optional `cycle_id`, with the same checks, `invalid_cycle` last; a created issue's cycle is part of the issue, so there is no `cycle_changed` entry. Cycles being off for the team and a cycle that has ended are **not** refused: P2 doesn't say so, and they are open points ([cycles](../product/cycles.md#open-points)). The cycle's team row is locked first (`no key update`, as `team.set_cycle_settings` takes it), so turning cycles off, which deletes the upcoming cycles that have no issue, either finds the issue already in the cycle and keeps it, or runs first and the set is `not_found`; the foreign key's `restrict` is never what answers. `issue.move` to a project of **another team** clears `cycle_id` and writes `cycle_changed` before `moved`, with `{ "from": null, "to": null, "reason": "moved" }`: no cycle id, because the people who read the entry are the new team's and cycle rows are team data. Entries written earlier keep their ids, which then resolve to nothing for them ("a cycle"). The row's `cycle_id` is on the wire from this decision on; an older client ignores the key ([Versioning](#versioning)), and the web client's local schema version went up so an updated client downloads what it skipped. Vector `20-issue-cycles`.
50. **Notifications: `notification.mark_read`, `notification.mark_unread`, `notification.mark_all_read`, `issue.subscribe`, `issue.unsubscribe`, `notification_preference.set`** (#431; P7 to P11). All six are offline, write no Activity and change nothing of the issue. They act on the person's **own rows only**, in the user scope: the change has `user_id`, and for a notification and a subscription the issue's current project, as a marker does, so each reaches that person's devices only and only while they can see the issue. A notification of someone else's, one that doesn't exist, and one about an issue the person can't see (P8) are all `not_found` (step 3), so an id says nothing about other people's notifications or about hidden issues; `issue.subscribe` and `issue.unsubscribe` answer `not_found` for an issue that is not visible. Like "mark as seen" (decision 46) none of them checks the archived state of the project (step 5): reading the Inbox and following an issue are not edits. `notification.mark_read` and `.mark_unread` lock the issue row, then the notification (the order of `assignment.mark_seen`, so a move of the issue is either before them or after them and carries the row along); a notification already in the state asked for is a [no-op](#no-ops) that writes no change. `notification.mark_all_read` names no row: it locks the person's unread notifications in this workspace, whose issue they can see **and whose type has their in-app switch on** (#491), in id order, sets `read_at` on all of them and writes one `upsert` each; none left is a no-op. "All" means **what the Inbox shows**: a row kept only for the email digest (in-app off, email on) is never shown, and the digest (#445) mails only notifications still unread, so marking it read would silently stop its email. The mutation has no argument for this; the server and the client agree by reading the same data with the same rule. The server reads the person's `notification_preference` rows of the workspace inside the mutation's transaction and takes the types whose `in_app` is off, with the defaults of P11 for a type with no row (`typesWithInAppOff` of `@thrustq/shared`); the client's optimistic mutator reads the same rows from its view, the queue entries before it included, so a switch turned off and "Mark all as read" made offline in that order give the same rows on both sides, and the Inbox selector (`selectInboxIds`) applies the same rule when it draws the list. The switch is read **at the time of the mutation**, not at the time the notification was made: turning it back on makes the old rows part of the next "all". The preference rows are not locked, so a switch changed by another device in the same moment decides for the next "all"; a client with a stale copy of a switch shows its own guess until the pull brings the server's rows. `notification.mark_read` and `.mark_unread` name their row and are not filtered: a named notification is always the person's to read. The issue API's and the MCP's `all` run this mutation, so it means all Inbox items there too. `issue.subscribe` and `issue.unsubscribe` keep **one row** per person and issue (`unique (user_id, issue_id)`), made if there is none and flipped in place otherwise, in one statement, so two devices acting at once end with one row; the same value again is a no-op. `subscribed: false` is a manual unsubscribe, which wins over the automatic rules of P7 (#434 reads the row first); no row means the automatic rules decide, so nothing here writes a subscription for the person who created, was assigned to or commented on an issue. `notification_preference.set` takes `type` and `in_app` and/or `email`; a switch left out keeps its value, which with no row is the default of P11 (`defaultNotificationPreference` in `@thrustq/shared`: email on for `assigned` and `mentioned`, off for the other two; in-app on for every type, which P11 doesn't say). The row is per person, workspace and type, because every change names a workspace. **Nothing here makes a notification**: the rows are written by the server in #434, and the vector seeds them. A notification about an issue the person lost is **not deleted**: it is not delivered and the pull purges it with the project (the client deletes the rows under a purged project, `notification` and `issue_subscription` included), and it is delivered again if access comes back. The cleanup job deletes notifications older than 90 days (P10) and writes a `delete` change for each, in the same transaction, so a client holding one drops it (a batch waits for the workspace's change counter, unlike the cleanup of the server-only tables; a deadlock with a push that holds the counter aborts one of the two and the job retries); the server's `emailed_at` is not on the wire. A move of an issue writes its notifications and subscriptions again under the new project, as it does the markers. The three entities are new to the wire: an older client ignores them ([Versioning](#versioning)), and the web client's local schema version went up so an updated client downloads what it skipped. The first sync's statement budget (decision 31) went up to 28, one read per entity (three more); since #484 it is 25, with one read for the whole user scope. Vectors `21-notifications` and `22-notification-mark-all-read` (#491).
51. **Notifications are made by the mutation, in its transaction** (#434; P7, P8, P11). `issue.create` and `issue.set_assignee` make an `assigned` notification for the new assignee, `comment.create` a `commented` one and `issue.set_status` a `status_changed` one (`{ from, to }`) for each subscriber of the issue, in one `insert … select` of `apps/api/src/sync/handlers/notify.ts`. The mutation's own `upsert` of the notification rows is recorded with its other change rows, after every lock and before the transaction ends, so the counter is still the last lock and a mutation that is rejected or rolled back leaves no notification. A notification is for the person's devices only (the user scope of decision 50). Nobody is told when the mutation is a [no-op](#no-ops), nor about their own change. A row is written for a person when their **in-app or their email switch** for the type is on (the defaults and the per-workspace rows of decision 50; no row: in-app on for every type, email on for `assigned` and `mentioned`) and not when both are off: the email digest (#445) reads `notification` rows, so with in-app off and email on the row must exist. The Inbox page and badge (#436) filter by the person's current `in_app` switch, so a row written only for the digest does not show in the Inbox. The notification doesn't change what a mutation answers or what Activity it writes, and a mutation that notifies nobody writes the same change rows as before. The issue API (#405) runs the same handlers through `PushService`, so it makes the same notifications; its parity test compares them. The subscribers are computed, not stored (data-model.md, `issue_subscription`). A job writes no notification: the rollover of a cycle (#425) must not call the helper. Vectors `7-concurrent-fields`, `8-comments` and `11-assignment-markers` now expect the notification rows in the pulls of the people they are made for. **Mentions (#437; P8, P9):** `comment.create`, `comment.edit`, `issue.create` and `issue.set_description` also make a `mentioned` notification for each person the new text mentions and the old text did not (`newMentions` of `@thrustq/shared`: the ids of `[@Name](mention:<user id>)` links outside code, images and non-UUID targets), with the same rules and the same helper, in the same transaction, and write an `issue_subscription` row with `subscribed = true` for each of them who can see the issue and has no row (the row is a stored automatic subscription; an existing row is left as it is, so a manual unsubscribe wins). A mutation whose new text has no new mention makes no extra statement and writes the same change rows as before; a no-op or a rejected one makes nothing. The issue API runs the same handlers, so it makes the same notifications.
52. **The cycle job and the `cycle_rollover` Activity kind** (#425; P1, P3). A job, not a mutation, brings each team's cycles to "the current cycle and the next two" and moves the issues of cycles that ended to the next cycle, the first that has not ended (`apps/api/src/jobs/cycle-rollover.ts`, `cycle.rollover`, hourly at minute 7 UTC, singleton). It runs in the transactions of one team at a time (500 issues at most in one), under the team row's lock (`for no key update`, as decision 49 takes it, so it never runs beside `team.set_cycle_settings` or `issue.set_cycle` for the team), and writes through the change writer like a mutation. When it makes cycles the change writer takes the workspace counter before the issues are locked, which cannot deadlock with a push (a push locks the issue first, the counter last) because the job takes issues with `for update skip locked`: one another transaction holds is left for the next run, so the job never waits for a person editing it. It writes an `upsert` of each cycle it made, then of each moved issue (the new `cycle_id`) and of its Activity entry, so a client sees the move on its next pull with no new message or entity. The entry is a new value of `activity_event.kind`, **`cycle_rollover`**, with `data` `{ from, to }` (cycle ids: the ended cycle the issue was in, and the cycle it moved to: the running cycle, or on a day that belongs to no cycle the next to start; after downtime it is that cycle in one step, not one entry per cycle in between). `actor_id` is `team.cycle_settings_by`, the owner who last changed the team's cycle settings, because `activity_event.actor_id` is required (P3, as D9 does); the web client shows the entry as "Moved to Cycle 5 (rollover)" without the person. The kind has no `activity_event_ref`. It is written for issues not Done or Canceled, in projects that are not archived, of a team with cycles on; a job writes no notification (decision 51). An issue another transaction holds is skipped and moved by the next run. The database's `activity_event_kind_check` lists the kind (migration `0020`, constraint only: no table or column changed, as for the kinds of decisions 48 and 49), the row schema of `@thrustq/shared` and the issue API's enum gained it, and `jobActivityKinds` of `@thrustq/shared` lists the kinds that a job and no mutation writes, next to `mutationActivityKinds`. **An older client:** its row schema is a closed enum, so it reads this kind as an invalid `activity_event` row and its pull fails until the app is updated, exactly as decision 48 describes for the relation kinds (the engine's `parsePullResponse` drops unknown *entities*, not unknown *kinds*). The web client, the only one today, is served from the same deploy as the API, so only a tab left open across the deploy is affected, until it reloads; a native client would have to read unknown kinds leniently (an open point already named in decision 48). No protocol version change, and no vector: a vector records a mutation, and the job is covered by `jobs/cycle-rollover.spec.ts`, which pulls after a run.
53. **Shared views: `saved_view.set_sharing`, and a saved view in the team scope while it is shared** (#444; P5). The column `saved_view.shared_with_team_id` is null while the view is personal. Only the view's own team can be named: the `team_id` of a team view, the team of the project of a project view; My issues is never shared. **The scope of the row follows the column.** A personal view is in the user scope (`user_id`). A shared view is in the team scope: `team_id` is the team it is shared with, **no `user_id`**, and for a view of a project `project_id` too. The pull's filter ANDs the scope columns, so a shared view reaches everybody who sees the team (members and owners), and for a view of a project only those who also see the project: a private project's id and the name of a view of it are never sent to a team member outside it. The creator is one of those people while they see the team (and the project): who loses the team or the project loses the view with the purge, their own included, though it is still theirs on the server. The purge on the client deletes the views whose `shared_with_team_id` is a purged team and the shared views of a purged project (a personal view of a lost project is untouched, decision 44). A change of a shared view is `upsert` or `delete` in that scope, so `saved_view.update` and `saved_view.delete` of a shared view reach the team. **Sharing** writes one `upsert`, now in the team scope; the creator's own earlier change in the user scope needs no `delete`, because a pull takes the last change of a row. **Making it personal again** writes a `delete` in the team scope the view had and then an `upsert` in the user scope, in that order, in one transaction (as a move does for an issue): a member whose window holds only the last change would otherwise never learn the view left, and a member who pulled between the share and the unshare drops it. **Who may do what, amending decision 44.** A person names a view when it is their own, or shared with a team they see (and a project they see): else `not_found`, the same answer as for a view that does not exist. Then only its creator changes it: `saved_view.update`, `saved_view.delete` and `saved_view.set_sharing` by anybody else who names it are `forbidden` (check 4). The checks of `saved_view.set_sharing` are in the usual order: the view named (`not_found`), the team a team the person sees (`not_found`), the creator (`forbidden`), then the rule above, whose violation (a team that is not the view's own, or any team for My issues) is `validation_failed` with `details.issues` at `team_id`: no new rejection code, because the client offers nothing else (the project of a view never changes team), so it is a client bug. Setting what it is (the team it has, or `null` for a personal view) is a no-op that writes no change. Offline, like the other saved view mutations; no Activity. A creator who still names their own view (a queued edit from before they lost the team) is not refused, but a person with no copy of the view has nothing to send. **Older clients:** the new key and the team-scoped rows need no protocol version (see [Versioning](#versioning)); a client from before this change ignores `shared_with_team_id`, shows only views whose `user_id` is the person's, and does not purge a shared view when the team is lost, so the web client's local schema version is bumped and an updated client downloads again. [`23-shared-views.json`](../../packages/shared/sync-vectors/23-shared-views.json) is the vector: the share, a member and an owner receiving it, a person outside the team and one outside the project receiving nothing, the creator-only answers, the unshare dropping it from a member's copy, and leaving the team purging it.
54. **Collapsed list groups: `preference.set_group_collapsed`** (#449; P6; [group collapse state](group-collapse-state.md)). Offline, writes no Activity and changes nothing of any issue. It acts on the person's **own row only**, in the user scope: the change has `user_id` and no project or team (the same mechanism as `notification_preference.set`, decision 50), so it reaches that person's devices only and in a first sync too. The arguments are `{ status, collapsed }` (`setGroupCollapsedSchema`, strict): the person is the one who pushes, never an argument, so a `user_id` or `workspace_id` key is `validation_failed`. It names no row, so the only checks are the membership the push has already made. The handler upserts the row of `(user, workspace, status)` and writes one `upsert` change; the same value again is a [no-op](#no-ops) that writes none. The setting is one value per status for **every list** of the person, so two devices closing different groups touch different rows and both win; the same group on two devices is last write wins (arrival order). The wire row is `group_collapse { id, workspace_id, user_id, status, collapsed }`. Older clients: an entity they do not know is ignored (Versioning), so no protocol version change; the web client's local schema version went to 8 so an updated client downloads again what it skipped. It is not in the workspace export (personal to each person, like the notification switches). The vector is `24-group-collapse.json`.
55. **Rows a client may still hold, and the scope of a change** (#577). Two rows can leave a person's copy with no change in the window that the person may receive. **A row removed while its issue was out of sight:** the issue goes to a project the person can't see, a comment, label, relation or marker is removed there, and the issue comes back before the next pull. The removal's `delete` is under the hidden project, and the issue's last change is a visible `upsert`, so nothing took the row along. **A view shared with a team the creator lost before pulling the share:** the only change is in the team's scope, and the creator holds the personal copy, which no purge takes. In both the server looks at the row's newest change at or before the cursor, which is what the client's copy was made from: if that was an `upsert` the person may receive now, it sends a `delete`. It looks only for a row whose last change in the window is a `delete`, and for saved views, the one row whose scope changes in place; every other row that leaves a person's sight goes with its issue's `delete` or with a purge. So a row made and removed out of sight stays unnamed. The lookup is part of the statement that reads the window, one index lookup per such row (`change (workspace_id, entity, entity_id, seq)`), and the pull filter is bound once, so decision 31's limits hold. It relies on every row having its change: a migration that inserts or backfills synced rows must write them. **The scope of a change is read under the counter lock:** the change writer locks `workspace_counter` before it reads the rows and parents an `upsert`'s scope comes from. A concurrent `issue.move` writes its own change of the same rows under that lock, so either it committed before the read or its change has the higher `seq`. Without it, `notification.mark_all_read` beside a move wrote the old project after the move's change, and the next pull answered `reset`; the same held for `assignment.mark_all_seen` and for both ends of a relation moving at once. The writer also inserts and reads in chunks of 5,000 rows, consecutive in `seq`, so one change can touch any number of rows.
56. **Display name: `user.set_name`** (#585). Online, like the other renames, writes no Activity. It changes the person's **own** `user` row: the person is the one who pushes, never an argument (the schema is strict), so the only check is the membership the push has already made. The row belongs to no workspace, so it writes one `upsert` in every workspace where the person is or was a member (workspace scope), and everyone who holds the row gets the new name with a pull; the counters are locked in workspace id order. The same name is a [no-op](#no-ops). The name is stored trimmed, 1 to 80 code points, without control characters, line separators or direction controls (`Bidi_Control`), because it is printed inside lines of text others read (lists, the copied prompt, the tool output). It needs at least one visible character (a letter, number, punctuation mark or symbol that is not default-ignorable): a name of invisible characters would show the person as blank instead of by their email address. There is no mutation that removes a name. An older client needs nothing: the `user` entity and its `name` column are unchanged. The vector is [`25-display-name.json`](../../packages/shared/sync-vectors/25-display-name.json).
57. **A local copy belongs to the confirmed session.** The cookie can change under an open tab (someone else signs in, another session expired), so a push and a pull name the person in the `x-thrustq-user` header. The server answers `401` when the session is someone else's, before the membership check: a `404` would make the client delete the copy. A header, not a body key, so a server or client without it keeps working: no protocol version change, and a request without it is served as before. On the web, every answer of `GET /api/auth/me` deletes what the browser keeps of anyone else and of a workspace the person is no longer in: local databases (queue and description drafts included), identity hints, comment drafts, kept forms, recently viewed issues, the order of the last list (#699) and a dashboard an older version kept in the browser; a sign-out deletes the same of everyone. An answer that another tab's confirmation overtook on its way deletes nothing and is asked for again. A `401` also forgets the identity hints, so no copy opens again, offline included, until a session is confirmed; so does a sign-in, since it replaces the session. A tab whose address's hint another tab changed or removed closes its copy and loads the page again, keeping its open forms for that person only. Where the browser has Web Locks, a sign-in and these deletions don't run side by side: the cookie is set before the page can note the new session, and a deletion decided from an older answer waits and then finds it noted. Neither waits for the other for longer than 10 seconds, so a request or a deletion that hangs stops no tab. "Use a different email" on the start page is a sign-out (F21).
58. **First syncs take turns** (#616). A pull with `cursor: null` reads the whole workspace, so a few at the same time (every client does one after a change of the local schema) used up the API's database connections and memory, and other requests failed meanwhile. The server builds at most `FIRST_SYNC_CONCURRENCY` of them at once (2 by default) and one per person at a time (a second answer of theirs is built while the first is still being sent, only while less than half the room below is taken, and never a third); the others wait, and one that waits longer than `FIRST_SYNC_WAIT_SECONDS` (15, below the 30 s the web's proxy waits for the API) is answered `503 service_unavailable` with `Retry-After`. It is no new message and needs no new protocol version: a client already retries a `503` with backoff. The answer is encoded a part at a time, so the process serves other requests in between, and compressed when the client accepts it. A finished answer waits for its reader compressed, the large ones in temporary files, and past 1 GB waiting no other is built. When such a file can't be written, the answer waits in memory instead, with 256 MB of room. While somebody waits for that room, the server cuts the oldest answer that has been going out longer than 60 s plus the time its bytes take at 16 kB a second, so only a reader that is all but idle is cut and an ordinary slow line always finishes. The client sees a dropped connection and retries. An answer that isn't built 20 s after the request came is started all the same, and gets a space every 10 s until it is (JSON allows them between values), so the web's proxy doesn't give up. A request that waited for its turn is checked against its session again when the turn comes, before anything is read: one that has ended gets `401`, or a dropped connection if the status had gone out. The web client treats a `503` with `Retry-After` on a pull as waiting, and on a new device also the first answer that is cut off: the status stays `syncing`, not an error. A new device that is told to wait says so on the page.
59. **A large first sync is streamed, not paged** (#617). With 50,000 issues and 1.4 million Activity entries the answer passed the longest string JavaScript holds, and the pull answered `500`. The server now reads the entities that grow with the workspace 2,000 rows at a time through cursors, in the same repeatable-read transaction, and writes the answer as it reads, compressed, without waiting for the client: its memory holds a batch of rows and the bytes not yet sent. A client also has to read it without one string, so it asks for [lines](#a-first-sync-as-lines). The answer is still one consistent snapshot applied in one local transaction: there is no page token, no half-filled copy and no visibility that can change between pages. It needs no new protocol version: an older client doesn't send the `Accept` and gets the same JSON as before (which it can't read past about 512 MB, until it reloads), and a newer client reads an older server's JSON answer by its `Content-Type`. Only `cursor: null` is sent as lines and read this way: a pull with a cursor that bootstraps a very large project is still read at once and answered as one JSON value.
60. **Turns are shared between people** (#629). A pull with a cursor waits its turn like a first sync when it reads about as much: more than 10,000 changes came after the cursor, or the projects it bootstraps hold 10,000 issues, comments and Activity entries or more. Every other pull is answered at once. The next turn goes to the person who has had none for the longest (a turn counts for 10 minutes), and among those to the one who has waited longest; one told to come back keeps the place in the line for 2 minutes. A turn answers that wait: the person's other requests in the line start over. After 60 s in the line an earlier turn no longer counts, so nobody waits for ever behind new arrivals. An answer that didn't go out whole (a dropped line, a cut) doesn't count as a turn and the person keeps the place they had, up to 3 times in 10 minutes (the server sees an answer as sent once the system has taken it, so a small one lost on the way still counts). A web build from before [decision 58](#decisions-made-here) shows a `503` as a failure to load, and names no person in `x-thrustq-user` and asks for no lines. To such a request with `cursor: null` the server answers `200` instead, sends a space every 10 s and the answer when its turn comes, for up to 10 minutes and 4 requests of one person at a time. With a cursor it gets the `503`: that build pushes and pulls under one lock, so holding the pull would hold back the person's changes. No protocol version change: the bodies are as before.
61. **A change the server keeps refusing is shown, and only the person discards it** (#678; [a refused change](#a-refused-change)). A push `400` about the mutations stopped sync, and the same queue stopped it again after every reload. The client finds the mutation by sending one per request and offers to discard it with what depends on it. Nothing is skipped or dropped by itself, because what the person typed may exist nowhere else. No message changes: asking the server to name the mutation would not have helped a client facing an older server, and `bad_request` names nothing.
62. **Display options of a saved view: `saved_view.set_display`** (#694). Offline, and checked like `saved_view.update` (decision 44 as amended by 53): `not_found` for a view the person doesn't see, `forbidden` for a shared one that isn't theirs, and a shared view needs access to its project or team. The options the view has already are a no-op. It is a **mutation of its own, not a new key of `saved_view.create` or `.update`**: a server from before it answers a new key with a `400` for the whole push, which stops the queue, and an unknown mutation name with `unknown_mutation` for that one only, so saving a view still works against it and only the options are lost. "Save view" therefore sends `saved_view.create` and then, unless the options are the default, `saved_view.set_display`. The row gains `display`; an older client ignores the column, and a client reads a value it doesn't know (a later `version`) as `null`. The protocol version stays 1 and the web client's local schema version went up, so a persisted copy is read again with the column.
63. **Project overview, milestones and updates** (#696). `project` carries `description`, `icon`, `color`, `status`, `priority`, `lead_id`, `start_date` and `target_date`; `milestone` and `project_update` are project-scoped entities, bootstrapped and purged with their project; `issue.milestone_id` names a milestone of the issue's own project, which the database holds with a composite foreign key. **Anyone who can see a project** edits its overview, its milestones and its updates, and owners keep creating, renaming, archiving, unarchiving and deciding access. All of these are online, applied to the view when the pull brings them, except `issue.set_milestone`, which is offline and optimistic like `issue.set_cycle`. A lead who can no longer see the project is cleared in the transaction that took the access away (`project_member.remove`, `project.set_access`, `team_member.remove`, `workspace_member.set_role` and `.remove`), like D9 for an assignee. A move to another project clears the milestone, with a `milestone_changed` entry `{ from: null, to: null, reason: 'moved' }` that names no milestone of the project left. No new rejection code: an old client would not know it ([versioning](#versioning)), so a lead who can't see the project is `assignee_no_access`, dates the wrong way round are `validation_failed`, and a milestone of another project is `not_found`. `milestone_changed` is a new value of `activity_event.kind`, so a tab left open across the deploy fails its pull until it reloads, as decisions 48 and 52 describe; the new entities and columns it ignores. Vector 27.
64. **Threads, resolve and reactions** (#695). A thread is one level deep: `comment.parent_id` names its first comment and has no foreign key, so deleting that comment leaves the replies in their thread; the resolved state goes with it. `comment.create` with `parent_id` checks, after the issue, that the parent is a comment of it (`not_found`, or `comment_deleted`) and is not itself a reply (`invalid_parent`). `comment.set_resolved` is for anyone who sees the issue, not only the author, and only on the first comment; it writes `comment_resolved` or `comment_unresolved` and notifies nobody. A new reply does not reopen a thread. A `reaction` row is one person's one emoji on a comment or, with `comment_id` null, on the issue's description: `reaction.add` and `reaction.remove` name only the person's own, are [no-ops](#no-ops) when there is nothing to do, write no Activity and don't change the issue. Any single emoji is accepted (`RGI_Emoji`). A new reaction notifies the comment's author, or for the description the issue's creator, with `reacted`, unless they reacted themselves or still have an unread one from that person on that target. Deleting a comment deletes its reactions, with a `delete` for each. New entity, optional keys and columns: no protocol version change, and the web's local schema version moved to 11. The Activity kinds `comment_resolved` and `comment_unresolved` and the notification type `reacted` are new values of closed lists, which a tab left open on the build before reads as invalid: its pull fails until it loads the new build, as with decisions 48 and 52. The vector is [`28-threads-and-reactions.json`](../../packages/shared/sync-vectors/28-threads-and-reactions.json).
65. **Git links and the branch format sync; the rest of the GitHub integration does not** (#693; [GitHub integration](../guides/github.md)). `issue_git_link` is a row under an issue (project scope), written only by the webhook; `git_settings` is one row per workspace (workspace scope), written by a plain endpoint, and absent until an owner sets a branch format. A new entity needs no new protocol version: an older client ignores it, and the web client that knows it raises its local schema version, so it takes a new snapshot. No mutation changes either. The integration, the team rules and the pull requests' state are server-only.
66. **Leaving and deleting a workspace** (#700). `workspace.leave`, `workspace.delete` and `workspace.restore` are online mutations. Leaving is a removal the person does to themselves, so their next pull is `404 not_found` and the client drops the copy, as for any removal. Deleting only **schedules**: `delete_after` on the `workspace` row, 14 days ahead, which syncs to every member as an upsert; until then nothing else changes. The typed name is checked on the server, so a stale or mistaken client can't delete by a click. The removal itself is the cleanup job's and writes **no** `change` rows: it deletes the workspace's change log with everything else, and a client's next pull gets `404 not_found`, as for a person who is no longer a member. The change writer is bypassed only there.
67. **Favorites: `favorite.add`, `favorite.remove` and `favorite.move`** (#699). Offline, no Activity. A favorite is the person's **own row** in the user scope, `favorite { id, workspace_id, user_id, kind, target_id, position }`: the change has `user_id` and no project or team, also for a favorite of an issue. The row holds only the kind and id of something the person chose while they could see it, so it carries nothing of the target; a client lists a favorite only while the target is in its copy and visible to the person. So a lost project needs no purge of favorites, and a favorite comes back with the access. **Checks.** `favorite.add` needs the target visible to the person in this workspace (an issue or a project through its project, a saved view as they would receive it, a cycle through its team): else `not_found`. A target that is a favorite already is a [no-op](#no-ops); a list of 100 takes no more (`validation_failed`). `favorite.remove` needs no access to the target, and one that is no favorite is a no-op. `favorite.move` puts the favorite before the one of `before_target_id`, or last when that is `null` or gone, and numbers the list from 1; only rows whose `position` changes are written, and moving a favorite removed meanwhile is a [no-op](#no-ops). Deleting a saved view or an empty upcoming cycle deletes everyone's favorites of it, with their `delete`: nobody could remove them otherwise. A person's favorite mutations run one after another, so the limit and the numbering hold. An archived project is not listed. The web refuses a 101st itself and says why. Two with the same position (added on two devices at once) are ordered by id. **Older clients** ignore the entity; the web client's local schema version went to 15. It is not in the workspace export. The vector is [`31-favorites.json`](../../packages/shared/sync-vectors/31-favorites.json).
68. **Nested filters in saved views** (#706). `saved_view.filters` has a third shape, `version: 3`, with groups, custom date ranges and the fields `team`, `milestone`, `parent` and `relation` ([data model](data-model.md#filters-version-3)). No new mutation, entity or rejection code: `saved_view.create` and `.update` take it in `filters`, and the server checks its limits there. A client writes `version: 2` whenever that can say the filter. A server from before #706 rejects a mutation with a v3 filter as `validation_failed` and the client rolls it back, so the server is deployed before the web app, as always. A client from before it reads a v3 row as `filters: {}` and applies no filter; the protocol version stays 1 and the web client's local schema version went up, so a persisted copy is read again. Vector 32.
69. **Delete, restore and archive** (#697; [issue lifecycle](../product/issue-lifecycle.md)). Deleting is soft: `issue.deleted_at`. `issue.delete` (offline) sets it, detaches the sub-issues (`detached_parent_id` remembers the parent) and writes a `delete` for the issue and every row under it; `issue.restore` (online, because the trash is read from the server) writes an `upsert` for all of them again. There is no new message and no new `op`, so an older client drops and regains the rows as it does on a move, and the protocol version stays 1. The change writer is what keeps a deleted issue gone: it turns every change of its rows into a `delete`. The client's optimistic `issue.delete` removes the rows under the issue too. After 30 days a job removes the rows without writing changes: no copy holds them. `archived_at` is on the `issue` row: an archived issue stays in every copy, and clients leave it out of lists. `issue.set_status` with an open status also unarchives, with an `unarchived` entry. New Activity kinds: `archived`, `unarchived`, `deleted`, `restored`; an older web client reads them as invalid rows until it is reloaded, as decision 52 describes, and the local schema version went up. The team row carries `auto_close_months`, `auto_archive_months` and `lifecycle_settings_by`; `team.set_lifecycle_settings` is online and for owners. Vector `29-issue-lifecycle`.
70. **Label groups, editing, merging and deleting** (#697; [labels](../product/labels.md)). `label` gains `description`, `parent_id` and `is_group`. **An issue has one label of a group:** `issue.add_label` of a second removes the first in the same mutation (`label_removed` Activity), the optimistic layer does the same, and `issue.create` with two of a group keeps the last. `label.delete` and `label.merge` change `issue_label` rows **without Activity**: a change of the workspace's labels, so no webhook per issue and no new `updated_at` on issues. They lock the issues that have the label in ID order, then the label, then its group, then the change log's counter, the order `issue.add_label` takes them in. An offline `issue.create` is not refused over a label that was deleted or merged meanwhile, or over a group: it is made without it. `issue.add_label` of a group is `not_found`, and `invalid_label` answers only `label.create` with a group, `label.update` and `label.merge`, which a client from before labels could be edited never sends, so the protocol version stays.
71. **Cycle parity: `team.set_cycle_options`, `cycle.set_description`, `cycle.set_dates`, `cycle.end` and auto-add** (#705). All four are online and owners only, with the checks of decision 47. The two new team settings are a **mutation of their own**, not new keys of `team.set_cycle_settings`, for the reason of decision 62. `cycle.set_dates` and `cycle.end` on a cycle in the wrong state are `invalid_cycle`: a new rejection code would need a new protocol version. `cycle.end` moves the unfinished issues in its own transaction, as the job does (`cycle_rollover`, with the person as actor). **Auto-add** is part of `issue.set_status` and `issue.create`: a change into an active status by an issue in no cycle of a team with cycles and auto-add on also sets `cycle_id` to the running cycle; `issue.set_status` writes a `cycle_changed` entry beside `status_changed`. The client's optimistic mutators do the same from its copy, with the day of the mutation. The GitHub automation (#693) does it too when it starts an issue. `team` gains `cycle_cooldown_weeks` and `cycle_auto_add`, and `cycle` gains `description`; the local schema version went up. A client from before this takes a `cycle_length_weeks` of at most 4, so once a team has a longer one its pull fails until the page is reloaded.
72. **Estimates: `issue.set_estimate`, `team.set_estimate_scale` and `issue.create` with an estimate** (#702, [estimates](../product/estimates.md)). `team.estimate_scale` is the team's scale, `none` (estimates off) by default, and `issue.estimate` a number on it or `null`. `issue.set_estimate` is offline, optimistic and last write wins like the other issue fields, and writes `estimate_changed` with `{ from, to }`. `team.set_estimate_scale` is online and owners only, checked like `team.set_cycle_settings`, and writes no Activity. A value off the team's scale, or any value while it is `none`, is `validation_failed`: a code of its own would not be known to an older client ([versioning](#versioning)). Taking an estimate away is always allowed. **Changing the scale keeps the estimates already set**, and so does a move to a project of another team: they are numbers, shown as such where the scale lacks them and hidden while it is `none`, so nothing is lost by trying a scale. **An `issue.create` whose estimate the scale no longer has when it is pushed keeps the issue and drops only the estimate:** the result is `{ number, estimate_dropped: true }` and the web client says "Saved WEB-42 without its estimate: the team's estimate scale changed." Refusing the whole create would lose an issue written offline over one field. The issue API (REST and MCP) queues nothing, so there the same create is refused. A refused `issue.set_estimate` is `validation_failed` with no `details`, which tells it from arguments that don't match the schema: the web client says "the team's estimate scale changed" and reports no bug. `estimate_changed` is a new value of `activity_event.kind`, so a tab left open across the deploy fails its pull until it reloads, as decisions 48 and 52 describe. The new columns an older client ignores, and the web client's local schema version went up. Vector 36.
73. **Issue templates and recurring issues: `issue_template.create`, `.update`, `.delete`** (#703). A template is a preset of an issue and its sub-issues, of the workspace (`team_id` null) or of a team. **Using one is no mutation of its own:** the client makes the issues with `issue.create` (the sub-issues with `parent_id`), so it works offline. **Changing one is online**, writes no Activity, and `update` replaces every field a person edits; values the template has are a no-op that writes no change. **The scope follows the row:** the project scope when `project_id` is set (only a team template names one), else the team scope when `team_id` is set, else the workspace scope, so a template's preset of a private project never reaches a team member outside it. Because the scope can change in place, `issue_template` joins `saved_view` in the rows a client may still hold (decision 55): a person who stops seeing a template gets a `delete`. A purged project takes the templates that name it, a purged team its templates. **Checks:** a template the person can't see is `not_found`; then a workspace template needs an owner (`forbidden`); a named project must be of the template's team (`not_found`) and not archived (`archived`); labels of another workspace are `not_found`; an assignee must be a current member who sees the named project (`assignee_no_access`); a project on a workspace template and more than 200 templates in a workspace are `validation_failed`. **A schedule** (`repeat`) needs a named project. The server writes `repeat_next`, the date of the next issue (today or later in UTC, never a day that already has one), keeps it while the schedule is unchanged, and `repeat_by`, the person who saved the template last, whom the job makes the issues as. The job creates them with the handler of `issue.create` and moves `repeat_next`, so they arrive by an ordinary pull. [`37-issue-templates.json`](../../packages/shared/sync-vectors/37-issue-templates.json) is the vector.
74. **Snooze, delete and reminders** (#704). Four offline mutations: `notification.snooze`, `notification.delete`, `notification.delete_all` and `issue.set_reminder`; none writes Activity. A notification carries `snoozed_until`; `issue_reminder` is a new entity in the person's user scope under its issue, like `issue_subscription`, and is purged with a lost project. A snooze wakes by the client's clock: the server writes no change when the time comes. `delete_all` takes a `before`, so one queued offline never deletes what the person has not seen. `delete_all` and `mark_all_read` judge a snooze at the time in the `mutation_id` (never later than the server's now), as the client's optimistic change does, so one whose snooze ended while the change was queued is left alone. `notification.delete` of a row that is gone is `applied`, so two devices deleting it agree. The types `reminder` and `due_soon` are written by jobs. No new protocol version; the web client raises its local schema version. As with a new activity kind (decision 63), an open older web client rejects a pull that holds a new notification type until it reloads.
75. **Statuses per team: `team_status.create`, `.update`, `.delete`, `.reorder`** (#714, [statuses](../product/statuses.md)). `issue.status` stays one of the six values and is now the *category*; `issue.status_id` names a `team_status` (team scope) inside it, and `issue` rows carry it. `issue.set_status` and `issue.create` take an optional `status_id`: one of the issue's team wins over `status`, and one the team does not have (deleted, or moved, while the change waited offline) falls back to `status`, so queued changes apply. A writer that names only a category gets the team's status of it (a database trigger), so older clients need nothing. The four team mutations are online and owners only, with the checks of decision 47; `not_found` for a status of a team the person can't see. `delete` moves the issues (upserts for them, `updated_at` unchanged, no Activity) and writes a `delete` for the status. Local schema version 22.
76. **Initiatives: `initiative.create`, `.update`, `.delete`, `.add_project`, `.remove_project` and `initiative_update.create`, `.edit`, `.delete`** (#709, [initiatives](../product/initiatives.md)). All are online and write no Activity. `initiative` and `initiative_update` are in the **workspace** scope; `initiative_project`, which says that a project belongs to an initiative, is in the **project** scope. So the server filters nothing extra and a client counts an initiative's projects, progress, health and dates from the rows it holds, which are only of projects it can see. For the same reason adding or removing a project never writes the `initiative` row. A project lost is purged with its `initiative_project` rows. `add_project` and `remove_project` of a project the person can't see are `not_found`. Deleting an initiative writes a `delete` for every row that goes, the links in their projects' scopes. The new entities are ignored by an older client; a client that knows them downloads everything once (its local schema version).
77. **Roles, public teams and sub-teams** (#715, [permissions](permissions.md)). Four online mutations (`team.set_access`, `team.set_parent`, `team.join`, `team.leave`), `access` and `parent_id` on `team`, and the roles `admin` and `guest`. A public team and its public projects reach a member who is not in the team through the ordinary bootstrap and purge, because the views decide it. A guest's `user` and `workspace_member` rows are the exception: which of them a guest may hold follows memberships, not a scope column, so a change that could alter them (any `workspace_member` change, or a change of a team or its members among the teams the guest sees or holds) answers `reset` with `cursor_expired`, and the first sync that follows is filtered as the guest is now. A guest holds no initiative, initiative project or initiative update either. A guest who is promoted is sent all of these, the workspace templates and the documents of the workspace with their comments (decision 79) again as upserts. No protocol version change: `invalid_team` answers only the new mutations and arguments, which an older client never sends, and `access` and `parent_id` are keys it ignores. An older tab does read an `admin` or `guest` row as invalid and its pull fails until it is reloaded, as with decisions 48 and 52; the local schema version went up. Vector 41.
78. **Triage and SLA: `issue.snooze`, `issue.mark_duplicate`, `team.set_triage`, `team.set_sla_rules`** (#708, [triage and SLA](../product/triage.md)). `status` gains `triage` and `duplicate`; every team has one status of each. The two issue mutations are offline and optimistic, the two team ones online, for an owner or an admin who sees the team, with the checks of the other team settings. Roles add no other rule ([permissions](permissions.md)): whoever can work with the issue may accept, decline, snooze and mark it. **An `issue.create` that names no status** goes to `triage` where the team's queue is on and the person is not in the team, or an integration made the issue; the client's optimistic create does the same from its copy, and the server decides when the change arrives. `issue.mark_duplicate` checks both issues as `issue_relation.add` does, then writes `status_changed` and `relation_added`. `issue.snooze` writes no Activity and leaves `updated_at`; a new comment, or leaving triage, clears `snoozed_until`. **The SLA times are the database's** (a trigger on `issue`, for every writer), and the client works out the same with `slaAfter`. The clock of a pushed change is the time in its `mutation_id`, never later than the server's now, so a change that waited offline keeps the deadline the person saw. New row columns have defaults an older client never reads. A display's `order_by` gains `sla`; an older client reads such a saved view's display as the default. A tab left open across the deploy fails its pull on a `triage` or `duplicate` status until it reloads, as decisions 48 and 52 describe; no protocol version change. The web client raises its local schema version. Vector 42.
79. **Documents and their comments** (#710, [documents](../product/documents.md)). Two new entities, `document` and `document_comment`, and the thirteen mutations above. A document's scope is its place (project, else team, else workspace) and changes in place, so a move writes a `delete` under the old place first, and a pull takes both entities as rows the client may hold (decision 55). Moving and restoring are online. **No silent overwrite:** `set_content` names the version it was written on and `set_title` the title it replaced, and both are refused `description_conflict`; no new rejection code, so no new protocol version. A client sends at most one `document.set_content` of a document in one push, so a later save can't land on top of another person's text after the first was refused. Comments are their own entity, not `comment` rows: an issue comment's scope, Activity and notifications are all the issue's. Reactions are a column of the comment, and of the document, as are its icon and color. A document favorite is a new `favorite.kind`: a tab still on the build from before it can't read a pull that carries one and needs a reload, as after a new notification type (decision 63). The version history (`document_version`) is not synced: `GET /api/documents/{documentId}/versions` and `.../versions/{versionId}` read it, and `GET /api/workspaces/{workspaceId}/documents/trash` lists what can be restored. Test vector 40 covers them. A guest sees the documents of their teams and projects only: the workspace's own are not in their pull, and a mutation or a request that names one is `not_found`.
80. **Planning gaps: comments and reactions on project updates, milestone descriptions, `issue.create` with a milestone, template statuses, completion date** (#775). **Project updates:** `project_update_comment` and `project_update_reaction` are project-scoped entities, bootstrapped and purged with their project, and five online mutations write them. Anyone who sees the project comments and reacts, a guest too ([permissions](permissions.md)); a comment is edited by its author and deleted by its author, an owner or an admin, which deletes its reactions, and deleting the update deletes both, with a `delete` for each. Comments are one flat list, write no Activity and notify nobody: a notification names an issue. Entities and mutations of their own, not issue comments: those hang off an issue. **Milestones** carry `description` (empty by default). **`issue.create` takes `milestone_id`**, set in the same write; a milestone that was deleted, or is of another project, when a queued create is pushed keeps the issue and drops only the milestone: `{ number, milestone_dropped: true }`, as for an estimate (decision 72). The issue API queues nothing and refuses it. **Templates** and their sub-issues take an optional `status_id`: one of the template's team wins over `status`, one the team does not have leaves the category, and a client from before leaves the key out, which keeps the status the template has while its category stays the same. `team_status.delete` moves the templates to the status that takes the issues. **`issue.completed_at`** is when the status last became `done`, `null` for any other status; a database trigger writes it, so every writer keeps it, and the client's optimistic mutators set it from the time of the mutation. Saved view filters v3 gain the fields `team_status`, `estimate`, `subscriber`, `content` and `completed` ([data model](data-model.md#filters-version-3)), with the rule of decision 68 for older clients and servers. Display options gain the grouping and ordering `estimate`; a client from before reads such a view's options as none. The server is deployed before the web app, so the new keys are accepted before a client sends them. No new protocol version or rejection code; the web client's local schema version is 28. Vector 44.
81. **Dashboards: `dashboard.create`, `.rename`, `.add_chart`, `.remove_chart`, `.set_sharing` and `.delete`** (#777, [insights](../product/insights.md#dashboard)). A dashboard is a name and a list of charts, each the query of a chart's address: names of measures and dimensions and the IDs of filters, never a number or a title, so sharing one shows nobody anything they could not count themselves. All offline, no Activity. It follows the saved view (decisions 44, 53 and 55): personal in the creator's user scope until it is shared with one team, then a row of the team's scope (no `user_id` in the change); only the creator changes it; a person who receives it is `forbidden`, a person who does not see it gets `not_found`; making it personal writes a `delete` in the team scope and then an `upsert` in the user scope; a person who loses the team purges it, the creator too. The creator may share it with any team they can see. The creator, or an owner or admin of the workspace when the creator no longer sees the team, deletes it. **Charts are added and removed one at a time**, so two devices that each add a chart keep both: adding a chart that is there and removing one that isn't are no-ops, and a thirteenth chart is `validation_failed`. A chart has no edit: it is replaced by removing it and adding the new one. Older clients ignore the entity (an unknown entity in a pull is skipped).
82. **Sub-initiatives, and notifications about initiatives and documents: `parent_id` on `initiative`, `initiative.subscribe`, `.unsubscribe`, the entities `page_notification` and `page_subscription`** (#810, [initiatives](../product/initiatives.md)). `initiative.create` and `.update` take `parent_id`; a loop or a sixth level is `validation_failed`, and writers of the tree take one advisory lock per workspace. A notification about something that is not an issue is a `page_notification`, an entity of its own, so a client from before it goes on reading `notification` with an `issue_id` and ignores the rest. A client that knows it keeps both in one table (`issue_id: null`), and `notification.mark_read`, `.mark_unread`, `.snooze`, `.delete`, `.mark_all_read` and `.delete_all` work on both by id. Both new entities are in the **user** scope; a document's also carries the document's project or team, so losing the place loses the row, and one about a document in the trash is a `delete`. An initiative's carries neither, and a guest is sent none. The issue API's notification list stays about issues. Old clients ignore the new entities and `parent_id`; the local schema version went up. A tab still on the build from before can't read a pull that carries an initiative favorite or an `initiative_updated` preference, both of which only a newer client makes, and needs a reload (decisions 63 and 79).
83. **Document templates, and following a document: `document.subscribe`, `.unsubscribe`, `document_template.create`, `.update`, `.delete` and the entity `document_template`** (#810, [documents](../product/documents.md#templates)). All online. A template never changes team, so its scope never changes. A document's creator and commenters are followers without a row; a comment writes `commented` page notifications, and a text or comment that newly mentions someone writes `mentioned` ones and their `page_subscription`. The page rows are in their document's scope, so `document.move` writes their `delete` under the old place before the `upsert` under the new one, and `document.delete` and `.restore` write them with the document.

84. **Archive, pull request results and live updates.** `notification.set_archived` and `.archive_all` (offline), `archived_at` on `notification` and `page_notification`, the notification type `pull_request`, the request header `x-thrustq-build` and `GET /api/live` ([Live updates](#live-updates)). Events without data, not the changes themselves: the pull stays the only way rows reach a client, so visibility is decided in one place.

## Left open

- **Restoring a database backup.** `cursor_ahead` catches clients that are ahead of a restored log, but not one that is behind the restore point while the log has grown past its cursor again: it would miss the lost changes. A restore procedure must force a reset for everyone (for example an epoch in the cursor). The steps in [restore into production](../guides/backups.md#restore-into-production) do it by hand, with `last_seq` and `expired_seq` past every cursor; nothing in the code does.
- **Results older than 30 days.** `client_mutation_result` rows are deleted after 30 days. A mutation retried after that runs again: field changes land twice harmlessly, a create gets `id_conflict` and comes back with the next pull. Acceptable for the MVP's short offline periods; revisit with long-term offline (ADR 0002 stage 4).
- **Native authentication.** The token for the Swift client (ADR 0003) is added to [Every request](#every-request) when it exists. Nothing else changes.
- **Real-time pokes** (ADR 0002 stage 2) only trigger a pull; they don't change this protocol.
