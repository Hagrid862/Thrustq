# Issue API for tokens and agents

> Issue: [#405](https://github.com/Hagrid862/Thrustq/issues/405), part of the epic [#403](https://github.com/Hagrid862/Thrustq/issues/403) (plan Thrustq in Thrustq). It builds on [API tokens](api-tokens.md) (#404). The contract is `apps/api/openapi.json`; the code is `apps/api/src/issue-api/`.

Plain request-and-response endpoints to read and write issues, for a script, an AI agent or the MCP server. The web app does not use them: it keeps its local copy through [sync pull and push](../architecture/sync-protocol.md). Both go through the **same** rules. Every write here is one mutation of the [mutation registry](../architecture/sync-protocol.md#arguments-and-results) run by the push service, so the shared validation, the permission rule, the change log, the Activity entry and the "new" assignment marker are the web app's, not a copy of them. Every read goes through the sync pull's own visibility filter (`projectVisibleTo`).

Projects, teams, labels and the rest of the workspace are [below](#everything-around-issues). Not here, on purpose: invitations and workspace roles, bulk endpoints, GraphQL. Webhooks are managed in the web app by owners, [below](#webhooks); no token reaches them.

## Call it

`apps/api/openapi.json` names both ways to sign in (`apiToken`, `session`), the `Retry-After` and `Idempotent-Replayed` headers and the error statuses of each route.

Make a token ([API tokens](api-tokens.md#make-a-token)) with **Read only** for the read routes, or **Read and write** for the writes, and put it in the `Authorization` header. A signed-in browser session works on the same routes. The examples use `$TQ` for the address and `$TOKEN` for the token:

```bash
export TQ=https://thrustq.example.com
export TOKEN=tq_pat_…        # never in a repository, a chat or a log
curl -s "$TQ/api/auth/me" -H "Authorization: Bearer $TOKEN"     # who you are and your workspace id
```

`GET /api/auth/me` gives the workspace id (`$WS` below). A token reaches one workspace, the one it was made in (#716), so that is the one the answer lists.

### The shape of things

- Names are `snake_case`, as in the mutations' arguments. Ids are UUIDs, dates are `2026-12-14T09:00:00.000Z` (timestamps) and `2026-12-14` (due dates).
- An **issue key** is `WEB-42`: the project's prefix and the issue's number. Everywhere a route takes `{idOrKey}` it takes the id, the current key or an **old key** of an issue that moved to another project (as the web app's links do). A key is looked up case-insensitively. When two of your workspaces have a project with the same prefix, a key can name two issues: the answer is `400` and `?workspace_id=…` says which.
- A person in an answer is `{ "id", "name" }`: never an e-mail address, and `name` is `null` for someone who has left the workspace. Only `GET …/members` lists addresses, and only of current members.
- A list answers `{ "items": […], "next_cursor": "…" | null }`. Send `next_cursor` back as `cursor` for the next page. A page has at most **100** items (`limit`, default 50). A cursor is opaque, belongs to one sort and order, and is checked against what you may see on each use, so it can never reach more than your access.
- Query lists are comma-separated: `status=todo,in_progress`.
- Every answer is `Cache-Control: no-store`.

### Errors

Every error has the same body, `{ "code", "message", "requestId" }`, and `validation_failed` also `issues` (`path` and `message` for each problem). A `PATCH` of several fields that is refused or fails part way also has `applied_fields` and `failed_field` ([below](#write)). Quote the `requestId` when you ask about one.

| Status | `code` | When |
| --- | --- | --- |
| `400` | `validation_failed`, `bad_request` | A body, query or `Idempotency-Key` that is not valid (U+0000 in a text, a date before year 1); a cursor that is not ours; a key that two of your workspaces have; a body over the limit |
| `401` | `unauthorized` | No token, or a malformed, unknown, revoked or expired one: one answer for all |
| `403` | `forbidden` | The token is `read` and the route writes ("This API token can only read") |
| `404` | `not_found` | It does not exist, **or you may not see it**: the same body, so an answer never confirms a private project, issue or person |
| `409` | `conflict` | The data says no: the description changed since the version you wrote against (the body has `current_version`), an assignee who can't see the project, a parent that is not valid, a cycle that is not one of the issue's team (`invalid_cycle`), an archived project (also for a relation, on either issue) |
| `422` | `idempotency_key_reused` | The [`Idempotency-Key`](#retrying-safely-idempotency-key) was used for another target or body. Nothing was changed |
| `429` | `rate_limited` | More than 600 requests in a minute from one person ([Limits](#limits)), more than 60 writes in a minute with one token, more than 3 searches (or lists with `q`) from one person in flight, more than 50 searches waiting for their turn, or a search that waited more than 10 s. `Retry-After` says when |
| `503` | `service_unavailable` | A search or a text filter took over 5 s and was cancelled: the text is too much to search in that time |

## Read

All need a token of either scope.

| Route | Answers |
| --- | --- |
| `GET /api/workspaces/{workspaceId}/issues` | A page of issues you may see. Filters below |
| `GET /api/issues/{idOrKey}` | One issue with its description, sub-issues, [relations](#relations), and the first page of its comments and Activity |
| `GET /api/issues/{idOrKey}/comments` | The comments, oldest first, paged, with their [threads and reactions](#threads-and-reactions) |
| `GET /api/issues/{idOrKey}/activity` | The Activity, oldest first, paged. A `moved` entry has `moved: { from, to }`: the keys, and `null` for a project you may not see. A `cycle_rollover` entry has `rollover: { from, to, text }` ([cycles](#cycles)) |
| `GET /api/workspaces/{workspaceId}/teams` | The teams you may see (an owner sees all, a guest their own, everyone else their own and the public ones: [permissions](../architecture/permissions.md)), each with `access`, `parent_id` and its `estimate_scale` ([estimates](../product/estimates.md): `none`, `exponential`, `fibonacci`, `linear` or `tshirt`). Every issue has `estimate`, a number or `null` |
| `GET /api/workspaces/{workspaceId}/projects` | The projects you may see, archived ones too. `?team_id=` narrows it |
| `GET /api/workspaces/{workspaceId}/cycles` | The [cycles](#cycles) of the teams you may see, newest first within a team. `?team_id=` (one or more ids), `?current=true\|false` and `?state=past\|current\|upcoming` narrow it |
| `GET /api/workspaces/{workspaceId}/members` | The current members, with `user_id`, name, address and role |
| `GET /api/workspaces/{workspaceId}/labels` | The workspace's labels and [label groups](../product/labels.md): `id`, `name`, `color`, `description`, `parent_id` (its group, or `null`) and `is_group` |
| `GET /api/workspaces/{workspaceId}/statuses` | The six status categories in workflow order, the five priorities, highest first, and `team_statuses`: the [statuses of each team](../product/statuses.md) the caller can see. An issue answers `status` (the category), `status_id` and `status_name`; `POST` and `PATCH` take `status_id` in place of `status` |
| `GET /api/workspaces/{workspaceId}/search?q=` | The command menu's search (below) |
| `GET /api/workspaces/{workspaceId}/notifications` | Your [Inbox](#notifications-the-inbox): unread first, paged |

A workspace you are not a current member of is `404`, the same as one that does not exist.

**Deleted and archived issues** ([issue lifecycle](../product/issue-lifecycle.md)). A deleted issue is in no answer and is `404` by its key or id. An archived issue has `archived_at` set: the list leaves it out unless you ask with `include_archived=true`; reading it and searching find it. The routes to delete, restore, archive and move are [below](#everything-around-issues).

```bash
# What do I have to do? My open issues in a team, newest changes first.
curl -s "$TQ/api/workspaces/$WS/issues?assignee_id=me&status=todo,in_progress&team_id=$TEAM&limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

```json
{
  "items": [
    {
      "id": "019b…", "key": "WEB-42", "number": 42, "workspace_id": "019a…",
      "title": "Fix the login redirect", "status": "in_progress", "priority": "high",
      "assignee": { "id": "019a…", "name": "Ada Lovelace" },
      "labels": [{ "id": "019c…", "name": "Bug", "color": "red" }],
      "project": { "id": "019b…", "name": "Web", "prefix": "WEB", "team_id": "019a…", "archived": false },
      "parent": null,
      "cycle": { "id": "019e…", "number": 5, "name": null, "starts_on": "2026-12-14", "ends_on": "2026-12-27", "current": true },
      "due_date": null,
      "estimate": 3,
      "created_at": "2026-12-01T09:00:00.000Z", "updated_at": "2026-12-14T08:30:00.000Z"
    }
  ],
  "next_cursor": "eyJzb3J0Ijoi…"
}
```

### Filters, sort and pages of the list

| Query | Meaning |
| --- | --- |
| `team_id`, `project_id` | One or more ids (comma-separated). An id you may not see matches nothing, exactly like an id that does not exist |
| `status`, `priority` | One or more values |
| `assignee_id` | Ids, `me`, or `none` for unassigned |
| `label_id` | Issues with any of these labels |
| `parent_id` | The sub-issues of one issue, or `none` for issues that are not sub-issues |
| `include_archived` | `true` to list archived issues too; `false`, the default, leaves them out |
| `cycle` | The issues in a [cycle](#cycles): `current` (the cycle that is running today, of every team you see), a cycle id, or `none` for issues in no cycle. A cycle of a team you may not see matches nothing, exactly like an id that does not exist |
| `filter` | The [filter model](#filters-v2-the-filter-parameter) as JSON: all or any of up to 20 conditions, each "is any of", "is none of", "is empty" or "is not empty", on the status, priority, label, assignee, creator, project, cycle, due date, created, updated, team, milestone, parent, relations, team status, estimate, subscription, text, completion or SLA of an issue, with [groups](#filter-version-3-groups-ranges-and-more-fields) |
| `time_zone` | The IANA time zone name (`Europe/Warsaw`; a UTC offset such as `+02:00` also works) whose calendar the `filter` reads "overdue", "due this week" and the custom ranges of created and updated in; `UTC` when left out. `400` for a name that is not a time zone |
| `q` | Up to 8 words that must all be in the title or the first 50,000 characters of the description (case and accents don't count) |
| `sort`, `order` | `updated_at` (default, newest first), `created_at`, `priority` (urgent first), `due_date` (earliest first; `desc` is latest first; no date last in both), `sla` (the nearest deadline of a running [SLA](../product/triage.md#sla-rules) first; issues with no running SLA last in both); `order=asc\|desc` |
| `limit`, `cursor` | Page size (1 to 100) and the cursor of the last answer |

All the filters of the table are joined with AND, `filter` included: `assignee_id=me` with a `filter` is "mine, and also what the filter says".

### Filters v2: the `filter` parameter

`filter` is the same model as the web app's filter panel and saved views ([#420](https://github.com/Hagrid862/Thrustq/issues/420), roadmap rule P4), as JSON text in the query. The schema is `issueFilterSchema` in `packages/shared/src/issue-filter.ts`, and the API reads it with that schema, so what the web app can build is what the API accepts.

```json
{ "version": 2, "match": "all", "conditions": [ { "field": "status", "op": "is_none_of", "values": ["done"] } ] }
```

- `match` is `all` (every condition holds) or `any` (at least one does). No condition at all keeps every issue. Groups need [`version` 3](#filter-version-3-groups-ranges-and-more-fields).
- `field` is `status`, `priority`, `label`, `assignee`, `creator`, `project`, `cycle`, `due_date`, `created` or `updated`. `values` are statuses, priorities, label ids, user ids (`null` is "Unassigned" for the assignee; the creator is always a person), project ids, and for the fields of [#433](https://github.com/Hagrid862/Thrustq/issues/433) the words below. `"me"` is **not** a value here (it is a shortcut of `assignee_id`): use `assignee_id=me` next to the filter, or the user's id from `GET …/members`.
- `op` is `is_any_of`, `is_none_of` (both need at least one value, no repeats), `is_empty` or `is_not_empty` (no `values` key). `label` is empty when the issue has none. Status, priority, project, creator, created and updated are always set, so `is_empty` on them matches nothing and `is_not_empty` everything. "Is none of" keeps the issues that have no value at all (no label, no cycle, no due date).
- `due_date` values are `overdue` (a due date before today) and `due_this_week` (a due date from the Monday to the Sunday of the week today is in); `is_empty` is "no due date". "Today" is the date on the calendar of the `time_zone` parameter, UTC without it; a due date is a plain date with no zone, so the same issue is overdue from midnight in Warsaw and later in Los Angeles. Past days of this week count as this week, so an overdue issue due on Monday is also "due this week" on Wednesday.
- `created` and `updated` values are `last_24h`, `last_7d` and `last_30d`, counted back from the moment of the request (rolling windows, not calendar days), so the time zone does not move them. Several values are the widest of them; "is none of" is "older than". They are the issue's `created_at` and `updated_at`.
- `cycle` values are `current` (a cycle that today, in UTC, is in), `upcoming` (a cycle that has not started) or a cycle id from `GET …/cycles`; `is_empty` is "no cycle". Cycles are whole days in UTC, as in [cycles](#cycles), so `time_zone` does not move them. The cycle of a team you may not see matches nothing, like the `cycle` parameter.
- `creator` values are user ids (`GET …/members`).
- A project you may not see and an id that does not exist are alike: "is any of" matches nothing and "is none of" excludes nothing. Visibility is applied first, as for every list.
- A filter that is not JSON, not this shape, has more than 20 conditions or is longer than 8,000 characters is `400` with what is wrong in `issues` (a URL past Node's 16 KB header limit never reaches the API: `431`). The old parameters keep working as they did.

#### Filter version 3: groups, ranges and more fields

`{"version": 3, …}` ([#706](https://github.com/Hagrid862/Thrustq/issues/706)) is everything version 2 is, and:

- `groups`: parts in brackets, each with its own `match`, `conditions` and, one level down, `groups`. A group counts as one condition of the level it is in. An empty group is left out. At most 10 groups, and the 20 conditions are counted over all levels.
- Custom ranges for `due_date`, `created` and `updated`: `"2026-01-01..2026-01-31"`, both days included, either side may be left out (`"2026-01-01.."`, `"..2026-01-31"`). A due date is compared as a date; `created` and `updated` are the days of the `time_zone` calendar.
- `team` (team ids), `milestone` (milestone ids, `is_empty` is "no milestone"), `parent` (the ids of parent issues, `is_empty` is "not a sub-issue").
- `relation`, with the values `blocked` (an open issue blocks it), `blocking` (it is open and blocks an open issue), `related`, `duplicate` (it is a duplicate of another issue) and `has_sub_issues`. `is_empty` is none of these. Only issues you may see count at the other end.
- `team_status` (team status ids, `GET …/statuses`), `estimate` (the numbers as text, `is_empty` is "no estimate"), `subscriber` (only `"me"`, the token's person), `content` (texts to look for in the title and the description, `is_empty` is "no description") and `completed` (the words and ranges of `created`, `is_empty` is "not completed").
- `sla` ([#810](https://github.com/Hagrid862/Thrustq/issues/810)), with the values `on_track`, `at_risk` and `breached` for a running [SLA](../product/triage.md#sla-rules), and `met` and `missed` for a finished one. `is_empty` is "no SLA". "At risk" and "breached" are read at the moment of the request.

```json
{ "version": 3, "match": "all", "conditions": [ { "field": "priority", "op": "is_any_of", "values": ["urgent"] } ],
  "groups": [ { "match": "any", "conditions": [ { "field": "relation", "op": "is_any_of", "values": ["blocked"] }, { "field": "due_date", "op": "is_any_of", "values": ["overdue"] } ] } ] }
```

A `version` 2 filter with a field, value or key of version 3 is `400`.

```bash
# My issues that are not Done (nor Canceled), a filter next to assignee_id=me
FILTER='{"version":2,"match":"all","conditions":[{"field":"status","op":"is_none_of","values":["done","canceled"]}]}'
curl -s -G "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" \
  --data-urlencode "assignee_id=me" --data-urlencode "filter=$FILTER"

# No label, or the label Bug
FILTER='{"version":2,"match":"any","conditions":[{"field":"label","op":"is_empty"},{"field":"label","op":"is_any_of","values":["'$BUG_LABEL_ID'"]}]}'
curl -s -G "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" --data-urlencode "filter=$FILTER"

# Overdue and not Done, read on Warsaw's calendar
FILTER='{"version":2,"match":"all","conditions":[{"field":"due_date","op":"is_any_of","values":["overdue"]},{"field":"status","op":"is_none_of","values":["done","canceled"]}]}'
curl -s -G "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" \
  --data-urlencode "filter=$FILTER" --data-urlencode "time_zone=Europe/Warsaw"

# Created in the last 7 days by Ada, in the running cycle
FILTER='{"version":2,"match":"all","conditions":[{"field":"created","op":"is_any_of","values":["last_7d"]},{"field":"creator","op":"is_any_of","values":["'$ADA'"]},{"field":"cycle","op":"is_any_of","values":["current"]}]}'
curl -s -G "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" --data-urlencode "filter=$FILTER"

# Unassigned or assigned to Ada, urgent or high, newest first
FILTER='{"version":2,"match":"all","conditions":[{"field":"assignee","op":"is_any_of","values":[null,"'$ADA'"]},{"field":"priority","op":"is_any_of","values":["urgent","high"]}]}'
curl -s -G "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" --data-urlencode "filter=$FILTER"
```

The cursor of a page works under a filter as it does without one; send the same `filter` with the cursor.

```bash
# Next page
curl -s "$TQ/api/workspaces/$WS/issues?limit=50&cursor=$NEXT_CURSOR" -H "Authorization: Bearer $TOKEN"

# One issue by key, with comments and Activity
curl -s "$TQ/api/issues/WEB-42" -H "Authorization: Bearer $TOKEN"

# Only the second page of its comments, 20 at a time
curl -s "$TQ/api/issues/WEB-42/comments?limit=20&cursor=$COMMENTS_CURSOR" -H "Authorization: Bearer $TOKEN"
```

### Search

`GET /api/workspaces/{workspaceId}/search?q=…&limit=…` ranks exactly as the web app's command menu does, because both run the same code (`packages/shared/src/issue-search.ts`): a key (`web-42`, `web-4`, `42`, and an old key such as `web-9` for an issue that moved, which also says `moved_from`), then the words of the title, then of the description, then of a comment. Case and accents don't count. A hit from a text has a `match` with the snippet around the words. `match` also has `ranges`, the places of the words in `snippet` as `{ start, end }` (UTF-16 offsets, `end` not included, in order), for a client that marks them; it is absent for answers from older servers and the MCP tool leaves it out. `title_ranges` are the same places in `issue.title`.

**Filters** can be typed with the words or alone: `status:todo`, `assignee:me` (or `none`, or the start of a name or an e-mail), `label:bug`, `project:WEB` (a prefix or a name). Several values of one filter are alternatives (`status:todo,done`), different filters all have to hold, and a value with spaces is quoted (`label:"needs design"`). `status` also takes the name of a team's status. Names are read against what the caller can see, so a name of something hidden finds the same as a name nobody has: nothing. Filters alone list the last updated first. The web app reads them the same way (`search-query.ts`).

**Typos.** When fewer than 10 issues have the words as typed, the ones that have them with one typo per word (a wrong, missing or extra letter, or two neighbours swapped) follow, below every other hit: in a title for words of 4 letters or more (an extra letter from 5), in a description or a comment from 6. The first letter after the start of a word counts like any other; numbers and keys are never guessed. This look has its own limit of 2 s; past it the search answers without it.

A search has at most 8 words, filters not counted (each word is another condition on the visible texts, `400` over that), looks in the first 50,000 characters of a description, and is cancelled after 5 s (`503`). At most 3 searches (or lists with `q`) run at once per API process, and one person holds at most 3 places in that line; the others wait without holding a database connection, for at most 10 s, and more than 50 waiting is `429`. A search for a whole key (`web-42`) reads no description or comment and is not slowed by the amount of them; the price is that it finds the issue by key or by the same letters in a title, and does not find issues whose description or comment only mentions the key (search `blocked by` words instead, or read the issue). The database first narrows the issues to the ones that could match, newest-updated first, and the shared ranking orders at most the 500 it hands over; a word in nearly every issue is therefore ranked over the 500 changed last.

```bash
curl -s "$TQ/api/workspaces/$WS/search?q=login%20redirect&limit=10" -H "Authorization: Bearer $TOKEN"
```

## Write

All need a token made with **Read and write**; a `read` token is `403` before anything is looked at. Each answers the issue as it is after the write.

| Route | Mutation | Notes |
| --- | --- | --- |
| `POST /api/workspaces/{workspaceId}/issues` | `issue.create` | `201`. Name `project_id`, or `team_id` for the team's Triage project; a sub-issue (`parent_id`) may name neither and goes to its parent's project. `cycle_id` puts the issue in a [cycle](#cycles) of the project's team, `estimate` sizes it on the team's scale |
| `PATCH /api/issues/{idOrKey}` | `issue.set_title`, `…_description`, `…_status`, `…_priority`, `…_assignee`, `…_due_date`, `…_estimate`, `…_parent`, `…_cycle` | The fields of the body, in that order. `assignee_id: null` unassigns, `due_date: null`, `estimate: null`, `parent_id: null` and `cycle_id: null` clear |
| `POST /api/issues/{idOrKey}/labels` | `issue.add_label` | `{ "label_id" }`. Adding one the issue has is fine. A second label of a [group](../product/labels.md) replaces the first; a group itself is `409` |
| `DELETE /api/issues/{idOrKey}/labels/{labelId}` | `issue.remove_label` | Removing one it doesn't have is fine |
| `POST /api/issues/{idOrKey}/relations` | `issue_relation.add` | `{ "type", "related_issue" }`, answers the issue with its [relations](#relations). Adding one that exists is fine |
| `DELETE /api/issues/{idOrKey}/relations/{relationId}` | `issue_relation.remove` | The `id` the issue lists the relation with. Answers the issue. A relation that is not on this issue is `404` |
| `POST /api/issues/{idOrKey}/comments` | `comment.create` | `201`, answers the comment. The author is the person the token acts as. A [mention](#mentions) in the body tells the person. `parent_id` makes it a [reply](#threads-and-reactions) |
| `PUT /api/issues/{idOrKey}/comments/{commentId}/resolution` | `comment.set_resolved` | Resolves the thread. No body, answers the comment. Fine to repeat |
| `DELETE /api/issues/{idOrKey}/comments/{commentId}/resolution` | `comment.set_resolved` | Reopens it. Answers the comment |
| `PUT /api/issues/{idOrKey}/reactions/{emoji}` | `reaction.add` | Your [reaction](#threads-and-reactions) on the description, or on a comment with `?comment_id=`. Answers the target's reactions |
| `DELETE /api/issues/{idOrKey}/reactions/{emoji}` | `reaction.remove` | Takes it away. One that isn't there is fine |
| `POST /api/workspaces/{workspaceId}/labels` | `label.create` | `{ "name", "color" }` (`red`, `blue`, `purple`, `orange` or `green`), `201`, answers the label. A name used already, ignoring case, is `409`. Added for the [GitHub import](import-github.md) (#407); the MCP tool `create_label` uses it too; any current member may make a label, as in the app |
| `POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses` | `team_status.create` | `{ "name", "category", "color"? }`, `201`, answers the status (`id`, `team_id`, `category`, `name`, `color`). Only an **owner or admin** of the workspace, on a team they see, as in the app. `triage` and `duplicate` are not categories a status can be made in. A name the team has, ignoring case, is `409`. Added for the [importers](import-linear.md#statuses-estimates-and-threads) |

```bash
# Make an issue in a project, assigned, with a label
curl -s -X POST "$TQ/api/workspaces/$WS/issues" \
  -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: $(uuidgen)" -H "Content-Type: application/json" \
  -d '{"title":"Fix the login redirect","project_id":"'$PROJECT'","priority":"high","assignee_id":"'$ME'","label_ids":["'$BUG'"]}'

# A sub-issue of WEB-42 (no project needed), and an issue in a team's Triage project
curl -s -X POST "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Check the cookie","parent_id":"'$PARENT_ID'"}'
curl -s -X POST "$TQ/api/workspaces/$WS/issues" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"title":"Something to triage","team_id":"'$TEAM'"}'

# Change the status and unassign
curl -s -X PATCH "$TQ/api/issues/WEB-42" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"status":"in_review","assignee_id":null}'

# Write a description: against the version you read
curl -s -X PATCH "$TQ/api/issues/WEB-42" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"description":"Steps to reproduce…","description_version":3}'

# Comment, label
curl -s -X POST "$TQ/api/issues/WEB-42/comments" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"body":"Fixed in the next release."}'
curl -s -X POST "$TQ/api/issues/WEB-42/labels" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"label_id":"'$BUG'"}'
curl -s -X DELETE "$TQ/api/issues/WEB-42/labels/$BUG" -H "Authorization: Bearer $TOKEN"
```

- **The description is the one field that is not last-write-wins.** Send the `description_version` you read with the issue (`description_version` in the answer). If the issue changed since, the answer is `409` with `current_version`, and nobody's text is replaced: read the issue again and merge. The other fields are last-write-wins and each change is in the Activity with its old and new value, as in the web app.
- **A `PATCH` of several fields is several mutations**, each in its own transaction (the change log and the handlers' lock order are written for one mutation at a time). They run in the order title, description, status, priority, assignee, due date, estimate, parent, cycle, and the first one the rules refuse stops the request: the fields before it stay changed. The error says which rule, `applied_fields` names the fields that were changed (empty when none) and `failed_field` the one that was refused; the fields after it were not tried. A `500` part way has them too, `failed_field` being the one that failed (left out when every field was changed and only reading the answer failed). Send one field per request when that matters.
- An assignee must be a current member who can see the project (`409` otherwise). Assigning someone else makes the "new" marker for them, as in the app; assigning yourself does not.
- Writing to an issue or comment in a project you may not see is `404`, whatever the body.

### Threads and reactions

Threads are one level deep ([#695](https://github.com/Hagrid862/Thrustq/issues/695)). Every comment has `parent_id` (the first comment of its thread, `null` for a first comment), `resolved_at` and `resolved_by` (set on a resolved thread's first comment) and `reactions`. An issue read by id or key has `reactions` too, the ones on its description. Each reaction is `{ "emoji", "count", "users": [{ "id", "name" }] }`, one entry per emoji, in the order the emojis were first used. Comments are listed oldest first whatever their thread, so group them by `parent_id`. `external_author` is `null`, or the GitHub login that wrote a comment [issue sync](github-app.md#issue-sync) brought over from someone who is not a member: `author` is then only whom it is recorded under. A `parent_id` can name a comment that is no longer there: deleting the first comment of a thread keeps its replies.

```bash
# Reply in a thread, resolve it, react to a comment and to the description
curl -s -X POST "$TQ/api/issues/WEB-42/comments" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"body":"Confirmed.","parent_id":"'$COMMENT'"}'
curl -s -X PUT "$TQ/api/issues/WEB-42/comments/$COMMENT/resolution" -H "Authorization: Bearer $TOKEN"
curl -s -X PUT "$TQ/api/issues/WEB-42/reactions/%F0%9F%91%8D?comment_id=$COMMENT" -H "Authorization: Bearer $TOKEN"
curl -s -X PUT "$TQ/api/issues/WEB-42/reactions/%F0%9F%8E%89" -H "Authorization: Bearer $TOKEN"
```

- `{emoji}` is one emoji, percent-encoded in the path. Text, or two emojis, is `400`.
- You add and remove only your own reaction. Anyone who sees the issue resolves or reopens a thread.
- A reply to a reply, resolving a reply, and replying, resolving or reacting to a deleted comment are `409`. A comment of another issue is `404`.

### Mentions

A description or a comment mentions a person with `[@Name](mention:<user id>)` (roadmap rules P8, P9; `<user id>` is the person's `user_id` from `GET /api/workspaces/{workspaceId}/members`). The name in the text is only for readers of the raw Markdown: the web app shows the person's current name. A mention inside a code span, a code block or an image, and one whose id is not a UUID, is plain text. When a `POST` of an issue or of a comment, or a `PATCH` of a description, writes a text that mentions a person the old text did not, that person gets a `mentioned` notification (if they can see the issue and have not switched it off, P11) and is subscribed to the issue. Nobody is told twice for a mention that stays in the text, nobody who cannot see the issue is told, and nothing in the answer says who was told.

### Cycles

Cycles ([#432](https://github.com/Hagrid862/Thrustq/issues/432), roadmap rules P1 to P3, [cycles](../product/cycles.md)) are a team's sprints: whole days in UTC, numbered per team from 1, with an optional name. An owner turns them on per team in the web app; this API reads them and puts issues in them. It does not create, rename or remove a cycle, or change a team's cycle settings.

```json
{ "cycles": [
  { "id": "019e…", "team_id": "019a…", "number": 5, "name": null,
    "starts_on": "2026-12-14", "ends_on": "2026-12-27", "current": true, "created_at": "2026-12-01T09:00:00.000Z" }
] }
```

- `GET /api/workspaces/{workspaceId}/cycles` lists the cycles of the teams you can see: the members of a team and the owners of the workspace (the same rule as the team itself and the sync pull). A person outside the team gets no cycle and no cycle name, from this route or any other. `team_id` names one or more teams (comma-separated); a team you may not see is an empty list, exactly like one that does not exist. The list is not paged: a team has one cycle every few weeks. It is newest first within a team (`number` descending), teams by name.
- `starts_on` and `ends_on` are days, the last day belongs to the cycle. `current` is true while **today in UTC** is in it, and `current=true` on the list keeps the cycles that are running (at most one per team), `current=false` the others. Without a `name` the cycle is called "Cycle {number}".
- `state=past|current|upcoming` keeps the finished, the running or the coming cycles, by today in UTC. With `current` too, both apply.
- **Progress.** `GET /api/cycles/{id}/progress` answers how far a cycle is, over the issues **you** can see (P2), by the rules of the web app's [cycle pages](../product/cycles.md): `scope`, `started` (in progress or in review) and `completed`, with Canceled, Duplicate and Triage left out; `points`, the same three in estimate points (`null` without estimates); `days`, the burn-up from the first day to today or the last; and `assignees`, `labels`, `priorities` and `projects`, each with the same three counts (`id: null` is "none", and an issue counts under each of its labels). A finished cycle reads as it stood at the end of its last day, so what rolled over counts as not completed; who has an issue, its labels, priority and project are as they are now.
- **The cycle in an issue.** Every issue, in a list, in `GET /api/issues/{idOrKey}` and in each write, has `cycle`: the object above without `team_id` and `created_at`, or `null`. The cycle is always one of the team that owns the issue's project, so whoever sees the issue may see its cycle.
- **`cycle` in the list** is `current`, a cycle id or `none`, joined with the other filters by AND. `cycle=current` is the issues in the cycle that is running today, of every team you see; add `team_id` for one team. It is also a field of the [filters v2](#filters-v2-the-filter-parameter) model.
- **`cycle_id`** in `POST …/issues` and `PATCH` is `issue.set_cycle` (the create takes it as an argument of `issue.create`): a cycle of the team that owns the issue's project, or `null` to take the issue out of its cycle (P2). A cycle of another team is `409` (`invalid_cycle`) when you can see both teams (an owner), and `404` when you can not see the cycle's team, exactly like a cycle that does not exist (decision 8 of [cycles](../product/cycles.md#open-points)). An issue may be put in a cycle that has ended, or in a cycle of a team that has since turned cycles off (point 6 there); the API does not offer a choice, `GET …/cycles` lists what exists. Both writes leave what the web app's do, a `cycle_changed` entry in Activity and the change rows, which the [parity test](../../apps/api/src/issue-api/issue-api.spec.ts) pins. Moving the issue to another team's project clears its cycle.
- When a cycle ends, its issues that are not Done or Canceled move to the next cycle by a background job (P3, [#425](https://github.com/Hagrid862/Thrustq/issues/425)). Nothing here asks for that. Activity records it as a `cycle_rollover` entry. Besides the ids in `data`, the entry has `rollover`: `from` and `to`, each `{ "number", "name" }`, and `text`, the line the web app shows ("Moved to Cycle 5 (rollover)", with the cycle's name when it has one). The numbers and names are the cycles' current ones. A cycle of a team you may not see (the issue has since moved to another team's project), or one that has been deleted, is `null`; when that is `to`, the line says "the next cycle". The `actor` of such an entry is only the owner who last changed the team's cycle settings: nobody moved the issue by hand.

```bash
# What is on the plate in the current cycle of my team?
curl -s "$TQ/api/workspaces/$WS/issues?cycle=current&team_id=$TEAM&status=todo,in_progress" -H "Authorization: Bearer $TOKEN"
# The cycles of a team, and the running one
curl -s "$TQ/api/workspaces/$WS/cycles?team_id=$TEAM" -H "Authorization: Bearer $TOKEN"
curl -s "$TQ/api/workspaces/$WS/cycles?team_id=$TEAM&current=true" -H "Authorization: Bearer $TOKEN"
# How far that cycle is
curl -s "$TQ/api/cycles/$CYCLE/progress" -H "Authorization: Bearer $TOKEN"
# Put WEB-42 in a cycle, and take it out
curl -s -X PATCH "$TQ/api/issues/WEB-42" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"cycle_id":"'$CYCLE'"}'
curl -s -X PATCH "$TQ/api/issues/WEB-42" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"cycle_id":null}'
```

### Relations

Issue relations ([#430](https://github.com/Hagrid862/Thrustq/issues/430), roadmap rule P15): **blocks**, **related** and **duplicate of**, between any two issues of one workspace, whatever their projects and teams. Every answer that has an issue (`GET /api/issues/{idOrKey}`, and each write) has `relations`, oldest first, at most 100:

```json
"relations": [
  { "id": "019d…", "type": "blocked_by", "issue": { "id": "019b…", "key": "WEB-7", "title": "Add the schema", "status": "todo" } }
]
```

- The list is cut at 100, oldest first, and nothing marks a cut: an issue with more relations has some the API cannot show, and their ids cannot be found here (remove them in the web app). The MCP's `remove_relation` fails, and does not say "not there", when the list is full and the relation is not in it.
- `type` is how **this** issue reads the relation: `blocks`, `blocked_by`, `related`, `duplicate_of` or `duplicated_by`. The other issue reads it turned around. The relation is stored once for both sides, and `id` is the same from either end.
- **Only a relation to an issue you can see is listed.** A relation to an issue in a project you may not see is not in the answer, and nothing counts it: the visibility rule is the sync pull's, so the API shows the relations the web app would hold.
- `POST /api/issues/{idOrKey}/relations` takes `{ "type": "<side>", "related_issue": "WEB-7" }` from the side of the issue in the path: `"blocked_by"` means WEB-7 blocks this issue. `related_issue` is a key (any key it ever had) or an id, in the same workspace. An issue related to itself is `400`; an issue you can't see, either one, is `404`; a project that is archived, on either issue, is `409`. A `related` pair reads the same from both ends, so sending it from either end is one relation.
- "Mark as duplicate of" in the web app also gives the issue the status Duplicate (P15, [triage](../product/triage.md#duplicate)). Here `duplicate_of` only adds the relation: send `PATCH` with `{"status":"duplicate"}` too if you want that.
- Both writes are offline mutations of the sync protocol and leave what the web app's do: the `issue_relation` change (carrying the other issue's project when it differs) and one Activity entry on **each** issue, which the [parity test](../../apps/api/src/issue-api/issue-api.spec.ts) pins. They take an `Idempotency-Key`. A retried `DELETE` with the same key gets the first answer, though the relation is gone by then.

```bash
# WEB-42 is blocked by WEB-7
curl -s -X POST "$TQ/api/issues/WEB-42/relations" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"type":"blocked_by","related_issue":"WEB-7"}'
# Remove it, with the id from the issue's relations
curl -s -X DELETE "$TQ/api/issues/WEB-42/relations/$RELATION_ID" -H "Authorization: Bearer $TOKEN"
```

### Retrying safely: `Idempotency-Key`

Send `Idempotency-Key: <1 to 128 printable characters>` (a UUID is fine) on a write. It becomes the mutation's `client_mutation_id`: the server stores the result of every `(client, mutation)` for 30 days, so **the same key sent again gets the first answer and changes nothing** (the answer then has `Idempotent-Replayed: true`). A rejection is replayed too. Use it for every write a script or an agent may repeat after a timeout.

- **One key names one request:** the operation, what it writes to and the body. Sending the same request again gets the stored result and changes nothing (the order of the body's fields and of `label_ids` does not matter). The same key with **another target or body** (another issue, another text, one field more) is `422 idempotency_key_reused` and writes nothing: make a new key for a different request. Keys used before this check was added (#581) are not checked until the next request with them.
- **A new issue, comment or label** gets an id that follows from the person and the key. If that id is already taken, the create uses another one, the same on every retry, and answers it as usual. A label records no maker, so when a label of the same workspace already has the id, the create is `409 conflict`: if the label is still missing, send a new key.
- **After the 30 days** a create sent again with the same key is `409 conflict`: it does not make a second issue, comment or label, also when the first one was changed or renamed since. When an issue or comment does not have the usual id of the key, because that was taken (above), and it is in the workspace written to, the `409` names it in `resource_id`.
- A key is taken together with what it writes. A request that failed with a `5xx` before anything was stored leaves the key free, so it may be sent again with another body. A rejection is stored, so it takes the key.
- When the first request was a create of an issue, comment or label in the same place (the same workspace, or the same issue for a comment) and only the body differs, the `422` has `resource_id`: what that request made. An importer that sends a create again after the source changed uses it.
- A retried write answers the issue **as it is now**, not the body of the first answer: someone may have changed it in between. `Idempotent-Replayed: true` says the write itself was not run again.
- The key belongs to the person, over all their tokens and workspaces: another person's identical key is another request.
- Without the header every write is new: a retried create makes a second issue.
- A created issue's id comes from the key, so a retried create finds the issue it made.

### Limits

- **Requests:** 600 a minute per person, reads and writes, over all your tokens and the web app together (`429` with `Retry-After`; the number is the server's `PERSON_REQUEST_LIMIT`, see [rate limits](setup.md#rate-limits)).
- **Writes:** also 60 a minute per token, over every write route (`429` with `Retry-After`).
- The expensive reads (search, `q`) share three slots per process (see Search), and the same token's failed lookups count as for any route ([API tokens](api-tokens.md#what-401-403-and-429-mean)).
- **Body size:** the routes that write a long text (issues and comments, documents, project and initiative texts, templates, cycles) take up to **1 MB** of JSON (a description or a comment is at most 100,000 characters, which is more than 100 kB once it is escaped); the sync routes take up to 4 MB, and every other route keeps 100 kB. Over the limit is `400`.
- A list page is at most 100 items, a create names at most 100 labels, and an issue answers at most 100 sub-issues (read more with `parent_id=` on the list) and 100 relations.

## Everything around issues

> Issue: [#713](https://github.com/Hagrid862/Thrustq/issues/713). The code is `apps/api/src/resource-api/`. The bodies and answers are the schemas of `packages/shared/src/resource-api.ts`, all in `apps/api/openapi.json`.

The rows keep the names of the sync protocol (`snake_case`; [data model](../architecture/data-model.md)). **A read shows what the web app's copy of you holds**, through the same filter as the sync pull, and a row you can't see is `404`. **A write is the mutation the web app sends**, so [who may do what](../architecture/permissions.md) is the same, and it takes [`Idempotency-Key`](#retrying-safely-idempotency-key) like every write. Lists answer `{ "items", "next_cursor" }` with `limit` (1 to 100, default 50) and `cursor`. A delete answers `{ "id", "deleted": true }`. Reads need a `read` token, everything else `read_write`.

| What | Routes (under `/api`) |
| --- | --- |
| Projects | `POST /workspaces/{ws}/projects` (`team_id`, `name`, `prefix`, `access`, `member_ids`); `PUT`, `DELETE /projects/{id}/archive` |
| Teams | `POST /workspaces/{ws}/teams` (`name`, `prefix` of its Triage project, `access`, `parent_id`, `member_ids`); `PATCH /workspaces/{ws}/teams/{teamId}` (`name`) |
| Who is in them | `GET /projects/{id}/members`, `PUT`, `DELETE …/members/{userId}`; the same under `/workspaces/{ws}/teams/{teamId}/members` |
| Project overview | `GET`, `PATCH /projects/{id}`: name, description, icon, color, status, priority, `lead_id`, start and target date |
| Milestones | `GET`, `POST /projects/{id}/milestones`; `PATCH`, `DELETE /milestones/{id}`. An issue takes `milestone_id` in its create and `PATCH` |
| Project updates | `GET`, `POST /projects/{id}/updates` (newest first); `PATCH`, `DELETE /project-updates/{id}`; `…/comments`, `/project-update-comments/{id}`; `…/reactions`, `PUT` and `DELETE …/reactions/{emoji}` (`?comment_id=` for a comment's) |
| Initiatives | `GET`, `POST /workspaces/{ws}/initiatives`; `GET`, `PATCH`, `DELETE /initiatives/{id}`; `PUT`, `DELETE …/projects/{projectId}`; `GET`, `POST …/updates`; `PATCH`, `DELETE /initiative-updates/{id}`. `project_ids` names only projects you see. `parent_id` makes one a sub-initiative (five levels at most; a loop or a sixth level is `400`) |
| Documents | `GET`, `POST /workspaces/{ws}/documents` (`team_id`, `project_id`, `parent_id`; the list leaves out the text); `GET`, `PATCH`, `DELETE /documents/{id}`; `PUT …/location`; `POST …/restore`; `PUT`, `DELETE …/reactions/{emoji}`; `…/comments`, `/document-comments/{id}` with `…/resolution` and `…/reactions/{emoji}`; `GET …/versions`, `…/versions/{versionId}`; `GET /workspaces/{ws}/documents/trash`. New text takes the `content_version` you read: an older one is `409` |
| Team settings | `GET /workspaces/{ws}/teams/{teamId}`; `PATCH …/settings`: estimate scale, triage, SLA hours, cycles (length, start day, cooldown, auto-add), auto-close and auto-archive. What you leave out stays |
| Team statuses | `PATCH`, `DELETE …/teams/{teamId}/statuses/{statusId}` (`?move_to_id=`); `PUT …/statuses/order` |
| Cycles | `GET`, `PATCH /cycles/{id}` (name, description, dates); `GET …/progress` ([cycles](#cycles)); `POST …/end` ends the running one |
| Labels | `PATCH`, `DELETE /labels/{id}`; `POST /labels/{id}/merge` (`into_label_id`); a label is made with `description`, `parent_id` or `is_group` |
| Templates and recurring issues | `GET`, `POST /workspaces/{ws}/templates`; `GET`, `PATCH`, `DELETE /templates/{id}`. `repeat` is the schedule of a recurring issue |
| Saved views (custom filters) | `GET`, `POST /workspaces/{ws}/views`; `GET`, `PATCH`, `DELETE /views/{id}`. `GET /workspaces/{ws}/issues?view_id=` lists a view's issues; the list's other filters narrow it |
| Dashboards of Insights | `GET`, `POST /workspaces/{ws}/dashboards`; `GET`, `PATCH`, `DELETE /dashboards/{id}`. A chart is the query string of the Insights page address: `PATCH` takes `add_chart` and `remove_chart`, one at a time. Only its creator changes a shared one |
| Issue lifecycle | `DELETE /issues/{key}` (to the trash), `POST …/restore`, `GET /workspaces/{ws}/trash`; `PUT`, `DELETE …/archive`; `POST …/duplicate` (`with_sub_issues` copies the ones that aren't archived, and is `409` when there are more than 50); `PUT …/duplicate-of`; `POST …/move` (`project_id`). `PATCH` takes `snoozed_until` (triage) |
| Comments, reminders, subscription | `PATCH`, `DELETE /issues/{key}/comments/{id}` (your own); `PUT`, `DELETE …/reminder`; `PUT`, `DELETE …/subscription`. Threads and reactions are [below](#threads-and-reactions) |
| Files | `GET /issues/{key}/attachments`, `GET /documents/{id}/attachments`, `GET`, `DELETE /attachments/{id}`; `POST /issues/{issueId}/attachments`, `/documents/{id}/attachments`, `/workspaces/{ws}/attachments` with the file as `application/octet-stream`, 10 MB at most, its name percent-encoded in `X-File-Name`. These two upload paths take the issue's id, not its key |
| Git links | `GET /issues/{key}/git-links` |
| Notifications | `PUT /notifications/{id}/snooze` (`{ "until" }`, `null` wakes it), `PUT /notifications/{id}/read` (`{ "read" }`; unread brings an archived one back), `PUT /notifications/{id}/archived` (`{ "archived" }`), `DELETE /notifications/{id}` |

An issue answers its planning fields too: `milestone_id`, `snoozed_until`, `sla_started_at`, `sla_breaches_at`, `sla_completed_at` and `completed_at`.

**Projects, teams and members** are for **owners and admins**, as in the app ([permissions](../architecture/permissions.md)); a member or guest gets `403`, and `404` for what they can't see.

- A `prefix` is 2 to 5 capital letters, unique in the workspace, and never changes. One that is taken is `409`.
- A project is `public` unless `access` says otherwise (everyone who sees the team); a team is `private`. `member_ids` of a private project are members of its team.
- An archived project takes no changes and stays readable; `DELETE …/archive` brings it back. A team's Triage project can't be archived. **A team can't be archived or deleted and a project can't be deleted**: the app has no such action.
- Members are people who are **already in the workspace**: nothing here invites. Adding someone to a sub-team adds them to the parent team too (not a guest). Removing someone unassigns their issues they can no longer see; adding them back does not restore that.
- **Moving an issue** gives it a key of the new project; the old key still finds it. It loses its parent, its sub-issues (which stay), its milestone, a cycle of another team and an assignee who can't see the new project.
- **Merging a label** puts `into_label_id` on every issue that had the other and deletes it for good, as deleting does.

**Not in the API:** invitations and workspace roles; changing who sees a team or project (access) or a sub-team's parent; webhooks, integrations and export; emptying the trash; favorites, notification preferences and other settings of the web app; CSV import (create the issues); insights (the web app computes them from its own copy).

## Notifications (the Inbox)

> Issue: [#439](https://github.com/Hagrid862/Thrustq/issues/439). The notifications are made by the server when someone assigns an issue to you or mentions you, or comments on or changes the status of an issue you follow ([#434](https://github.com/Hagrid862/Thrustq/issues/434)); see [who gets a notification](../architecture/data-model.md). Product rules: decisions P7 to P11 of the [post-MVP roadmap](../roadmap-post-mvp.md#decisions).

An agent can read its Inbox and mark it read. The two routes answer **what the Inbox in the web app shows, and nothing else**:

| Route | Token | What it does |
| --- | --- | --- |
| `GET /api/workspaces/{workspaceId}/notifications` | `read` | **Your** notifications in that workspace, unread first, then read, each group newest first (unlike the Inbox page of the web app, which keeps rows in time order so a row does not jump when you read it). `limit` (1 to 100, default 50) and `cursor` as every list. `order=newest` keeps read and unread together by time; `archived=true` lists the archive instead |
| `POST /api/notifications/read` | `read_write` | Marks notifications read: `{ "ids": ["…", …] }` (1 to 100), or `{ "all": true, "workspace_id": "…" }` for every unread Inbox item you have in that workspace (not the email-only ones). Answers `{ "marked_read": 2 }` |

A notification is listed only when **all** of these hold, checked on every request:

- It is yours. Nobody's notifications but your own are ever listed or touched, whatever the role.
- It is about an issue you can **see now** (through its current project, P8). A notification about an issue you can no longer see, because you left the project or the issue moved into a private one, is not listed and cannot be marked: it answers like one that does not exist.
- It is not **archived** (with `archived=true` it is the other way round: only archived ones are listed).
- Its type has the **in-app** switch on **now** (P11). A notification can exist only for the email digest (in-app off, email on): the server writes it so the digest can send it, but it is not an Inbox item, so the API does not list it, exactly as the web app's Inbox and badge do not. With no setting, every type is in-app on.

```bash
# What do I have to look at? Unread first.
curl -s "$TQ/api/workspaces/$WS/notifications?limit=20" -H "Authorization: Bearer $TOKEN"
# Mark two of them read, or all of them
curl -s -X POST "$TQ/api/notifications/read" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"ids":["019…","019…"]}'
curl -s -X POST "$TQ/api/notifications/read" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"all":true,"workspace_id":"'$WS'"}'
```

An item is `{ id, type, issue: { id, key, title, status }, actor: { id, name }, comment_id, data, read_at, created_at }`. `type` is `assigned`, `mentioned`, `commented`, `status_changed`, `reacted`, `reminder`, `due_soon` or `pull_request`; `actor` is who did it (`name` is `null` for someone who left; for `reminder`, `due_soon` and `pull_request`, which no member did, it is you); `comment_id` is set for `commented` (and `mentioned`, and `reacted` on a comment) and names a comment that `GET /api/issues/{idOrKey}/comments` reads, or is `null`; `data` is `{ "from", "to" }` for `status_changed`, `{ "parent_id" }` for `commented` on a reply `{ "emoji" }` for `reacted` and `{ "result", "repository", "number", "title" }` for `pull_request`; `read_at` is `null` while unread.

- **Marking read** is the mutations `notification.mark_read` and `notification.mark_all_read`, run by the push service, so the change reaches your devices as a `notification` row. An id that is not yours, does not exist, or is about an issue you can't see is skipped and counts for nothing in `marked_read`; the answer is the same for all three, so an id says nothing about other people's notifications or hidden issues. Marking one that is read changes nothing. A bad body (neither `ids` nor `all`, both, `all` without `workspace_id`, more than 100 or repeated ids) is `400`; `all` for a workspace you are not a member of is `404`.
- **The list holds notifications about issues.** Those about initiatives and documents are in the app, the digest and push; the unread counts and `all` include them.
- **`all` marks every unread Inbox item you have in the workspace**: the unread ones the list shows, about an issue you can see and of a type whose in-app switch is on now. It is the mutation `notification.mark_all_read`, which leaves alone a notification kept only for the email digest (in-app off, email on): you never saw it, and marking it read would stop its email (#491). `marked_read` does not count those.
- **No `Idempotency-Key`**: marking read twice is the same as once. A write counts against the [60 a minute](#limits) of the token.
- **Paging.** A cursor says where the last row of the page was. If a notification is marked read between two pages (by you or by the web app), the next page can show one again or miss one; read the pages in one go, or list again.
- A read token is `403` on `POST`; the session cookie works on both.

## Webhooks

> Issues: [#440](https://github.com/Hagrid862/Thrustq/issues/440) (management) and [#443](https://github.com/Hagrid862/Thrustq/issues/443) (delivery), part of the epic [#56](https://github.com/Hagrid862/Thrustq/issues/56). Product rules: decisions P12 to P14 of the [post-MVP roadmap](../roadmap-post-mvp.md#decisions). The code is `apps/api/src/webhook/`. An owner makes, lists, changes, deletes and rotates webhooks here; **what Thrustq then sends, the signature to check, the retries and the addresses it refuses are in [Webhooks: what Thrustq sends and how to check it](webhooks.md)**. The settings page, with the delivery log, the test event and the redelivery, is [#446](https://github.com/Hagrid862/Thrustq/issues/446) ([below](#the-delivery-log-the-test-event-and-redelivery)).

A webhook covers the workspace or one team, for a chosen list of events: issues (`issue.created`, `issue.updated`, `issue.moved`, `issue.deleted`), comments, projects, milestones, project updates and their comments, initiatives and their updates, documents and their comments, and cycles ([every event](webhooks.md#the-events)). It acts with its creator's visibility, checked at delivery (P12), and is turned off if its creator stops being an owner. The routes are for **owners of the workspace, with the browser session only**: an **API token gets `403` on every one of them** (a leaked token must not be able to point a webhook at an address of its own), a member gets `403`, a person in no workspace gets `404`. They are online only, and webhooks do not sync. Names are `camelCase`, as for [API tokens](api-tokens.md) and invitations, and every answer is `Cache-Control: no-store`.

| Route | What it does |
| --- | --- |
| `POST /api/webhooks` | Makes a webhook: `{ "url", "events": [...], "teamId"? }` (`teamId` null or left out is the whole workspace). Answers `201 { "webhook", "secret" }` |
| `GET /api/webhooks` | The workspace's webhooks, newest first: `{ "webhooks": [...] }` |
| `PATCH /api/webhooks/{webhookId}` | Changes any of `url`, `events`, `teamId` (`null`: the whole workspace) and `enabled`, at least one. Answers the webhook |
| `DELETE /api/webhooks/{webhookId}` | Deletes the webhook and its deliveries. Answers the webhook it removed |
| `POST /api/webhooks/{webhookId}/rotate-secret` | Makes a new secret. Answers `200 { "webhook", "secret" }` |
| `POST /api/webhooks/{webhookId}/take-over` | The signed-in owner becomes the creator (the person whose visibility it acts with). Whoever set the address and the secret still answers for them. Answers the webhook. It does not turn it on |
| `GET /api/webhooks/{webhookId}/deliveries` | The delivery log: the newest 50 attempts, newest first: `{ "deliveries": [...] }` |
| `POST /api/webhooks/{webhookId}/ping` | Queues a test event (`type: "ping"`). Answers `200` with the queued log entry |
| `POST /api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver` | Queues the event of a log entry to be sent again. Answers `200` with the queued log entry |

A webhook is `{ id, url, events, teamId, enabled, disabledReason, createdById, urlSetById, signingKeySetById, createdAt, updatedAt }`. `urlSetById` and `signingKeySetById` are the owners who last set the address and the secret (null when that was not recorded). `createdById` is the owner whose visibility it acts with; `disabledReason` is why the **server** turned it off (20 events in a row failed every attempt, its creator or the owner who last set its address or secret is no longer an owner, or its secret can not be read; null while enabled, and after a pause by an owner). `enabled: true` in a `PATCH` turns it back on, clears the reason, and starts it at the current end of the change log: what happened while it was off is not sent. What was already waiting when an owner turned it off is kept and sent then ([pausing](webhooks.md#pausing-a-webhook)); what was waiting when the server turned it off is not. If its creator is no longer an owner, the owner who turns it on becomes its creator (the answer's `createdById`), so it acts with their visibility; rotate the secret and check the address first, as the former owner may know both. `take-over` does the same without turning it on. Either way, when the former creator is no longer an owner, what was waiting is given up. So is it when a `PATCH` gives the webhook another team. An owner who changes the `url` or rotates the secret answers for the webhook beside its creator: it is turned off when either of them is no longer an owner.

- **The secret is shown once (P14):** in the answer of `POST /api/webhooks` and of the rotation (`whsec_` and 43 characters), never in a list, an update, a delete, a log or an error. Only an encrypted copy is stored, so a lost secret is not recoverable: rotate it. A rotation takes effect at once: the old secret is not accepted for any later delivery, so change the receiver's copy right after the call.
- **The key is derived from `SIGN_IN_CODE_SECRET`** (HKDF-SHA-256, a purpose of its own), so production needs no new variable. **Rotating `SIGN_IN_CODE_SECRET` rotates every webhook secret:** the stored secrets can no longer be read, and an owner has to make a new one for each webhook with `rotate-secret` ([the setup guide](setup.md#webhooks)).
- **The url** is at most 2,048 characters, `https`, and has **no username or password** (`https://user:pw@host` is refused here, as delivery has always refused it). Outside production `http://localhost` is accepted too (for a receiver on your own machine). Anything else is `400 validation_failed` on `url`. This is the save-time check only: whether the address is a public one is checked at delivery, on the resolved address, at every attempt (P13, [the guard](webhooks.md#which-addresses-thrustq-will-call-the-ssrf-guard)).
- **Events** are 1 to 6, each at most once. A **team** must be a team of the workspace (`404` otherwise).
- A body with another field, a malformed id or an empty `PATCH` is `400`.

### The delivery log, the test event and redelivery

An entry of the log is one attempt: `{ id, eventId, eventType, attempt, origin, state, statusCode, error, durationMs, createdAt, attemptedAt, nextAttemptAt }`. `id` is what the receiver reads in `Thrustq-Delivery`; `eventId` is the `id` of the body. `eventType` is one of the six events or `ping`. `origin` is `schedule` (the change log, with its retries), `redeliver` or `ping`. `state` is `waiting` (not sent yet: a first try, a retry due later, or a request being made; or sent and answered `429`, with `statusCode` 429: its `nextAttemptAt` stays what it was, and it is sent when the [webhook's wait](webhooks.md#when-your-receiver-limits-the-rate) ends), `delivered` (a `2xx`), `failed` (see `error`) or `skipped` (not sent for a reason that is not the receiver's). `error` is a fixed reason (`http_500`, `timeout`, `blocked:address_not_allowed`, `skipped:gone`, …): **never a body, a signature, the secret or what the receiver answered**.

- **Both sends only queue an entry**, due now. The delivery job (every 10 seconds) sends it through the same path as every delivery: one request in flight per webhook, the signature, the 10 second timeout and the **SSRF guard on the resolved address, which a manual send never bypasses**. So the answer is the entry as `waiting`, and the result is in the log a few seconds later.
- **`ping`** sends `{ "id", "type": "ping", "created_at", "workspace_id", "data": { "webhook_id" } }`, signed like any event, with no workspace data. It is not an event a webhook can subscribe to (`events` takes the six).
- **`redeliver`** sends the event of that entry again: the **same event `id`**, a new delivery id, the payload built **now**, as the creator sees it (like a retry). A test event is not redelivered (send a new one), and neither is an event that still has an attempt waiting or in flight (`409`).
- **A manual send is one attempt:** it is never retried, and it never counts toward the 20 events in a row that turn a webhook off, whether it succeeds or fails.
- **`409`** for a webhook that is off, one whose creator is no longer an owner, or one whose secret can not be read, because the job would not send it either.
- **At most 10 test events and redeliveries a minute for each webhook** (one limit shared by both; fixed one-minute windows): the 11th is `429 rate_limited` with `Retry-After`. A refused request (`403`, `404`, `409`) uses none of it.
- **The log keeps the newest 50 in the answer**; the table itself is not pruned yet ([#527](https://github.com/Hagrid862/Thrustq/issues/527)).

```bash
# Made in the browser session (cookie): a token is refused with 403.
curl -s -X POST "$TQ/api/webhooks" -b "$COOKIE" -H 'Content-Type: application/json' -H "Origin: $TQ" \
  -d '{"url":"https://hooks.example.com/thrustq","events":["issue.created","comment.created"]}'
# → { "webhook": { "id": "…", "enabled": true, … }, "secret": "whsec_…" }   copy the secret now
```

## Who sees what

Nothing here has a rule of its own: a project is visible to you when the sync pull would send it ([the permission rule](../architecture/data-model.md#the-permission-rule)), checked on every request, never cached on the token. So:

- A private project you are not in has no issue, comment, Activity entry, key, label use, search hit or count in any answer to you, and naming it (`project_id=`, a parent, a key, an old key) answers like a name that does not exist.
- An issue that moved out of a project you can't see can't be found by the key it had there; an issue that moved into one you can't see is `404`.
- Someone who has left the workspace is not in `members`, has no name in an answer, and gets `404` everywhere.
- The people and labels of a workspace are what every current member receives in a pull.
- A notification is yours alone, about an issue you can see now ([Notifications](#notifications-the-inbox)); one about an issue you can't see is not listed and is not touched by marking read.

The leak suite proves it per route, as every kind of person of its world and with a token: [`issue-api-paths.spec.ts`](../../apps/api/src/leak-suite/issue-api-paths.spec.ts) (see [the leak suite](leak-suite.md)).

## How fast it is

Measured with [`perf/issue-api.ts`](../../perf/issue-api.ts) over HTTP, on a database filled by `pnpm --filter @thrustq/api seed --issues 10000` (10,000 issues, 12,851 comments, 11 projects, 40,007 Activity entries), as a **member who is not an owner** (Ben: 7 of the 11 projects, 6,154 issues; an owner skips the visibility filtering, so a member is the slower case). The API was the compiled build on the same machine as PostgreSQL 18, 100 requests per scenario after 20 warm-up requests, one at a time.

| Scenario | p50 ms | p95 ms |
| --- | ---: | ---: |
| list, first page (50) | 15.8 | 18.6 |
| list, 100 per page | 17.1 | 20.1 |
| list, status + priority filter | 14.6 | 18.0 |
| list, filter v2: status none of done and canceled | 16.1 | 19.1 |
| list, filter v2: no label or a label | 16.9 | 19.6 |
| list, filter v2: any of three conditions | 18.5 | 24.4 |
| list, filter v2: all of four conditions, sorted by priority | 18.1 | 21.0 |
| list, filter v2: overdue and not Done (`time_zone`) (#433) | 9.7 | 12.6 |
| list, filter v2: created in 30 days by the creator (#433) | 10.1 | 12.9 |
| list, filter v2: in a running or upcoming cycle (#433) | 5.7 | 7.4 |
| list, filter v2: any of five of the new fields (#433) | 12.6 | 17.5 |
| list, sort by priority | 17.5 | 20.2 |
| list, text query | 32.5 | 36.4 |
| list, deep page (the cursor of page 20) | 17.0 | 20.3 |
| search, a word of a title | 55.9 | 62.1 |
| search, a key | 18.1 | 21.5 |
| search, a word of a text | 50.2 | 63.8 |
| one issue by key (comments and Activity) | 16.4 | 18.2 |
| teams, projects, members, labels | 6.3 | 7.8 |

The worst p95 is 64 ms against the budget of 300 ms, and the four [filters v2](#filters-v2-the-filter-parameter) scenarios (a negation, an empty-or-label `any`, three conditions under `any`, four under `all` with a sort) are 19 to 24 ms, no slower than the simple filters (#428). The table was measured again for #428 (100 requests per scenario, on a machine that was also in use, so every row is slower than the first measurement of #405, which had 8 to 53 ms; the rows are comparable with each other). The four #433 rows (the due date, created, creator and cycle conditions) were measured in a second run of the same script, on a freshly seeded database of the same size and the same machine, 100 requests per scenario; that run's worst p95 was 58 ms, and its "any of three conditions" row was 17.3 ms p95, so the new rows (7 to 18 ms) are no slower than the filters before them. **The seed has no cycles,** so the cycle row measures the empty case (the partial index `issue_cycle_id_idx` finds no row). A team with issues in cycles adds one indexed `exists` per issue, which `issue-filter.spec.ts` checks for the same answer as the predicate but this table does not time.

These are measurements on one machine over the loopback: they say the queries are cheap, not what a user on the network sees.

`EXPLAIN (ANALYZE, BUFFERS)` of the exact statement the API sends for the first page of the list as that member (taken from the database log, `prepare` and `execute`): a nested loop of the 7 visible projects over `issue_project_id_status_idx`, 6,154 rows, a top-N heapsort for the 51 newest, **3.6 ms** execution, 2,144 buffers, all hits (the plan is in the pull request of #405). The same query for one project, the next page by keyset (`(updated_at, id) < cursor`), by assignee, and the sub-issues of an issue ran in 0.3, 1.7, 1.1 and 0.04 ms.

**No index was added, on purpose.** Every filter and join of the new queries already has one: `issue_project_id_status_idx`, `issue_assignee_id_idx`, `issue_parent_id_idx`, `issue_label_label_id_idx` and the unique `(issue_id, label_id)`, `issue_alias_project_id_number_unique` (the key lookup), `comment_issue_id_created_at_idx`, `activity_event_issue_id_created_at_idx`, `activity_event_ref_project_id_idx`. The one candidate was `issue (project_id, updated_at desc, id desc)`. It turns the one-project list from 0.28 ms into 0.10 ms and the whole-workspace list from 2.8 ms into 1.9 ms, and costs every issue edit its heap-only update (`updated_at` changes on every write), on the path the sync push uses. That is the wrong trade at 10,000 issues; revisit it with a workspace of 100,000.

**Long texts (#615, #636).** The seed is short ASCII text, so the table above says nothing about a workspace with long ones. [`issue_search` and `comment_search`](../architecture/data-model.md#issue_search-comment_search) keep the folded texts, written by triggers.

**What a search costs follows the caller's workspace.** The search and `q=` first read the IDs of the projects the caller can see, then read those projects' issues newest-updated first and look up the texts of each issue by its key (`issuesOf` and `ownTextWhere` in `fold-sql.ts`). The search stops at 500 issues (`q=` at one page), so a word many issues have is quick.

A word few texts have would make that read go through every visible text. So each word, the longest first and at most eight, is first looked up in the indexes of the folded texts; when fewer than 5,000 texts of the workspace have one (`RARE_TEXTS`), only their issues are read. The indexes keep each workspace's entries apart ([how](../architecture/data-model.md#issue_search-comment_search)), so a lookup reads no other workspace's. Only a word the indexes have keys for is looked up: one from which `pg_trgm` takes a trigram whatever stands around it, such as three letters or digits in a row (`abc`) or a part that punctuation closes (`ab-1`, `ci/cd`).

Measured on 2026-12-23: 50,000 issues with 2.7 KB of description on average (134 MB folded) and 72,000 comments, one workspace with 20 projects of which the member sees 13, and a workspace of 200 issues beside it. 30 requests each, the service called directly (no HTTP), PostgreSQL 18 in Docker on a machine that was also busy (load 16 to 27 on 14 cores).

| p95, ms | owner (50,000) | member (32,500) | in the workspace of 200 |
| --- | --- | --- | --- |
| search, a word in most issues | 99 | 103 | 23 |
| search, eight words in most issues | 228 | 249 | 24 |
| search, a rare word | 7 | 11 | 5 |
| search, a rare word and a common one | 23 | 41 | 9 |
| search, eight common words and a rare one | 62 | 77 | 9 |
| search, two words never together, in 1,100 texts each | 29 | 25 | 5 |
| search, a word in 1,000 texts of 340 issues | 107 (median 19) | 17 | 4 |
| search, a word in 6,800 texts of 340 issues | 690 | 510 | 5 |
| search, a word in no text | 4 | 8 | 5 |
| search, two letters | 691 (median 495) | 506 | 8 |
| search, only punctuation | 717 (median 506) | 420 | 6 |
| search, part of an ID | 86 | 60 | 6 |
| `q=`, a word in most issues | 69 | 67 | 8 |
| `q=`, a rare word | 5 | 7 | 5 |
| `q=`, a word in no text | 4 | 8 | 4 |

Timed with and without 200,000 issues of another workspace beside them, the searches took the same, within the noise of the machine.

**The exception to p95 under 500 ms:** some searches read every visible text, which takes about half a second for a person who sees 50,000 issues, and up to 0.7 s on a busy machine. These are:

- words the indexes have no keys for: one or two letters or digits, punctuation alone, signs such as `½`;
- a word that 5,000 or more texts of the workspace have but few visible issues (an issue has several texts: its title, description and comments);
- several words, each in 5,000 or more texts, that few issues have together.

`q=` reads the visible projects' issues rather than walking a page-order index, so for a word many issues have it takes tens of milliseconds more than the list without `q`.

The indexes make a write cost more: about 0.5 ms for an issue with 1,200 characters of description (0.07 ms without them), and 8 ms for one of 50,000 characters (2.5 ms). They take about 70 MB for the issues and comments above.

`search-text.spec.ts` checks the results against the shared ranking, that a text with a word has every key of the word, and that the statements read no more rows as another workspace grows.

To measure again: build, seed an empty database, start the API and run the script.

```bash
pnpm --filter @thrustq/api seed --issues 10000 --reset      # DATABASE_URL on a local database
PORT=3399 node apps/api/dist/main.js &
cd perf && pnpm install --ignore-workspace && API_URL=http://127.0.0.1:3399 node issue-api.ts
```

## For developers

- Code: `apps/api/src/issue-api/`. `issue-reader.service.ts` (list, detail, key lookup, pages), `filter-sql.ts` (a filters v2 `filter` as SQL: the same meaning as `compileIssueFilter` in `packages/shared`, checked against it by `issue-filter.spec.ts` over fixed and random filters), `issue-search.service.ts` (the search), `issue-writer.service.ts` (turns a request into mutations), `workspace-catalog.service.ts` (teams to statuses), `notification-reader.service.ts`, `notification-writer.service.ts` and `notification-api.controller.ts` (the Inbox; `notification-api.spec.ts` has its contract tests), `idempotency.ts` (the key to ids), `rejections.ts` (a rejected mutation to an HTTP error), `fold-sql.ts` (the conditions on the folded texts). The shapes are zod schemas in `packages/shared/src/issue-api.ts`, and the OpenAPI contract is generated from them.
- A write is `PushService.push` with one mutation. `client_id` is a hash of the person's id in a UUID v8 shape, which `POST /api/sync/push` does not accept (it takes v7 only), `mutation_id` a hash of the person, the key and the mutation's name, so a retry meets the stored result in `client_mutation_result` and no second write happens; a request without a key gets random ids. A request with a key stores one more row there (`api.request`, hashes of its target and body) and is refused if another request holds it (`claim` in `issue-writer.service.ts`, run by `PushService` in the mutation's own transaction, so a mutation that stores nothing does not take the key).
- The webhook routes (`apps/api/src/webhook/`, `webhook.spec.ts` for the contract tests) are the exception: cookie-only on purpose, with an entry of `reach: 'cookie'` in `apps/api/src/leak-suite/paths.ts` and the owner matrix of `owner-actions.spec.ts`.
- Every other route has `@AllowApiToken('read')` or `@AllowApiToken('read_write')` and an entry in `apps/api/src/leak-suite/paths.ts`; `token-reach.spec.ts` and `coverage.spec.ts` fail if a route is missing or disagrees.
- `apps/api/src/issue-api/issue-api.spec.ts` has the contract tests of every route, the idempotency tests, the limits and the **parity test** that applies the same writes through this API and through `POST /api/sync/push` and compares the change rows, the Activity, the markers and the notifications (who is told what, #434).
- The search is `packages/shared/src/issue-search.ts` (`fold`, `searchNeedle`, `titleRank`, `textMatch`, `snippetAround`), used by the web app's `searchIssues` (`apps/web/lib/issue/search.ts`) and by the API. Change the ranking there and both change.
