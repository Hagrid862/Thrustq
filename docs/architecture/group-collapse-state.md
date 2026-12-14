# Saved collapse state of issue list groups

> Issue: [#41](https://github.com/Hagrid862/Thrustq/issues/41) · Post-MVP · Builds on: [ADR 0002](decisions/0002-offline-and-sync-model.md), [ADR 0003](decisions/0003-backend-and-database.md)
>
> **Status:** designed. The shared rules and the mutation arguments are coded ([#45](https://github.com/Hagrid862/Thrustq/pull/45), `packages/shared/src/group-collapse.ts`). Storing it waits for accounts, sync and the issue list.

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

## To build

**Table** (Drizzle, in the first migration that has `user`):

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | `uuid` | References `user`, deleted with it |
| `status` | `text` | A value of `issueStatusSchema` |
| `collapsed` | `boolean` | |

The primary key is `(user_id, status)`.

**Write.** The mutation `preference.set_group_collapsed` with `{ status, collapsed }` (`setGroupCollapsedSchema`). The user ID comes from the session, never from the arguments: the schema rejects extra keys. The handler upserts one row and writes a change.

**Read.** Preferences belong to a person, not a project. The change log of ADR 0002 scopes a change to a project, team or workspace, so it needs a **user** scope: a pull returns such a change only to that user. A first sync includes the person's rows.

**Client.** Keep the state in the local copy as a `GroupCollapse` object. Read a group with `isGroupCollapsed`, change it with `setGroupCollapsed`, and queue the mutation. Sign-out deletes it with the rest of the local copy, and the next sign-in downloads it again.

**No Activity entry.** ADR 0002 records an Activity entry for every change to issue data. A view preference is not issue data.

## Tests to add with it

- One person never receives another person's preferences.
- A queued change survives a reload and syncs once.
- Changes from two devices to different groups are both kept.

Collapsed sections of the filters panel stay per browser for now. If they should follow the account too, use the same pattern.
