# Import a Linear workspace into Thrustq

> Issue: [#454](https://github.com/Hagrid862/Thrustq/issues/454), part of the import epic [#57](https://github.com/Hagrid862/Thrustq/issues/57), roadmap decision [P17](../roadmap-post-mvp.md#decisions). The script is `scripts/import-linear/`. It is a source on top of the shared importer core (`scripts/import-core/`, [#452](https://github.com/Hagrid862/Thrustq/issues/452)), as the [GitHub importer](import-github.md) is. To import one team without a terminal, use [the Import page](import-in-app.md). Do not run this script over what that page imported: it does not recognize it.

A one-off, **idempotent** script that copies the issues of a Linear workspace (every team, or the ones you pick; open, closed and archived; with comments, labels and sub-issues) into a Thrustq workspace. It reads Linear through its GraphQL API with a **personal API key** that you give it, and writes to Thrustq **only through the [issue API](api.md)** with a personal access token. Neither is stored. Run it twice and the second run changes nothing.

It is built and tested on **recorded fixtures** (see [the tests](#tests-and-the-fake-linear-server)): no Linear account was needed to build it, and running it for real is your step ([needs-nikodem.md](../needs-nikodem.md#454-run-the-linear-import-against-a-real-workspace)).

## What you need

- Node 24 or newer, and `pnpm install` once in the repository.
- A **personal API key** of Linear: Settings → Account → Security & access → Personal API keys → New. It starts with `lin_api_` and reads everything you can see. It is read from `LINEAR_API_KEY` only, never from an argument, and never printed. Revoke it when the import is done.
- A Thrustq token ([API tokens](api-tokens.md#make-a-token)): **Read only** is enough for `--dry-run` and `--verify`, **Read and write** for the real run. It is read from `THRUSTQ_TOKEN` only.
- The team and projects of [the mapping](#the-mapping-file) must exist in the Thrustq workspace.

## The commands

Run them from the repository root. `THRUSTQ_URL` is the address of the **web** domain (the API has no public domain in production, the web app forwards `/api/*`). It must be `https`, except for `localhost`.

```bash
export THRUSTQ_URL=https://thrustq.example.com
read -rs THRUSTQ_TOKEN && export THRUSTQ_TOKEN        # paste the Thrustq token; it is not echoed and not in the shell history
read -rs LINEAR_API_KEY && export LINEAR_API_KEY      # paste the Linear key the same way

# 1. Dry run: reads Linear and Thrustq, writes nothing. Check the counts against Linear (below).
node scripts/import-linear/src/main.ts --dry-run

# 2. A trial with the first 10 issues (a parent always comes before its sub-issues).
node scripts/import-linear/src/main.ts --limit 10

# 3. The real run. The API allows 60 writes a minute per token and the script stays under it (50): every issue, comment, label and relation is a write, so 1,000 issues with 3 comments each take about 80 minutes.
node scripts/import-linear/src/main.ts

# 4. Run it again: it must say "0 created".
node scripts/import-linear/src/main.ts

# 5. Compare Thrustq with Linear (a Read only token is enough) and list 20 issues with their links to check by hand.
node scripts/import-linear/src/main.ts --verify
```

Options: `--dry-run`, `--verify`, `--limit N` (applied after Linear is read, which is always in full), `--team KEY` (a Linear team by its key, `ENG`; repeat it for more teams; default: every team the key can see), `--include-private-teams` ([below](#private-teams)), `--workspace ID` (the Thrustq workspace, default: the one of the token's person), `--mapping FILE` (default: `scripts/import-linear/mapping.json`), `--sample N` (with `--verify`, how many issues to list, default 20), `--help`. The exit code is `0` when nothing failed and `1` otherwise.

`--limit` is applied after Linear has been read, so the dry run, the trial, the real run, the second run and `--verify` each read the whole workspace first: a trial of 10 issues writes only 10, but it does not start sooner on a big workspace.

A real run prints one line per issue (`created  ENG-12 → WEB-7`, `skip     ENG-12 is WEB-7`) and ends with the report of the core (issues, comments and labels created, skipped and failed, new issues by project, every failure), then [what could not be mapped](#what-could-not-be-mapped).

The counts to check the dry run against: in Linear, the issue count of each team with the filter that shows archived issues too. The line `Linear: 9 issues in 2 teams (6 open, 2 completed, 1 canceled; 1 archived), 7 comments` is what the script read.

## What it makes

| Linear | Thrustq |
| --- | --- |
| Title | The title, cut at 255 characters |
| Description | The description, Markdown kept, after a header (below), cut at 100,000 characters. Images and files stay links to Linear's upload host, which asks for a login to Linear |
| State of type backlog | Backlog |
| State of type unstarted | Todo |
| State of type started | In Progress; **In Review** when the state's name has "review" in it (`In Review`, `Code review`) |
| State of type completed | Done |
| State of type canceled (`Canceled`) | Canceled |
| State of type duplicate (`Duplicate`) | Duplicate |
| State of type triage | Triage (the team's [triage queue](../product/triage.md)) |
| Priority 1, 2, 3, 4 | Urgent, High, Medium, Low |
| Priority 0 (no priority) | No priority |
| State name | The team's [status of that name](#statuses-estimates-and-threads), made when the team has none |
| Estimate | The estimate field, when the team's [scale](#statuses-estimates-and-threads) has the value; also in the header |
| Labels | The workspace's labels, with the same **name** (ignoring case). Missing ones are created, with the colour closest to the Linear colour (red, orange, green, blue, purple). Labels of different teams with the same name become one label |
| Comments | Comments, oldest first, each starting with `**Ada Lovelace** commented on 2026-12-02 · [Linear](url)`: the author is not a Thrustq user, so the name and the date are in the first line. A bot or an external user (Slack, Intercom) is named as Linear names it. A reply is a reply in its thread |
| Parent and sub-issues | The parent link, see [one level](#one-level-of-sub-issues) |
| Assignee, cycle, due date | In the header, as text: [below](#the-header) |
| Relations (blocks, related, duplicate) | Thrustq [relations](#relations), and in the header as text |
| Linear project, team | In the header, and they pick the Thrustq project: [the mapping](#the-mapping-file) |
| Created, completed and canceled dates | In the header: the API sets the dates of an issue to the moment it is made |

### Statuses, estimates and threads

The other importers follow the same rules ([Jira](import-jira.md)); they are in the [core](import-github.md#for-developers).

- **Status.** The name of the Linear state is looked up among the statuses of the Thrustq team the issue goes to, first as written, ignoring case, then ignoring spaces and punctuation too (`To Do` is `Todo`, `Cancelled` is `Canceled`; `+` and `#` count, so `C#` is not `C++`). When the team has none of that name, it is made in the category of the table above. Only an **owner or admin** of the workspace can make one, and a team has at most 30 besides its Triage and Duplicate: with a member's token, or in a full team, the issue keeps the category, and the report counts the names not made and says why. When the status can't be asked for (the network, a `5xx`, the same name made at that moment), the issue is not imported and the run reports it as failed, so the next run brings it in with its status. A status of another open category is still used (the issue takes its category); a `done`, `canceled`, `triage` or `duplicate` status is used only for an issue that is exactly that. No Triage or Duplicate status is made: each team has its own. A state whose category is a guess is not made a status either.
- **Estimate.** It is set when the scale of the team has the value (turn estimates on in the team's settings **before** the import; Fibonacci is 1, 2, 3, 5, 8). A value the scale lacks, or a team with estimates off, leaves it in the header only; the report counts both.
- **Threads.** A reply is made a reply to the first comment of its thread. When that comment is not there (it failed), the reply comes in as a comment of its own.

As with everything else, an issue or comment an earlier run made is not changed.

### The header

Every description starts with the line the importer finds its own issues by, then the facts kept as text:

```markdown
Imported from Linear ENG-12 · https://linear.app/acme/issue/ENG-12/set-up-the-pipeline

- Opened 2026-12-01 by Ada Lovelace
- Completed 2026-12-04
- Linear state: In Review
- Linear team: Engineering (ENG)
- Linear project: Platform
- Linear parents: ENG-3
- Assignee: Grace Hopper
- Estimate: 5
- Cycle: Cycle 3 (2026-11-30 to 2026-12-14)
- Due 2026-12-20
- Blocks: ENG-14, ENG-15
- Blocked by: ENG-9
- Duplicate of: ENG-2
- Related: MOB-1

---

(the description of the Linear issue, unchanged)
```

A line is only there when the issue has it. Both ends of a relation carry it (`Blocks` on one issue, `Blocked by` on the other), and the identifiers are searchable (`Imported from Linear ENG-14`).

### Relations

After all the issues of a run are made, the script makes Linear's **blocks**, **related** and **duplicate** relations as Thrustq relations, once each ([how the core does it](import-github.md#relations)). Both issues must be in Thrustq: a relation to an issue outside the import (a team you did not ask for, beyond `--limit`) is counted in the report as not made, stays in the header, and a later run that has both makes it. Linear's **similar** suggestions are not relations a person made and Thrustq has no such type: they stay in the header only.

A workspace imported before relations were made ([#526](https://github.com/Hagrid862/Thrustq/issues/526)) gets them on the next run.

### One level of sub-issues

Linear nests sub-issues as deep as it likes. Thrustq has one level: an issue is top-level or the sub-issue of a top-level issue, in the same project. So an issue that has sub-issues of its own stays **top-level**, and its parent is only named in its header (`Linear parents: ENG-3 › ENG-1`, nearest first). Every other link is kept. A parent that is not in the import (another team you did not ask for with `--team`) is named in the header too, and the issue is top-level ([where it goes](#the-mapping-file)). The report says how many links could not be kept.

### Private teams

The issues of a **private team** are left out: in Linear only the members of the team see them, and in Thrustq everyone who sees the project they go to would. The report counts them (`Left out: 2 issues (with 1 comment) of private teams (MOB)`), also when the team is named with `--team`. `--include-private-teams` imports them; check [the mapping](#the-mapping-file) first, so they go to a project only the right people see, and pass the same flag to `--verify`. An issue of another team may still name one of theirs by its identifier (`Blocks: MOB-1`) in its header.

### The mapping file

`scripts/import-linear/mapping.json` says where a top-level issue goes. Edit it before the run:

```json
{
  "triageTeam": "Thrustq",
  "projects": { "Platform": "Backend", "Mobile app": "Frontend", "OPS": "Infra" }
}
```

- `projects` maps a **Linear project (by name) or a Linear team (by key, then by name)**, any case, to the **name or prefix** of a Thrustq project. An issue goes by its Linear project if that is listed, else by its Linear team if that is listed.
- Every other top-level issue goes to the **Triage** project of the team named in `triageTeam`.
- A sub-issue goes with its parent, unless its own Linear project is mapped to **another** project than the one its parent is in, or it is in another team than its parent and its Linear project or team is. Then it is made a top-level issue in its own project (the parent is named in its header), the dry run says so line by line, and the report counts it. A sub-issue an earlier run left under its parent is not moved: the run warns about it. The mapping of a team never takes a sub-issue from a parent in the same team. A sub-issue in another team that no mapping names goes with its parent too, also when it has sub-issues of its own. A new issue that goes with one above it without being its Thrustq sub-issue is made where that one is in Thrustq now, when it was moved to a project other than Triage (and not an archived one). A parent that is not imported (in the trash, of a [private team](#private-teams) that is left out, or of a team you did not ask for) makes its sub-issue a top-level issue, in the project the parent would be in; of a parent that Linear's list did not have, the script reads only the team, the Linear project and the parent, and only when that decides where the sub-issue goes. A parent Linear refuses to give (HTTP `403` too) counts as one that cannot be read, and the run goes on. When the project cannot be told, because a parent on the way up could not be read (or is not imported and a field of it could not be read), the sub-issue is not made: it goes where that parent is in Thrustq, if an earlier run made it, and is left out with a warning otherwise. An issue whose own Linear project is mapped is not held back by this, so when a parent can never be read (the key has no access to it), map the Linear project or the team of the sub-issue to import it.
- The run **stops before it reads Linear** when the team or a project is not found, with all the problems in one message. Make them first, or point the file at the ones you have. A Thrustq token that is refused, or one that can only read on a real run, stops it at the same place.
- A name in the file that no Linear team or project has is a **warning** (it is almost always a typo, and the issues would go to Triage instead). With `--team` the warning is off, because only the issues of those teams are read and a project of another team could not be told from a typo.

## What could not be mapped

The report ends with the counts of what Thrustq has no place for, for example:

```text
Linear data Thrustq has no place for (kept in the description header where it says so):
  Issues with an assignee: 3. Named in the header, nobody is assigned (the people of Linear are not users of Thrustq)
  Issues in a cycle: 1. In the header, the cycles of Linear are not recreated
  Similar-issue suggestions (each is on both issues): 2. In the header as text, Thrustq has no such relation
  Issues with a due date: 1. In the header, Thrustq has no due dates
  Labels in a label group: 2. Imported by their own name, the group is dropped
  Parent links that need a second level of sub-issues: 1. The parent is in the header only
```

Not imported at all (the script does not read them): attachments and link previews (GitHub pull requests, Figma), reactions, subscribers, issue history, SLAs, customer requests, documents, project updates and milestones, initiatives, views, templates. Draft issues are not imported. **Trashed issues are left out** and counted in the report: the script asks Linear for the trash flag of each issue (that Linear's list returns trashed issues at all is assumed, it was not tried). One that an earlier run imported before it was trashed stays in Thrustq.

## How it stays safe to repeat

It is the core's, as in [the GitHub guide](import-github.md#how-it-stays-safe-to-repeat), with Linear's identity:

- **The header, [who made the issue and its id](import-github.md#how-it-stays-safe-to-repeat), are the identity** (only the issues the token's person made, under an id a run of the script gives, count: repeat a run with a token of the same person). Before it writes, the script reads the issues of the workspace whose description starts with `Imported from Linear ENG-12 · https://linear.app/<workspace>/issue/ENG-12…` for this Linear workspace, and skips those. It adds only the comments that are missing, and the labels an imported issue lacks (it never removes one). The part of the link after the identifier is the slug of the title, which changes when the title does, so it is not compared: an issue renamed in Linear is not imported twice. An issue **moved to another team** gets a new identifier in Linear (`ENG-12` becomes `OPS-3`), and the next run would import it again: do not move issues between teams while you import. A **comment** is found by its first line, and also by the `#comment-…` part of its link, so renaming the issue (which changes the link) or the author does not make it look missing, to a run or to `--verify`.
- **Every write has an `Idempotency-Key`** (`linear-import-<hash of the workspace>-<item>`) made from the Linear workspace, the Thrustq workspace and the identifier or comment id, so a retry of a write that the server did run answers with the first result. Keys of issues and comments are the same in every run, so **one the API refused** (a `409`) **stays refused for 30 days**, without stopping the rest of a run; no issue or comment is sent into an archived project, so restoring one is enough (labels and relations are still sent there, and refused until then). Keys of labels and relations are new in every run ([why](import-github.md#how-it-stays-safe-to-repeat)). **Never change the key prefix after a real run.**
- **Pacing:** at most 50 writes a minute. A `429` waits for `Retry-After`; a network error or a `5xx` is retried up to 5 times. It stops at a `401` or `403`, and after 10 writes in a row that failed with a network error, a `5xx` or a `429`; what the API refuses (`400`, `404`, `409`, `422`) does not count. An imported issue is not updated by a later run ([the core's rules](import-github.md#how-it-stays-safe-to-repeat)).
- **Reading Linear** is paced by Linear: a rate limit (`429`, or the `RATELIMITED` error) waits for `Retry-After` or the reset time Linear sends, up to 5 times. Pages are small (20 issues, 25 comments) because Linear limits the cost of one query; a comment list or a label list that is longer is read to the end in follow-up queries.
- **What cannot be read.** A network error or a `5xx` is retried, and so is an answer with a GraphQL error (3 tries). Linear answers an error on a field that may not be empty (the state, the team, the comments, labels or relations) with no data for the whole page, so the script then asks for the issues of that page one by one, to find which it is. An issue that still has a field with an error, or whose further comments, labels or relations cannot be read (deleted meanwhile, a `404`), is **left out, not imported half**: a later run does not change an issue that is already there. It still counts in the [one level rule](#one-level-of-sub-issues), so its parent is top-level as it would be in a full import. Its sub-issues are made only if it is in Thrustq already, from an earlier run; else they are left out with it. So are the issues further down that would go where it goes; one that is top-level and has its own mapped Linear project, or is in another team that the mapping names, is imported. The rest is imported, the left-out ones are listed at the end with what Linear said, by a run and by `--verify`, and the exit code is `1`; run it again to get them. A refused key, a rate limit that does not end, or an error about the list of issues itself stops the read before anything is written.
- **Order:** a parent is made before its sub-issues, so `--limit N` never leaves a sub-issue without its parent.
- **A failure of one issue does not stop the run**: it is listed in the report, and a second run tries it again.
- **A key names one request** ([why](import-github.md#how-it-stays-safe-to-repeat)): a comment whose first line changed in the source (a renamed issue changes the link, or its author was renamed) is still recognised by the `#comment-…` part of its link and is not sent again. A comment whose first line was rewritten in Thrustq, the `#comment-…` link included, can be found only by its id. The run derives that id from the **person** of its token and the comment's key (as sent now, or before [#572](https://github.com/Hagrid862/Thrustq/issues/572)), so with a token of the person who imported it, the comment is found and not sent again. With **another person's** token the run cannot derive the id, and it adds the comment a second time.

## Check the result

`--verify` compares every issue with what the plan says it should be (title, description, status, priority, labels, parent, [project](import-github.md#an-issue-in-another-project), comments) and every [relation](import-github.md#relations) between two imported issues, and lists the differences; then it prints 20 issues with a parent or sub-issues, evenly spaced, as `ENG-12 → WEB-7: status, parent, Linear parent, labels, comments`, to open and check by hand. A row whose parent is `top-level` while `Linear parent` is shown is a link of the [one level rule](#one-level-of-sub-issues).

A run does not change an issue that is already there, so after an import made by an earlier version of the script ([before #583](https://github.com/Hagrid862/Thrustq/issues/583)) `--verify` can list differences that no run removes. Change them by hand or leave them:

- An issue in a `Duplicate` state was imported as Backlog and stays so: `status is backlog, expected canceled`.
- A name of a person with two spaces in a row, or a space at an end, is now written with single spaces: `description differs` for the issues whose header names them.
- An issue that was trashed after its import stays in Thrustq and is not checked, but its sub-issues now differ: `parent is WEB-7, expected none`, and for some `description differs`.
- A sub-issue that an earlier version placed without its parent's project (the parent could not be read, was not asked for, or its team is left out) is named as [in another project](import-github.md#an-issue-in-another-project): `project is API, expected Web app`.

## Secrets

- The Linear key goes only into the `Authorization` header of requests to `https://api.linear.app/graphql`, and the Thrustq token only into the `Authorization` header of requests to `THRUSTQ_URL`. Neither is in an argument, a file or a log: every line the script prints, and every error, is scrubbed of both. Use `read -rs` as above, or a password manager; do not put them in a `.env` of the repository.
- The script prints the identifiers of issues and the names of teams, projects and labels, never a title, description or comment.
- `THRUSTQ_URL` must be `https` (the token is sent to it), except for `localhost`. `LINEAR_API_URL` (only for the fake server below) follows the same rule.
- Revoke both keys when the import is done.

## Tests and the fake Linear server

Nothing in the tests or in CI calls Linear. `pnpm --filter @thrustq/import-linear test` (part of `pnpm check`) runs the whole command against **recorded fixtures**, served over HTTP by a **fake Linear server** (`src/fake-linear.ts`), into the core's in-memory Thrustq.

- **The fixtures** (`scripts/import-linear/fixtures/`) are the JSON of the GraphQL answers the script asks for: `workspace.json` (the organization and its teams), `issues-1.json` and `issues-2.json` (two pages of the `issues` connection, linked by `pageInfo.endCursor`) and `more-ENG-4-comments.json` (the rest of the comments of one issue). They are **hand-made**, not exported from an account: the shapes follow Linear's public GraphQL schema (an `Issue` with `identifier`, `state { name type }`, `priority` 0 to 4, `estimate`, `cycle { number name startsAt endsAt }`, `parent { identifier }`, `labels`, `comments`, and `relations` / `inverseRelations` of an `IssueRelation { type issue relatedIssue }`, where the types are `blocks`, `duplicate`, `related`), with the connection and `pageInfo { hasNextPage endCursor }` envelope of every list. The data covers the cases of the rules: a parent with two sub-issues, a three-level chain, a parent outside the import, a Triage state, an `In Review` state, a `Duplicate` canceled state, a label group, a bot and an external user as authors, a comment reply, an archived issue, an issue with no description, a title with non-ASCII characters, and a second page of issues and of comments. The first real run may show a field the fixtures do not have: say so, and the fixture grows with it.
- **The fake server** answers by the `operationName` of the request (`Workspace`, `Issues`, `IssueMore_comments`…), checks the `Authorization` key (a wrong one is a `401`), applies the `filter` of a team, and can answer with the rate limit error. It does not parse GraphQL: it is not Linear, it serves the recorded answers.
- **A local stack:** start the fake server, then run the commands above with its two values (a [local stack](setup.md) with a seeded workspace, and a `--mapping` file naming its team and projects; `scripts/import-linear/fixtures/mapping.json` names the test team `Core` with the projects `API` and `WEB`):

```bash
pnpm --filter @thrustq/import-linear fake-linear           # prints LINEAR_API_URL and LINEAR_API_KEY, keeps running
export LINEAR_API_URL=http://127.0.0.1:4410/graphql LINEAR_API_KEY=lin_api_FAKEFAKEFAKEFAKEFAKE00
THRUSTQ_URL=http://127.0.0.1:3407 node scripts/import-linear/src/main.ts --dry-run --mapping my-mapping.json
```

## For developers

`scripts/import-linear/` is a source on the [core](import-github.md#for-developers): `src/linear.ts` reads Linear (the GraphQL client with its rate-limit wait and the key scrubbed, the queries, paging, and the normalisation to plain shapes: relations are read from both `relations` and `inverseRelations`, and a person is a name); `src/plan.ts` is the pure part (state and priority rules, the header, the comment text, the project of an issue, the structure through `planStructure`); `src/source.ts` hands the plan to the core as an `ImportSource` (`linearSource`, with the keys `linear-import-…`, and the lines of [what could not be mapped](#what-could-not-be-mapped)); `src/main.ts` is the command, with the core's `runImport`, `runVerify` and `formatReport`. `src/fake-linear.ts` and `src/fake-linear-cli.ts` are the fake server.

## Open points

Decided here because the issue and the roadmap do not say; say so if one should differ:

1. **Triage state** (Linear's inbox state, type `triage`) is imported as **Triage** (#708): it shows in the team's triage queue, also while the queue is off for that team.
2. **Relations are both Thrustq relations and header text** ([#526](https://github.com/Hagrid862/Thrustq/issues/526)). The header keeps what the source said, also for an issue that is not imported and for `similar`, and a description of an earlier import stays as it was.
3. **Archived issues are imported** (Linear leaves them out of its list unless asked): an import that skipped them would lose closed work. They come with their state (Done or Canceled) and a header line `Archived in Linear <date>`.
4. **One Thrustq project per Linear project or team**, project first. The issue says "team or project"; where an issue's project and team are both in the file, the project wins.
5. **Same-named labels merge** across teams (Thrustq labels are per workspace, matched by name), and the first issue that has a label sets its colour. The group of a Linear label group is dropped.
6. A comment by a bot or an external user is named as Linear names it.
7. **The page sizes and the shape of the queries are not tried against Linear** (no account, [P17](../roadmap-post-mvp.md#decisions)): they follow its schema and its documented limits. The first real run is `--dry-run --limit 10`.
