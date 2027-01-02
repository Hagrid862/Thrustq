# Data model and permission rule

> Issue: [#59 Write the data model and permission rule](https://github.com/Hagrid862/Thrustq/issues/59) · Parent: [#47 Build foundations](https://github.com/Hagrid862/Thrustq/issues/47) · Builds on: [MVP scope](../product/mvp-scope.md) (D1–D26), [glossary](../product/glossary.md), [ADR 0001](decisions/0001-native-apps-approach.md), [ADR 0002](decisions/0002-offline-and-sync-model.md), [ADR 0003](decisions/0003-backend-and-database.md)
>
> **Status:** implemented. The basis for the Drizzle schema ([#62](https://github.com/Hagrid862/Thrustq/issues/62), [#63](https://github.com/Hagrid862/Thrustq/issues/63)), the visibility query and permission service ([#64](https://github.com/Hagrid862/Thrustq/issues/64)) and the sync protocol spec ([#150](https://github.com/Hagrid862/Thrustq/issues/150)).

Every table of the MVP, the one permission rule as SQL, the read paths that must use it, the sync scopes and the named mutations. Words follow the [glossary](../product/glossary.md). Where the earlier documents left something open, this document decides it, and lists it under [Decisions made here](#decisions-made-here).

## Contents

- [Conventions](#conventions)
- [Diagram](#diagram)
- [Tables](#tables): [people and structure](#people-and-structure), [issues](#issues), [personal data](#personal-data), [sign-in](#sign-in-and-invitations), [sync](#sync)
- [The permission rule](#the-permission-rule)
- [Sync scopes](#sync-scopes)
- [Named mutations](#named-mutations)
- [Rules that span tables](#rules-that-span-tables)
- [Decisions D1–D26 in the model](#decisions-d1d26-in-the-model)
- [Decisions made here](#decisions-made-here)

## Conventions

- **PostgreSQL 18, Drizzle.** Table and column names are the glossary's code names in `snake_case`, singular (`team_member`, not `team_members`). `user` is a reserved word in SQL, so Drizzle quotes it. The name stays.
- **Primary keys** are `id uuid`, UUID v7 (ADR 0001 rule 4). Rows created by a named mutation get their `id` from the client. The server checks it is a UUID v7 and not used yet. Other rows get a UUID v7 from the server. Exceptions: `workspace_counter`, `rate_limit_counter` and `client_mutation_result`, which are server-only and keyed by what they count or remember.
- **Every table that syncs has `id` as its primary key**, also join tables like `team_member`. The change log and the client store then name every row by one UUID. The natural key gets a unique constraint.
- **Timestamps** are `timestamptz`, always written in UTC, sent as ISO 8601 (ADR 0001 rule 8). `created_at` is `not null default now()`; in `comment`, `activity_event` and `notification` the server writes the [time of the insert](#order-of-an-issues-activity) instead. `updated_at` is set by the server on every write to the row.
- **Enums** are `text` with a `CHECK (col IN (...))` constraint. Values are the glossary's code names, and the shared zod enums in `packages/shared` are the source the check is written from (like `issueStatusSchema`). Text instead of a PostgreSQL enum type, because a check is easy to change in an expand, then contract migration (ADR 0002).
- **Emails** are stored trimmed and lowercased. Every lookup lowercases first.
- **Secrets are never stored.** Tokens are stored as a SHA-256 hash, the sign-in code as an HMAC with a server secret (ADR 0003). Both are `bytea`.
- **Foreign keys** are `ON DELETE RESTRICT` unless the table says otherwise. Almost nothing is deleted: a deleted issue goes to the [trash](../product/issue-lifecycle.md) first, projects are archived, people removed from a scope. [Deletion](#deletion) lists what is.
- **Length limits** are checked twice: by the shared zod schema and by a `CHECK` on the column. Names (workspace, team, project, label, saved view, dashboard, person): 1–80 characters after trimming. Issue title: 1–255. Description and comment body: up to 100,000.

## Diagram

Relations only. Columns are in the tables below.

```mermaid
erDiagram
  user ||--o{ workspace_member : "belongs to"
  workspace ||--o{ workspace_member : has
  workspace ||--|| workspace_counter : "change counter"
  workspace ||--o{ team : has
  team ||--o{ team_member : has
  user ||--o{ team_member : "is in"
  team ||--o{ project : owns
  team ||--o{ cycle : has
  team ||--o{ team_status : has
  cycle ||--o{ issue : "holds (from #421)"
  team ||--|| project : "default project (Triage)"
  project ||--o{ project_member : "has (private only)"
  user ||--o{ project_member : "is in"
  project ||--o{ issue : has
  project ||--o{ milestone : has
  milestone ||--o{ issue : "holds (optional)"
  project ||--o{ project_update : "has"
  user ||--o{ project_update : writes
  issue ||--o{ issue : "sub-issues"
  issue ||--o{ issue_alias : "IDs it ever had"
  project ||--o{ issue_alias : "prefix of"
  workspace ||--o{ label : has
  workspace ||--o{ issue_template : has
  workspace ||--o{ document : has
  document ||--o{ document : "nests"
  document ||--o{ document_comment : has
  document ||--o{ document_version : "history"
  team ||--o{ issue_template : "has (optional)"
  issue ||--o{ issue_label : has
  label ||--o{ issue_label : "applied as"
  issue ||--o{ issue_relation : "blocks, related, duplicate of"
  issue ||--o{ comment : has
  user ||--o{ comment : writes
  comment ||--o{ comment : "replies (one level)"
  issue ||--o{ reaction : "on its description and comments"
  user ||--o{ reaction : reacts
  issue ||--o{ activity_event : has
  user ||--o{ activity_event : "acts in"
  activity_event ||--o{ activity_event_ref : "projects of a move, other issue of a relation"
  issue ||--o| assignment_marker : "new marker"
  user ||--o{ assignment_marker : sees
  user ||--o{ saved_view : saves
  user ||--o{ dashboard : makes
  user ||--o{ notification : "receives (from #431)"
  issue ||--o{ notification : "is about"
  user ||--o{ issue_subscription : "subscribes by hand"
  issue ||--o{ issue_subscription : "followed by"
  user ||--o{ notification_preference : "sets"
user ||--o{ issue_reminder : "sets (from #704)"
issue ||--o{ issue_reminder : "reminds of"
  user ||--o{ push_subscription : "turns push on (#704)"
  session ||--o{ push_subscription : "lasts as long as"
  user ||--o{ push_device : "gets push in the mobile app"
  api_token ||--o{ push_device : "lasts as long as"
  user ||--o{ group_collapse : "closes groups"
  user ||--o{ favorite : "keeps"
  user ||--o{ session : has
  user ||--o{ api_token : makes
  workspace ||--o{ webhook : has
  user ||--o{ webhook : "creates (acts with their visibility)"
  team ||--o{ webhook : "limits (optional)"
  webhook ||--o{ webhook_delivery : "attempts (#443)"
  workspace ||--o{ invitation : has
  workspace ||--o{ change : "change log"
  user ||--o{ client_mutation_result : sent
```

`sign_in_request` and `rate_limit_counter` stand alone: they key on an email or an IP address, not on a row.

## Tables

`PK` primary key, `FK` foreign key, `U` unique. "Null" means the column allows null; every other column is `not null`.

### People and structure

#### `user`

A person's account (glossary: person). Not tied to a workspace, so one person can be in several (D13).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `email` | `text` | U. Lowercased |
| `name` | `text` | Null. Display name. The UI falls back to the email when it's null. The person sets it with `user.set_name` (#585) |
| `avatar_id` | `uuid` | Null. FK `picture`, `ON DELETE SET NULL`. The person's picture (#700) |
| `created_at`, `updated_at` | `timestamptz` | |

Created at the first successful sign-in of an email that may sign in (allowlisted, first user, or holding a valid invitation). Never deleted in the MVP. At sign-in, "first user" means no `user` row exists yet; new users are created one at a time (an advisory lock in the confirmation), so only one person can be it. Creating a workspace (D17) then checks that no workspace exists and that theirs is the oldest account (#700: once a workspace can be deleted, an empty instance must not let every account left on it make a new one).

#### `workspace`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `name` | `text` | |
| `slug` | `text` | U. The `{workspace}` part of URLs (`/{workspace}/issue/WEB-42`, ADR 0001 rule 7). `^[a-z0-9][a-z0-9-]{0,39}$`, so a one-character name still gives a slug. Made from the name at creation, fixed afterwards |
| `logo_id` | `uuid` | Null. FK `picture`, `ON DELETE SET NULL`. The workspace's logo (#700) |
| `delete_after` | `timestamptz` | Null. Set while the workspace is scheduled for deletion (#700): the cleanup job removes it after this time ([deletion](#deletion)) |
| `created_at`, `updated_at` | `timestamptz` | |

#### `picture`

The bytes of an avatar or a workspace logo (#700), kept in the database.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `content_type` | `text` | `image/png`, `image/jpeg`, `image/webp`. Told by the file's first bytes, not by what the upload calls it. No SVG: it can carry script |
| `data` | `bytea` | At most 512 KiB (`PICTURE_MAX_BYTES`, also a check). The header may declare at most 4096 pixels a side |
| `created_at` | `timestamptz` | |

One row per person or workspace that has a picture: an upload inserts a new row, points `avatar_id` or `logo_id` at it and deletes the old one in the same transaction, so what a picture's address shows never changes and browsers may keep it. The server stores the bytes as sent; the web app sends a 256 × 256 square it has drawn anew, on white, which leaves a photo's metadata behind. A person may upload 20 pictures in ten minutes.

- **Who reads it** (`GET /api/pictures/{pictureId}`, session only): an avatar, its person and the current members of a workspace the person is or was in; a logo, the workspace's current members. Anyone else gets 404, as for a picture that doesn't exist.
- **Who writes it:** a person their own avatar (`PUT`, `DELETE /api/me/avatar`), an owner or admin the logo (`PUT`, `DELETE /api/workspaces/{workspaceId}/logo`). Plain endpoints, online; the body of a `PUT` is the file. The change reaches clients as an upsert of the `user` or `workspace` row.

#### `attachment`, `attachment_blob`, `attachment_trash`

A file attached to an issue (#701) or a [document](#document-document_comment-document_version) (#710), for its text or a comment. Not synced: the text holds a Markdown link to it (`![name](/api/attachments/{id})` for an image, `[name](/api/attachments/{id})` for any other file), and the file is read through the API.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the server |
| `workspace_id` | `uuid` | FK `workspace` |
| `issue_id` | `uuid` | Null. FK `issue`, `ON DELETE CASCADE`. Null while the issue it was uploaded for isn't made |
| `document_id` | `uuid` | Null. FK `document`, `ON DELETE CASCADE`. Never set together with `issue_id` |
| `uploader_id` | `uuid` | FK `user` |
| `name` | `text` | 1 to 255 characters. Control characters, direction marks and path separators are taken out |
| `content_type` | `text` | `image/png`, `image/jpeg`, `image/gif`, `image/webp` or `application/octet-stream`. Told by the file's first bytes, never by the upload's name or type. No SVG: it can carry script. An image that declares more than 16,384 pixels a side or 64 million in all is `application/octet-stream` |
| `size` | `integer` | 1 byte to 10 MiB (`ATTACHMENT_MAX_BYTES`) |
| `storage` | `text` | `database`, `s3`: where the bytes are, under `id` (`blob_id` if set) |
| `blob_id` | `uuid` | Null. Set on the copy a duplicate made: the id the bytes are stored under, shared with the file it was copied from (#776) |
| `linked_at` | `timestamptz` | Null until the cleanup first finds a text that links to the file |
| `created_at` | `timestamptz` | |

- **Who reads it** (`GET /api/attachments/{attachmentId}`, session or API token): whoever can see its issue **now**, checked on every request. A file with no issue: its uploader, while a current member. Anyone else gets 404. A link decides nothing: a link copied into another issue shows the file only to who can see the file's own issue.
- **Who adds one:** whoever can see the issue, in a project that isn't archived (`POST /api/issues/{issueId}/attachments`); any current member for an issue that isn't made yet (`POST /api/workspaces/{workspaceId}/attachments`). Plain endpoints, online; the body is the file's bytes, the name is in the `X-File-Name` header.
- **Documents:** the same rules with the document in place of the issue (`POST /api/documents/{documentId}/attachments`); `document.create` and `document.set_content` claim.
- **Claiming:** `issue.create` gives the new issue every file without an issue that its description links to, if the person who creates it uploaded it in this workspace.
- **A duplicate's files** (#776): `issue.create` with `attachment_copies` (`{id, source_id}`) makes a row under each new `id` that names the source's bytes, for every source the actor may read: a file of an issue or a document they see, or their own upload that is on neither. The link of any other goes back to the source's id. The bytes are stored once and count once against the workspace's limit.
- **Photo metadata** (#776): taken out of JPEG, PNG, WebP and GIF files before they are stored: EXIF (the place and camera included; the orientation stays), XMP, IPTC, comments, and whatever follows the image's end. The color profile stays. A file that can't be parsed or has more than 65,536 parts, and any other type (HEIC, video), is stored as sent. Files uploaded before stay as they are.
- **The list** (`GET /api/workspaces/{workspaceId}/attachments`, owners, session only): the files on the issues and documents the owner sees, the newest first, 50 a page, with the room used and whether a text links to each now. Uploads that are on neither, and files of trashed issues and documents, aren't listed.
- **Who deletes one** (`DELETE /api/attachments/{attachmentId}`): its uploader or an owner or admin, who can see it, in a project that isn't archived (`409`). The link in the text stays and stops working.
- **Served as:** an image with its type, `Content-Disposition: inline`; anything else `application/octet-stream`, `attachment`. Always `nosniff`, `Content-Security-Policy: … sandbox`, `Cross-Origin-Resource-Policy: same-origin` and `Cache-Control: private, no-cache`, so a browser asks again, and is checked again, before showing a file it kept.
- **Limits:** 10 MiB a file, `ATTACHMENT_WORKSPACE_LIMIT_MB` (1024) a workspace, 60 uploads a person in ten minutes, and per API process 8 uploads read at once, 3 of one person (`503` over that), and 24 downloads sent at once, 6 of one person (the next one waits up to 15 s, then `503`; an answer not taken within 2 minutes is cut off). One person can keep 100 MiB per workspace for issues that aren't made yet.
- **Storage:** in `attachment_blob` (`id`, `data bytea`), or, when `S3_*` is set, in an S3-compatible bucket under `attachments/{id}`. New files go to the configured place; old ones are read from where their row says.
- **Release:** a trigger on delete of the last row that names the bytes removes the `attachment_blob` row, or writes the id to `attachment_trash` (`id`, `storage`, `created_at`) for the cleanup job to delete from the bucket. So a file goes with its issue (cascade), its workspace (purge) or a delete, with nothing else to remember. An upload also writes its id to `attachment_trash` before storing the bytes and removes it in the transaction that writes the row, so an upload that dies is cleaned up after an hour.
- **Cleanup:** a file without an issue or a document is deleted 7 days after its upload. A file on an issue or a document that no text has ever linked to is deleted 30 days after its upload (not in an archived project). A file whose link was taken out later stays, and the owner's list shows it as not linked. Whether a text links to a file is read from every text and JSON column of the database, so a new feature's texts count without being listed.

#### `workspace_member`

Who is in a workspace, and their role (D3).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace` |
| `user_id` | `uuid` | FK `user` |
| `role` | `text` | `owner`, `admin`, `member`, `guest` ([permissions](permissions.md), #715) |
| `removed_at` | `timestamptz` | Null. Set when the person is removed. They are then a **former member** |
| `created_at`, `updated_at` | `timestamptz` | |

- U `(workspace_id, user_id)`. Joining again clears `removed_at` on the same row.
- Index `(user_id) WHERE removed_at IS NULL`, to find a person's workspace at sign-in.
- **A current member** is a row with `removed_at IS NULL`. Every rule in this document means current members unless it says "former".
- Former members stay so their comments, Activity and created issues still show a name, with "(former member)" (D9, F13).
- At least one current owner per workspace (D10). See [rules](#rules-that-span-tables).

#### `team`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace` |
| `name` | `text` | Not unique |
| `access` | `text` | `private` (default) or `public` (check). Everyone in the workspace but guests sees a public team and its public projects, and can work there and join it ([permissions](permissions.md), #715) |
| `parent_id` | `uuid` | Null, or the team this is a sub-team of. FK `(parent_id, workspace_id)` → `team (id, workspace_id)`, `RESTRICT`; not itself (check). One level, and a sub-team of a private team is private: the mutations keep both (`invalid_team`) |
| `default_project_id` | `uuid` | U. The team's Triage project (D8, D21, glossary code name). FK `(default_project_id, id)` → `project (id, team_id)`, `DEFERRABLE INITIALLY DEFERRED`, so team and project are inserted in one transaction and the project must belong to this team |
| `cycles_enabled` | `boolean` | Default `false`. Cycles are on for this team ([cycles](../product/cycles.md), P1). Set by `team.set_cycle_settings` |
| `cycle_length_weeks` | `smallint` | Default `2`. 1 to 8 (check). Applies from the next cycle that has not started; a change made on a day between two cycles leaves the planned ones as they are ([cycles](../product/cycles.md)) |
| `cycle_start_weekday` | `smallint` | Default `1` (Monday). 0 (Sunday) to 6 (Saturday) (check), as `extract(dow …)` |
| `cycle_cooldown_weeks` | `smallint` | Default `0`. 0 to 4 (check): weeks without a cycle after each one ([#705](https://github.com/Hagrid862/Thrustq/issues/705)) |
| `cycle_auto_add` | `boolean` | Default `false`. An issue that gets an active status and is in no cycle joins the running one |
| `cycle_settings_by` | `uuid` | Null until the settings are first changed. FK `user`. The owner or admin who last changed the cycle settings: the person named by the Activity entry of a rollover (P3, [#425](https://github.com/Hagrid862/Thrustq/issues/425)) |
| `auto_close_months`, `auto_archive_months` | `integer` | Null (off). 1, 3, 6, 9 or 12 (checks). The team's [automations](../product/issue-lifecycle.md#auto-close-and-auto-archive) |
| `lifecycle_settings_by` | `uuid` | Null until first set. FK `user`. The owner or admin named by the automations' Activity entries |
| `estimate_scale` | `text` | Default `none` (estimates off), else `exponential`, `fibonacci`, `linear` or `tshirt` (check). Set by `team.set_estimate_scale` ([estimates](../product/estimates.md), [#702](https://github.com/Hagrid862/Thrustq/issues/702)) |
| `triage_enabled` | `boolean` | Default `false`. The team's [triage queue](../product/triage.md) is on. Set by `team.set_triage` (#708) |
| `sla_urgent_hours`, `sla_high_hours`, `sla_medium_hours`, `sla_low_hours` | `integer` | Null (no rule). 1 to 8760 (check). Set by `team.set_sla_rules` |
| `created_at`, `updated_at` | `timestamptz` | |

- U `(id, workspace_id)`, the target of the composite foreign key from `project`, `cycle` and `team.parent_id`.
- Index `(workspace_id)`, `(parent_id)`.

#### `team_member`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `team_id` | `uuid` | FK `team`, `ON DELETE CASCADE` |
| `user_id` | `uuid` | FK `user` |
| `created_at` | `timestamptz` | |

U `(team_id, user_id)`. Index `(user_id)`. Removing someone deletes the row. Only current workspace members have rows.

#### `team_status`

A team's workflow statuses ([statuses](../product/statuses.md), [#714](https://github.com/Hagrid862/Thrustq/issues/714)). The team's rows are made by the `team_default_statuses` trigger when the team is, one per category (eight, with Triage and Duplicate), and changed by the `team_status.*` mutations.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id`, `team_id` | `uuid` | FK `(team_id, workspace_id)` → `team`, `ON DELETE CASCADE` |
| `category` | `text` | One of the values of `issue.status` (check). Never changes |
| `name` | `text` | 1 to 40 characters (check). U `(team_id, lower(name))` |
| `color` | `text` | Null draws the category's color. A label color (check) |
| `position` | `integer` | The order inside the category; the first is its default |
| `created_at`, `updated_at` | `timestamptz` | |

A team keeps at least one status in each category (a service rule).

#### `cycle`

A team's cycle ([cycles](../product/cycles.md), P1). Created and removed only by the cycle service: the `team.*cycle*` and `cycle.*` mutations and, from [#425](https://github.com/Hagrid862/Thrustq/issues/425), the scheduler.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the database (`uuidv7()`); no mutation takes an `id` from the client |
| `workspace_id` | `uuid` | FK `workspace`. Copied from the team, for the change log |
| `team_id` | `uuid` | FK `(team_id, workspace_id)` → `team (id, workspace_id)`, so a cycle is in its team's workspace |
| `number` | `integer` | Per team, from 1. Never changes. The highest existing number plus one for a new cycle |
| `name` | `text` | Null. 1 to 80 characters after trimming (a check, as every name). Without one a cycle is "Cycle {number}" |
| `starts_on`, `ends_on` | `date` | Whole days in UTC (P1). `ends_on` belongs to the cycle and is not before `starts_on` (check). Cycles of a team don't overlap: a service rule, since a cycle that has not started is laid out again when the settings change |
| `description` | `text` | Default empty. Markdown, at most 100,000 characters (check) |
| `dates_manual` | `boolean` | Default `false`. An owner set the dates (`cycle.set_dates`), so the layout keeps them. Not on the wire |
| `created_at` | `timestamptz` | |

- U `(team_id, number)`. Index `(team_id, starts_on)`.
- A cycle that has started is never deleted. One that has not started and has no issue is deleted when cycles are turned off. `issue.cycle_id` is `ON DELETE RESTRICT`, so the database refuses to delete a cycle that still has an issue, whatever the code does. Whoever puts an issue in a cycle (`issue.set_cycle`, `issue.create` with a `cycle_id`) takes the team row's lock first, as `team.set_cycle_settings` does.

#### `project`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace`. Copied from the team, for prefix uniqueness and the change log |
| `team_id` | `uuid` | FK `(team_id, workspace_id)` → `team (id, workspace_id)`, so the project is in its team's workspace. Never changes (D12) |
| `name` | `text` | Not unique |
| `prefix` | `text` | `^[A-Z]{2,5}$`. Never changes (D15) |
| `access` | `text` | `public`, `private` (D2) |
| `archived_at` | `timestamptz` | Null. Set when archived (Should), cleared by `project.unarchive`. An archived project is read-only |
| `description` | `text` | Default `''`. Markdown. Last write wins |
| `icon` | `text` | Null. One of a fixed set of icon names (`projectIconSchema`, a check) |
| `color` | `text` | Null. One of the label colors |
| `status` | `text` | Default `backlog`. `backlog`, `planned`, `in_progress`, `paused`, `completed`, `canceled` |
| `priority` | `text` | Default `none`. The issue priorities |
| `lead_id` | `uuid` | Null. FK `user`. Someone who can see the project; cleared when they no longer can |
| `start_date`, `target_date` | `date` | Null. The target is not before the start (a check) |
| `next_issue_number` | `integer` | Default `1`. The issue counter. Read and incremented under `SELECT … FOR UPDATE` |
| `created_at`, `updated_at` | `timestamptz` | |

- U `(workspace_id, prefix)` (D4). Prefixes are never freed, because projects are never deleted in the MVP.
- U `(id, team_id)`, the target of the composite foreign keys from `team` and `invitation`.
- Index `(team_id)`.
- The team's Triage project is the one `team.default_project_id` points to. It is always `public` and never archived (D21). The mutations enforce this; see [rules](#rules-that-span-tables).

#### `project_member`

Members of a **private** project. A public project has no rows (D20).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `project_id` | `uuid` | FK `project`, `ON DELETE CASCADE` |
| `user_id` | `uuid` | FK `user` |
| `created_at` | `timestamptz` | |

U `(project_id, user_id)`. Index `(user_id)`. A project member is always also a member of the project's team. Removing someone from the team deletes their rows for the team's projects in the same transaction.

#### `milestone`

A step of a project, with a target date. Its progress is the share of its issues that are done, out of those not canceled; the client counts it, nothing is stored.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `project_id` | `uuid` | FK `project`. Never changes |
| `name` | `text` | 1 to 80 characters after trimming |
| `target_date` | `date` | Null |
| `description` | `text` | Default `''`. Markdown ([#775](https://github.com/Hagrid862/Thrustq/issues/775)) |
| `created_at`, `updated_at` | `timestamptz` | |

U `(id, project_id)`, the target of the foreign key from `issue`. Index `(project_id)`. Listed by target date (none last), then by `created_at`.

#### `project_update`

A note on how a project is going.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `project_id` | `uuid` | FK `project` |
| `author_id` | `uuid` | FK `user` |
| `health` | `text` | `on_track`, `at_risk`, `off_track` |
| `body` | `text` | Markdown, not empty |
| `edited_at` | `timestamptz` | Null until the author changes it |
| `created_at` | `timestamptz` | |

Index `(project_id)`. A project's health is the health of its newest update.

#### `project_update_comment`

A comment on a project update ([#775](https://github.com/Hagrid862/Thrustq/issues/775)): one flat list per update, without Activity or notifications. Deleted for real.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `project_id` | `uuid` | FK `project`. The update's project |
| `project_update_id` | `uuid` | FK `project_update` |
| `author_id` | `uuid` | FK `user` |
| `body` | `text` | Markdown, not empty |
| `edited_at` | `timestamptz` | Null until the author changes it |
| `created_at` | `timestamptz` | |

#### `project_update_reaction`

One person's one emoji on a project update or on one of its comments.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `project_id` | `uuid` | FK `project`. The update's project |
| `project_update_id` | `uuid` | FK `project_update` |
| `comment_id` | `uuid` | Null for a reaction on the update itself. FK `project_update_comment` |
| `user_id` | `uuid` | FK `user` |
| `emoji` | `text` | One emoji |
| `created_at` | `timestamptz` | |

One per person, emoji and target: unique on the update for reactions without a comment, and on the comment for those with one.
#### `initiative`, `initiative_project`, `initiative_update`

A goal of the workspace that groups projects ([initiatives](../product/initiatives.md), #709).

| Column of `initiative` | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `name` | `text` | 1 to 80 characters after trimming |
| `description` | `text` | Markdown, `''` by default |
| `icon`, `color` | `text` | Null, or a project icon and a label color |
| `status` | `text` | `planned` (default), `active`, `completed` |
| `owner_id` | `uuid` | FK `user`, null. A current member; cleared when they leave |
| `creator_id` | `uuid` | FK `user` |
| `target_date` | `date` | Null |
| `parent_id` | `uuid` | Null. FK `initiative` with `workspace_id` (#810): the one it is part of. Never itself; no loops; five levels at most (checked by the handler) |
| `created_at`, `updated_at` | `timestamptz` | `updated_at` is not touched when its projects change |

U `(id, workspace_id)`. Index `(workspace_id)`, `(parent_id)`.

`initiative_project` is one project of an initiative: `id`, `workspace_id`, `initiative_id` (FK with `workspace_id`), `project_id` (FK `project`), `created_at`. U `(initiative_id, project_id)`, index `(project_id)`. A project can be in several initiatives.

`initiative_update` is like `project_update`, of an initiative: `id` (from the client), `workspace_id`, `initiative_id`, `author_id`, `health`, `body`, `edited_at`, `created_at`. Index `(initiative_id)`. An initiative's health is the health of its newest update.

### Issues

#### `issue`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `project_id` | `uuid` | FK `project` |
| `number` | `integer` | Assigned by the server from `project.next_issue_number` in the push transaction. Never null on the server. The client shows `WEB-?` until it knows the number |
| `title` | `text` | |
| `description` | `text` | Default `''`. Markdown |
| `description_version` | `integer` | Default `0`. +1 on every description change. `issue.set_description` carries the version it was based on (ADR 0002 conflicts) |
| `status` | `text` | Default `backlog`. `triage`, `backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, `duplicate` |
| `status_id` | `uuid` | FK `team_status`, `ON DELETE RESTRICT`. The team's status inside the category `status` ([#714](https://github.com/Hagrid862/Thrustq/issues/714)). The `issue_status_assign` trigger keeps it fitting for every writer: a write of the category alone, or a move to another team, gets the status of the same name, else the category's first. Index `(status_id) WHERE status_id IS NOT NULL` |
| `priority` | `text` | Default `none`. `urgent`, `high`, `medium`, `low`, `none` |
| `assignee_id` | `uuid` | Null. FK `user`. Must be able to see the project (D9) |
| `creator_id` | `uuid` | FK `user` |
| `parent_id` | `uuid` | Null. Sub-issues (Should). FK `(parent_id, project_id)` → `issue (id, project_id)`, so a parent is always in the same project |
| `due_date` | `date` | Null. Should. A date without time zone |
| `cycle_id` | `uuid` | Null. FK `cycle`, `ON DELETE RESTRICT`. The issue's cycle, in the team that owns its project (P2). The column exists from [#419](https://github.com/Hagrid862/Thrustq/issues/419). `issue.set_cycle` sets it and it is in the `issue` row of the [sync protocol](sync-protocol.md#rows-on-the-wire) from [#421](https://github.com/Hagrid862/Thrustq/issues/421) on. Index `(cycle_id) WHERE cycle_id IS NOT NULL` |
| `estimate` | `smallint` | Null. 1 to 100 (check). Checked against the team's scale when it is set; a scale change or a move keeps it ([estimates](../product/estimates.md)) |
| `milestone_id` | `uuid` | Null. A milestone of the issue's own project: FK `(milestone_id, project_id)` → `milestone (id, project_id)`, `ON DELETE RESTRICT`. Index `(milestone_id) WHERE milestone_id IS NOT NULL` |
| `archived_at` | `timestamptz` | Null. Set while the issue is archived ([issue lifecycle](../product/issue-lifecycle.md), #697) |
| `sla_started_at`, `sla_breaches_at`, `sla_completed_at` | `timestamptz` | Null. The issue's [SLA](../product/triage.md#sla-rules), written by the `issue_triage_sla` trigger from the rules of the team that owns it (#708) |
| `snoozed_until` | `timestamptz` | Null. Set while an issue in triage is snoozed; the same trigger clears it outside triage |
| `snoozed_by`, `sla_risk_noticed_for`, `sla_breach_noticed_for` | `uuid`, `timestamptz`, `timestamptz` | Null. Server only, for the `notification.triage` job: who snoozed, until they are told it is back, and the SLA deadline each notice was made for |
| `completed_at` | `timestamptz` | Null unless `status` is `done`: when it last became so. The `issue_completed_at` trigger writes it for every writer ([#775](https://github.com/Hagrid862/Thrustq/issues/775)); issues done before it got the time of their last change to Done in Activity, else `created_at` |
| `deleted_at`, `deleted_by` | `timestamptz`, `uuid` | Null. Set while the issue is in the trash; FK `user`. Not sent to clients |
| `detached_parent_id` | `uuid` | Null. The parent a sub-issue had before that parent was deleted, so a restore can link them again. No foreign key; the purge clears it. Not sent to clients |
| `created_at`, `updated_at` | `timestamptz` | |

- U `(project_id, number)`. U `(id, project_id)` for the parent foreign key.
- Indexes: `(project_id, status)` for lists and boards, `(assignee_id) WHERE assignee_id IS NOT NULL` for My issues, `(parent_id) WHERE parent_id IS NOT NULL`, `(cycle_id) WHERE cycle_id IS NOT NULL`, `(deleted_at, id)` and `(detached_parent_id)` where set (the trash and the restore). One per sort of the API's issue list, its page order (#608): `(updated_at, id)`, `(created_at, id)`, `(array_position(<priorities>, priority), id)`, `(coalesce(due_date, 'infinity'), id)` and, for the due date descending, `(coalesce(due_date, '-infinity'), id)`. Two for the `notification.triage` job (#708): `(snoozed_until)` where `snoozed_by` is set, and `(sla_breaches_at)` of the SLAs still running whose breach was not told.
- The issue ID (`WEB-42`) is not stored. It's `project.prefix || '-' || issue.number`.
- One level of sub-issues: a parent can't have a parent. The mutation checks it.
- Deleting is soft: `deleted_at`. Every reader leaves such an issue out, and the [lifecycle job](../guides/setup.md#the-lifecycle-job) removes it, with every row under it, 30 days later.

#### `document`, `document_comment`, `document_version`

[Documents](../product/documents.md) (#710). `document` and `document_comment` sync; `document_version` doesn't.

| `document` column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK, from the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `team_id`, `project_id` | `uuid` | Null. The place; at most one is set, neither is the workspace |
| `parent_id` | `uuid` | Null. FK `document`, a document of the same place, 10 levels at most |
| `title` | `text` | 1 to 255 characters |
| `content` | `text` | Markdown, up to 100,000 characters |
| `content_version` | `integer` | +1 on every change of `content` |
| `icon`, `color` | `text` | Null. A project icon name and a label color |
| `reactions` | `jsonb` | `[{ "emoji", "user_id" }]`, at most 500 |
| `creator_id`, `updated_by` | `uuid` | FK `user` |
| `created_at`, `updated_at` | `timestamptz` | |
| `deleted_at`, `deleted_by` | | Set while in the trash |
| `deleted_root_id` | `uuid` | The document whose deletion took this one: restoring that one brings it back |

`document_comment`: `id`, `workspace_id`, `document_id` (`ON DELETE CASCADE`), `parent_id` (the first comment of the thread; no FK), `author_id`, `body` (empty only when deleted), `reactions` (`jsonb`, `[{ "emoji", "user_id" }]`, at most 500), `edited_at`, `resolved_at`, `resolved_by`, `created_at`, `deleted_at`. A deleted comment stays as an empty row until its document goes.

`document_version`: `id`, `document_id` (`ON DELETE CASCADE`), `title`, `content`, `author_id`, `client_id` (the device that saved it), `created_at`, `updated_at`. At most 200 a document.

`document_template` (#810, synced): `id`, `workspace_id`, `team_id` (null for a workspace template), `name`, `title`, `content`, `icon`, `color`, `created_by`, `created_at`, `updated_at`. Deleted for real; at most 100 a workspace. A team's scope, else the workspace's; a guest gets no workspace template.

The advisory lock `documents:{workspace_id}` is taken before any document row by what changes the tree (create under a parent, move, delete, restore), so two such changes can't make a loop.

#### `issue_template`

A preset of an issue and its sub-issues (#703), of the workspace or of one team. Deleted for real.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace` |
| `team_id` | `uuid` | Null for a workspace template. FK `team` |
| `name` | `text` | 1–80 |
| `title`, `description` | `text` | The preset title (may be empty) and description, with the issue's limits |
| `status`, `priority` | `text` | Null presets nothing |
| `status_id` | `uuid` | Null. FK `team_status`, `ON DELETE SET NULL`. A status of the template's team inside `status` ([#775](https://github.com/Hagrid862/Thrustq/issues/775)); deleting a status moves it with the issues |
| `assignee_id` | `uuid` | Null. FK `user` |
| `label_ids` | `uuid[]` | No foreign keys: the server stores labels as `issue.create` puts them on an issue (no group, one of each group), and `label.merge` and `label.delete` rewrite them, on sub-issues too |
| `project_id` | `uuid` | Null. FK `project`. A project of the team; only a team template has one |
| `due_in_days` | `integer` | Null. The issue is due this many days after it is made (0–365) |
| `estimate` | `smallint` | Null. 1–100 (check). Used where the scale of the issue's team has it, else left out, so changing a scale never blocks a template |
| `sub_issues` | `jsonb` | At most 20 of `{ title, description, status, status_id?, priority, estimate, assignee_id, label_ids }` |
| `repeat_unit`, `repeat_every`, `repeat_from` | `text`, `integer`, `date` | The schedule, or all null: every 1–99 days, weeks, months or years from a day, 1970 or later. Needs `project_id` |
| `repeat_next` | `date` | The day of the next issue (UTC). Set with the schedule |
| `repeat_last` | `date` | Null. The day the job last made one |
| `repeat_by` | `uuid` | FK `user`. Who saved the schedule: the job makes the issues as them |
| `created_by` | `uuid` | FK `user` |
| `created_at`, `updated_at` | `timestamptz` | |

**Recurring issues.** A job (`template.recur`, every 15 minutes) takes each template whose `repeat_next` is today or earlier and, in one transaction, locks the project and the template, makes the issue and its sub-issues as `repeat_by` with the `issue.create` handler, and moves `repeat_next` past today. The issues and the new date commit together, so running twice never makes a date's issue twice. After downtime **one** issue is made, of the latest date missed, not one for each. Labels that are gone, assignees who can't see the project and estimates off the team's scale are left out. A date is passed over, with no issue, while the project is archived or `repeat_by` can't see it (for the second, someone who sees the project takes the schedule over by saving the template). A workspace scheduled for deletion is left alone. At most 200 templates a workspace.

#### `issue_alias`

Every issue ID an issue has had, **including the current one** (D4, ADR 0002 IDs). The UI calls the earlier ones old IDs.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `issue_id` | `uuid` | FK `issue` |
| `project_id` | `uuid` | FK `project`. The project the ID belongs to, not necessarily the issue's current one |
| `number` | `integer` | |
| `created_at` | `timestamptz` | |

- U `(project_id, number)`. Because every ID ever given is here, this one constraint guarantees that **a number is never given to two issues** in a project.
- Index `(issue_id)`.
- Written with `issue.create` (the first ID) and `issue.move` (the new ID). Never updated or deleted.
- Resolving `WEB-42`: find the project by `(workspace_id, prefix)`, then the alias by `(project_id, number)`, then the issue. If the issue's current ID differs, the answer is a redirect. Then the permission rule on the issue's **current** project decides: visible, or "Not found".

#### `label`

Workspace-wide (D14). Anyone can create one (D22).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `name` | `text` | |
| `color` | `text` | `red`, `blue`, `purple`, `orange`, `green`: the `label/*` tokens ([tokens](../design/tokens.md)) |
| `description` | `text` | Default `''`, at most 255 characters |
| `parent_id` | `uuid` | FK `label`, `ON DELETE SET NULL`: the group it is in, or `null` |
| `is_group` | `boolean` | A group holds labels and is on no issue. `CHECK`: a group has no parent. Never changes |
| `created_at`, `updated_at` | `timestamptz` | |

U `(workspace_id, lower(name))`. Creating and renaming a label are online-only (ADR 0002), so this constraint catches two people taking the same name. Index `(parent_id)`. An issue has at most one label of a group ([labels](../product/labels.md)): the mutations keep that, not a constraint.

#### `issue_label`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `issue_id` | `uuid` | FK `issue`, `ON DELETE CASCADE` |
| `label_id` | `uuid` | FK `label`, `ON DELETE CASCADE` |
| `created_at` | `timestamptz` | |

U `(issue_id, label_id)`. Index `(label_id)`. Labels change by add and remove operations, never by replacing the set (ADR 0002). Adding a label that is there, or removing one that isn't, is a no-op that succeeds.

#### `issue_import`, `issue_import_link`

The [import from GitHub and Linear](../guides/import-in-app.md) (#57). **Not synced**: the Import page reads them over plain endpoints.

| Table | Columns |
| --- | --- |
| `issue_import` | `id` (PK), `workspace_id` (FK, cascade), `created_by` (FK `user`, cascade), `source` (`github`, `linear`), `status`, `token_encrypted` (null once the import has ended: check), `token_expires_at`, `containers`, `container_id`, `project_id` (FK, set null), `mapping`, `preview`, `progress`, `report`, `error_code`, `created_at`, `updated_at`, `finished_at` |
| `issue_import_link` | PK `(workspace_id, source, kind, external_id)`: what the source's issue or comment became here. `issue_id` (FK, cascade), `comment_id` (no FK: a deleted comment stays deleted), `import_id` (no FK), `created_at` |

One import of a workspace is `scanning` or `importing` at a time (partial unique index).

#### `issue_relation`

A relation between two issues (post-MVP, decision P15 of the [roadmap](../roadmap-post-mvp.md#decisions); glossary: [relation](../product/glossary.md)). One row per pair of issues and type. It is stored once for both sides: the other side reads it turned around.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the server (`uuidv7()`), never by a client |
| `workspace_id` | `uuid` | FK `workspace`. Copied from the issues' project, for the change log |
| `issue_id` | `uuid` | FK `issue`. The issue that **blocks**, or that **is a duplicate of**, `related_issue_id` |
| `related_issue_id` | `uuid` | FK `issue` |
| `type` | `text` | `blocks`, `related`, `duplicate_of`. Check |
| `created_by` | `uuid` | FK `user` |
| `created_at` | `timestamptz` | |

U `(issue_id, related_issue_id, type)`. Index `(related_issue_id)`. Checks: `issue_id <> related_issue_id` (an issue is not related to itself), and for `related` `issue_id < related_issue_id`: a related pair has no direction, so it is put in id order and `A related B` and `B related A` are one row. `blocks` and `duplicate_of` keep their direction, and the opposite direction is another row. The other side reads `blocks` as "blocked by" and `duplicate_of` as "duplicated by". Issues are in any project or team of the workspace; a person receives the row only when they can see **both** issues ([sync scopes](#sync-scopes)). The ids of the issues never change, so a move keeps the relations. Nothing deletes an issue, so the foreign keys restrict. `issue_relation.add` and `issue_relation.remove` write and delete the rows, each with an Activity entry on both issues.

**Named in a text** (#776): an issue ID written in a description or a comment (`issue.create`, `issue.set_description`, `comment.create`, `comment.edit`) adds a `related` relation, with its Activity, when the writer can see the named issue, neither project is archived, the two have no relation of any type yet, and the text did not already name it. Removing the relation therefore holds. IDs in code, in links and in addresses don't count, at most 20 relations come from one write, and a write through the [issue API](../guides/api.md) (REST, MCP, the importers) adds none: it often carries the IDs of another system. Neither does a text nobody is writing now, `issue.create` and `comment.create` with `references: false` (a CSV import) and the issues of a Sentry event or a recurring template. The web app holds back the autosave of a description while an ID is still being typed.

#### `comment`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `issue_id` | `uuid` | FK `issue` |
| `author_id` | `uuid` | FK `user` |
| `body` | `text` | Markdown, not empty |
| `edited_at` | `timestamptz` | Null. Set on edit; the UI shows "edited" |
| `parent_id` | `uuid` | Null. The first comment of the thread this one replies to (#695). **No foreign key**: deleting that comment leaves the replies |
| `resolved_at` | `timestamptz` | Null. Set while the thread is resolved, only on its first comment (check) |
| `resolved_by` | `uuid` | Null. FK `user`. Who resolved it; set with `resolved_at` (check) |
| `created_at` | `timestamptz` | |

Index `(issue_id, created_at)`. Only the author edits or deletes. **Delete removes the row** (glossary: delete is gone for good). Activity records it. An edit that arrives after a delete finds no row and is rejected ("This comment was deleted.").

**Threads** (#695) are one level deep: a reply can't be replied to. Deleting the first comment of a thread keeps its replies, shown under "This comment was deleted.", and drops the resolved state with it. Anyone who sees the issue resolves and reopens a thread; a new reply does not reopen it.

#### `reaction`

One person's one emoji on a comment, or on the description of an issue (#695).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `issue_id` | `uuid` | FK `issue` |
| `comment_id` | `uuid` | Null. FK `comment`. Null is the issue's description |
| `user_id` | `uuid` | FK `user` |
| `emoji` | `text` | One emoji, 1 to 32 characters (check). The API accepts any `RGI_Emoji` |
| `created_at` | `timestamptz` | |

U `(comment_id, user_id, emoji)` where `comment_id` is not null, and `(issue_id, user_id, emoji)` where it is null: one per person, target and emoji. Index `(issue_id)`. A person removes only their own. Deleting a comment deletes its reactions, each with a `delete` change. Reactions write no Activity.

#### `issue_search`, `comment_search`

The texts the search and `q=` read (#615), folded like `fold()` in `packages/shared`: no case, no accents (Latin letters). Derived data: triggers on `issue` and `comment` write it with `thrustq_fold` (migration 0031), the app only reads it, and it is **not synced**. `migrate.js` fills in the rows that are older than the triggers ([setup](../guides/setup.md#where-migrations-run)). A change of the folding, or of how much of a description is searched, needs a migration that replaces the functions and rewrites the rows.

| Table | Columns |
| --- | --- |
| `issue_search` | `issue_id` (PK, FK `issue`), `workspace_id`, `title`, `description` (of the first 50,000 characters) |
| `comment_search` | `comment_id` (PK, FK `comment`), `issue_id`, `workspace_id`, `body` |

Both foreign keys are `ON DELETE CASCADE`. A trigger of each table sets `workspace_id` on insert (an issue never leaves its workspace).

Indexes: the primary keys, `comment_search (issue_id)`, and GIN indexes on `title`, `description` and `body` (migration 0035, #636). Their keys are the trigrams of a text (`pg_trgm`'s), each hashed with the workspace (`thrustq_trigram_keys`), so looking a word up reads the entries of that workspace only. A query asks for the keys every text with the word has (`thrustq_word_keys`) and then checks the text with `like` (`textsWith` in `fold-sql.ts`). The indexes collect no statistics: making the keys of a sample takes `analyze` seconds, and a lookup has one index to use.

#### `activity_event`

The issue's Activity: one row per change, never edited (glossary N4), except that a move to another team takes the old team's status names out of `data`. Recorded from day one and shown on the issue page.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `issue_id` | `uuid` | FK `issue` |
| `actor_id` | `uuid` | FK `user`. Who made the change. For an automatic unassignment (D9), the person whose action caused it |
| `kind` | `text` | See below |
| `data` | `jsonb` | Old and new values. **Never** a project ID, prefix or issue number of another project |
| `comment_id` | `uuid` | Null. For the comment kinds. **No foreign key**, so it survives the comment's deletion |
| `created_at` | `timestamptz` | |

Index `(issue_id, created_at)`, and `(comment_id)` where it isn't null: a deleted comment is found by its entry.

<a id="order-of-an-issues-activity"></a>**Order.** People, the API, the export and the webhooks read an issue's comments and Activity by `created_at`, and the Inbox and the digest read notifications the same way. So that this is the order in which the writes were applied, the `created_at` of the three tables is not `now()`, which is the start of the transaction: it is the clock read at the transaction's first insert of one of them, when it already holds the issue's row lock. All such rows of one transaction share that time, and ties are broken by `id`. A new writer of these tables takes the issue's row lock first, and an `insert` written in SQL names the time itself (`writeTime` in `schema.ts`; `write-time.spec.ts` checks it). The change writer gives every `change` row of an `activity_event` the writing transaction's time, so the row that records the writing of an entry has the entry's `created_at`, and a later one, such as a move's, does not. That is how the webhooks tell them apart.

| `kind` | `data` |
| --- | --- |
| `issue_created` | `{}` |
| `title_changed` | `{ from, to }` |
| `description_changed` | `{ version }` (the text itself is not copied) |
| `status_changed`, `priority_changed` | `{ from, to }` (code names). `status_changed` adds `from_name`, `to_name` where the team's status names say more than the categories. `issue.move` to another team removes both from the issue's entries and notifications |
| `assignee_changed` | `{ from, to, reason }`: user IDs or null; `reason` is `lost_access` for D9, else null |
| `label_added`, `label_removed` | `{ label_id }` |
| `due_date_changed` | `{ from, to }` (`YYYY-MM-DD` or null) |
| `estimate_changed` | `{ from, to }`: numbers or null ([estimates](../product/estimates.md)) |
| `parent_changed` | `{ from, to }` (issue IDs as UUIDs, always the same project) |
| `cycle_changed` | `{ from, to }`: cycle IDs or null. When a move to a project of another team clears the cycle: `{ from: null, to: null, reason: 'moved' }`, with no cycle ID, because its readers are the new team's and cycle rows are team data |
| `milestone_changed` | `{ from, to }`: milestone IDs or null. With `reason: 'deleted'` when `milestone.delete` took the issue out, and `{ from: null, to: null, reason: 'moved' }` when a move to another project cleared it |
| `cycle_rollover` | `{ from, to }`: cycle IDs, the ended cycle and the running cycle the issue moved to. Written by the cycle job (P3, [#425](https://github.com/Hagrid862/Thrustq/issues/425)), where `actor_id` is `team.cycle_settings_by`, and by `cycle.end`, where it is the person who ended the cycle. Read as "Moved to Cycle 5 (rollover)", not as that person's change |
| `archived`, `unarchived`, `deleted`, `restored` | `{}`; `archived` by the lifecycle job is `{ reason: "auto" }`, and its `status_changed` to `canceled` carries the same `reason` |
| `relation_added`, `relation_removed` | `{ type }`: how **this** issue reads the relation, `blocks`, `blocked_by`, `related`, `duplicate_of` or `duplicated_by`. The other issue is not in `data` (it may be one the viewer can't see): it is in `activity_event_ref` with side `other`. One entry on each issue |
| `moved` | `{}`; the projects are in `activity_event_ref` |
| `comment_created`, `comment_edited`, `comment_deleted` | `{}`; the comment is `comment_id` |
| `comment_resolved`, `comment_unresolved` | `{}`; the thread's first comment is `comment_id`. The issue page does not list them: the thread shows who resolved it |

#### `activity_event_ref`

The projects named by a `moved` entry, and the other issue of a `relation_added` or `relation_removed` entry, stored apart so each viewer gets only the ones they can see ([spike result](decisions/0002-offline-and-sync-model.md#addendum-spike-result-2026-12-07)). Without a ref, the UI shows "Moved from another project" and "another issue".

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `activity_event_id` | `uuid` | FK `activity_event` |
| `side` | `text` | `from`, `to` for a move; `other` for a relation: the other issue |
| `project_id` | `uuid` | FK `project` |
| `number` | `integer` | The issue's number in that project (for `other`, the other issue's number when the entry was written) |

U `(activity_event_id, side)`. Index `(project_id)`.

### Personal data

#### `assignment_marker`

The "new" marker (D7, D24, ADR 0001 rule 6). At most one row per issue: for its current assignee.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `issue_id` | `uuid` | U. FK `issue` |
| `user_id` | `uuid` | FK `user`. Always equals `issue.assignee_id` |
| `assigned_at` | `timestamptz` | |
| `assignment_seen_at` | `timestamptz` | Null. Null means the marker shows (glossary code name) |

Index `(user_id) WHERE assignment_seen_at IS NULL`, for the sidebar count.

- Assigning someone else replaces the row with `assignment_seen_at` null.
- Assigning yourself replaces it with `assignment_seen_at = assigned_at`: no marker (F16).
- Unassigning deletes the row. So does every automatic unassignment (D9).

#### `saved_view`

Saved views (Should, F19): personal, and, from #444, shareable with the team (post-MVP decision P5).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE` |
| `workspace_id` | `uuid` | FK `workspace` |
| `name` | `text` | |
| `scope` | `text` | `project`, `team`, `my_issues` |
| `project_id` | `uuid` | Null. FK `project`. Set only when `scope = project` |
| `team_id` | `uuid` | Null. FK `team`. Set only when `scope = team` |
| `filters` | `jsonb` | Validated by a shared zod schema, in one of three shapes. **v3** (#706) is written only when v2 cannot say the filter, see [version 3](#filters-version-3). **v2** (#420): `{ version: 2, match: "all" \| "any", conditions: [...] }`, see [filters v2](#filters-v2). **MVP** (rows saved before, and older clients): `{ status?, priority?, label_ids?, assignee_ids?, project_ids? }`, each an array, `null` in `assignee_ids` for "Unassigned". Both are read; no migration rewrites the old ones |
| `layout` | `text` | `list`, `board` |
| `display` | `jsonb` | Null for the default. The view's [display options](#display-options) ([#694](https://github.com/Hagrid862/Thrustq/issues/694), migration `0036`); a check requires an object when set |
| `shared_with_team_id` | `uuid` | Null while the view is personal. FK `team`, `ON DELETE RESTRICT`. The team the view is shared with, added by [#444](https://github.com/Hagrid862/Thrustq/issues/444) (migration `0022`), see [shared views](#shared-views) |
| `created_at`, `updated_at` | `timestamptz` | |

- A check ties `scope` to exactly one of `project_id`, `team_id` or neither.
- A check keeps `shared_with_team_id` to a view that can be shared: null, or `scope = project`, or `scope = team` with the same team in `team_id`. My issues is never shared. For a view of a project the team is the project's, which the `saved_view.set_sharing` handler checks (a check can't see through `project_id`); a project never changes team.
- Index `(user_id)`, and a partial index `(shared_with_team_id) WHERE shared_with_team_id IS NOT NULL` for the team scope's snapshot.
- IDs inside `filters` have no foreign keys. A view whose project or label the person can't see any more simply matches nothing (F19).

##### Display options

How a view's list or board is drawn ([#694](https://github.com/Hagrid862/Thrustq/issues/694)), validated by `displayOptionsSchema` of the shared package. All keys are required and an unknown one is refused:

| Key | Values |
| --- | --- |
| `version` | `1` |
| `group_by` | `status`, `assignee`, `priority`, `project`, `label`, `cycle`, `estimate` ([#775](https://github.com/Hagrid862/Thrustq/issues/775)), `none` |
| `order_by` | `priority`, `created`, `updated`, `due_date`, `title`, `estimate` (#775) |
| `reverse` | `false` is the ordering's own direction: most urgent, newest, latest change, earliest due date (no date stays last), A to Z |
| `show_completed` | Whether Done and Canceled issues show |
| `show_empty_groups` | `true`, `false`, or `null`: only statuses and priorities show their empty ones |
| `properties` | The row and card properties switched on or off by hand; one that isn't named follows the page's default |
| `hidden_columns` | Board columns hidden, as `grouping:value` (`status:done`, `assignee:none`), at most 100 |

A page offers only the groupings that make sense on it (a project's none by project, a cycle's none by cycle, My issues none by assignee, a board none ungrouped); a stored one it doesn't offer reads as `status`. A value a build can't read reads as `null`, the default. The built-in pages (a project, a team, My issues, a cycle) keep their options in the browser, like the List | Board choice; only a saved view stores them on the server.

##### Shared views

Post-MVP decision P5 ([roadmap](../roadmap-post-mvp.md#decisions)), [#444](https://github.com/Hagrid862/Thrustq/issues/444), [sync decision 53](sync-protocol.md#decisions-made-here).

- **Who.** The creator (`user_id`) shares a view with the team it is a view of, or of whose project it is a view of, with `saved_view.set_sharing`, and takes it back with the same mutation. Only the creator edits, shares or deletes it, a shared view only while they see its project or team (`not_found` otherwise), and sharing needs that access too; everybody else who receives it is `forbidden` on all three. An owner or admin who sees it may delete a shared view whose creator no longer does. The mutation is offline, like its siblings.
- **Who receives it.** A shared view is a row of the team scope ([sync scopes](#sync-scopes)): every current member of the team and every owner of the workspace; for a view of a project, only those of them who also see the project, so a private project's id and a view's name are not sent to a team member outside it. A person who leaves the team (or loses the project) is told to purge it, the creator too, and gets it back by bootstrap when they return. A personal view stays personal: nobody else receives it.
- **What it shows.** Issues the reader can see, whatever the creator sees: the view is a set of filters and a scope, evaluated on the reader's own copy. The ids inside `filters` (labels, people, projects) are not checked at all, as before.
- **Older clients** ignore the new column, and (the user scope being what they know) list only the views whose `user_id` is the person's.
- **A creator who loses the team (or the project)** no longer receives the view, and the server answers `not_found` to their change, share and delete. The team keeps it. An owner or admin who sees it may delete it (the web app offers no button for this yet); nobody takes it over.
- **Left open (P5 says nothing).** Ids of private projects, labels and people inside the `filters` of a view shared with a team are sent to every reader of the view.

##### Filters v2

Post-MVP decision P4 ([roadmap](../roadmap-post-mvp.md#decisions)), model in `packages/shared/src/issue-filter.ts`, shared by the web app and (#428) the issue API.

- `match`: `all` (every condition holds) or `any` (at least one does). At most 20 conditions. Groups are [version 3](#filters-version-3).
- A condition is `{ field, op, values }` or, for the two operators that take no values, `{ field, op }`. `field` is `status`, `priority`, `label`, `assignee`, `creator`, `project`, `cycle`, `due_date`, `created` or `updated` (the last five came with [#433](https://github.com/Hagrid862/Thrustq/issues/433), see [the date, creator and cycle fields](#filters-v2-the-date-creator-and-cycle-fields)). `op` is `is_any_of`, `is_none_of` (both need at least one unique value, at most 100; `assignee` values are user IDs or `null` for "Unassigned") or `is_empty`, `is_not_empty` (no `values` key). A status, priority and project are always set, so `is_empty` on them matches nothing.
- No condition keeps every issue, under `all` and `any`. A label is empty when the issue has none; "none of" a set of labels also keeps an issue with no labels.
- The MVP shape is `match: all` with one `is_any_of` per field that has values. It is read that way, never rewritten by the server; the web app writes v2 the next time the person updates the view.
- An older client reading a v2 row sees `filters: {}` (its schema ignores keys it doesn't know) until it updates. It never writes v2. The same is true of a view that uses a field of #433 read by a client from before it: `version` stays 2, because nothing is rewritten and an old client already degrades to "no filters" for a shape it can't read.

###### Filters v2: the date, creator and cycle fields

Added by [#433](https://github.com/Hagrid862/Thrustq/issues/433). No migration (`filters` is `jsonb`), no sync change: a saved view can store them because the shared schema accepts them.

| Field | Values | `is_empty` | What it reads |
| --- | --- | --- | --- |
| `creator` | user ids | never (always set) | `issue.creator_id` |
| `cycle` | `current`, `upcoming`, cycle ids | no cycle | `issue.cycle_id` and the cycle's `starts_on`, `ends_on` |
| `due_date` | `overdue`, `due_this_week` | no due date | `issue.due_date` |
| `created`, `updated` | `last_24h`, `last_7d`, `last_30d` | never | `issue.created_at`, `issue.updated_at` |

- **One clock.** `issueFilterClock(now, timeZone)` (shared) works out once the person's date, the Monday and Sunday of its week, today in UTC and the three cutoff instants. The shared predicate (`compileIssueFilter(filter, { clock, cycleOf })`) and the API's SQL (`issueFilterWhere(filter, { clock, userId })`) both read it, and the SQL binds its values as parameters instead of asking the database for `now()`, so the two can't read a date differently.
- **Time zone.** A due date is a plain date, so "overdue" (before today) and "due this week" (Monday to Sunday of the week that today is in) use the person's calendar: the web app reads the browser's zone, the API a `time_zone` parameter (UTC without it), the MCP server the machine's. The time zone is never stored in a saved view. `last_24h`, `last_7d` and `last_30d` are instants counted back from now, and a cycle's days are UTC (P1), so a zone moves neither.
- **Cycle.** `current` is a cycle with `starts_on <= today (UTC) <= ends_on`, `upcoming` one with `starts_on > today`; an ID matches by `issue.cycle_id`. The API only matches a cycle of the issue's own team that the caller sees (the rule of the `cycle` parameter); the web reads the cycle rows of its copy, so a cycle it doesn't hold matches by ID only.
- **Values.** The date and cycle conditions have one `none` row in the panel, read as `is_empty` ("No cycle", "No due date"); Created and Updated take one window in the panel (the stored filter may hold several, which is the widest).


###### Filters version 3

Added by [#706](https://github.com/Hagrid862/Thrustq/issues/706). No migration (`filters` is `jsonb`).

- **Groups.** `groups: [{ match, conditions, groups? }]` beside the conditions of the outermost level: three levels in all, at most 10 groups and 20 conditions over all levels. A group counts as one condition of the level it is in; a group with nothing in it is left out.
- **Custom ranges.** `due_date`, `created` and `updated` also take `from..to` (`2026-01-01..2026-01-31`, both days included, either side may be open). The days of `created` and `updated` are read in the viewer's time zone, which is not stored.
- **Fields.** `team` (the team of the issue's project), `milestone` and `parent` (ids; `is_empty` is none) and `relation`: `blocked`, `blocking`, `related`, `duplicate`, `has_sub_issues`, several of which an issue can be at once; `is_empty` is none of them. "Blocked" and "blocking" count open issues only, like the blocked mark; only issues the viewer can see count at the other end.
- **Fields added by [#775](https://github.com/Hagrid862/Thrustq/issues/775).**
  - `team_status`: ids of team statuses; `is_empty` is an issue without one.
  - `estimate`: the numbers as text (`"3"`), whatever the scale calls them; `is_empty` is no estimate.
  - `subscriber`: only `me`, the person reading the filter: their own subscribe or unsubscribe, and without one whether they created the issue, are its assignee or commented on it. Other people's subscriptions are not in anyone's copy, so there is no value for them.
  - `content`: texts looked for in the title and the first 50,000 characters of the description, ignoring case and accents; any of them matches, and `is_none_of` none of them. `is_empty` is an issue without a description.
  - `completed`: the age windows and custom ranges of `created`, on `completed_at`; `is_empty` is an issue that is not done.
- **Which version is written.** `normalizeIssueFilter` writes v2 whenever v2 can say the filter, so a view that uses nothing new reads the same in every client, and a client from before #706 is not affected. A v3 view reads as `filters: {}` in such a client (see above): it shows the view unfiltered until it is reloaded, and keeps the stored filters unless the person presses "Update view" there.

The layout remembered per project, the last-used project of quick create and the collapsed filter sections are per browser in the MVP, not in the database. The saved group collapse state ([#41](group-collapse-state.md)) has its own table, [`group_collapse`](#group_collapse) (post-MVP, #449).

#### `dashboard`

A named list of charts of the Insights page ([#777](https://github.com/Hagrid862/Thrustq/issues/777), [insights](../product/insights.md#dashboard), [sync decision 81](sync-protocol.md#decisions-made-here)): personal until its creator shares it with a team. Migration `0061`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. From the client |
| `workspace_id` | `uuid` | FK `workspace` |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE`. Who made it |
| `name` | `text` | |
| `shared_with_team_id` | `uuid` | Null while personal. FK `team`, `ON DELETE RESTRICT` |
| `charts` | `jsonb` | An array of at most 12 distinct strings, in the order shown: each is the query of a chart's address, at most 4,000 characters |
| `created_at`, `updated_at` | `timestamptz` | |

- Index `(user_id)`, and a partial index `(shared_with_team_id) WHERE shared_with_team_id IS NOT NULL` for the team scope's snapshot.
- IDs inside a chart have no foreign keys, as in a view's `filters`. Each reader's charts are counted from the issues that reader sees.

#### `notification`

One line of a person's Inbox (post-MVP, decisions P7 to P11 of the [roadmap](../roadmap-post-mvp.md#decisions); glossary: [notification](../product/glossary.md)). It belongs to one person and is written by the server (#434, `apps/api/src/sync/handlers/notify.ts`), never by a client; the person only reads, marks and (after 90 days) loses it. The "new" marker (D24) stays as it is.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the server |
| `workspace_id` | `uuid` | FK `workspace`. Copied from the issue's project, for the change log |
| `user_id` | `uuid` | FK `user`. Who receives it. Never the person who caused it (P7) |
| `issue_id` | `uuid` | FK `issue` |
| `type` | `text` | `assigned`, `mentioned`, `commented`, `status_changed`, `reacted`, `reminder`, `due_soon`, `pull_request`. Check. (`initiative_updated` is a [`page_notification`](#page_notification-page_subscription) only) |
| `actor_id` | `uuid` | FK `user`. Who did it. For `reminder`, `due_soon` and `pull_request`, which no member did, the recipient; the app then names no person |
| `comment_id` | `uuid` | Null. For `mentioned`, `commented` and a `reacted` on a comment. **No foreign key**, like `activity_event.comment_id`: a deleted comment leaves the notification, and what it then shows is left to the Inbox screen |
| `data` | `jsonb` | An object, default `{}`. Small, per type: `{ from, to }` (with `from_name`, `to_name` as in Activity) for `status_changed`, `{ parent_id }` for `commented` on a reply, `{ emoji }` for `reacted`, `{ due_date, overdue }` for `due_soon`, `{ result, repository, number, title }` for `pull_request` (and `key`, which only the server reads, to tell one result once). A job's [triage and SLA](../product/triage.md#notifications) notices are a `reminder` with `{ snooze: true }` and a `due_soon` with `{ sla }` |
| `read_at` | `timestamptz` | Null. Null means unread (P10) |
| `snoozed_until` | `timestamptz` | Null. Until then the notification is not shown (#704) |
| `archived_at` | `timestamptz` | Null. When its person archived it: out of the Inbox until they ask to see the archived ones |
| `emailed_at` | `timestamptz` | Null. When the email digest took it in (P11, #445): set in the transaction that decides to send, put back to null when the send fails, never set again for a row that has a value. **Not on the wire**: the server's own record |
| `pushed_at` | `timestamptz` | Null. When the web push job took it in (#704), so it is tried once. **Not on the wire**, like `emailed_at` |
| `created_at` | `timestamptz` | |

Indexes `(user_id, workspace_id, (read_at is null), created_at, id)` (the Inbox's page order: unread first, newest first, #608), `(user_id, created_at)` (the order before it, kept until a later release drops it), `(issue_id)` (a move, #434's lookups), `(created_at)` (the cleanup, the digest's age window) and `(user_id, emailed_at)` where `emailed_at` is not null (the digest's 15-minute pause, #500). Check: `data` is a JSON object.

- **Visibility (P8)** is checked when a notification is made and when it is read. It is read through the user scope below: the change has `user_id` and the issue's **current** project, so a person who can't see the issue is not sent the row, a pull purges it, and `notification.mark_read` and the others answer `not_found` for it. The row is **not deleted** when the person loses access: it comes back with a bootstrap if they get access again, and the cleanup deletes it after 90 days.
- **Mark all as read (#491).** `notification.mark_all_read` marks only the rows the Inbox shows: the person's current `in_app` switch for the row's type must be on. A row kept for the email digest alone (in-app off, email on) stays unread, so the digest, which mails what is still unread after 15 minutes, still finds it. Rows named by id (`notification.mark_read`) are always marked.
- **Email digest (#445, P11).** The job `notification.email-digest` ([setup](../guides/setup.md#the-notification-email-digest)) emails the rows that are unread, have no `emailed_at`, are 15 minutes to 24 hours old, whose issue the person can still see and whose type has the email switch on in the row's workspace. It sets `emailed_at` (the only writer) and writes no change, since the column is not on the wire. A row older than 24 hours is never emailed. The one-click unsubscribe sets the person's `notification_preference.email` to false with a `notification_preference` change, like `notification_preference.set`.
- **Deletion (P10):** the cleanup job deletes notifications older than 90 days, read or not, and writes a `delete` change for each, so a client that holds one drops it. A snoozed one ages from `snoozed_until`, not from `created_at`.
- **Snooze and delete (#704).** `notification.snooze` sets `snoozed_until` and makes the row unread; `until: null` takes the snooze back. While the time is ahead, the Inbox, its count, `mark_all_read`, `delete_all` and the issue API's list leave the row out; the client brings it back by its own clock, so no job wakes it, and it then sorts by `snoozed_until`. A row that was ever snoozed is never emailed. `notification.delete` removes one row and `notification.delete_all` every row, or every read one, made at or before `before` (so a queued delete never takes what arrived later), each with a `delete` change.
- **Archive.** `notification.set_archived` puts one away or takes it back, and `notification.archive_all` archives what `delete_all` with the same arguments would delete. Archiving marks the row read and ends its snooze; `mark_unread` and `snooze` take it out of the archive. An archived row is not counted, not in the issue API's list and not touched by the mutations that act on everything shown; the cleanup deletes it like any other. `page_notification` has the same column.
- A move of the issue writes the notification again, under the issue's new project, like a marker.
- **Pull request results.** `pull_request`: each subscriber of an issue a pull request closes or fixes (not one that only mentions it) is told when it is merged, closed without a merge, approved or asked for changes, with `data.result` one of `merged`, `closed`, `approved`, `changes_requested`, `checks_failed` ([GitHub](../guides/github.md#inbox-notifications)). The one way in is `notifyPullRequestResult` (`apps/api/src/sync/handlers/notify-pull-request.ts`): a source calls it for each linked issue inside its own transaction, with a `key` that names the happening so that a delivery sent again writes nothing, and records the ids it returns with `recordNotifications`. `checks_failed` comes from the [GitHub App](github-app.md) only, the one source that reads check results: an open pull request's failure is told once for each commit.
- **Reactions (#695).** `reacted`: on `reaction.add`, the author of the comment, or for the description the issue's creator, with `comment_id` for a comment and `data: { emoji }`. Not the person who reacted, not someone who can't see the issue, and only while a switch for the type is on. Someone who still has an unread one from the same person on the same target gets no second one.
- **Who gets one (#434, #437).** `assigned`: the new assignee of `issue.set_assignee`, or of `issue.create`, when it is not the person who did it. `commented`: each subscriber of the issue (below) on `comment.create`, with `comment_id`. `status_changed`: each subscriber on `issue.set_status`, with `data: { from, to }`. Never the person who made the change, never someone who can't see the issue **now** (its current project, through the visibility view, so a person who left the workspace is out too), and never someone who has **both** the in-app and the email switch for the type off (no row: the defaults of P11, in-app on for every type and email on for `assigned` and `mentioned`). A row is written when **either** switch is on, because the email digest (#445) reads `notification` rows. Whether a row shows in the Inbox is the reader's decision: the Inbox page and badge (#436) filter by the person's current `in_app` switch, so a row written only for the email digest does not show there. Nobody is told by a job (the rollover of a cycle, the cleanup), by the unassigning that comes with losing access (D9) or by a deletion of a comment, and a comment edit tells only the people it newly mentions. The notification is made by one statement of the same transaction as the change and its change rows: either all of it is committed or none, for a push of the web app and for the issue API alike (both run the same handlers). It costs a push one statement when there is nobody to tell, and five when there is (the statement, then the counter, reading the rows' scope and the issue's project, and the change rows, once for all of them).
- **Mentions (#437; P8, P9).** `mentioned`, with `comment_id` when the text is a comment: the person is told when a text **newly** mentions them. A mention is `[@Name](mention:<user id>)` in Markdown, found by `parseMentions` of `packages/shared` (not in a code span or block, not in an image, only a UUID as the id), and shown with the person's current name. Four mutations look for new mentions: `comment.create` and `issue.create` (every mention of the body and of the description is new) and `comment.edit` and `issue.set_description` (the ids of the new text minus the ids of the old text: a mention that was already there tells nobody again, and one that is taken out and put back tells again). The notification is made by the same helper as the others, so the rules above hold: not the person who wrote it, only people who can see the issue now (an id of someone who can't, who left, who is in another workspace or who doesn't exist makes nothing), and only when their in-app or their email switch for `mentioned` is on. It goes to the person even when they unsubscribed from the issue by hand (like `assigned`: the mention is aimed at them). It is **in addition to** `assigned` or `commented`, not instead: a subscriber who is mentioned in a new comment gets both. A mention also **subscribes** the person: one `issue_subscription` row with `subscribed = true` for each mentioned person who can see the issue and has no row yet (`on conflict do nothing`, so a manual unsubscribe or subscribe stays as it is, P7), whether or not their switches are on. A text with no new mention costs no statement; one with mentions costs two (the notifications, the subscriptions) and the rows' change entries, however many people it names.

#### `issue_subscription`

A **manual** choice of one person about one issue (P7): `subscribed` is `true` for a subscribe and `false` for an unsubscribe, which wins over subscribing automatically. No row means the automatic rules decide: you are subscribed to issues you created, are assigned to, commented on or were mentioned in. **The rules are computed when a notification is made, not stored** (#434): the subscribers of an issue are its creator, its **current** assignee and every author of a comment that still exists on it, plus every person whose row says `true` (a mention writes such a row, #437), minus every person whose row says `false`. So someone who was assigned and then unassigned, or who deleted their only comment, is no longer subscribed unless they subscribe by hand. A row is read before the rules, so a manual unsubscribe wins. `assigned` and `mentioned` do not look at this table: they go to the person they are aimed at, subscribed or not. A **mention** (#437) is the one automatic rule that is stored: who was mentioned is in the text, which changes, so it is not computed; the row is made when there is none and never changes one that exists.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the server |
| `user_id` | `uuid` | FK `user` |
| `issue_id` | `uuid` | FK `issue` |
| `subscribed` | `boolean` | |
| `created_at` | `timestamptz` | |

U `(user_id, issue_id)`: at most one row per person and issue, flipped in place. Index `(issue_id)`, for the subscribers of an issue. User scope with the issue's project, like a notification: delivered only while the person can see the issue.

#### `issue_reminder`

A person's own "remind me" on one issue (#704). At most one per person and issue; setting it again moves it.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace` |
| `user_id` | `uuid` | FK `user` |
| `issue_id` | `uuid` | FK `issue` |
| `remind_at` | `timestamptz` | When to tell them |
| `created_at` | `timestamptz` | |

U `(user_id, issue_id)`. Indexes `(issue_id)` and `(remind_at)`. User scope with the issue's project, like a notification. The job `notification.reminders` ([setup](../guides/setup.md#reminders-and-due-date-notices)) turns a due one into a `reminder` notification and deletes the row, both with their changes in one transaction. A person who can no longer see the issue gets nothing and the row is dropped. Allowed on an issue of an archived project: it changes nothing in it. While the issue is in the trash the reminder waits, and it fires if the issue is restored; the purge of the trash removes it, with the issue's `due_notice` rows.

#### `due_notice`

What the due date job has already told (#704), so each notice is made once. Server only, not synced: `id`, `user_id`, `issue_id`, `due_date`, `kind` (`soon` or `overdue`), `created_at`; U `(user_id, issue_id, due_date, kind)`. A new due date is told again. The cleanup deletes rows older than 90 days.

#### `page_notification`, `page_subscription`

The notifications and the follow choices that are about an initiative or a document instead of an issue (#810). Exactly one of `initiative_id` and `document_id` is set.

`page_notification`: `id`, `workspace_id`, `user_id`, `initiative_id`, `document_id`, `type` (`mentioned`, `commented`, `initiative_updated`), `actor_id`, `comment_id` (a document comment or an initiative update, no FK), `data`, `read_at`, `snoozed_until`, `emailed_at`, `pushed_at`, `created_at`. Read, snoozed, emailed, pushed and expired like `notification`.

`page_subscription`: `id`, `workspace_id`, `user_id`, `initiative_id`, `document_id`, `subscribed`, `created_at`. The person's own choice; U `(user_id, initiative_id)` and `(user_id, document_id)`. Without a row, an initiative's creator, owner and update authors follow it, and a document's creator and commenters.

#### `notification_preference`

The in-app and the email switch of one person for one type (P11). **No row means the defaults:** email on for `assigned` and `mentioned`, off for `commented`, `status_changed`, `reacted`, `reminder`, `due_soon`, `initiative_updated` and `pull_request`; in-app on for every type (P11 names no default for in-app, so this is an open point). The defaults are `defaultNotificationPreference` in `packages/shared`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the server |
| `workspace_id` | `uuid` | FK `workspace`. Every change names a workspace, so the switches are **per workspace** (an open point: P11 does not say) |
| `user_id` | `uuid` | FK `user` |
| `type` | `text` | As `notification.type`. Check |
| `in_app` | `boolean` | |
| `email` | `boolean` | |

U `(user_id, workspace_id, type)`. User scope only, like a saved view: a setting names no issue.

#### `push_subscription`

One browser a person turned web push on in (#704). Server only, not synced, and tied to no workspace: the push job sends what that person's notifications of any workspace say.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE` |
| `session_id` | `uuid` | FK `session`, `ON DELETE CASCADE`. The session it was made in: it gets nothing once that session ends |
| `endpoint` | `text` | U. The address of the push service, as the browser gave it. A capability: never logged or sent back. At most 2,048 characters |
| `p256dh`, `auth` | `text` | The browser's keys, which each message is encrypted to |
| `created_at` | `timestamptz` | |

U `(endpoint)`: a browser that subscribes again, or another person in the same browser, replaces the row. Indexes `(user_id)` and `(session_id)`. A person keeps the newest 10. The endpoint is not trusted: every send goes through the [webhook](../guides/setup.md#webhooks) guard.

#### `push_device`

One device of the mobile app a person gets push on ([Mobile push](../guides/setup.md#mobile-push)). Server only, not synced. The push job sends it the notifications of its API token's workspace.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE` |
| `api_token_id` | `uuid` | FK `api_token`, `ON DELETE CASCADE`. The token it was registered with: nothing is sent once that is revoked or expired |
| `platform` | `text` | `ios` or `android`. Check |
| `token` | `text` | U. What Apple or Google gave the device. A capability: never logged or sent back. At most 4,096 characters |
| `apns_environment` | `text` | `development` or `production` for `ios`, null for `android`. Check |
| `created_at` | `timestamptz` | |

U `(token)`: a device that registers again, or another person on the same installed app, replaces the row. Indexes `(user_id)` and `(api_token_id)`. A person keeps the newest 10.

#### `group_collapse`

Whether one person closed (`true`) or opened (`false`) the group of one issue status in their lists (#449, P6; [group collapse state](group-collapse-state.md)). **One setting for every list** of the person: project, team, My issues and saved views. The board has no groups. **No row for a status means the default**: Done and Canceled closed, the rest open (`isGroupCollapsed` in `packages/shared`). A row is made the first time the person closes or opens that group, so a later change of the default does not touch what they chose.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK. Made by the server |
| `workspace_id` | `uuid` | FK `workspace`. Every change names a workspace, so the row is per workspace: a person in several workspaces (#716) sets it in each |
| `user_id` | `uuid` | FK `user`, `ON DELETE RESTRICT` (the design note said cascade) |
| `status` | `text` | A value of `issueStatusSchema`. Check |
| `collapsed` | `boolean` | |

U `(user_id, workspace_id, status)`. User scope only, like `notification_preference`: a setting names no issue, project or team. No Activity: a view preference is not issue data.

#### `favorite`

An issue, project, saved view or cycle one person keeps at hand (#699), listed in the sidebar in their order. User scope; [sync-protocol.md decision 67](sync-protocol.md#decisions-made-here).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | |
| `workspace_id` | `uuid` | |
| `user_id` | `uuid` | |
| `kind` | `text` | `issue`, `project`, `view`, `cycle` or `document` |
| `target_id` | `uuid` | A row of the table `kind` names. No foreign key: a favorite may lose sight of its target, and the client then leaves it out. Deleting a saved view or a cycle, or purging a document, deletes its favorites |
| `position` | `integer` | The place in the person's list, from 1 |

Unique on (`user_id`, `workspace_id`, `kind`, `target_id`).

### GitHub integration

The [GitHub integration](../guides/github.md) (#693). `issue_git_link` and `git_settings` sync; the other three don't.

| Table | Columns | Keys and notes |
| --- | --- | --- |
| `github_integration` | `id`, `workspace_id`, `secret_encrypted`, `link_commits`, `created_by`, `last_delivery_at`, `created_at`, `updated_at` | U `(workspace_id)`. The webhook secret, AES-256-GCM. `created_by` is the actor of the Activity the integration writes |
| `github_pull_request` | `id`, `workspace_id`, `repository`, `number`, `review_requested`, `merged`, `base_ref`, `external_updated_at`, `created_at` | U `(workspace_id, repository, number)`. What one delivery needs to know of the ones before it; the row every delivery about a pull request locks |
| `issue_git_link` | `id`, `workspace_id`, `issue_id`, `kind` (`pull_request`, `commit`), `relation` (`closes`, `contributes`, `related`), `repository`, `number`, `sha`, `title`, `url`, `state`, `author`, `branch`, `created_at`, `updated_at` | U `(issue_id, repository, number)` and `(issue_id, repository, sha)`; a pull request has a `number`, a commit a `sha` |
| `git_settings` | `id`, `workspace_id`, `branch_format` | U `(workspace_id)`. No row means the default format |
| `team_git_automation` | `team_id`, `rules`, `updated_at` | PK `team_id`. The team's status automation and branch rules (`jsonb`). No row means the defaults |

### Sign-in and invitations

Server-only. None of these tables sync.

#### `sign_in_request`

One row per sign-in email: the magic link and the sign-in code share it (D16, ADR 0003).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `email` | `text` | Lowercased |
| `token_hash` | `bytea` | U. SHA-256 of the link token |
| `code_hmac` | `bytea` | HMAC-SHA-256 of the 6-digit sign-in code |
| `redirect_path` | `text` | Null. Where to go after sign-in, e.g. an invitation. A relative path, checked on write |
| `invitation_id` | `uuid` | Null. FK `invitation`, `ON DELETE SET NULL`. The pending link invitation whose token came with the request (D18). The confirmation lets an address that is not otherwise invited in only while it is still pending |
| `attempts` | `smallint` | Default `0`. Wrong codes. At 5 the request is used up. A separate counter allows 20 per address and day (`sign_in_code:email:<hash>` in `rate_limit_counter`), after which codes are refused and links are not |
| `expires_at` | `timestamptz` | `created_at` + 15 minutes |
| `consumed_at` | `timestamptz` | Null. Set by the one conditional update that uses the link or the code |
| `created_at` | `timestamptz` | |

- Indexes `(email)` and `(expires_at)` (the cleanup job's lookup).
- A new request for the same email deletes the earlier ones in the same transaction ("a new email invalidates the previous request").
- Using it: `UPDATE … SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL AND expires_at > now() AND attempts < 5 RETURNING …`. Zero rows means refused.
- Rows past `expires_at` are deleted by the cleanup job.

#### `session`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE` |
| `token_hash` | `bytea` | U. SHA-256 of the cookie token |
| `expires_at` | `timestamptz` | 30 days, pushed forward while in use |
| `last_used_at` | `timestamptz` | |
| `revoked_at` | `timestamptz` | Null |
| `user_agent` | `text` | Null. For a later "your sessions" list |
| `created_at` | `timestamptz` | |

Indexes `(user_id)` and `(expires_at)` (the cleanup job's lookup). A session is valid when `revoked_at IS NULL AND expires_at > now() AND created_at > now() - 90 days`: a use extends `expires_at` by 30 days but never past `created_at` plus 90 days (P19). The token path for native clients (ADR 0003) adds its columns later, expand-only.

A person sees and ends their own sessions (#700, "Sessions" in the web app), through plain endpoints for a browser session only: `GET /api/auth/sessions` lists the valid ones (when it started, when it was last used, its `user_agent`, and which is the request's own; never a token or its hash), `DELETE /api/auth/sessions/{sessionId}` ends one (another person's is `404`) and `DELETE /api/auth/sessions` ends all of them, the request's too. Ending a session sets `revoked_at`, so it stops working with its next request. API tokens are not sessions and stay.

#### `api_token`

A personal access token (epic #403, #404): a credential of its own for a script, an AI agent or the MCP server. The secret is `tq_pat_` and 32 random bytes as base64url (50 characters), shown once; only its SHA-256 is stored. **Not synced**, like `session`. Guide: [API tokens](../guides/api-tokens.md).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE` |
| `workspace_id` | `uuid` | FK `workspace`, `ON DELETE CASCADE`. The one workspace the token reaches (#716). Null: none, for good (made by a person in no workspace) |
| `name` | `text` | 1 to 80 characters (check) |
| `token_hash` | `bytea` | U. SHA-256 of the whole token, prefix included; exactly 32 bytes (check) |
| `scope` | `text` | `read` or `read_write` (check) |
| `expires_at` | `timestamptz` | Required. After `created_at` and at most 366 days later (check; the API takes 1 to 365 days) |
| `last_used_at` | `timestamptz` | Null until first used. Written at most once a minute per token |
| `revoked_at` | `timestamptz` | Null |
| `created_at` | `timestamptz` | |

Indexes `(user_id)`, `(workspace_id)`, the unique `(token_hash)` (the lookup) and `(expires_at)` (the cleanup job's lookup). A token is valid when `revoked_at IS NULL AND expires_at > now()`. A person has at most 20 valid tokens (the API refuses the 21st with `409`). The cleanup job deletes a token 30 days after it expired or was revoked.

A token acts as its owner: membership, role and `visible_project` are read on every request, and nothing is cached per token, so access lost (D9) is lost for the token on its next request, exactly as for the cookie. A token belongs to one person and one of their workspaces (#716): the one it was made in. Its requests are held to that workspace, another is `404`, and `GET /api/auth/me` lists only that one. Tokens from before were given their owner's one workspace by the migration. There is no deactivated-user state and users are never deleted in the MVP; `ON DELETE CASCADE` covers a later deletion, and any later "deactivate" feature must revoke that person's tokens. Signing out does not revoke tokens. Removal from the workspace does (`workspace_member.remove`, `workspace.leave`): their tokens for it get `revoked_at`, so joining again does not bring one back.

#### `webhook`

A webhook (epic #56, #440, decisions P12 to P14 of the [post-MVP roadmap](../roadmap-post-mvp.md#decisions)): an owner's request to be told about changes of the workspace, or of one team. **Not synced**, like `api_token`: owners manage webhooks through plain online endpoints ([Webhooks in the API guide](../guides/api.md#webhooks)). Management is #440, delivery #443 ([the webhooks guide](../guides/webhooks.md)) and the settings page #446.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace`, `ON DELETE RESTRICT` |
| `created_by` | `uuid` | FK `user`, `ON DELETE RESTRICT`. The owner whose visibility the webhook acts with at delivery (P12). Changed by `take-over`, and by the owner who turns on a webhook whose creator is no longer an owner (#527) |
| `url_set_by`, `secret_set_by` | `uuid` | Null. FK `user`, `ON DELETE RESTRICT` (migration 0033). The owner who last set the address and the secret: the creator from the start, then whoever changes them. They answer for the webhook like its creator: once one of them is no longer an owner it is turned off. An owner who turns it on stands in for them; taking it over changes the creator only. Null is the creator (an API from before the migration made the webhook), and a take-over writes it out |
| `url` | `text` | 1 to 2,048 characters (check). `https`, or `http://localhost` outside production, and no username or password (#527): checked by the API when it is saved, not by the database |
| `events` | `text[]` | At least one of the [webhook events](../guides/webhooks.md#the-events) (check). Not repeated: the API refuses a repeat |
| `team_id` | `uuid` | Null. Null is the whole workspace. Composite FK `(team_id, workspace_id)` to `team`, so the team is in the webhook's workspace |
| `secret_encrypted` | `bytea` | The signing secret, encrypted (below). Never returned by any route |
| `enabled` | `boolean` | Default `true` |
| `disabled_reason` | `text` | Null. At most 500 characters; only on a disabled webhook (check). Written by the server when it turns a webhook off (P12, P13: #443): the creator is no longer an owner, the secret can't be read, or 20 events in a row failed every attempt. Turning a webhook on clears it, and a pause by an owner leaves it null |
| `change_seq` | `bigint` | Null. The delivery's cursor (#443, migration 0023): the `seq` of the last `change` of the workspace it has read, so it reads what is after it. Set to the workspace's current `seq` when the webhook is made and when it is turned back on, so it never replays history. Null only on a row from before delivery existed: the first run starts it at the current `seq`. At least 0 (check) |
| `consecutive_failures` | `integer` | Default 0. Events in a row that failed every attempt (#443). An event that is delivered sets it to 0; at 20 the server turns the webhook off. At least 0 (check) |
| `held_until` | `timestamptz` | Null. The receiver answered `429` (#584, migration 0029): no scheduled attempt is made before it |
| `limited_since` | `timestamptz` | Null. The first `429` since the last other answer. After 24 hours of it a `429` is a failed attempt. Cleared too when nothing scheduled waits |
| `sending_until` | `timestamptz` | Null. A request is being made until then, so no other API instance sends for this webhook. Cleared after the request; runs out by itself if the process dies |
| `slow` | `boolean` | Default `false`. The last request took 2 seconds or more, so the webhook takes one of the lanes of the slow ones |
| `created_at`, `updated_at` | `timestamptz` | |

Index `(workspace_id, created_at)`.

- **The secret (P14).** `whsec_` and 32 random bytes as base64url (49 characters), returned **only** by `POST /api/webhooks` and `POST /api/webhooks/{id}/rotate-secret`. It is stored as `0x01 | IV (12) | AES-256-GCM ciphertext | tag (16)`. The key is derived with HKDF-SHA-256 from `SIGN_IN_CODE_SECRET` and a purpose of its own, so it is a different key from the sign-in code key and the unsubscribe key, and production needs no new variable. The webhook's id is the GCM additional data, so a ciphertext copied into another row does not decrypt. It has to be decryptable, unlike a token's hash, because delivery signs every body with it. **Rotating `SIGN_IN_CODE_SECRET` makes every stored secret unreadable** (decryption fails, never a wrong secret): every webhook secret must then be rotated by an owner, and delivery (#443) **turns off** a webhook whose secret cannot be read (it cannot sign), with a `disabled_reason` and an email to the owners. Setup guide: [the webhook secret key](../guides/setup.md#webhooks).
- **Deleting** a webhook deletes its deliveries.

#### `webhook_delivery`

One attempt to deliver one event to one webhook. Made by #440, written and read by the delivery of #443 ([the guide](../guides/webhooks.md#retries)) and listed by the settings page of #446 ([the log](../guides/api.md#the-delivery-log-the-test-event-and-redelivery)). Not synced. A row is made for each attempt when it is **scheduled** (`next_attempt_at` set), and filled in when the attempt is made (then `next_attempt_at` is null). A `429` keeps the same row and its `next_attempt_at`; the webhook's `held_until` keeps it back (#584). A failed attempt schedules the next one as a new row; an attempt that sends nothing (the creator can't see the issue, the comment is gone, the webhook is off) ends with `error` `skipped:…` and no next row. The `event_id` is the id of the Activity entry the event comes from; for an event that has none (#713: projects, milestones, updates, initiatives, documents, cycles) it is made from the workspace, the entity and the `seq` of the change, so it is the same for every webhook and attempt, and the payload is read from the `change` row at `event_seq`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `webhook_id` | `uuid` | FK `webhook`, `ON DELETE CASCADE` |
| `event_id` | `uuid` | The id of the event, the same for every attempt of it (what the receiver deduplicates on) |
| `event_seq` | `bigint` | Null. The event's `seq` in the workspace's change log, sent as `seq` (#584, migration 0029). Null for `ping` and on a row from before the column |
| `event_type` | `text` | One of the [webhook events](../guides/webhooks.md#the-events), or `ping`, the test event of #446 (check) |
| `origin` | `text` | Default `schedule`. `schedule` (the change log, with its retries), `redeliver` or `ping` (an owner asked, #446): only `schedule` is retried and counts toward the failures in a row (check, migration 0025) |
| `attempt` | `integer` | 1 for the first try (check `>= 1`). U `(webhook_id, event_id, attempt)` |
| `status_code` | `integer` | Null when there was no answer. 100 to 599 (check) |
| `error` | `text` | Null. Why an attempt failed. Never the secret or a signature |
| `duration_ms` | `integer` | Null. At least 0 (check) |
| `attempted_at` | `timestamptz` | Null. When the request was made (#446, migration 0025): the time the log shows, because `created_at` of a retry is when the one before failed. Null until then and on a row from before the column |
| `next_attempt_at` | `timestamptz` | Null once delivered or given up |
| `delivered_at` | `timestamptz` | Null until delivered |
| `created_at` | `timestamptz` | |

Indexes `(webhook_id, created_at)`, a partial one on `(next_attempt_at)` where it is set and `delivered_at` is null (the retry pickup), and `(created_at)` (the cleanup job's lookup). The cleanup job deletes a row 30 days after it was made (#527), whatever became of it.

#### `rate_limit_counter`

Fixed-window counters in PostgreSQL (ADR 0003). The limits and their defaults are in the [setup guide](../guides/setup.md#rate-limits).

| Column | Type | Notes |
| --- | --- | --- |
| `key` | `text` | E.g. `sign_in:email:<sha256 of email>`, `sign_in:ip:<ip>` |
| `window_start` | `timestamptz` | Start of the window |
| `count` | `integer` | |

PK `(key, window_start)`. Incremented with `INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count`. A window is at most one day; the API deletes older rows itself, at most once an hour.

#### `invitation`

An offer to join a workspace, team or project (D18). It gives the workspace role chosen when it was made (#700, #715): Member unless an email invitation says otherwise. Only an owner invites an owner; a guest invitation names a team or project. A link always gives Member.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | PK |
| `workspace_id` | `uuid` | FK `workspace` |
| `team_id` | `uuid` | Null. Set for team and project invitations |
| `project_id` | `uuid` | Null. Set for project invitations. FK `(project_id, team_id)` → `project (id, team_id)` |
| `kind` | `text` | `email`, `link` |
| `email` | `text` | Null. Required when `kind = email`, null when `kind = link` |
| `role` | `text` | `owner`, `admin`, `member`, `guest`. `member` by default. The role accepting gives to someone joining, or joining again; a current member keeps the role they have. Resending with a role changes it, resending without one keeps it |
| `token_hash` | `bytea` | Null, U. Null until the worker makes the token of an email invitation (ADR 0003). A link invitation gets it at creation, and the link is shown once |
| `invited_by_id` | `uuid` | FK `user` |
| `expires_at` | `timestamptz` | `created_at` + 7 days. "Resend" makes a new token and sets it to now + 7 days |
| `accepted_at` | `timestamptz` | Null. Single use |
| `accepted_by_id` | `uuid` | Null. FK `user` |
| `revoked_at` | `timestamptz` | Null |
| `excluded_user_ids` | `uuid[]` | The people a link invitation is no longer for. Empty by default |
| `created_at` | `timestamptz` | |

- Checks: `kind` matches `email`; `project_id` set means `team_id` set; `role` is one of the four, and `member` for a link (a link is for whoever holds it, so it never makes an owner).
- Scope: workspace when `team_id` is null, team when only `team_id` is set, project when `project_id` is set.
- State: **Pending** when not accepted, not revoked and not expired; then **Expired**, **Revoked** or accepted.
- **The sender must still be able to send it** (#715, [permissions](permissions.md#invitations)). An invitation whose sender is no longer a current owner, or an admin for a role below owner, or no longer sees its team, parent team or project, answers `revoked` on lookup and accept, and lets nobody sign in. `workspace_member.remove` and a demotion also set `revoked_at` on pending invitations the person sent, in the same transaction.
- **A removal takes back what was open to the person.** Its scope is the workspace (`workspace_member.remove`), the team and its projects (`team_member.remove`) or the project (`project_member.remove`). In that scope the pending email invitations to their address are revoked. A link invitation has no address and stays for whoever else it is given to: the pending links in the scope are closed to the person (`excluded_user_ids`), who gets `revoked` from them, also after joining again. A link made after the removal invites them again. While the person is still out of the workspace, a link made before their removal is refused to them by its date as well, and joining again first records them on those links: so a removal made while migration 0034 was applied, by the API still serving then, holds too.
- **A project that becomes private** revokes every pending invitation for it, by email and by link (`project.set_access`). **A team that becomes private** does the same for the invitations to it, its sub-teams and their projects (`team.set_access`). The owner invites again who should join.
- Sending and accepting invitations take a per-workspace advisory lock shared, removals, demotions and a project or team becoming private take it exclusively, before any row lock. So none of them runs alongside sending or accepting.
- U `(workspace_id, email, team_id, project_id) NULLS NOT DISTINCT WHERE kind = 'email' AND accepted_at IS NULL AND revoked_at IS NULL`: one open email invitation per address and scope. Inviting again resends it; an expired one is revoked first.
- Index `(workspace_id) WHERE accepted_at IS NULL AND revoked_at IS NULL`, for the pending lists.
- Index `(expires_at)` (the cleanup job's lookup). Checks: a link has a `token_hash`; the unique index treats a null team or project as a value, so the workspace scope is covered too (`NULLS NOT DISTINCT`, written with `coalesce`).
- Creating, resending and revoking are plain endpoints for owners (`/api/invitations`). An email invitation is created without a token, and the job `invitation.send-email` is queued in the same transaction; the worker makes the token, stores its hash and sends. A resend clears `token_hash` and queues the job again. Only a pending email invitation without a token is sent, so a run of the job that repeats, or runs after a revoke, sends nothing.
- Sign-in eligibility: an address with a pending email invitation may ask for a sign-in email, and so may a request that carries the token of a pending link invitation (`sign_in_request.invitation_id`).
- Accepting is one conditional update (`WHERE accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()`), then the memberships in the same transaction: workspace, plus team, plus project (F2 step 3). Refused, for `kind = email`, if signed in with another address. Being in another workspace is no obstacle (#716).
- Looking up by token (`POST /api/invitations/lookup`, public) and accepting (`POST /api/invitations/accept`, signed in) are plain endpoints too. Answers: `pending`, `accepted`, `wrong_account`, `expired`, `revoked`, `used`. The conditional update runs first; two accepts of one person into one workspace wait for each other, so they write one membership. A project invitation adds a `project_member` row only for a private project (D20).

### Sync

Server-only tables for the protocol of [ADR 0002](decisions/0002-offline-and-sync-model.md). The pull and push details are in the [sync protocol](sync-protocol.md).

#### `workspace_counter`

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | `uuid` | PK, FK `workspace` |
| `last_seq` | `bigint` | Default `0` |
| `expired_seq` | `bigint` | Default `0`. Changes up to this `seq` may have been deleted; a pull from an older cursor answers `reset` with `cursor_expired` ([sync protocol](sync-protocol.md#decisions-made-here), decision 28) |

Locked with `SELECT … FOR UPDATE` by every transaction that writes a change, held until commit. That is what makes `seq` visible in order (ADR 0002). Created with the workspace.

#### `change`

The change log. Every write to a synced table inserts rows here in the same transaction.

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | `uuid` | FK `workspace` |
| `seq` | `bigint` | From `workspace_counter` |
| `entity` | `text` | The table name: `issue`, `comment`, `team_member`, … |
| `entity_id` | `uuid` | The row's `id` |
| `op` | `text` | `upsert`, `delete` |
| `project_id` | `uuid` | Null. Project scope |
| `ref_project_id` | `uuid` | Null. A second project the row names. For `activity_event_ref`, and for `issue_alias` when the alias's project isn't the issue's current one ([sync protocol](sync-protocol.md#decisions-made-here)) |
| `team_id` | `uuid` | Null. Team scope |
| `user_id` | `uuid` | Null. User scope |
| `created_at` | `timestamptz` | |

- PK `(workspace_id, seq)`. Cursors are per workspace.
- Index `(workspace_id, entity, entity_id, seq)`: the pull's look at one row's newest change before the cursor ([sync protocol](sync-protocol.md#decisions-made-here), decision 55).
- No row data is stored. A pull reads the current row for each `upsert`.
- The scope columns are filters, and **all that are set must pass** (see [scopes](#sync-scopes)). A row with none set goes to every current workspace member.
- Kept for the whole MVP. Compaction is stage 2 of ADR 0002.

#### `client_mutation_result`

Idempotency for push (ADR 0002): a retried mutation gets its stored result.

| Column | Type | Notes |
| --- | --- | --- |
| `client_id` | `uuid` | The client installation, made once per local database |
| `mutation_id` | `uuid` | UUID v7 from the client |
| `user_id` | `uuid` | FK `user`, `ON DELETE CASCADE`. A retry from another user is refused |
| `name` | `text` | The mutation name, e.g. `issue.set_status` |
| `outcome` | `text` | `applied`, `rejected` |
| `result` | `jsonb` | What the push answered: e.g. the assigned `number`, or the rejection code |
| `created_at` | `timestamptz` | |

PK `(client_id, mutation_id)`, index `(client_id, user_id)` (the push's check that a client's results are all the caller's, #608) and `(created_at)` (the cleanup job's lookup). Rejected mutations are stored too, so a retry is rejected the same way. Rows older than 30 days are deleted by the cleanup job.

The [issue API](../guides/api.md#retrying-safely-idempotency-key) also keeps one row here per `Idempotency-Key` of a person (#581): `name` `api.request`, `outcome` `applied`, `result` `{ target, body }` (SHA-256 hashes), and a `mutation_id` derived from the person and the key, shaped like a UUID v7. It is what refuses the same key for another request. It is written in the transaction of the mutation, so it exists only if a result of the request is stored.

### Deletion

| What | How |
| --- | --- |
| User, team, project | Not deleted on their own. Projects are archived. They go only with their workspace |
| Document (#710) | `deleted_at` set, with everything under it. The rows, their comments, history and files are deleted 30 days later by the lifecycle job, not in an archived project |
| Issue | `deleted_at` set ([trash](../product/issue-lifecycle.md)). The row and every row under it are deleted 30 days later by the lifecycle job; the project's number counter keeps its ID from being given out again |
| Workspace (#700) | `workspace.delete` sets `delete_after`, 14 days ahead (`WORKSPACE_DELETION_GRACE_DAYS`). Until then it works as before, every member sees the date, and any owner can take it back (`workspace.restore`). After it, the cleanup job deletes the workspace and every row in it in one transaction: issues and what hangs off them, projects, teams, cycles, labels, milestones, project updates, initiatives, reactions, memberships, invitations, webhooks, the GitHub integration with its settings and links, saved views, notifications, its change log and counter, its attached files and its logo. Accounts, sessions and avatars stay; the workspace's API tokens are deleted with it. There is no way back after that |
| Workspace member | `removed_at` set. Their `team_member` and `project_member` rows are deleted |
| Team member, project member | Row deleted. A team removal also deletes the person's `project_member` rows in that team |
| Milestone | Row deleted by `milestone.delete`, after its issues are taken out of it |
| Project update | Row deleted by `project_update.delete` |
| Initiative | Row deleted by `initiative.delete`, with its `initiative_project`, `initiative_update`, `page_notification` and `page_subscription` rows and everybody's favorite of it, each written to the change log; its sub-initiatives move to its parent |
| Cycle | Row deleted only when it has not started and has no issue, by turning cycles off. A cycle that started is kept |
| Attached file (#701) | Row deleted by `DELETE /api/attachments/{attachmentId}`, with its issue, with its workspace, or by the cleanup: 7 days after its upload without an issue, 30 days after it if no text ever linked to it. A trigger releases the bytes with the last row that names them |
| Comment | Row deleted, with its reactions and its `comment_search` row. Its replies stay. `activity_event.comment_id` keeps the ID |
| Reaction | Row deleted by `reaction.remove`, or with its comment |
| Label | `label.delete` or `label.merge` (owners): the row and its `issue_label` rows are deleted; the labels of a deleted group stay, in no group |
| Issue label | Row deleted by `issue.remove_label` |
| Issue relation | Row deleted by `issue_relation.remove` |
| Assignment marker | Deleted on unassign |
| Saved view | Row deleted |
| Dashboard | Row deleted by `dashboard.delete` |
| Notification | Deleted by its person (`notification.delete`, `.delete_all`, #704), or by the cleanup job 90 days after it was made or snoozed to (P10), each with a `delete` change. Never deleted when the person loses access to its issue |
| Issue reminder | Row deleted by `issue.set_reminder` with `null`, or by the reminder job once due |
| Due notice | Deleted by the cleanup job 90 days after it was made |
| Push subscription | Deleted when push is turned off, when the push service says it is gone (`404`, `410`), when the person has more than 10, or with its session or account |
| Push device | Deleted on sign-out, when Apple or Google says the token is gone, when the person has more than 10, or with its API token or account |
| Issue subscription | Flipped in place by `issue.subscribe` and `issue.unsubscribe`, never deleted |
| Notification preference | Updated in place by `notification_preference.set`, never deleted |
| Group collapse | Updated in place by `preference.set_group_collapsed`, never deleted |
| Favorite | Renumbered in place by `favorite.move`, deleted by `favorite.remove` |
| Sign-in request, client mutation result | Deleted by the cleanup job when expired |
| Rate limit counter | Deleted by the rate limiter a day after its window started |
| Session | Revoked (`revoked_at`), deleted by the cleanup job after expiry or 90 days after it was created |
| API token | Revoked (`revoked_at`). Deleted by the cleanup job 30 days after it expired or was revoked |
| Webhook delivery | Deleted by the cleanup job 30 days after it was made (#527) |
| GitHub integration | Row deleted when an owner disconnects. Its links stay |
| Issue Git link | Row deleted when the pull request no longer names the issue |

The cleanup job is a pg-boss schedule, hourly by default (`CLEANUP_CRON`, [setup guide](../guides/setup.md#background-jobs)). It deletes in batches of 1,000 rows, each its own statement, and skips rows another transaction holds. A due workspace is the exception: it goes whole, one transaction per workspace, under the invitation lock and the row's lock, with the date read again under them.
| Invitation | Revoked (`revoked_at`). Deleted by the cleanup job once past `expires_at`, unless accepted: an accepted one stays as the record of who joined |

## The permission rule

**One rule, everywhere** ([MVP scope](../product/mvp-scope.md#decisions)): you see an issue if you can see its project. You see a project if it's public and you're in its team, or it's private and you're one of its project members, or it's a public project of a public team and you're not a guest. Owners see everything in their workspace. Roles, public teams, sub-teams and who may do what are in [permissions](permissions.md).

### `visible_project`

One SQL view. It returns one row per project and person who can see it, and nothing else in the codebase decides read access.

```sql
CREATE VIEW visible_project AS
-- Owners see every project in their workspace.
SELECT p.id AS project_id, wm.user_id
FROM project p
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.removed_at IS NULL
 AND wm.role = 'owner'

UNION

-- Public: everyone in the team.
SELECT p.id, tm.user_id
FROM project p
JOIN team_member tm ON tm.team_id = p.team_id
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.user_id = tm.user_id
 AND wm.removed_at IS NULL
WHERE p.access = 'public'

UNION

-- Public project of a public team: everyone in the workspace but guests.
SELECT p.id, wm.user_id
FROM project p
JOIN team t ON t.id = p.team_id AND t.access = 'public'
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.removed_at IS NULL
 AND wm.role IN ('owner', 'admin', 'member')
WHERE p.access = 'public'

UNION

-- Private: its project members, who are also in the team.
SELECT p.id, pm.user_id
FROM project p
JOIN project_member pm ON pm.project_id = p.id
JOIN team_member tm ON tm.team_id = p.team_id AND tm.user_id = pm.user_id
JOIN workspace_member wm
  ON wm.workspace_id = p.workspace_id
 AND wm.user_id = pm.user_id
 AND wm.removed_at IS NULL
WHERE p.access = 'private';
```

As a predicate for "can user `$u` see project `$p`":

```sql
EXISTS (SELECT 1 FROM visible_project v WHERE v.project_id = $p AND v.user_id = $u)
```

And for any row under an issue: join `issue` and test `issue.project_id`. Archived projects stay visible; archiving only stops writes.

`visible_team` is its companion for the team scope: a person sees a team if they're a current owner of its workspace, a member of the team, or a current member who is not a guest and the team is public.

```sql
CREATE VIEW visible_team AS
SELECT t.id AS team_id, wm.user_id
FROM team t
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.removed_at IS NULL AND wm.role = 'owner'
UNION
SELECT t.id, tm.user_id
FROM team t
JOIN team_member tm ON tm.team_id = t.id
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.user_id = tm.user_id AND wm.removed_at IS NULL
UNION
SELECT t.id, wm.user_id
FROM team t
JOIN workspace_member wm
  ON wm.workspace_id = t.workspace_id AND wm.removed_at IS NULL AND wm.role IN ('owner', 'admin', 'member')
WHERE t.access = 'public';
```

### Read paths that must use it

Every path below filters with `visible_project` (and `visible_team` for team rows), inside the request's transaction. A missing or invisible row answers the same as a row that doesn't exist: "Not found", never a 403.

| Read path | What it filters |
| --- | --- |
| Sync pull (incremental) | Every change row, by its scope columns ([below](#sync-scopes)), in one repeatable-read transaction with the cursor |
| Sync bootstrap and purge | Bootstrap sends visible projects and teams in full. Purge lists those the client holds that are no longer visible |
| Issue by URL (`/{workspace}/issue/WEB-42` and the UUID URL) | The issue's current project |
| Old-ID redirect (alias resolution) | The issue's **current** project, not the alias's project |
| Search API (`GET /api/workspaces/{workspaceId}/search`) | Issues and aliases by the issue's current project |
| Comments and Activity | The parent issue's project. `activity_event_ref` also by its own `project_id` |
| My issues and the "new" marker count | The issue's project, besides `assignee_id` / `user_id` = the person |
| Assignee candidates | People for whom `visible_project` has the project |
| Copy prompt (D26) | Built from the local copy, which only holds visible rows. Any server-built prompt filters like comments and Activity |
| Saved views | The issues they match, like any list |
| Impact counts in owner dialogs (F5, F15) | The same view, computed before and after the change |
| Export (owner only) | Owners see everything, through the same view |
| The people a guest may know of | Pull, the members list and avatars, on top of the views ([permissions](permissions.md#guests-and-people)) |
| Every write | A mutation first checks the target is visible to the actor; then the role rules below |

The command menu, list, board, search and filters read the local copy. They are safe because the pull never sends what the view excludes (ADR 0002 guarantee).

## Sync scopes

Each synced row is written to the change log with scope columns. A pull for person `$u` in workspace `$w` returns a change only when **every** set column passes:

```sql
c.workspace_id = $w
AND (c.project_id     IS NULL OR c.project_id     IN (SELECT project_id FROM visible_project WHERE user_id = $u))
AND (c.ref_project_id IS NULL OR c.ref_project_id IN (SELECT project_id FROM visible_project WHERE user_id = $u))
AND (c.team_id        IS NULL OR c.team_id        IN (SELECT team_id    FROM visible_team    WHERE user_id = $u))
AND (c.user_id        IS NULL OR c.user_id = $u)
```

The pull also requires `$u` to be a current member of `$w`. Otherwise it answers that the person is signed out of the workspace, and the client deletes its local copy (F15).

| Scope | Columns set | Rows it carries | Who gets them |
| --- | --- | --- | --- |
| **Workspace** | none | `workspace`, `workspace_member` (current and former), `user` (current and former members: `id`, `email`, `name` only), `label`, `git_settings`, `initiative`, `initiative_update`, `issue_template` and `document_template` of the workspace, `document` of the workspace with its `document_comment` rows | Every current member. A guest gets no initiative, no initiative update, no workspace template and no document of the workspace, and only the `user` and `workspace_member` rows of the people they may know of ([permissions](permissions.md#guests-and-people)) |
| **Team** | `team_id` | `team`, `team_member`, `team_status`, `cycle`, `issue_template` of the team that names no project, `document_template` of the team, `document` of the team with its comments | People who can see the team (`visible_team`) |
| **Project** | `project_id` | `project`, `project_member`, `milestone`, `project_update`, `project_update_comment`, `project_update_reaction`, `initiative_project` (so only who sees a project learns that an initiative holds it), and everything under its issues: `issue`, `issue_alias`, `issue_label`, `comment`, `reaction`, `activity_event`, `issue_git_link`, `issue_template` that names the project, `document` of the project with its comments | People who can see the project; a guest gets no `initiative_project`. For rows under an issue, the project is the issue's **current** project |
| **Project, with a reference** | `project_id`, `ref_project_id` | `activity_event_ref`; `issue_alias` whose project isn't the issue's current one (an old ID from before a move); `issue_relation` whose second issue is in another project (`project_id` is the project of `issue_id`, `ref_project_id` the project of `related_issue_id`) | People who can see both the issue's project and the named project. For a relation: both issues |
| **User** | `user_id` (and `project_id` for markers, notifications and subscriptions) | `saved_view` and `dashboard` while personal; `notification_preference`; `group_collapse`; `favorite`; `assignment_marker`, `notification` and `issue_subscription` (each with the issue's project); `page_notification` and `page_subscription` (a document's with its project or team) | Only that person. A marker, a notification and a subscription also need their issue visible (P8) |
| **Team, shared** | `team_id` (and `project_id` for a view of a project), no `user_id` | `saved_view` and `dashboard` while `shared_with_team_id` is set: `team_id` is that team ([shared views](#shared-views)) | People who can see the team. For a view of a project, the people who can see the project too |

Not synced: `sign_in_request`, `session`, `api_token`, `webhook`, `webhook_delivery` (owners manage webhooks through plain endpoints, online), `rate_limit_counter`, `invitation` (owners and admins read pending invitations through a plain endpoint, online), `workspace_counter`, `change`, `client_mutation_result`, `issue_search`, `comment_search`, `document_version`.

Rules for the change writer, so the scopes stay right:

- **A move** writes a `delete` change for the issue under the **old** project, then `upsert` changes for the issue and every row under it under the **new** project. A client that sees only the old project drops the issue and its rows. A client that sees both ends with the issue, because changes apply in `seq` order. The issue's relations, on either end, are written again too, because their scope names the issue's project; a client that no longer sees both ends drops them with the issue's `delete` (a relation is held only while both of its issues are). The person's own markers, notifications and subscriptions of the issue are written again too, under the new project.
- **A saved view** is in the user scope while personal and in the team scope (with its project, for a view of one) while shared. Sharing writes one `upsert`; making it personal again writes a `delete` in the team scope it had and then an `upsert` in the user scope, so the people who held it drop it. A `delete` of a shared view is team-scoped, from the row `delete … returning` gave.
- **A document** that moves to another place is written as a `delete` under the old one and an `upsert` under the new one, with its comments. In the trash, every change of it is a `delete`.
- **A `user` row change** is written once to every workspace where the person is a current or former member.
- **A guest's people** follow memberships, not a scope column. A change that could alter them answers the guest's pull with `reset`, and a guest who is promoted is sent the rows that were kept from them, in this workspace's change log only and without row locks, because its counter is already held ([permissions](permissions.md#guests-and-people)).
- **Gaining access** (joined a team, added to a project, a project or team made public, an issue moved in) is handled by the pull's bootstrap: the client receives the newly visible project or team in full. That includes `activity_event_ref` and `issue_alias` rows of visible issues that name the new project, which the client didn't have before.
- **Losing access** is handled by the pull's purge: the client deletes the project's or team's rows, its queued mutations for them, and every `activity_event_ref` and `issue_alias` that names the project ([spike result](decisions/0002-offline-and-sync-model.md#addendum-spike-result-2026-12-07)). A relation goes with the issues of the project: the client deletes every `issue_relation` that names one of the deleted issues on either end.

## Named mutations

Everything that changes synced data is a named mutation through `POST /api/sync/push` (ADR 0002), except the steps that happen before a person has a local copy. **Offline** means it can be queued; **online** means the client sends it and waits for the result, and the UI disables it offline (ADR 0002 offline table, F17). Each mutation validates its arguments with the shared zod schema (`mutationRegistry` in `packages/shared`), then checks visibility, then the role, in the [order of checks](sync-protocol.md#order-of-checks) of the sync protocol. Names are stable; a changed meaning gets a new name.

### Issues, comments, labels, markers: any member who can see the project

| Mutation | Arguments | Offline | Notes |
| --- | --- | --- | --- |
| `issue.create` | `id`, `project_id`, `title`, and optional `description`, `status`, `status_id`, `priority`, `assignee_id`, `label_ids`, `due_date`, `parent_id`, `cycle_id`, `estimate`, `created_at`, `references` | yes | Server assigns `number`, writes the first `issue_alias` and `issue_created` |
| `issue.set_title` | `issue_id`, `title` | yes | Last write wins |
| `issue.set_description` | `issue_id`, `description`, `base_version` | yes | Rejected if `base_version` ≠ `description_version`; the client keeps a draft |
| `issue.set_status` | `issue_id`, `status`, and optional `status_id` | yes | A `status_id` of the issue's team wins over `status`; one it doesn't have falls back to `status` |
| `issue.snooze` | `issue_id`, `until` | yes | Only an issue in [triage](../product/triage.md) is changed. No Activity |
| `issue.mark_duplicate` | `issue_id`, `duplicate_of_id` | yes | The status Duplicate and the `duplicate_of` relation |
| `issue.set_priority` | `issue_id`, `priority` | yes | |
| `issue.set_assignee` | `issue_id`, `assignee_id` or null | yes | Rejected if the assignee can't see the project. Updates `assignment_marker` |
| `issue.add_label` | `issue_id`, `label_id` | yes | No-op if present. A second label of a group replaces the first; a group is refused |
| `issue.remove_label` | `issue_id`, `label_id` | yes | No-op if absent |
| `issue.set_due_date` | `issue_id`, `due_date` or null | yes | Should |
| `issue.set_parent` | `issue_id`, `parent_id` or null | yes | Should. Same project, one level: `invalid_parent` for a parent in another project, the issue itself, a sub-issue, or an issue that has sub-issues (so no cycle). `parent_changed` with `{ from, to }`. No-op for the parent it has |
| `issue.set_estimate` | `issue_id`, `estimate` or null | yes | [Estimates](../product/estimates.md). On the scale of the team of the issue's project, else `validation_failed`; null is always allowed. Writes `estimate_changed` |
| `issue.set_cycle` | `issue_id`, `cycle_id` or null | yes | P2. The cycle must belong to the team of the issue's project: `invalid_cycle` for a cycle of another team the person can see, `not_found` for one of a team they can't see or that doesn't exist. Cycles being off and a cycle that has ended are not refused. `cycle_changed` with `{ from, to }`. No-op for the cycle it has. Takes the cycle's team row lock first |
| `issue.set_milestone` | `issue_id`, `milestone_id` or null | yes | A milestone of the issue's project, else `not_found`. `milestone_changed` with `{ from, to }`. No-op for the milestone it has |
| `issue.move` | `issue_id`, `project_id` | **online** | Needs the target visible. New number, new alias, `moved` with its refs. Applies D9. Clears `milestone_id` with a `milestone_changed` entry (`reason: 'moved'`, no ids). Clears `parent_id` and the sub-issues' `parent_id`, each with a `parent_changed` entry (the moved issue's own too, when it had a parent). A move to a project of another team clears `cycle_id` with a `cycle_changed` entry (P2, like D9 for the assignee; before `moved`, `{ from: null, to: null, reason: 'moved' }`). Moving into the project it is in answers its number and writes nothing |
| `issue_relation.add` | `issue_id`, `related_issue_id`, `type` | yes | Post-MVP (P15). Needs **both** issues visible (`not_found` for either, as for an issue that does not exist) and neither project archived. `issue_id` blocks, or is a duplicate of, `related_issue_id`; for `related` the order does not matter. An issue is not related to itself (`validation_failed`). A relation that exists is a no-op. `relation_added` on both issues, with a ref to the other |
| `issue_relation.remove` | `issue_id`, `related_issue_id`, `type` | yes | Same arguments and checks. A relation that is not there is a no-op. `relation_removed` on both issues |
| `comment.create` | `id`, `issue_id`, `body`, `parent_id?`, `references?` | yes | `parent_id` makes a reply to a thread's first comment |
| `comment.edit` | `comment_id`, `body` | yes | Author only. Rejected if deleted |
| `comment.delete` | `comment_id` | yes | Author only |
| `comment.set_resolved` | `comment_id`, `resolved` | yes | Anyone who sees the issue. The thread's first comment only. `comment_resolved` or `comment_unresolved` |
| `reaction.add` | `id`, `issue_id`, `comment_id?`, `emoji` | yes | Own reaction. No Activity |
| `reaction.remove` | `issue_id`, `comment_id?`, `emoji` | yes | Own reaction. No Activity |
| `label.create` | `id`, `name`, `color` | **online** | Anyone (D22). Unique name per workspace |
| `label.update` | `label_id`, any of `name`, `color`, `description`, `parent_id` | **online** | Any member ([labels](../product/labels.md)) |
| `label.delete` | `label_id` | **online** | Owners |
| `label.merge` | `label_id`, `into_label_id` | **online** | Owners |
| `assignment.mark_seen` | `issue_id` | yes | Own marker only |
| `assignment.mark_all_seen` | none | yes | All own markers. Writes one change per marker |

### Saved views: the person who made them

| Mutation | Arguments | Offline | Notes |
| --- | --- | --- | --- |
| `saved_view.create` | `id`, `name`, `scope`, `project_id` / `team_id`, `filters`, `layout` | yes | Should. Always personal |
| `saved_view.update` | `saved_view_id`, any of `name`, `filters`, `layout` | yes | Should. Creator only: `forbidden` for somebody a view is shared with. A shared view needs access to its project or team, else `not_found` |
| `saved_view.set_display` | `saved_view_id`, `display` or null | yes | [#694](https://github.com/Hagrid862/Thrustq/issues/694). As `saved_view.update`: creator only. Stores the view's [display options](#display-options); `null` is the default |
| `saved_view.delete` | `saved_view_id` | yes | Should. The creator (a personal view also after losing its project or team), or an owner or admin for a shared view whose creator lost access to it |
| `saved_view.set_sharing` | `saved_view_id`, `team_id` or null | yes | Post-MVP (P5). Creator only. Shares the view with its own team (or its project's), or `null` makes it personal again. Another team, or any team for My issues, is `validation_failed`; a team the person can't see is `not_found`. Needs access to the view's project or team, else `not_found`. Setting what it is is a no-op |

### Dashboards: the person who made them

| Mutation | Arguments | Offline | Notes |
| --- | --- | --- | --- |
| `dashboard.create` | `id`, `name`, `charts` | yes | Always personal |
| `dashboard.rename` | `dashboard_id`, `name` | yes | Creator only: `forbidden` for somebody it is shared with |
| `dashboard.add_chart` | `dashboard_id`, `chart` | yes | Creator only. A chart that is there is a no-op; a thirteenth is `validation_failed` |
| `dashboard.remove_chart` | `dashboard_id`, `chart` | yes | Creator only. A chart that isn't there is a no-op |
| `dashboard.set_sharing` | `dashboard_id`, `team_id` or null | yes | Creator only. Any team the creator can see; `null` makes it personal again |
| `dashboard.delete` | `dashboard_id` | yes | The creator, or an owner or admin of the workspace when the creator no longer sees its team |

### Notifications: the person's own rows

All offline, and all about the person's own rows only: another person's notification, or one about an issue they can't see (P8), is `not_found`, the same answer as for one that does not exist. None writes Activity, checks the archived state of the project or changes the issue.

| Mutation | Arguments | Offline | Notes |
| --- | --- | --- | --- |
| `notification.mark_read` | `notification_id` | yes | Sets `read_at`. Already read: a no-op that writes no change |
| `notification.mark_unread` | `notification_id` | yes | Clears `read_at`. Already unread: a no-op |
| `notification.mark_all_read` | none | yes | Every unread notification of the person in the workspace **that the Inbox shows**: whose issue they can see, and whose type has the person's current `in_app` switch on (no row: on, P11). A row of a type with in-app off, kept only for the email digest, stays unread (#491). None: a no-op |
| `issue.subscribe` | `issue_id` | yes | The issue must be visible (`not_found`). The row says `subscribed: true`. The same again is a no-op |
| `issue.unsubscribe` | `issue_id` | yes | The row says `subscribed: false`, made if there was none: a manual unsubscribe wins over the automatic rules (P7) |
| `notification.snooze` | `notification_id`, `until` (time or `null`) | yes | Hides it until then and makes it unread; `null` shows it again |
| `notification.set_archived` | `notification_id`, `archived` | yes | Archives it (read, no longer snoozed) or takes it back. The same again is a no-op |
| `notification.archive_all` | `read_only`, `before` | yes | Archives the person's notifications made at or before `before`, or the read ones among them. Snoozed ones, and those about issues they can't see, stay |
| `notification.delete` | `notification_id` | yes | Deletes it. One that is gone, or another person's, is a no-op; one about an issue the person can't see is `not_found` |
| `notification.delete_all` | `read_only`, `before` | yes | Deletes the person's notifications made at or before `before`, or the read ones among them. Snoozed ones, and those about issues they can't see, stay |
| `issue.set_reminder` | `issue_id`, `remind_at` (time or `null`) | yes | Sets or moves the person's reminder; `null` removes it. The issue must be visible (`not_found`) |
| `notification_preference.set` | `type`, `in_app` and/or `email` (at least one) | yes | A switch left out keeps its value, which with no row is the default of P11 |
| `preference.set_group_collapsed` | `status`, `collapsed` | yes | One group of the person's lists, for every list. The same value again is a no-op. The person is never an argument (strict) |
| `favorite.add` | `kind`, `target_id` | yes | Adds something the person sees to the end of their favorites (at most 100) |
| `favorite.remove` | `kind`, `target_id` | yes | Takes it out. Needs no access to the target |
| `favorite.move` | `kind`, `target_id`, `before_target_id` | yes | Puts it before another one, or last |

### Issue templates: online

A workspace template is the owners' and admins' (guests don't receive it); a team template is anyone's who sees its team, and one that names a project anyone's who sees that project too. Using a template is `issue.create`, not a mutation of its own. Details: [sync protocol, decision 72](sync-protocol.md#decisions-made-here).

| Mutation | Arguments | Notes |
| --- | --- | --- |
| `issue_template.create` | `id`, `team_id` or null, the template's fields | A named project must be of the team; a schedule needs one |
| `issue_template.update` | `template_id`, the template's fields | Replaces them. The workspace or team stays |
| `issue_template.delete` | `template_id` | |

### Documents and their comments: anyone who sees the place

`document.create`, `.set_title`, `.set_content`, `.set_appearance`, `.react`, `.delete`, `document_comment.create`, `.edit`, `.delete` (author), `.set_resolved` and `.react` are offline; `document.move` and `document.restore` are online. `document.subscribe` and `.unsubscribe` (the person's own choice) and `document_template.create`, `.update` and `.delete` (workspace templates: owners and admins; a team's: anyone who sees the team) are online too. Arguments: [sync protocol](sync-protocol.md#arguments-and-results).

### Your own account: any member, online

| Mutation | Arguments | Notes |
| --- | --- | --- |
| `workspace.leave` | | The person takes themselves out, with the effects of `workspace_member.remove` (#700). Refused for the only owner (`last_owner`, D10). Their next pull is refused and the client deletes the local copy |
| `user.set_name` | `name` | The person's own display name: 1 to 80 characters on one line, with at least one visible character (no control or direction characters). The person is the one who pushes, never an argument (strict). Written to every workspace the person is or was a member of ([sync scopes](#sync-scopes)). The same name is a no-op. The name can be changed, not removed |

### Project overview, milestones and updates: any member who can see the project, all online

| Mutation | Arguments | Notes |
| --- | --- | --- |
| `project.set_overview` | `project_id`, and at least one of `description`, `icon`, `color`, `status`, `priority`, `lead_id`, `start_date`, `target_date` | Only the fields sent are written. A lead who can't see the project is `assignee_no_access`; a target before the start is `validation_failed`. The Triage project too |
| `milestone.create` | `id`, `project_id`, `name`, `target_date` | |
| `milestone.update` | `milestone_id`, `name` and/or `target_date` | |
| `milestone.delete` | `milestone_id` | Its issues stay, without a milestone, each with `milestone_changed` (`reason: 'deleted'`) |
| `project_update.create` | `id`, `project_id`, `health`, `body` | |
| `project_update.edit` | `project_update_id`, `health` and/or `body` | Author only. Sets `edited_at` |
| `project_update.delete` | `project_update_id` | The author, or an owner or admin |

All are `archived` in an archived project.

### Initiatives: any member but a guest, all online

| Mutation | Arguments | Notes |
| --- | --- | --- |
| `initiative.create` | `id`, `name`, and optionally `description`, `icon`, `color`, `status`, `owner_id`, `target_date`, `parent_id` | An owner who is not a current member, or is a guest, is `membership_invalid` |
| `initiative.update` | `initiative_id`, and at least one of the fields of `create` | Only the fields sent are written |
| `initiative.delete` | `initiative_id` | Its creator, an owner or an admin, else `forbidden` |
| `initiative.subscribe`, `initiative.unsubscribe` | `initiative_id` | The person's own choice; a guest gets `not_found` |
| `initiative.add_project` | `initiative_id`, `project_id` | The person must see the project (`not_found`). Already there is a no-op. An archived project too |
| `initiative.remove_project` | `initiative_id`, `project_id` | As above. Not there is a no-op |
| `initiative_update.create` | `id`, `initiative_id`, `health`, `body` | |
| `initiative_update.edit` | `initiative_update_id`, `health` and/or `body` | Author only. Sets `edited_at` |
| `initiative_update.delete` | `initiative_update_id` | The author, an owner or an admin |

### Workspace, teams, projects, members: owners and admins, all online

Owners and admins, within what they see; only an owner deletes the workspace or touches an owner ([permissions](permissions.md), #715). `team.join` and `team.leave` are for anyone.

| Mutation | Arguments | Notes |
| --- | --- | --- |
| `workspace.rename` | `name` | The slug stays |
| `workspace.delete` | `name` | Schedules the deletion ([deletion](#deletion), #700). `name` is the workspace's name, typed by the person and compared on the server. Already scheduled is a no-op: the date doesn't move |
| `workspace.restore` | | Takes a scheduled deletion back (#700). Nothing scheduled is a no-op |
| `workspace_member.set_role` | `user_id`, `role` | Keeps at least one owner (D10). An admin can't change an owner or grant `owner`. Losing a role revokes the pending invitations the person sent that they could no longer send, and applies D9 (a demoted owner, or a new guest, sees less). A person never in the workspace is `not_found`, a former member `membership_invalid` |
| `workspace_member.remove` | `user_id` | Keeps at least one owner. Sets `removed_at`, deletes their team and project memberships, and revokes their API tokens for the workspace. Sessions stay; their next pull is refused and the client deletes the local copy (F15). Revokes the pending invitations the person sent or was sent, and closes the pending links to them. Applies D9. Removing a former member is a no-op |
| `team.create` | `id`, `name`, `default_project` (`id`, `prefix`), `member_ids`, `access?` (`private`), `parent_id?` | Creates the Triage project ("Triage", public) in the same transaction. `invalid_team` for a parent that has a parent, or a public sub-team of a private one |
| `team.set_access` | `team_id`, `access` | Going private: refused (`invalid_team`) with a public sub-team, and `membership_invalid` for an admin who isn't in the team; revokes the pending invitations for the team, its sub-teams and their projects; applies D9. A public sub-team of a private team is `invalid_team` |
| `team.set_parent` | `team_id`, `parent_id` (`null` for none) | One level. Its members who are not guests join the parent. `invalid_team` for a second level or a public team under a private one |
| `team.join` | `team_id` | Anyone, for a team they see. In a sub-team it joins the parent too |
| `team.leave` | `team_id` | Anyone, themself. As `team_member.remove` |
| `team.rename` | `team_id`, `name` | |
| `team_member.add` | `team_id`, `user_id` | The person must be a current workspace member. In a sub-team a person who is not a guest joins the parent too (`forbidden` if the actor can't see it) |
| `team_member.remove` | `team_id`, `user_id` | Also removes them from the sub-teams, and their project memberships in all of them. Revokes the pending invitations to their address for the team and its projects, and closes the pending links for them to the person. Applies D9 |
| `team.set_cycle_settings` | `team_id`, and at least one of `cycles_enabled`, `cycle_length_weeks` (1 to 8), `cycle_start_weekday` (0 to 6) | A key left out keeps its value; no change, no write. Records the actor in `team.cycle_settings_by`. Turning on creates the current cycle and the next two; a new length or start day applies from the next cycle that has not started (except on a day between two cycles: the planned cycles keep their dates and only missing upcoming ones are added); turning off deletes the cycles that have not started and have no issue ([cycles](../product/cycles.md)). Takes the team row's lock |
| `team.set_estimate_scale` | `team_id`, `scale` | Keeps the estimates already set. The same scale is a no-op. No Activity |
| `team.set_triage` | `team_id`, `enabled` | Owners and admins, online. Moves no issue. No Activity |
| `team.set_sla_rules` | `team_id`, and at least one of `urgent`, `high`, `medium`, `low` | Owners and admins, online. Existing issues keep their deadlines. No Activity |
| `team_status.create` | `id`, `team_id`, `category`, `name`, `color?` | Owners, online. A name the team has is `status_name_taken`; at most 30 per team. No Activity |
| `team_status.update` | `id`, `name?`, `color?` | Owners, online |
| `team_status.delete` | `id`, `move_to_id?` | Owners, online. Its issues move to another status of the category; the last one stays (`last_status`) |
| `team_status.reorder` | `team_id`, `category`, `ids` | Owners, online. The order of one category |
| `cycle.rename` | `cycle_id`, `name` (`null` removes it) | The same name is a no-op. A cycle of a team the person can't see is `not_found` |
| `team.set_cycle_options` | `team_id`, and at least one of `cooldown_weeks` (0 to 4), `auto_add` | Like `team.set_cycle_settings`: a new cooldown applies from the next cycle that has not started |
| `cycle.set_description` | `cycle_id`, `description` | The same text is a no-op |
| `cycle.set_dates` | `cycle_id`, `starts_on`, `ends_on` | A cycle that has not started. Sets `dates_manual` and moves the cycles after it along, else `invalid_cycle` |
| `cycle.end` | `cycle_id` | The running cycle, from its second day: ends it yesterday, lays out the next ones and moves the unfinished issues with `cycle_rollover` entries, else `invalid_cycle` |
| `project.create` | `id`, `team_id`, `name`, `prefix`, `access`, `member_ids` (private only) | |
| `project.rename` | `project_id`, `name` | The Triage project too |
| `project.set_access` | `project_id`, `access`, `member_ids` (who stays, when going private) | Refused for the Triage project. Going public deletes the `project_member` rows. Going private revokes the pending invitations for the project. Applies D9 |
| `project.archive` | `project_id` | Should. Refused for the Triage project |
| `project.unarchive` | `project_id` | A project that is not archived is a no-op |
| `project_member.add` | `project_id`, `user_id` | Private projects only. The person must be in the team |
| `project_member.remove` | `project_id`, `user_id` | Revokes the pending invitations to their address for the project, and closes its pending links to the person. Applies D9 |

### Plain endpoints, not mutations

These run before a local copy exists, or touch data that doesn't sync. All online. Any of them that writes a synced table still writes its changes through the same change writer, in the same transaction.

| Endpoint | Who | Writes |
| --- | --- | --- |
| Request sign-in | Anyone | `sign_in_request`, `rate_limit_counter` |
| Confirm sign-in (link button or code) | Anyone | `sign_in_request`, `user` (first time), `session` |
| Sign out | Signed in | `session.revoked_at` |
| List one's sessions, end one, end all (#700) | Signed in, browser session only, one's own | `session.revoked_at` |
| Create workspace (F1, #716) | First user or allowlisted (D17); the first user also while they own a workspace | `workspace`, `workspace_counter`, `workspace_member` (owner), first `team` with its Triage project, `team_member` |
| Create invitation, resend, revoke; list pending | Owners and admins, within what they see; only owners invite owners | `invitation`. Inviting someone already in the workspace adds them to the team or project directly (F2) |
| Accept invitation | The invitee | `invitation`, memberships |
| Impact of a team removal (F15 confirm, dry run of `team_member.remove`) | Owners and admins | Nothing: the removal runs in a transaction that is rolled back, and the same D9 rule counts what it would unassign |
| Impact of an access change (F5 confirm, dry run of `project.set_access`) | Owners and admins | Nothing: the change runs in a transaction that is rolled back, and the same D9 rule counts who would lose access and what it would unassign. `POST` with the mutation's arguments, because the "who stays" list can hold 500 ids |
| Make, list, revoke API tokens (#404) | Signed in, browser session only | `api_token` |
| Manage webhooks (#440, #446) | Owners, browser session only | `webhook`, `webhook_delivery` |
| Import from GitHub and Linear (#57) | Owners, browser session only; continued by who started it | `issue_import`; its job writes `issue`, `comment`, `label`, `issue_relation` and `issue_import_link` through the mutations' handlers |
| One-click unsubscribe (#445) | Anyone with a signed link | `notification_preference` |
| GitHub settings, branch format, team automation (#693) | Owners, browser session only | `github_integration`, `git_settings`, `team_git_automation` |
| GitHub webhook delivery (#693) | Anyone with the integration's secret | `github_pull_request`, `issue_git_link`, `issue.status`, `activity_event` |

## Rules that span tables

These run inside the mutation's transaction. Tests in #62–#64 cover each.

- **Lock order.** Lock project counter rows first (`issue.create`, `issue.move`), then, when a cycle is named (`issue.create` with `cycle_id`, `issue.set_cycle`), the cycle's team row (`FOR NO KEY UPDATE`, the lock `team.set_cycle_settings` takes before it removes empty upcoming cycles, so that the delete never meets the `restrict` foreign key; `issue.set_cycle` holds no project row, so the team row comes before its issue row), then the workspace row when owner counts matter, then `workspace_counter` last. A GitHub delivery (#693) locks its `github_pull_request` row, then the issues it names in id order, then the counter. `issue_relation.add` and `.remove` lock the two issue rows in one statement, in id order, like `issue.move`, and nothing before them. The change writer takes `workspace_counter` before it reads the scope of the rows it records, so a scope that another transaction changed is read after its commit, and holds it to commit ([sync protocol](sync-protocol.md#decisions-made-here), decision 55). A project row is locked `FOR NO KEY UPDATE`, not `FOR UPDATE`: rows that point at the project (a move's `from` reference) take `KEY SHARE` on it through their foreign key, and `FOR UPDATE` would make two moves in opposite directions deadlock.
- **At least one owner (D10).** `workspace_member.set_role`, `workspace_member.remove` and `workspace.leave` lock the `workspace` row, then refuse if no other current owner would remain.
- **Losing access unassigns (D9).** After any change that can reduce access (`workspace_member.remove`, `workspace.leave`, `workspace_member.set_role` from owner or to guest, `team_member.remove`, `team.leave`, `team.set_access` to private, `project_member.remove`, `project.set_access` to private, `issue.move`), the same transaction clears the `lead_id` of each affected project whose lead no longer passes `visible_project`, and finds the affected issues whose `assignee_id` no longer passes it. For each it sets `assignee_id` to null, deletes the `assignment_marker`, and writes `assignee_changed` with `reason: lost_access` and the actor of the triggering change. Comments and Activity stay.
- **Triage project (D8, D21).** `team.default_project_id` is never null and points to a project of the same team (deferred foreign key). `project.set_access` and `project.archive` refuse it. Nothing deletes it.
- **Fixed values (D12, D15).** No mutation changes `project.team_id`, `project.prefix` or `workspace.slug`.
- **Archived projects** accept no issue or comment mutations, and can't be a move target. A relation changes both issues, so `issue_relation.add` and `.remove` need both projects open.
- **Several workspaces per person (#716).** `workspace_member` is unique on `(workspace_id, user_id)` only. `POST /api/workspaces` lets the same people create as before (D17), now as often as they like; everyone else gets into a workspace by invitation. A plain endpoint that isn't about one row names its workspace in `?workspace_id=`: it may be left out by a person in exactly one, several without it is `400`, and a workspace they are not in is `404`. One about a team, project, webhook or invitation takes the workspace of that row.
- **Every change has Activity.** Every issue and comment mutation writes its `activity_event` rows in the same transaction (ADR 0002 invariant). Saved views, dashboards, markers, notifications, subscriptions, switches and reactions are not issue data and have none.

## Decisions D1–D26 in the model

| # | Where it lives |
| --- | --- |
| D1 Hierarchy | `team.workspace_id`, `project.team_id`, `issue.project_id`; `team_member` lets a person be in several teams |
| D2 Project access | `project.access`, `project_member`, `visible_project` |
| D3 Roles | `workspace_member.role` (`owner`, `member`); owner-only mutations |
| D4 Issue IDs | `project.prefix` U per workspace, `issue.number`, `issue_alias` with U `(project_id, number)`, alias resolution through the current project |
| D5 Auth | `sign_in_request`, `session`, `api_token`, `invitation` |
| D6 Platform and hosting | No data |
| D7 Notifications | `assignment_marker` in the MVP. `notification`, `issue_subscription` and `notification_preference` from post-MVP #431 (P7 to P11) |
| D8 Issues without a project | `team.default_project_id` |
| D9 Losing access | The unassign rule, `activity_event` `assignee_changed` with `reason: lost_access`; comments and Activity keep their foreign keys |
| D10 Owners | `role = owner`, the at-least-one-owner rule |
| D11 Offline | Client IDs, `change`, `workspace_counter`, `client_mutation_result`, `description_version`, the offline column above |
| D12 Projects stay in their team | `project.team_id` has no mutation |
| D13 Workspaces per user (replaced by #716) | `workspace_member` is many-to-many |
| D14 Labels workspace-wide | `label.workspace_id`, workspace sync scope |
| D15 Prefix fixed | `project.prefix` has no mutation |
| D16 Sign-in method | `sign_in_request`: one row, `token_hash` and `code_hmac`, shared `expires_at` and `consumed_at` |
| D17 Workspace creation | Allowlist in server configuration, no table. "First user" means no workspace exists yet and theirs is the oldest account (#700) |
| D18 Invitation rules | `invitation.kind`, `email`, `expires_at`, `accepted_at` (single use), `revoked_at` |
| D19 Second workspace (replaced by #716) | Accepting adds a membership; nothing checks the others |
| D20 Public project membership | No `project_member` rows for public projects; `project.set_access` takes who stays |
| D21 Triage project | `team.default_project_id`, refused by `project.set_access` and `project.archive`, prefix set in `team.create` |
| D22 Labels by anyone | `label.create` for any member |
| D23 Moving across teams | `issue.move` needs only the target to be visible |
| D24 "New" marker | `assignment_marker.assignment_seen_at`, the user scope |
| D25 Transactional email | No table. The invitation job carries only `invitation.id` |
| D26 Copy prompt | No table. Built from visible rows only (read paths) |
| P12 to P14 Webhooks | `webhook`, `webhook_delivery`; the secret is `webhook.secret_encrypted` (post-MVP #440) |

## Decisions made here

Open points the earlier documents left, decided for the MVP.

1. **Every synced table has a UUID `id`**, also join tables, so the change log and the client store name rows the same way. Natural keys are unique constraints.
2. **Enums are `text` with a check**, not PostgreSQL enum types, so migrations stay expand, then contract.
3. **Former workspace members keep their row** with `removed_at`, so comments and Activity keep a name, and their `user` row keeps syncing. Team and project memberships are deleted outright.
4. **`issue_alias` holds every ID**, the current one too, so `(project_id, number)` is unique across all IDs ever given. "Never reused" becomes a database constraint.
5. **Activity is `activity_event`** (glossary code name), with the projects of a move in `activity_event_ref`. The change log has a `ref_project_id` so a ref reaches only people who can see both projects.
6. **A move re-sends the issue's rows** under the new project and deletes the issue under the old one, so the change log scopes stay right.
7. **The change log has four scope columns** (`project_id`, `ref_project_id`, `team_id`, `user_id`) and a pull checks all that are set. The user scope (`group_collapse`, [#41](group-collapse-state.md)) and the marker's "user and project" are the same mechanism.
8. **Teams sync only to their members and owners.** Members don't see the names of teams they're not in.
9. **Invitations don't sync.** Only owners see them and every invitation action is online, so a plain endpoint is enough.
10. **Comments are deleted for real**, and Activity keeps the comment's ID without a foreign key.
11. **The "new" marker is one row per issue** for its current assignee, deleted on unassign.
12. **`workspace.slug`** is added for URLs, made from the name and fixed.
13. **Label colors** are the five `label/*` token names. Labels can't be renamed or deleted in the MVP.
14. **The Triage project can't be archived**, because quick create falls back to it.
15. **Moving an issue clears its parent and its sub-issues' parent**, because sub-issues stay in one project.
16. **Workspace creation, sign-in and invitations are plain endpoints**, not named mutations; they happen before a local copy exists.
17. **Per-browser settings** (layout per project, last-used project, collapsed filter sections) aren't in the database in the MVP. The collapsed groups of the issue list moved to the account after it (`group_collapse`, #449).
18. **Retention:** the change log is kept for the whole MVP; mutation results for 30 days; expired sign-in requests and unaccepted invitations are deleted by the cleanup job, and rate limit windows older than a day by the rate limiter.
19. **Length limits:** names 1–80, titles 1–255, descriptions and comments up to 100,000 characters.
- **Roles, public teams and sub-teams (#715).** The choices where Linear leaves room or where Thrustq is stricter (admins don't see private teams they are not in, one level of sub-teams, teams private by default) are listed in [permissions](permissions.md).
