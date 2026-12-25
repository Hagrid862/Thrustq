# Workflow statuses per team

> Issue: [#714](https://github.com/Hagrid862/Thrustq/issues/714), Linear parity. Tables: [data model](../architecture/data-model.md#team_status). Mutations: [sync protocol](../architecture/sync-protocol.md#mutations).

Each team has its own statuses. Each status belongs to one of eight **categories**: Triage, Backlog, Todo, In Progress, In Review, Done, Canceled and Duplicate. Six of them are the steps of the work; Triage and Duplicate have their own actions ([triage](triage.md)).

## Rules

- A new team starts with one status per category, named after it. Teams that existed before got the same, and their issues the one of their category.
- A team has exactly one Triage and one Duplicate status. They can be renamed and colored, and no pickers offer them: an issue gets there through triage or by being marked a duplicate.
- A status has a name (1 to 40 characters, unique in the team ignoring case), a color (red, blue, purple, orange, green, or the category's own) and a place in its category. The category never changes.
- A team has at most 30 statuses (not counting Triage and Duplicate) and **at least one in each category**, so anything that names a category always has somewhere to go.
- The first status of a category is its default: what an issue gets when only the category is named.
- A board or list keeps what it remembers of a category (a hidden column, a closed group) with the category's oldest status, so a reorder does not move it to another.
- Only workspace owners add, rename, color, reorder and delete statuses, online. Any member who can see an issue sets its status, offline too.
- Deleting a status moves its issues to another status of the same category (the first one, or the one named). Their category does not change, so this writes no Activity and does not touch `updated_at`.
- Moving an issue to another team gives it that team's status of the same name in the category, else the default. The old team's status names leave the issue's Activity and notifications, which keep the categories: the people of the new team need not see the old one.

## What reads the category

Categories are what everything outside a team's own pages works with, so these behave as before:

- filters, saved views, "open" and "closed", the lists and boards that mix teams;
- cycles (auto-add, rollover), auto-close and auto-archive, project and milestone progress;
- GitHub automation (a rule moves an issue to a category; an issue already in it keeps its status);
- issue templates and recurring issues (they preset a category);
- API tokens, the MCP server, the importers, webhooks, clients and queued changes from before statuses.

## In the web app

- **Team settings → Statuses** (owners): the statuses by category, with add, rename and color, move up and down, and delete, which asks where the issues go. Online only.
- Rows, cards, the issue page, peek, search, activity, notifications and copied prompts call a status by the team's name and show its color. The icon's shape stays that of the category.
- The status picker, the command menu and the create issue form offer the statuses of the issue's team. A bulk change offers them when every selected issue is in one team, else the six categories of the work.
- A list or board of one team (a team, a project or a cycle) has one group per status. My issues and other pages that can mix teams group by category.
- The first status of a category keeps the category's group key, so hidden columns stay hidden. The account remembers closed groups by category, and another status of the category follows it until the list is touched.

## In the API

`issue.status` stays the category. `issue.status_id` names the team's status inside it. The issue endpoints answer `status`, `status_id` and `status_name`, and take `status_id` in place of `status` when an issue is created or changed. `GET /api/workspaces/{id}/statuses` answers the categories (`statuses`) and the statuses of each team the caller can see (`team_statuses`).

## Filters, templates and imports

- A filter can name a team's status (the `team_status` field), beside or in place of the category.
- As with [a deleted label](labels.md), a saved view or a link that filters by a deleted status is not rewritten: the status reads "Unknown" and matches nothing until the filter is changed.
- An issue template, and a recurring one, can preset a team's status.
- The importers match a source's status names with the team's statuses and, run by an owner or admin, make the missing ones (#776; [Linear](../guides/import-linear.md), [Jira](../guides/import-jira.md)).
