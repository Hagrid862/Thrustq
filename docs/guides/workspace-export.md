# Export workspace data

> Issue: [#133](https://github.com/Hagrid862/Thrustq/issues/133). Scope: [MVP scope](../product/mvp-scope.md) ("Export, owner only"). The rule it follows: [data model](../architecture/data-model.md#the-permission-rule) ("Export: owners see everything, through the same view").

An owner can download everything in their workspace as one JSON file, so their data is never trapped. There is no import in the MVP. The issues of one view or project can also be saved as [CSV](csv.md), by anyone who sees them.

## How to get it

- **In the app:** Settings (workspace menu, owners only) → **Export data**. The browser saves the file as `{workspace-slug}-export-{YYYY-MM-DD}.json`. It needs a connection.
- **From a script:** `GET /api/workspaces/{workspaceId}/export` with the session cookie.

| Answer | When |
| --- | --- |
| 200, `application/json`, `Content-Disposition: attachment`, `Cache-Control: no-store` | The person is a current owner of the workspace |
| 401 `unauthorized` | Not signed in |
| 403 `forbidden` | A current member who is not an owner. Nothing of the workspace is sent |
| 404 `not_found` | Not a current member of the workspace (a former member, someone from another workspace), or no such workspace |
| 429 `rate_limited`, with `Retry-After: 30` | This workspace is already being exported, or two exports are already running on the server. Try again shortly |

Everything is in the one file; there is no per-issue Markdown export. The description and every comment are Markdown already, stored as written.

## What is in the file

Everything of the workspace, private projects and archived projects included (an owner sees all of them). The contents are one moment: the file is read in a single repeatable-read transaction, so it never mixes the state before and after a change made while it is being written.

Not in the file: webhooks (#440; their secrets, even encrypted, never leave the server) and their deliveries, invitations, the "new" markers of assigned issues, saved views (shared ones too), API tokens, notifications, subscriptions, notification switches and the collapsed groups of the issue list (personal to each person), sign-in and session data, and the sync change log. They are not workspace content.

Cycles are in the file ([#473](https://github.com/Hagrid862/Thrustq/issues/473), [cycles](../product/cycles.md)): each team's cycle settings, the `cycles` list and each issue's `cycleId`. This made the file `version` `2`; see [`format`, `version`](#format-version).

Each project's overview, the milestones, the project updates and each issue's `milestoneId` are in the file ([#696](https://github.com/Hagrid862/Thrustq/issues/696)). They are new members, so `version` stays `2`: nobody could set any of them before they were exported, so a file without them says the truth.

Issue templates (with their schedules) and the attached files are in the file ([#776](https://github.com/Hagrid862/Thrustq/issues/776)): the `templates` list before `issues` and the `attachments` list at the end. Both are new members, so `version` stays `2`.

Relations between issues are in the file ([#430](https://github.com/Hagrid862/Thrustq/issues/430), roadmap rule P15): the `relations` list at the end. It is a new member, so `version` stays `1`: a reader that knows version 1 ignores it, as the format promises.

[Documents](../product/documents.md) are in the file ([#710](https://github.com/Hagrid862/Thrustq/issues/710)) with their comments: the `documents` list at the end. A new member, so `version` stays `2`.

The schemas are `workspaceExportSchema` and its parts in [`packages/shared/src/export.ts`](../../packages/shared/src/export.ts); a file validates against it.

```jsonc
{
  "format": "thrustq-workspace-export",
  "version": 2,
  "exportedAt": "2026-12-13T09:30:00.000Z",
  "workspace": { "id": "…", "name": "Acme", "slug": "acme", "createdAt": "…" },
  "members": [ /* … */ ],
  "teams": [ /* … */ ],
  "projects": [ /* … */ ],
  "labels": [ /* … */ ],
  "cycles": [ /* … */ ],
  "milestones": [ /* … */ ],
  "projectUpdates": [ /* … */ ],
  "templates": [ /* … */ ],
  "documentTemplates": [ /* … */ ],
  "initiatives": [ /* … */ ],
  "initiativeUpdates": [ /* … */ ],
  "issues": [ /* … */ ],
  "relations": [ /* … */ ],
  "documents": [ /* … */ ],
  "attachments": [ /* … */ ]
}
```

The file starts with the small lists (`members`, `teams`, `projects`, `labels`, `cycles`, `milestones`, `projectUpdates`, `templates`, `documentTemplates`, `initiatives`, `initiativeUpdates`), then `issues`, the large one, `relations` and `documents`, which can be long too, and ends with `attachments`, which with the bytes of the files is often most of the file. Each element of an array is on a line of its own, so the file can be read with `jq`, or line by line, as well as with a JSON parser.

All ids are UUIDs. All timestamps are UTC, ISO 8601 with milliseconds. A reference to a person or a row is its `id`.

### `format`, `version`

`format` is always `thrustq-workspace-export`. `version` is `2`. A later version that renames, removes or changes the meaning of a member bumps it; adding a member does not. Read the members you know and ignore the others.

Version 2 added cycles (#473) and is the one exception to "adding a member does not bump": a version 1 file has no `cycleId`, and that must not be read as "the issue is in no cycle". Everything else in version 2 is as in version 1, so a reader of version 1 that ignores the new members reads a version 2 file, but it should check `version` before it treats a missing `cycleId` as "none". `workspaceExportSchema` accepts both versions: for a version 1 file `cycles` is `[]`, `cycleId` is `null` and the team's cycle settings read as the defaults. Relations (#430) are older than this and arrived without a bump.

### `members`

Everyone who has been in the workspace, in the order they joined, former members too, because issues, comments and Activity still name them.

| Member | Type | Notes |
| --- | --- | --- |
| `userId` | uuid | What `assigneeId`, `creatorId`, `authorId` and `actorId` refer to |
| `email` | string | |
| `name` | string or null | |
| `role` | `owner`, `admin`, `member` or `guest` | The role they have, or had when they left |
| `joinedAt` | timestamp | |
| `removedAt` | timestamp or null | Set for a former member |

### `teams`

| Member | Type | Notes |
| --- | --- | --- |
| `id`, `name`, `createdAt` | | |
| `defaultProjectId` | uuid | The team's Triage project |
| `memberIds` | uuid[] | Current members of the team (`userId`s) |
| `cyclesEnabled` | boolean | Cycles are on for the team (version 2) |
| `cycleLengthWeeks` | integer | 1 to 8. Stored also while cycles are off, for the next time (version 2) |
| `cycleStartWeekday` | integer | 0 (Sunday) to 6 (Saturday) (version 2) |
| `cycleCooldownWeeks` | integer | 0 to 4: weeks without a cycle after each one |
| `cycleAutoAdd` | boolean | Issues that get an active status join the running cycle |
| `estimateScale` | string | `none`, `exponential`, `fibonacci`, `linear` or `tshirt` ([estimates](../product/estimates.md)). A file without it was written before estimates: `none` |
| `triageEnabled` | boolean | The team's [triage queue](../product/triage.md) is on. A file without it: `false` |
| `slaRules` | object | `urgent`, `high`, `medium`, `low`: the hours an issue of that priority has, or `null`. A file without it: no rules |
| `access` | string | `private` or `public`. A file without it was written before public teams: `private` |
| `parentId` | uuid or null | The team this is a sub-team of. A file without it: `null` |

### `projects`

In the order of their prefixes.

| Member | Type | Notes |
| --- | --- | --- |
| `id`, `name`, `createdAt` | | |
| `teamId` | uuid | |
| `prefix` | string | The start of its issue IDs: `WEB` in `WEB-42` |
| `access` | `public` or `private` | |
| `archivedAt` | timestamp or null | |
| `memberIds` | uuid[] | The people listed on a private project. Empty for a public one, which everyone in its team sees |
| `description` | string | Markdown, empty when there is none |
| `icon`, `color` | string or null | The project's icon name and one of the label colors |
| `status` | string | `backlog`, `planned`, `in_progress`, `paused`, `completed`, `canceled` |
| `priority` | string | `urgent`, `high`, `medium`, `low`, `none` |
| `leadId` | uuid or null | A `userId` |
| `startDate`, `targetDate` | `YYYY-MM-DD` or null | |

### `milestones`

Every milestone of every project: `id`, `projectId`, `name`, `targetDate` (`YYYY-MM-DD` or null), `createdAt`.

### `projectUpdates`

Every status report, oldest first: `id`, `projectId`, `authorId`, `health` (`on_track`, `at_risk`, `off_track`), `body` (Markdown), `createdAt`, `editedAt`, `reactions` (`userId`, `emoji`, `createdAt`), `comments` (oldest first: `id`, `authorId`, `body`, `createdAt`, `editedAt`, `reactions`).

### `templates`

Every [issue template](../product/issue-templates.md), oldest first: `id`, `teamId` (null for a workspace template), `projectId`, `name`, `title`, `description`, `status`, `statusId` (the team's status inside `status`, or null), `priority`, `assigneeId`, `labelIds`, `dueInDays`, `estimate`, `subIssues` (each `title`, `description`, `status`, `priority`, `estimate`, `assignee_id`, `label_ids`), `repeat` (`unit`, `every`, `from`, `next`, `byId`, or null), `createdBy`, `createdAt`, `updatedAt`.

### `documentTemplates`

Every document template ([documents](../product/documents.md#templates)) of the workspace and of the teams you see, oldest first: `id`, `teamId` (null for a workspace template), `name`, `title`, `content` (Markdown), `icon`, `color`, `createdBy`, `createdAt`, `updatedAt`. A new member of the file, so `version` stays `2`.

### `initiatives`

Every [initiative](../product/initiatives.md), oldest first: `id`, `name`, `description` (Markdown), `icon`, `color`, `status` (`planned`, `active`, `completed`), `ownerId` (a `userId` or null), `creatorId`, `targetDate` (`YYYY-MM-DD` or null), `parentId` (the initiative it is part of, or null), `projectIds` (the `id`s of the entries of `projects` in it), `createdAt`.

### `initiativeUpdates`

Every status report on an initiative, oldest first: `id`, `initiativeId`, `authorId`, `health`, `body` (Markdown), `createdAt`, `editedAt`.

### `labels`

Workspace-wide: `id`, `name`, `color` (`red`, `blue`, `purple`, `orange`, `green`), `description`, `parentId` (the `id` of the [group](../product/labels.md) it is in, or null), `isGroup`, `createdAt`.

### `cycles`

Version 2. Every cycle that is still stored, of every team, past and upcoming ones too, in the order of `teams` and then by `number`. It is there so that `cycleId` and the cycle ids in `cycle_changed` and `cycle_rollover` Activity entries (`data.from`, `data.to`) resolve. A cycle that was removed (an empty upcoming one, when cycles were turned off) is gone, and an old entry can still name it. Cycles are team data: they are read through the same view as `teams`, so a cycle of a team the person cannot see is left out. The export is for owners, who see every team, so the filter changes nothing for them today; it is there because the file must never carry what the person cannot see.

| Member | Type | Notes |
| --- | --- | --- |
| `id` | uuid | |
| `teamId` | uuid | An entry of `teams` |
| `number` | integer | The team's own, from 1; never changes |
| `name` | string or null | Null: shown as "Cycle {number}" |
| `startsOn`, `endsOn` | `YYYY-MM-DD` | Whole days in UTC; the last day belongs to the cycle |
| `description` | string | Markdown, empty when there is none |
| `createdAt` | timestamp | |

### `issues`

Grouped by project in the order of `projects`, then by number.

| Member | Type | Notes |
| --- | --- | --- |
| `id` | uuid | Stable across moves between projects |
| `identifier` | string | The current ID, `WEB-42` |
| `projectId`, `number` | uuid, integer | The two parts of the ID |
| `previousIdentifiers` | string[] | Every ID the issue had before a move. The current one is not repeated |
| `title` | string | |
| `description` | string | Markdown, empty when there is none |
| `status` | string | `triage`, `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, `duplicate` |
| `priority` | string | `urgent`, `high`, `medium`, `low`, `none` |
| `assigneeId`, `creatorId` | uuid or null, uuid | `userId`s |
| `parentId` | uuid or null | The parent issue's `id`, in the same project |
| `dueDate` | `YYYY-MM-DD` or null | No time zone |
| `estimate` | integer or null | The size on the team's scale; for T-shirt sizes 1, 2, 3, 5, 8 are XS to XL. A file without it: no estimates |
| `labelIds` | uuid[] | |
| `cycleId` | uuid or null | The `id` of an entry of `cycles` (version 2). Null: in no cycle |
| `milestoneId` | uuid or null | The `id` of an entry of `milestones` |
| `reactions` | array | The reactions on the description, `{ "userId", "emoji", "createdAt" }` |
| `archivedAt` | timestamp or null | When the issue was [archived](../product/issue-lifecycle.md). Issues in the trash are not in the file |
| `slaStartedAt`, `slaBreachesAt`, `slaCompletedAt` | timestamp or null | The issue's [SLA](../product/triage.md#sla-rules): when its clock started, its deadline and when it was done. `null` without one |
| `createdAt`, `updatedAt` | timestamp | |
| `comments` | array | Oldest first, below |
| `activity` | array | Oldest first, below |

**`comments[]`:** `id`, `authorId`, `externalAuthor` (null, or the GitHub login that wrote a comment the [GitHub App](github-app.md) brought over from someone who is not a member; `authorId` is then only whom it is recorded under), `body` (Markdown), `createdAt`, `editedAt` (null when never edited), and since [threads](https://github.com/Hagrid862/Thrustq/issues/695) `parentId` (the first comment of the thread a reply is in, which may have been deleted), `resolvedAt` and `resolvedById` (set on a resolved thread's first comment) and `reactions`. A deleted comment is gone, with its reactions; its Activity entry stays. A reaction, here and in an issue's `reactions` (the ones on its description), is `{ "userId", "emoji", "createdAt" }`, oldest first. These members did not bump `version`: a file without them has top-level comments with no reactions.

**`activity[]`:** one entry per change, never edited.

| Member | Type | Notes |
| --- | --- | --- |
| `id`, `createdAt` | | |
| `actorId` | uuid | Who made the change. For an automatic unassignment, the person whose action caused it |
| `kind` | string | `issue_created`, `title_changed`, `description_changed`, `status_changed`, `priority_changed`, `assignee_changed`, `label_added`, `label_removed`, `due_date_changed`, `estimate_changed`, `parent_changed`, `cycle_changed`, `cycle_rollover`, `milestone_changed`, `moved`, `comment_created`, `comment_edited`, `comment_deleted`, `comment_resolved`, `comment_unresolved`, `relation_added`, `relation_removed`, `archived`, `unarchived`, `deleted`, `restored` |
| `data` | object | Old and new values; the shape follows from `kind`, as in the [data model](../architecture/data-model.md#activity_event) (`{ "from": "todo", "to": "done" }`; `label_*` carry `label_id`) |
| `commentId` | uuid or null | For the comment kinds. The comment may be deleted |
| `relatedIssue` | object or null | For `relation_added` and `relation_removed`: `{ "projectId", "identifier" }`, the issue at the other end and its ID then. `data` says only how this issue read the relation, so this is what names the other issue, also after the relation was removed. `null` for the other kinds |
| `moved` | object or null | For `moved`: `{ "from": { "projectId", "identifier" }, "to": { "projectId", "identifier" } }`, the issue's ID in each project |

A relation shows in the Activity of **both** its issues as `relation_added` or `relation_removed`, with `data` `{ "type": … }` as that issue reads the relation (`blocks`, `blocked_by`, `related`, `duplicate_of`, `duplicated_by`); the other issue is not in `data`: it is `relatedIssue` of the entry (and, while the relation exists, in `relations`).

Descriptions are not copied into Activity: a `description_changed` entry has only the version number.

### `relations`

One element for each relation, once for both of its issues, after `issues`, in the order of their `id`. An owner sees every issue, so every relation of the workspace is here; the export reads both ends through the same visibility filter as the issues.

| Member | Type | Notes |
| --- | --- | --- |
| `id` | uuid | The relation's own id |
| `issueId`, `relatedIssueId` | uuid | The `id`s of two entries of `issues`. For `blocks`, `issueId` blocks `relatedIssueId` (which reads "blocked by"); for `duplicate_of`, `issueId` is a duplicate of `relatedIssueId` (which reads "duplicated by"). A `related` pair has no direction and is stored in id order |
| `type` | string | `blocks`, `related`, `duplicate_of` |
| `createdBy` | uuid | A `userId` |
| `createdAt` | timestamp | |

### `documents`

One entry for each [document](../product/documents.md) ([#710](https://github.com/Hagrid862/Thrustq/issues/710)) that is not in the trash, in `id` order. A new member, so `version` does not change; a file made before documents has none.

| Member                   | What it is                                                                        |
| ------------------------ | --------------------------------------------------------------------------------- |
| `id`                     | The document's id                                                                  |
| `teamId`, `projectId`    | Where it is. Both `null`: it is the workspace's                                    |
| `parentId`               | The document it is under, in the same place, or `null`                             |
| `title`, `content`       | The title and the Markdown text. Earlier versions of them are not exported         |
| `icon`, `color`          | The icon chosen for it and its color, or `null`                                    |
| `reactions`              | Reactions to the document itself (`userId`, `emoji`)                               |
| `creatorId`, `updatedById` | `userId`s of `members`                                                           |
| `createdAt`, `updatedAt` | When it was made and last changed                                                  |
| `comments`               | Its comments, oldest first: `id`, `authorId`, `body`, `parentId`, `createdAt`, `editedAt`, `resolvedAt`, `resolvedById`, `reactions` (`userId`, `emoji`). Deleted ones are not listed |

### `attachments`

Every file [attached](../architecture/data-model.md#attachment-attachment_blob-attachment_trash) to an issue of `issues` or a document of `documents`, in the order of `id`: `id` (the texts link to it as `/api/attachments/{id}`), `issueId` and `documentId` (one of the two is `null`), `uploaderId`, `name`, `contentType`, `size`, `createdAt`, and `data`, the bytes in base64. `data` is null when they can't be read (a bucket that is no longer configured, an object that is gone). Files uploaded for an issue or document that was never made are not in the file.

A file can be taken out with `jq -r '.attachments[] | select(.id == "…") | .data' export.json | base64 -d > file`.

## How it is built, and its limits

- The API streams the file. It writes the small lists, then reads the issues a project at a time in batches of 200 with their labels, comments and Activity, then the relations and the documents (with their comments) in batches of 200 by id, then the attached files one at a time, and sends each batch before reading the next. Memory is one batch or one file, not the workspace, and the browser saves the stream to disk as it arrives. A 1,000-issue workspace is tested ([`workspace-export.spec.ts`](../../apps/api/src/workspace/workspace-export.spec.ts)).
- The status line is sent before the end of the file. If the server fails halfway, it closes the connection without finishing, so the download fails in the browser instead of ending as a complete-looking file. A file that ends with `\n  ]\n}\n` is complete.
- One long read holds one database connection and a transaction for as long as the download takes, so exports are capped: one per workspace and two at a time on a server (`MAX_CONCURRENT_EXPORTS`), the rest get 429. The cap is per API process.
- A client that disconnects stops its export. A client that stays connected but stops reading is cut off after 30 seconds without room in the connection (`EXPORT_DRAIN_TIMEOUT_MS`), and PostgreSQL ends the transaction after 60 seconds idle as a backstop. Either way the connection goes back to the pool and the download fails.
