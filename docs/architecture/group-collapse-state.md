# Saved collapse state of issue list groups

> Issue: [#41](https://github.com/Hagrid862/Thrustq/issues/41) · Post-MVP · Builds on: [ADR 0002](decisions/0002-offline-and-sync-model.md), [ADR 0003](decisions/0003-backend-and-database.md)
>
> **Status:** built ([#449](https://github.com/Hagrid862/Thrustq/issues/449)). The shared rules and the mutation arguments are in `packages/shared/src/group-collapse.ts` ([#45](https://github.com/Hagrid862/Thrustq/pull/45)); the table, the mutation (sync protocol decision 54) and the list are #449.

In the MVP an issue list starts with Done and Canceled collapsed, and forgets what you open or close. Later it remembers, per account and on every device.

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Per view or one setting | **One setting per account** for every list: project, team, My issues, saved views | The habit ("I don't want to see Backlog") is about the person, not the project. No rows to clean up when projects or views go away. |
| Board | **Not included** | The board shows all six statuses as columns and has no collapsing (#21). |
| What is stored | **One value per status the person touched** | Untouched groups follow the default, so the default can change later. |
| Conflicts | **Per group, last write wins** | Same rule as issue fields (ADR 0002). Closing two different groups on two devices keeps both. |
| Offline | **Works offline** | It is a queued mutation like any edit. |

A library or a hosted preference service would be more than a table with three columns needs.

## As built

**Table** `group_collapse` (Drizzle; the full description is in the [data model](data-model.md#group_collapse)). It differs from the first design in three details, all because it is a synced entity shaped like `notification_preference`:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | The primary key. Every synced row has one `id` (the wire and the change log name rows by it) |
| `workspace_id` | `uuid` | References `workspace`. Every change names a workspace. With one workspace per person (D13) it is the account's setting |
| `user_id` | `uuid` | References `user`, `ON DELETE RESTRICT` like every other table, not cascade |
| `status` | `text` | A value of `issueStatusSchema` |
| `collapsed` | `boolean` | |

The key is the unique constraint `(user_id, workspace_id, status)`.

**Write.** The mutation `preference.set_group_collapsed` with `{ status, collapsed }` (`setGroupCollapsedSchema`). The user ID comes from the session, never from the arguments: the schema rejects extra keys. The handler upserts one row and writes a change.

**Read.** Preferences belong to a person, not a project. The change log of ADR 0002 scopes a change to a project, team or workspace, so it needs a **user** scope: a pull returns such a change only to that user. A first sync includes the person's rows.

**Client.** The rows are in the local copy (`group_collapse`); `useGroupCollapse` (`apps/web/lib/list/use-group-collapse.ts`) reads them into a `GroupCollapse` object, so a group is closed or open by `isGroupCollapsed`, and a toggle queues the mutation (`useIssueMutation`, offline too). The list keeps its own choice for the session in memory (`group-memory`, #450) so `Esc` from an issue brings it back as it was; **the account's setting decides only where a list with nothing remembered in this session starts**. It is read on every render, so on a new browser the list follows the first pull. Sign-out deletes the rows with the rest of the local copy, and the next sign-in downloads them again. Older clients ignore the entity (Versioning); the local schema version went to 8.

**Export.** The rows are not in the workspace export: like the notification switches they are personal to each person ([workspace export](../guides/workspace-export.md)).

**Open points.** A list that was visited in this session and toggled keeps that snapshot of all six groups even if another device changes the setting meanwhile, until the next load. The board is not included.

**No Activity entry.** ADR 0002 records an Activity entry for every change to issue data. A view preference is not issue data.

## Tests

- One person never receives another person's preferences: the leak suite (`pull-paths.spec.ts`, the web `leak.test.tsx`) and the vector `24-group-collapse.json`.
- A queued change survives a reload and syncs once: the queue and the vector runner, as for every offline mutation.
- Changes from two devices to different groups are both kept: the vector.

Collapsed sections of the filters panel stay per browser for now. If they should follow the account too, use the same pattern.
