# Issue lifecycle: trash, archive, duplicate

> [#697](https://github.com/Hagrid862/Thrustq/issues/697). The MVP never deleted an issue: [Canceled](glossary.md) stood in for it. This is what replaced that rule.

Four things can end an issue's life in the lists, and they are not the same:

| | What it means | Where the issue is | Undo |
| --- | --- | --- | --- |
| **Done**, **Canceled** | A status: the work is finished, or will not be done | In lists and boards, in its status group | Change the status |
| **Archived** | Put away: still part of the record | In no list or board. In the Archive, in search, at its own address | Unarchive |
| **In the trash** | Deleted | Nowhere but the trash | Restore, within 30 days |
| **Purged** | Removed for good: 30 days after it was deleted, or earlier by an owner | Gone | None |

## Who

Anyone who can see an issue may delete, restore, archive, unarchive and duplicate it (D14: no roles below owner for issues). As for every change of an issue, nothing of it can be done in an archived project. The per-team automations are set by owners.

## Delete and the trash

- **Delete** (`issue.delete`, offline) asks first, then moves the issue to the trash. It leaves every list, board, search result, saved view, Inbox, local copy, API answer and webhook. Its address answers "not found". Comments, labels, relations and Activity are kept with it.
- **Sub-issues stay.** They become issues of their own. Restoring the parent links them again, unless they were given another parent or moved in the meantime.
- **The trash** lists the deleted issues of the projects a person can see, the last deleted first, with who deleted each and how long it has. It is not in the local copy: it is read from the server (`GET /api/workspaces/{workspaceId}/trash`), so it needs a connection. The route takes the session only, not an API token.
- **Restore** (`issue.restore`, online) puts the issue back with everything under it, and under its parent when the parent can still have it.
- **Several at once.** Marked issues of the trash are restored together (**Restore selected**, one `issue.restore` each).
- **Emptying it early.** An owner can remove marked issues for good (**Delete for good**) or everything (**Empty trash**), after a question: `POST /api/workspaces/{workspaceId}/trash/purge`, owners and the session only, at most 200 issues a request (the web app asks again until nothing is left). It does what the purge does, so it can't be undone. Only the projects the owner sees, the same the trash lists, and none that is archived.
- **Purge.** An issue that has been in the trash for 30 days (`ISSUE_TRASH_DAYS`) is removed for good by the [hourly job](../guides/setup.md#the-lifecycle-job), with its comments, attached files, Activity, relations, notifications and favorites. Its ID is never given to another issue. An issue of an archived project is not purged, because it can't be restored there either; once the project is unarchived, an issue whose 30 days are over goes with the next run. An issue the job can't remove is logged and holds back no other.

## Archive

- **Archive** (`issue.archive`, offline) takes the issue out of lists, boards, My issues, team and cycle views and saved views. Archive says so with an Undo; the issue's own page shows a banner with **Unarchive**.
- It is still synced, so it can be found offline: in the **Archive** page, in search and at its address.
- It **still counts** in a project's and a cycle's progress: the work was done, or not, wherever the issue is shown.
- **Setting an open status unarchives it**: an issue somebody works on again is not put away.
- The API's issue list leaves archived issues out unless `include_archived=true` is given.

## Auto-close and auto-archive

Both are off until an owner turns them on per team, under **Old issues** in team settings (`team.set_lifecycle_settings`, online). Each takes 1, 3, 6, 9 or 12 months.

- **Auto-close** sets an open issue that nobody has touched for that long to **Canceled**. An issue with an open sub-issue or a linked pull request that is not merged or closed stays.
- **Auto-archive** archives a Done or Canceled issue that nobody has touched for that long. An issue with an open sub-issue stays.

"Touched" means a change of the issue, any entry in its Activity, or a linked commit or pull request that is new or changed. Moving an issue to the next cycle writes an entry, so an issue carried from cycle to cycle is not closed. The job runs hourly. Its Activity entries name the owner who last changed the settings (an entry always has a person) and read "canceled automatically" and "archived automatically". It sends no notifications.

## Duplicate

**Duplicate** creates a new issue with the same title, description, status, priority, assignee, labels, due date, parent, cycle, milestone and estimate (only one the team's scale still has). **Duplicate with sub-issues** copies the sub-issues that are not archived too. Comments, relations and history are not copied. The copy gets files of its own for the ones the description links to (up to 50), so it keeps them when the original goes. The server makes them from the original's bytes when the creation reaches it, so this works offline too; a file the person can't see stays a link to the original's. It is made of ordinary `issue.create`s (and `issue.set_milestone`), so it works offline; there is no mutation for it.

"Mark as duplicate of" is something else: a relation between two issues that exist, which gives one the status Duplicate ([triage](triage.md#duplicate)).

## Several at once

Marked issues can be archived or deleted together from the bar at the bottom (**Archive**, **Delete**) or `⌘K`: one mutation per issue, written as one group, and one question for all of a deletion.

## In the API and webhooks

- A deleted issue is `404` on every route and in no list or search.
- Tokens cannot delete, restore or archive an issue: there is no REST route for it yet.
- Webhooks: archiving and unarchiving send `issue.updated` with `{ "field": "archived", "from", "to" }`; a restore sends `issue.updated` with `{ "field": "deleted", "from": true, "to": false }`; a deletion sends nothing. An event that was still waiting when its issue was deleted is not sent.

## Left out

- REST routes for delete, restore and archive with a token, and the same in MCP.
- Unarchiving or deleting projects (a separate [open point](../needs-nikodem.md)).
