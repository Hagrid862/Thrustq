# Triage and SLA

> Issue: [#708](https://github.com/Hagrid862/Thrustq/issues/708), Linear parity. Tables: [data model](../architecture/data-model.md#issue). Mutations: [sync protocol](../architecture/sync-protocol.md#mutations). Statuses: [statuses per team](statuses.md).

A team's **triage queue** holds incoming issues until somebody in the team decides about them. **SLA rules** give an issue a deadline by its priority.

The queue is not the team's **Triage project** (the default project every team starts with). An issue in the queue has the status Triage and can be in any project of the team.

## The queue

Each team has a Triage status and a Duplicate status, always: they can be renamed and colored, not deleted or added to. The queue is **off** until an owner, or an admin who sees the team, turns it on in team settings.

With the queue on, a new issue that names **no status** goes to Triage when:

- its creator is not a member of the team (a workspace owner, an admin, or anyone in a public team need not be one, also over the API or MCP), or
- an integration makes it (a Sentry alert).

Otherwise it goes to Backlog, as before:

- a member of the team creates it;
- a recurring issue is made by the job;
- a status is named: the person picked one, a board column's "+" set one, or an import or API call passed one.

The same rule holds for sub-issues. A queued change from a client that was offline is decided by the server when it arrives.

Turning the queue off moves nothing: issues already in Triage stay, and the sidebar keeps the queue while it holds any. Moving an issue to another team keeps its status category.

## Actions

| Action | What it does | Key on the queue page |
| --- | --- | --- |
| **Accept** | Status Backlog (`issue.set_status`). To accept into another status, pick it with the status picker | `1` |
| **Duplicate** | Status Duplicate and a `duplicate of` relation (`issue.mark_duplicate`) | `2` |
| **Decline** | Status Canceled, with an optional reason posted as a comment | `3` |
| **Snooze** | Hidden from the queue and its count until a time (`issue.snooze`). A new comment brings it back, and so does leaving Triage | `H` |

`J` / `K` or the arrows move along the rows. All actions work offline, for anyone who can see the issue, a guest of the team too; outside their teams a guest sees no queue ([permissions](../architecture/permissions.md)). They are also on the issue page of an issue in Triage.

The queue page is at `/{workspace}/team/{team}/triage`, with its link and count in the sidebar. It lists the nearest SLA deadline first, then the longest waiting. Snoozed issues are hidden unless "Show snoozed" is on. Team, project and cycle lists and boards leave Triage issues out, and progress does not count them. My issues keeps them.

GitHub automation may move a Triage issue (a pull request opened for it accepts it). Auto-close leaves Triage alone.

No picker, board drop or group "+" puts an issue in Triage or Duplicate: they have their own actions.

## Duplicate

Duplicate is a closed status beside Canceled: a duplicate blocks nothing, is left out of progress and cycle rollover, and is archived by auto-archive. An empty Triage or Duplicate group or column is not drawn. Marking a duplicate works on any issue, in triage or not (`⌘K` → "Mark as duplicate of…").

## SLA rules

An owner or admin sets, per team and per priority (Urgent, High, Medium, Low), how many hours an issue has: 1 to 8,760, or none. An issue with no priority has no SLA. Hours are clock hours: weekends count.

| When | The SLA |
| --- | --- |
| An issue is created with a priority that has a rule | starts then; the deadline is the start plus the rule's hours |
| Its priority or team changes | keeps its start and takes the new rule's deadline; goes away where there is no rule |
| It is marked Done | keeps the deadline and records when, so it is **met** or **missed** |
| It is reopened | runs again from the old start, with the rule of now |
| It is marked Canceled or Duplicate | goes away; reopening it starts a new one |

**Changing a team's rules does not rewrite issues that exist.** They apply to issues created or changed afterwards. An import of open prioritized issues into a team with rules starts their clocks: set the rules after importing.

A running SLA is **on track**, **at risk** (no more than a quarter of the time left, and no more than a day) or **breached**. Rows, cards, the queue and the issue's properties show it.

The clock of a change made offline is the time it was made, not the time it reached the server, so the client and the server show the same deadline. The database writes the times (the `issue_triage_sla` trigger) for every writer; the offline client works out the same with `slaAfter` of `@thrustq/shared`.

## Notifications

| When | Who is told | In the Inbox |
| --- | --- | --- |
| A snooze ends while the issue is still in triage | whoever snoozed it | "Back in triage", a `reminder` |
| A running SLA becomes at risk | the issue's subscribers | "SLA at risk", a `due_soon` |
| It is breached | the issue's subscribers | "SLA breached", a `due_soon` |

Only a person who can see the issue at that moment is told. The switches of Reminders and Due dates apply to them, in the app and by email. Each is sent once, by a job that runs every minute; a priority change that moves the deadline may tell again. A comment or a decision ends a snooze early and sends no "Back in triage".

Lists and boards can be **ordered by SLA** (display options): the nearest running deadline first, issues without one last.

They can also be **filtered by SLA** ([#810](https://github.com/Hagrid862/Thrustq/issues/810)): On track, At risk, Breached, Met, Missed or No SLA. A saved view keeps the filter, and a list that shows a running state is worked out again every minute. In the [issue API](../guides/api.md#filters-v2-the-filter-parameter) it is the `sla` field of `filter`, and `sort=sla` orders by the deadline; an issue there carries `sla_started_at`, `sla_breaches_at` and `sla_completed_at`. The MCP server reads the same, and a [CSV export](../guides/csv.md) has an "SLA due" column.

## Not done

- Business hours or business days in SLA rules.
- A triage responsibility (who is on duty) and automatic routing rules.
