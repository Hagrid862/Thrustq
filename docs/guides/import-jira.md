# Import a Jira Cloud site into Thrustq

> Issue: [#458](https://github.com/Hagrid862/Thrustq/issues/458), part of the import epic [#57](https://github.com/Hagrid862/Thrustq/issues/57), roadmap decision [P17](../roadmap-post-mvp.md#decisions). The script is `scripts/import-jira/`. It is a source on top of the shared importer core (`scripts/import-core/`, [#452](https://github.com/Hagrid862/Thrustq/issues/452)), as the [GitHub](import-github.md) and [Linear](import-linear.md) importers are, and it turns Jira's descriptions and comments (ADF) into Markdown with the core's converter ([#455](https://github.com/Hagrid862/Thrustq/issues/455), [ADF to Markdown](import-github.md#adf-to-markdown)).

A one-off, **idempotent** script that copies the issues of a Jira Cloud site (every project, or the ones you pick, or the result of a JQL query; open and closed; with comments, labels and sub-tasks) into a Thrustq workspace. It reads Jira through its **REST API v3** with the **email and an API token** of your Atlassian account, and writes to Thrustq **only through the [issue API](api.md)** with a personal access token. None of them is stored. Run it twice and the second run changes nothing.

It is built and tested on **recorded fixtures** (see [the tests](#tests-and-the-fake-jira-server)): no Jira account was needed to build it, and running it for real is your step ([needs-nikodem.md](../needs-nikodem.md#458-run-the-jira-import-against-a-real-site)).

## What you need

- Node 24 or newer, and `pnpm install` once in the repository.
- A Jira Cloud site (`https://<name>.atlassian.net`) and an **API token** of your Atlassian account: <https://id.atlassian.com/manage-profile/security/api-tokens> → **Create API token** (the plain one, **not** "Create API token with scopes", see [open points](#open-points)). The token reads what your account can see in Jira (the issues of the projects you have **Browse** permission in). It is read from `JIRA_API_TOKEN` only, never from an argument, and never printed. The email is the one of the same account (`JIRA_EMAIL`), and `JIRA_URL` is the address of the site. Revoke the token when the import is done.
- A Thrustq token ([API tokens](api-tokens.md#make-a-token)): **Read only** is enough for `--dry-run` and `--verify`, **Read and write** for the real run. It is read from `THRUSTQ_TOKEN` only.
- The team and projects of [the mapping](#the-mapping-file) must exist in the Thrustq workspace.

## The commands

Run them from the repository root. `THRUSTQ_URL` is the address of the **web** domain (the API has no public domain in production, the web app forwards `/api/*`). It must be `https`, except for `localhost`; `JIRA_URL` follows the same rule.

```bash
export THRUSTQ_URL=https://thrustq.example.com
export JIRA_URL=https://acme.atlassian.net JIRA_EMAIL=you@example.com
read -rs THRUSTQ_TOKEN && export THRUSTQ_TOKEN        # paste the Thrustq token; it is not echoed and not in the shell history
read -rs JIRA_API_TOKEN && export JIRA_API_TOKEN      # paste the Atlassian token the same way

# 1. Dry run: reads Jira and Thrustq, writes nothing. Check the counts against Jira (below).
node scripts/import-jira/src/main.ts --dry-run

# 2. A trial with the first 10 issues (a parent always comes before its sub-tasks).
node scripts/import-jira/src/main.ts --limit 10

# 3. The real run. The API allows 60 writes a minute per token and the script stays under it (50): every issue, comment, label and relation is a write, so 1,000 issues with 3 comments each take about 80 minutes.
node scripts/import-jira/src/main.ts

# 4. Run it again: it must say "0 created".
node scripts/import-jira/src/main.ts

# 5. Compare Thrustq with Jira (a Read only token is enough) and list 20 issues with their links to check by hand.
node scripts/import-jira/src/main.ts --verify
```

Options: `--dry-run`, `--verify`, `--limit N` (applied after Jira is read, which is always in full), `--project KEY` (a Jira project by its key, `PLAT`; repeat it for more projects; default: every project the account can see), `--jql QUERY` (the issues a JQL query finds, for example `--jql 'project = PLAT AND created >= 2026-01-01'`; not together with `--project`; Jira refuses a query that has no limit, so it needs a clause such as `project`), `--include-restricted-comments` ([below](#restricted-comments)), `--workspace ID` (the Thrustq workspace, default: the one of the token's person), `--mapping FILE` (default: `scripts/import-jira/mapping.json`), `--sample N` (with `--verify`, how many issues to list, default 20), `--help`. The exit code is `0` when nothing failed and `1` otherwise.

`--limit` is applied after Jira has been read, so the dry run, the trial, the real run, the second run and `--verify` each read the whole scope first: a trial of 10 issues writes only 10, but it does not start sooner on a big site. To make a trial quicker, narrow what is read with `--project` or `--jql`.

A real run prints one line per issue (`created  PLAT-12 → WEB-7`, `skip     PLAT-12 is WEB-7`) and ends with the report of the core (issues, comments and labels created, skipped and failed, new issues by project, every failure), then [what could not be mapped](#what-could-not-be-mapped).

The counts to check the dry run against: in Jira, the issue count of each project (`project = PLAT` in the issue search, resolved issues included). The line `Jira: 13 issues in 3 projects (8 open, 3 done, 2 canceled), 14 comments` is what the script read: *open* is every issue whose status is not in the Done category, *canceled* the done ones that [map to Canceled](#what-it-makes).

## What it makes

| Jira | Thrustq |
| --- | --- |
| Summary | The title, cut at 255 characters |
| Description (ADF) | The description, as Markdown, after a header (below), cut at 100,000 characters. What the converter cannot keep is counted in the report ([ADF to Markdown](import-github.md#adf-to-markdown)). A file of Jira becomes the line "Attachment not imported" |
| Status name | The team's status of that name, made when the team has none ([below](#statuses-and-story-points)) |
| Status in the category **To Do** (`Backlog`, `To Do`, `Selected for Development`…) | Todo |
| Status in the category **In Progress** (`In Progress`, `In Review`…) | In Progress |
| Status in the category **Done** | Done; **Canceled** when the resolution is `Won't Do` or `Duplicate` |
| A status with no category ("No Category") | Backlog, and counted in the report ([open point](#open-points)) |
| Priority Highest, High, Medium, Low, Lowest | Urgent, High, Medium, Low, Low |
| No priority, or a priority the site named itself (`Blocker`, `Critical`) | No priority, and the name is in the header |
| Labels | The workspace's labels, with the same **name** (ignoring case). Missing ones are created, all in the same colour (blue): Jira labels have no colour |
| Comments | Comments, oldest first, each starting with `**Ada Lovelace** commented on 2026-11-03 · [Jira](url)`: the author is not a Thrustq user, so the name and the date are in the first line. An app is named as Jira names it |
| Sub-task | A sub-issue of its parent, see [sub-tasks and epics](#sub-tasks-and-epics) |
| Epic, and the epic of a story | In the header: `Epic: PLAT-1` |
| Issue links blocks, duplicates, relates to | Thrustq [relations](#issue-links), and in the header as text |
| Other issue links (clones, a site's own types) | In the header, as text |
| Story points | The estimate field, when the team's scale has the value; also in the header |
| Assignee, reporter, sprints, due date | In the header, as text: [below](#the-header) |
| Jira project | In the header, and it picks the Thrustq project: [the mapping](#the-mapping-file) |
| Created and resolved dates | In the header: the API sets the dates of an issue to the moment it is made |

### Statuses and story points

Both follow [the rules of the Linear importer](import-linear.md#statuses-estimates-and-threads). A Jira status is looked up by name among the team's statuses, so `Backlog` becomes Thrustq's Backlog and `In Review` becomes In Review, whatever the category of the status says; a name the team lacks is made in the category above. The name is left aside when the resolution made a done issue Canceled, and for "No Category". Story points become the estimate when the team's scale has the number.

Comments stay a flat list: Jira's REST API does not document which comment a reply answers.

### The header

Every description starts with the line the importer finds its own issues by, then the facts kept as text:

```markdown
Imported from Jira PLAT-2 · https://acme.atlassian.net/browse/PLAT-2

- Opened 2026-11-03 by Ada Lovelace
- Jira status: In Review
- Jira type: Story
- Jira project: Platform (PLAT)
- Epic: PLAT-1
- Assignee: Grace Hopper
- Story points: 5
- Sprints: Sprint 3 (closed), Sprint 4 (active)
- Due 2026-12-20
- Blocks: PLAT-4

---

(the description of the Jira issue, as Markdown)
```

A line is only there when the issue has it: `Resolved <date>`, `Jira resolution: Cannot Reproduce` (any resolution other than `Done`), `Jira priority: Blocker` (a priority that is not mapped), `Jira parents: PLAT-2` (for a sub-task), and one line per kind of link with the phrase Jira uses on this side (`Is blocked by: PLAT-2`, `Is duplicated by: PLAT-6`, `Relates to: MOB-1`). Both ends of a link carry it, and the keys are searchable (`Imported from Jira PLAT-4`).

### Issue links

After all the issues of a run are made, the script makes the links of Jira that Thrustq has as relations, once each ([how the core does it](import-github.md#relations)). A link is recognised by the phrase Jira shows, those of the built-in link types Blocks, Duplicate and Relates:

| Jira shows | Thrustq relation |
| --- | --- |
| blocks, is blocked by | Blocks |
| duplicates, is duplicated by | Duplicate of |
| relates to | Related |

Any other phrase (`clones`, `causes`, a renamed link type) stays in the header only and is counted in the report. Both issues must be in Thrustq: a link to an issue outside the import (another project, a query that did not return it, beyond `--limit`) is counted as not made, stays in the header, and a later run that has both makes it. A workspace imported before relations were made ([#526](https://github.com/Hagrid862/Thrustq/issues/526)) gets them on the next run.

### Sub-tasks and epics

Thrustq has one level of sub-issues, and an issue is the sub-issue of a top-level issue in the same project. A Jira **sub-task** (an issue type that is a sub-task) becomes a **sub-issue of its parent**. An **epic** and the stories under it are **all top-level issues**: the story names its epic in the header (`Epic: PLAT-1`), from the `parent` field of the issue or from the older "Epic Link" field of company-managed projects. A parent that is not in the import (a query or `--project` that did not return it) is named in the header too, and the sub-task is top-level. If a site's own hierarchy gives a sub-task children, that sub-task stays top-level and its parent is only in the header (`Jira parents: PLAT-1 › PLAT-2`, nearest first); the report counts such links.

### Restricted comments

A comment that Jira shows only to a **role or a group**, and an **internal note** of a Jira Service Management project, are left out: in Thrustq everyone who sees the project would read them. The report counts them (`Left out: 2 comments with restricted visibility`). `--include-restricted-comments` imports them; pass the same flag to `--verify`. Only the visibility of comments is read: an **issue** that a Jira security level hides from some people is imported like any other, so leave it out with `--jql` when that matters.

### The mapping file

`scripts/import-jira/mapping.json` says where a top-level issue goes. Edit it before the run:

```json
{
  "triageTeam": "Thrustq",
  "projects": { "PLAT": "Backend", "Mobile app": "Frontend" }
}
```

- `projects` maps a **Jira project, by its key or by its name** (any case; the key is tried first), to the **name or prefix** of a Thrustq project.
- Every other top-level issue goes to the **Triage** project of the team named in `triageTeam`.
- A sub-issue goes with its parent, unless its own Jira project is mapped to **another** project than the one its parent is in. Then it is made a top-level issue in its own project (the parent is named in its header), the dry run says so line by line, and the report counts it. A sub-issue an earlier run left under its parent is not moved: the run warns about it.
- The run **stops before it reads Jira** when the team or a project is not found, with all the problems in one message. Make them first, or point the file at the ones you have. A Thrustq token that is refused, or one that can only read on a real run, stops it at the same place.
- A name in the file that no project of the site has is a **warning** (it is almost always a typo, and the issues would go to Triage instead). The check is against every project the account can see, so `--project` and `--jql` do not change it.

## What could not be mapped

The report ends with the counts of what Thrustq has no place for, for example:

```text
Jira data Thrustq has no place for (kept in the description header where it says so):
  Issues with an assignee: 4. Named in the header, nobody is assigned (the people of Jira are not users of Thrustq)
  Issues in a sprint: 2. In the header, the sprints of Jira are not recreated
  Issues with a due date: 1. In the header, Thrustq has no due dates
  Issues under an epic (or another parent above a story): 4. The epic is in the header, Thrustq nests only sub-tasks
  Issue links of another kind (clones 2): 2. In the header as text only; only blocks, duplicates and relates to become Thrustq relations
  Issues in a status with no category (or one this script does not know): 1. Imported as Backlog
  Resolved issues whose resolution is not Done (Cannot Reproduce 1): 1. Imported as Done; only "Won't Do" and "Duplicate" are Canceled; the resolution is in the header
  Issues with a priority this script does not map (Blocker 1): 1. Imported with no priority; the Jira priority is in the header
  Attachments: 2. Not imported: the files stay in Jira, and a description that showed one says "Attachment not imported"
  Descriptions and comments with a loss (panel shown as a quote): 1. The text is kept, see the guide
```

The last lines are the core's converter: each is one thing a description or comment had that Markdown cannot say as it was (a panel, a table cell that spans, a colour, a macro), with how many texts had it. The text is always kept.

Not imported at all (the script does not read them): attachments (the files), watchers and votes, worklogs and time tracking, the change history, components, fix versions and releases, custom fields other than story points and sprint, issue security levels, boards, filters, dashboards, automation, and Jira Service Management data (requests and their internal comments are read as ordinary issues and comments). Issues that Jira's own search does not return (archived issues of a Premium or Enterprise site, issues you may not browse) are not imported.

## How it stays safe to repeat

It is the core's, as in [the GitHub guide](import-github.md#how-it-stays-safe-to-repeat), with Jira's identity:

- **The header, [who made the issue and its id](import-github.md#how-it-stays-safe-to-repeat), are the identity** (only the issues the token's person made, under an id a run of the script gives, count: repeat a run with a token of the same person). Before it writes, the script reads the issues of the workspace whose description starts with `Imported from Jira PLAT-12 · https://acme.atlassian.net/browse/PLAT-12` for this site, and skips those. It adds only the comments that are missing, and the labels an imported issue lacks (it never removes one). An issue renamed in Jira is not imported twice (the title is not part of the identity). An issue **moved to another project** gets a new key in Jira (`PLAT-12` becomes `OPS-3`), and the next run would import it again: do not move issues between projects while you import. A **comment** is found by its first line, and also by its link (`?focusedCommentId=…`), so an author who was renamed does not make it look missing, to a run or to `--verify`. The address in the header is the one Jira gives for itself (`baseUrl` of `serverInfo`), so **renaming the site** would also make an earlier import invisible to a new run; import in one go.
- **Every write has an `Idempotency-Key`** (`jira-import-<hash of the site's host>-<item>`) made from the site, the Thrustq workspace and the key or comment id, so a retry of a write that the server did run answers with the first result. Keys of issues and comments are the same in every run, so **one the API refused** (a `409`) **stays refused for 30 days**, without stopping the rest of a run; no issue or comment is sent into an archived project, so restoring one is enough (labels and relations are still sent there, and refused until then). Keys of labels and relations are new in every run ([why](import-github.md#how-it-stays-safe-to-repeat)). **Never change the key prefix after a real run.**
- **Pacing:** at most 50 writes a minute. A `429` waits for `Retry-After`; a network error or a `5xx` is retried up to 5 times. It stops at a `401` or `403`, and after 10 writes in a row that failed with a network error, a `5xx` or a `429`; what the API refuses (`400`, `404`, `409`, `422`) does not count. An imported issue is not updated by a later run ([the core's rules](import-github.md#how-it-stays-safe-to-repeat)).
- **Reading Jira** is paced by Jira: a rate limit (`429`) waits for `Retry-After`, or for the time of `X-RateLimit-Reset`, up to 5 times; a `5xx` or a network error is retried with a growing wait. The search is read 50 issues at a time (`nextPageToken`), the projects by `startAt`. When the search did not bring all the comments of an issue (or its page of them does not start at the first), all of them are read again from the first.
- **What cannot be read.** An issue whose comments cannot be read (deleted or closed to you meanwhile, a `404` or `403`, or an error that stays after the retries) is **left out, not imported half**. It still counts in the one level rule: on a site whose sub-tasks have sub-tasks of their own, its parent is top-level as it would be in a full import. Its sub-tasks are made only if it is in Thrustq already, from an earlier run; else they are left out with it. So is a result of the search with no key. The rest is imported, the left-out ones are listed at the end with what Jira said, by a run and by `--verify`, and the exit code is `1`; run it again to get them. A refused token, a rate limit that does not end, or a failed page of the search stops the read before anything is written.
- **Order:** a parent is made before its sub-tasks, so `--limit N` never leaves a sub-task without its parent.
- **A failure of one issue does not stop the run**: it is listed in the report, and a second run tries it again.
- **A key names one request** ([why](import-github.md#how-it-stays-safe-to-repeat)): a comment whose author was renamed in Jira is still recognised by its link (`?focusedCommentId=…`) and is not sent again. A comment whose first line was rewritten in Thrustq, the `?focusedCommentId=…` link included, can be found only by its id. The run derives that id from the **person** of its token and the comment's key (as sent now, or before [#572](https://github.com/Hagrid862/Thrustq/issues/572)), so with a token of the person who imported it, the comment is found and not sent again. With **another person's** token the run cannot derive the id, and it adds the comment a second time.

## Check the result

`--verify` compares every issue with what the plan says it should be (title, description, status, priority, labels, parent, [project](import-github.md#an-issue-in-another-project), comments) and every [relation](import-github.md#relations) between two imported issues, and lists the differences; then it prints 20 issues with a parent or sub-tasks, evenly spaced, as `PLAT-3 → API-7: status, parent, Jira parent, labels, comments`, to open and check by hand.

A run does not change an issue that is already there. After an import made by an earlier version of the script ([before #583](https://github.com/Hagrid862/Thrustq/issues/583)), a description with a part of the Jira format the script does not know can now be converted with other line breaks: `--verify` lists it as `description differs`, and no run removes that.

## Secrets

- The email and the API token go only into the `Authorization` header (Basic) of requests to `JIRA_URL`, and the Thrustq token only into the `Authorization` header of requests to `THRUSTQ_URL`. None is in an argument, a file or a log: every line the script prints, and every error, is scrubbed of the Thrustq token, the Atlassian token, the email and the Basic pair made from them. Use `read -rs` as above, or a password manager; do not put them in a `.env` of the repository.
- The script prints the keys of issues and the names of projects and labels, never a title, description or comment.
- `JIRA_URL` must be `https` (the credentials are sent to it), except for `localhost` (the fake server below), and it must be the address of the site only.
- Revoke the Atlassian token and the Thrustq token when the import is done.

## Tests and the fake Jira server

Nothing in the tests or in CI calls Jira. `pnpm --filter @thrustq/import-jira test` (part of `pnpm check`) runs the whole command against **recorded fixtures**, served over HTTP by a **fake Jira server** (`src/fake-jira.ts`), into the core's in-memory Thrustq.

- **The fixtures** (`scripts/import-jira/fixtures/`) are the JSON of the answers of Jira's REST API v3 that the script asks for. They are **hand-made**, not exported from an account: they follow the shapes of Atlassian's public documentation of Jira Cloud's REST API v3 as the importer needs them.
  - `serverinfo.json`: `GET /rest/api/3/serverInfo` (`baseUrl`, `deploymentType: "Cloud"`, `serverTitle`); `myself.json`: `GET /rest/api/3/myself`.
  - `fields.json`: `GET /rest/api/3/field`, with the fields found by their `schema.custom` (`gh-sprint`, `gh-epic-link`, and a number field called "Story point estimate"), as their ids differ from site to site, and some fields that must be ignored.
  - `projects-0.json` and `projects-2.json`: `GET /rest/api/3/project/search`, paged by `startAt` with `isLast` (a page of two and a page of one).
  - `search-1.json` and `search-2.json`: `POST /rest/api/3/search/jql`, which replaced the removed `GET /search` and pages by `nextPageToken` (the last page has `isLast: true`). An issue is `id`, `key`, `self` and `fields` (`summary`, `issuetype` with `subtask`, `status` with its `statusCategory`, `priority`, `resolution`, `labels`, `assignee`, `reporter`, `parent`, `issuelinks` with `outwardIssue` or `inwardIssue`, `attachment`, the sprint, epic link and story point custom fields, and `comment`), with ADF in `description` and in comment bodies, and the dates in Jira's `2026-11-02T09:15:21.482+0100` form.
  - `comments-PLAT-4-2.json` and `comments-PLAT-4-4.json`: `GET /rest/api/3/issue/{key}/comment`, paged by `startAt` and `total` (one issue has five comments and the search carried two).
- **What the fixtures cover:** two pages of issues over three projects; an epic with a story under it; a sub-task; a story under an epic of the older "Epic Link" field; a story whose epic is not in the import; resolutions `Done`, `Won't Do` (with the curly apostrophe Jira uses), `Duplicate` and `Cannot Reproduce`; a status with no category; the priorities Highest to Lowest, a missing one and `Blocker`; a description that is `null`; a title with non-ASCII characters; links of three kinds read from both ends; story points and two sprints; a due date; two attachments; a comment by an app; a mention, a code mark, a link, a heading, a list, a panel, a media node and a macro in ADF; and a project in Triage. The first real run may show a field the fixtures do not have: say so, and the fixture grows with it.
- **The fake server** answers by route (`myself`, `serverInfo`, `field`, `project/search`, `search/jql`, `issue/{key}/comment`), checks the Basic `Authorization` (a wrong pair is a `401`), limits the issues to the projects the JQL names (`project in (…)` or `project = …`), refuses an empty query as Jira refuses an unbounded one, and can answer with the rate limit. It does not parse JQL beyond that: it is not Jira, it serves the recorded answers. The fake email and token (`importer@example.com`, `FAKE-jira-token-for-tests-only-0000`) are not an Atlassian account or token, which start with `ATATT`.
- **A local stack:** start the fake server, then run the commands above with its three values (a [local stack](setup.md) with a seeded workspace, and a `--mapping` file naming its team and projects; `scripts/import-jira/fixtures/mapping.json` names the test team `Core` with the projects `API` and `WEB`):

```bash
pnpm --filter @thrustq/import-jira fake-jira               # prints JIRA_URL, JIRA_EMAIL and JIRA_API_TOKEN, keeps running
export JIRA_URL=http://127.0.0.1:4411 JIRA_EMAIL=importer@example.com JIRA_API_TOKEN=FAKE-jira-token-for-tests-only-0000
THRUSTQ_URL=http://127.0.0.1:3407 node scripts/import-jira/src/main.ts --dry-run --mapping my-mapping.json
```

## For developers

`scripts/import-jira/` is a source on the [core](import-github.md#for-developers): `src/jira.ts` reads Jira (the REST client with its Basic authentication, rate-limit wait and credentials scrubbed, the discovery of the custom fields, the paging, and the normalisation to plain shapes: a link is read from the side the issue is on, a person is a display name, the description and comment bodies stay ADF); `src/plan.ts` is the pure part (status, resolution and priority rules, the header, the comment text through `adfToMarkdown`, the project of an issue, the structure through `planStructure`); `src/source.ts` hands the plan to the core as an `ImportSource` (`jiraSource`, with the keys `jira-import-…`, and the lines of [what could not be mapped](#what-could-not-be-mapped)); `src/main.ts` is the command, with the core's `runImport`, `runVerify` and `formatReport`. `src/fake-jira.ts` and `src/fake-jira-cli.ts` are the fake server.

## Open points

Decided here because the issue and the roadmap do not say; say so if one should differ:

1. **The category decides only for a name the team does not have.** A status named as one of the team's (`Backlog`, `In Review`) is that status ([above](#statuses-and-story-points)).
2. **A status with another review-like name** (`Code Review`) is made a status of its own under In Progress, the category Jira gives it.
3. **The resolution decides only inside the Done category.** `Won't Do` and `Duplicate` make a done issue Canceled; on an issue that is not done they change nothing. Every other resolution (`Won't Fix`, `Cannot Reproduce`, `Declined`, `Fixed`…) is **Done**, is named in the header and is counted in the report. Say so if some of them should be Canceled.
4. **A priority the site named itself** (`Blocker`, `Critical`, `Major`…) maps to no priority, and the name is in the header and in the report.
5. **Only sub-tasks nest.** An epic and its stories are top-level, with `Epic: KEY` in the story's header, as the issue says ("the epic link and issue links in the header"). Making a story a sub-issue of its epic would clash with its own sub-tasks (one level).
6. **Links are both Thrustq relations and header text** ([#526](https://github.com/Hagrid862/Thrustq/issues/526)), only for the three built-in link types, matched by their English phrase. Say so if another type (`Cloners`, one of the site's own) should become a relation.
7. **Every label is blue.** Jira labels have no colour; the first issue that has a label creates it, so the colour does not depend on the order.
8. **The default scope is every project the account can see**, as `project in (…)`, because Jira's search refuses a query with no limit. Archived projects are not in that list.
9. **The keys are scoped by the site's host** (`acme.atlassian.net`), and the header address is the site's own `baseUrl`.
10. **A classic API token is needed.** Atlassian also offers **API tokens with scopes**; those are meant for the gateway (`https://api.atlassian.com/ex/jira/<cloud id>/…`) and are not tried here, because the script talks to the site address with Basic authentication, which the plain token is for. If the first real run answers `401` with a token that is right, check that it is not a scoped one.
11. **The shapes and the queries are not tried against Jira** (no account, [P17](../roadmap-post-mvp.md#decisions)): they follow the documentation of the REST API v3 and its `search/jql` endpoint. The first real run is `--dry-run --limit 10`.
