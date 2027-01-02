# Import the GitHub issues into Thrustq

> Issue: [#407](https://github.com/Hagrid862/Thrustq/issues/407), part of the epic [#403](https://github.com/Hagrid862/Thrustq/issues/403) (plan Thrustq in Thrustq). The script is `scripts/import-github-issues/`. It is the minimum of #57; a general importer for Linear and Jira stays post-MVP. To import another repository without a terminal, use [the Import page](import-in-app.md). Do not run this script over what that page imported: it does not recognize it.

A one-off, **idempotent** script that copies the issues of this repository (open and closed, with their comments, labels and parent links) into a Thrustq workspace. It reads GitHub with the GitHub CLI and writes to Thrustq **only through the [issue API](api.md)** with a personal access token: it never touches the database. Run it twice and the second run changes nothing.

## What you need

- Node 24 or newer, and `pnpm install` once in the repository.
- The [GitHub CLI](https://cli.github.com) logged in (`gh auth login`). The script holds no GitHub token: `gh` has its own login.
- A Thrustq token ([API tokens](api-tokens.md#make-a-token)): **Read only** is enough for `--dry-run` and `--verify`, **Read and write** for the real run. It is read from `THRUSTQ_TOKEN` only, never from an argument, and never printed.
- The team and projects of [the mapping](#the-mapping-file) must exist in the workspace.

## The commands

Run them from the repository root. `THRUSTQ_URL` is the address of the **web** domain (the API has no public domain in production, the web app forwards `/api/*`). It must be `https`, except for `localhost`.

```bash
export THRUSTQ_URL=https://thrustq.example.com
read -rs THRUSTQ_TOKEN && export THRUSTQ_TOKEN        # paste the token; it is not echoed and not in the shell history

# 1. Dry run: reads GitHub and Thrustq, writes nothing. Check the counts against `gh issue list --state all`.
node scripts/import-github-issues/src/main.ts --dry-run

# 2. A trial with the first 10 issues (a parent always comes before its sub-issues).
node scripts/import-github-issues/src/main.ts --limit 10

# 3. The real run. Count a minute for every 50 issues, comments and new labels: the API allows 60 writes a minute per token
#    and the script stays under it. This repository (313 issues and 358 comments in December 2026) takes about 15 minutes.
node scripts/import-github-issues/src/main.ts

# 4. Run it again: it must say "0 created".
node scripts/import-github-issues/src/main.ts

# 5. Compare Thrustq with GitHub (read only token is enough) and list 20 issues with their links to check by hand.
node scripts/import-github-issues/src/main.ts --verify
```

A run makes what is missing and **does not update what is already imported** ([below](#how-it-stays-safe-to-repeat)): an issue closed, renamed or edited on GitHub after it was imported keeps its status, title and description in Thrustq.

Options: `--dry-run`, `--verify`, `--limit N`, `--repo owner/name` (default: the repository of the current directory, from `gh`), `--workspace ID` (default: the workspace of the token's person), `--mapping FILE` (default: `scripts/import-github-issues/mapping.json`), `--sample N` (with `--verify`, how many issues to list, default 20), `--help`. The exit code is `0` when nothing failed and `1` otherwise.

A real run prints one line per issue (`created  #12 → WEB-7`, `skip     #12 is WEB-7`) and ends with a report: the GitHub counts, then issues, comments and labels created, skipped and failed, the new issues by project, and every failure with its message.

## What it makes

| GitHub | Thrustq |
| --- | --- |
| Pull requests | Left out. Only issues are imported (the report counts the pull requests it skipped) |
| Title | The title, cut at 255 characters |
| Body | The description, Markdown kept, after a header (below), cut at 100,000 characters |
| Open | Todo |
| Closed as completed (or with no reason) | Done |
| Closed as "not planned" | Canceled |
| Closed as a duplicate | Duplicate |
| Labels | The workspace's labels, with the same name (ignoring case). Missing ones are created, with the colour closest to the GitHub colour (red, orange, green, blue, purple) |
| Comments | Comments, oldest first. The authors are not Thrustq users, so each starts with `**@login** commented on 2026-12-01 · [GitHub](url)` |
| Parent and sub-issues | The parent link, see [one level](#one-level-of-sub-issues) |
| Assignees | In the header, as `@login`. Nobody is assigned in Thrustq |
| Created and closed dates | In the header: the API sets the dates of an issue to the moment it is made |

Every description starts with the header the importer finds its own issues by:

```markdown
Imported from GitHub #42 · https://github.com/Hagrid862/Thrustq/issues/42

- Opened 2026-12-01 by @someone
- Closed 2026-12-09
- GitHub parents: #12 › #3
- Assignees: @someone

---

(the body of the GitHub issue, unchanged)
```

**Imported text mentions nobody.** Every importer writes a `mention:` link scheme in a source's text as `Mention:` (in descriptions and comments), which is only text and not a [mention](../roadmap-post-mvp.md#decisions): nobody is notified, and the rest stays as it was.

### Open work moves with it

Planning moves to Thrustq on a date Nikodem sets ([#408](https://github.com/Hagrid862/Thrustq/issues/408), [how work is tracked](setup.md#how-work-is-tracked)). The work that is still open on GitHub, for example #143, #146 and the pixel comparison left in #373, is **imported by this script like every other issue**, as Todo (the dry run prints `would    #143 todo (sub-issue of #55)`, `would    #373 todo`, and so on). No separate step moves it, and nothing is closed or edited on GitHub by the import. After the run, find an issue by its GitHub number with `search_issues` (MCP) or the search of the web app: `Imported from GitHub #373` (look at the number in the header of the hit: the search matches words, so check it is the one you want). The header link goes back to the GitHub issue, which stays readable.

### One level of sub-issues

GitHub nests issues as deep as it likes. Thrustq has one level: an issue is top-level or the sub-issue of a top-level issue, in the same project (a sub-issue [mapped to another project](#the-mapping-file) stays top-level). So an issue that has sub-issues of its own stays **top-level**, and its parent is only named in its header (`GitHub parents: #12 › #3`, nearest first). Every other link is kept: the native sub-issue link of GitHub, or a `Part of #N` line at the start of a body when there is none. A native parent in another repository is not followed. The dry run and the report say how many links could not be kept (`Parent links GitHub has that Thrustq's one level cannot keep`).

An issue that is already a sub-issue in Thrustq keeps that, also when it got a sub-issue of its own on GitHub since. The new sub-issue cannot go under it, so it is made **top-level**, in the same project, with its parents in its header, and the report counts the link as lost. `--verify` lists the older issue's parent as different.

### The mapping file

`scripts/import-github-issues/mapping.json` says where a top-level issue goes. Edit it before the run:

```json
{
  "triageTeam": "Thrustq",
  "projects": { "backend": "Backend", "frontend": "Frontend", "infra": "Infra" }
}
```

- `projects` maps a GitHub label (any case) to the **name or prefix** of a Thrustq project. The first label listed here that an issue has picks its project.
- Every other top-level issue goes to the **Triage** project of the team named in `triageTeam`.
- A sub-issue goes with its parent, unless its own label names **another** project than the one its parent is in. Then it is made a top-level issue in its own project (the parent is named in its header), the dry run says so line by line, and the report counts it. A sub-issue an earlier run left under its parent is not moved: the run warns about it. A sub-issue made top-level because it has sub-issues of its own, with no label of the mapping, goes where its parent goes.
- The run **stops before writing anything** when the team or a project is not found, with all the problems in one message. Make them first, or point the file at the ones you have.

## How it stays safe to repeat

- **The header, who made the issue, and its id are the identity.** Before it writes, the script reads the issues of the workspace whose description starts with `Imported from GitHub #N · <url>` for this repository (the same `GET …/issues?q=` of the API), and skips those **that the token's person made, under an id a run of the script gives that issue** (the API derives it from the person and the key, below). An issue of the token's person that only had the header typed or copied into it, before the first run too, is left alone with a warning. An issue with that header made by somebody else is left alone (no comment, label or relation is added to it), the run prints a warning, and the import makes its own (if that issue already has the id the import would use, the issue and its sub-issues are listed as failed instead, and nothing is written to it). So run every repeat with a token of **the same person**: with another person's token every issue of the first run is somebody else's, and is made a second time (try `--dry-run` first). GitHub does not tell `--repo Owner/Name` from `owner/name`, and neither does the script: it uses the spelling GitHub writes, and knows the ids of a run that used another one by the spelling in its header. It adds only the comments that are missing, found by their first line among the comments of the token's person, and the labels an imported issue lacks (it never removes a label). An issue or comment whose header or first line was rewritten in Thrustq is still found by the id the API derives from the person and the key. So a run that stopped half way (a network error, a `429`, your laptop going to sleep) is finished by running it again, with no duplicate.
- **What is imported is not updated.** The script cannot tell a change on GitHub from one made in Thrustq, so writing the GitHub status, title or description again could undo work done in Thrustq (reopen what was closed there). The report counts the imported issues that differ from GitHub in title, description, status or priority and names the fields on their `skip` lines, and [`--verify`](#check-the-result) lists them. Change them in Thrustq. New comments and missing labels are still added.
- **Every write has an `Idempotency-Key`**, so a retry of a write that the server did run answers with the first result instead of writing twice ([retrying safely](api.md#retrying-safely-idempotency-key)). The key of an **issue** or a **comment** is made from the repository, the workspace and the GitHub number and is the same in every run: so the run finds what it made by the id the API derives from the key, and the API cannot make it twice. In the rare case that another person's row already has that id, the API uses another one that the script cannot work out. A run still finds such an issue (it warns that the import did not make it, then the API's answer names it and it is skipped), but `--verify` says it is not in Thrustq. The workspace is in the key because the API keeps keys for the person: without it, a real run after a trial in another workspace would get `404` for 30 days. The key of a **label**, of a label added to an issue and of a [relation](#relations) is new in every run: Thrustq cannot make those twice, and a fixed key would repeat an old refusal.
- **Runs before [#572](https://github.com/Hagrid862/Thrustq/issues/572) made the keys without the workspace.** What they made is found by the id the API derives from the old key, and their comments also by the first line, so nothing of theirs is made twice, with two exceptions. A comment of such a run that was deleted in Thrustq is added again, once. And an **issue of such a run that has since moved to a team or private project the token's person can't see is made a second time**: the API answers for it as for an issue that does not exist, and the old key, which names no workspace, cannot tell it from one made by a trial elsewhere. The token of a workspace **owner** does not have this, since an owner sees every team and project: use one if issues have moved.
- **No issue or comment is sent into an archived project.** The API stores what the rules of a write refuse under its key, as it stores a success, and repeats it for 30 days. So a sub-issue of an imported issue in an archived project, and a comment on one, are not sent: they are listed as failures, and a run after the project is restored makes them. A refusal that was stored all the same (the project was archived while the run was going, or an earlier version of the script sent the write) lasts until the API forgets the key, 30 days after the first try. A new token does not help, the key belongs to the person. What is refused before the write runs (a token that can only read, a body that is not valid, an issue the person can't see) is not stored. A label added to an issue and a relation are still sent there and refused; their keys are new in every run, so a run after the restore makes them.
- **An issue moved out of the token person's sight** (a team or private project they are not in) after a run made it is not made again (but see the runs before #572, above). A later run lists it as a failed issue (`404`, and `409` once the API has forgotten the key).
- **A comment deleted in Thrustq is not brought back.** A later run lists it as a failed comment (`404`, and `409` once the API has forgotten the key), so the run exits with `1`, and goes on with the rest. If its text has changed on GitHub since, the API answers `422` while it remembers the key, and the comment is counted as skipped.
- **Pacing:** at most 50 writes a minute (the limit is 60 per token). A `429` waits for `Retry-After`; a network error or a `5xx` is retried up to 5 times with a growing wait. Reads are not paced: a run with many issues to make can meet the person's limit of 600 requests a minute, and then waits.
- **When it stops:** at a `401` or `403`, and after 10 writes in a row that failed with a network error, a `5xx` or a `429`. A write the API refuses (`400`, with the field it is about; `404`; `409`; `422`), one the script does not send, and the sub-issues of an issue that was not made are listed as failures and do not count towards the 10, nor start the count again, so they never keep the other issues from being made.
- **Order:** a parent is made before its sub-issues, so `--limit N` never leaves a sub-issue without its parent.
- **Keys are safe for any text:** a label name with a space or an accent (`good first issue`) is hashed into its `Idempotency-Key`, since the API accepts only printable ASCII without spaces.
- **A failure of one issue does not stop the run**: it is listed in the report, and a second run tries it again.
- **A key names one request.** A run that sends the key of an issue or comment with another text (the source changed since a write whose result the run does not find: a comment deleted in Thrustq, or a run alongside this one) is answered `422 idempotency_key_reused` ([api.md](api.md#retrying-safely-idempotency-key)). The script takes what the API says the first request made as there already (skipped, not created). A `422` that names nothing (the first try was refused, and the text has changed since) is listed as a failure and can be made once the API forgets the key, 30 days after the first try. Such a comment does not stop the run either.

## Check the result

`--verify` compares every issue with what the plan says it should be (title, description, status, labels, parent, [project](#an-issue-in-another-project), comments) and lists the differences (after a change on GitHub or in Thrustq there are some: [a run does not update](#how-it-stays-safe-to-repeat)); then it prints 20 issues with a parent or sub-issues, evenly spaced, as `#GitHub → KEY: status, parent, GitHub parent, labels, comments` as they are in Thrustq, to open and check by hand. A row whose parent is `top-level` while `GitHub parent` is shown is a link of the [one level rule](#one-level-of-sub-issues).

`gh issue list --state all --limit 1000 --json number --jq length` is the number the dry run prints under `In scope` (pull requests are not in it).

### An issue in another project

A run never moves an issue, so one that an earlier run made in the wrong project stays there (that run had a wrong parent, or could not read something above the issue), as does one you moved on purpose. A run warns about each (`warning: #12 (API-3): project is API, expected Web app: it is left there, move it by hand`) and counts it as different, and `--verify` lists it. The project expected is the one the mapping or the parent gives now. An issue that neither places starts in Triage and is not checked, as moving issues out of Triage is what Triage is for. When the parent, or an issue further up, cannot be read and the issue has no mapping of its own, its project cannot be told: a run warns (`… cannot be read: it is left there, check that it belongs there`) without counting it as different, and `--verify` lists it apart, under `Project not checked`, which does not fail the check.

## Secrets

- The token goes only into the `Authorization` header, and into no argument, file or log. Every line the script prints is scrubbed of it as well. Use `read -rs` as above, or a password manager; do not put it in a `.env` of the repository.
- The script prints no GitHub data that is not a public issue's number, and no token. The GitHub CLI's own login stays in its keychain.
- `THRUSTQ_URL` must be `https` (the token is sent to it), except for `localhost`.
- Revoke the token on the **API tokens** page when the import is done.

## Try it on a local copy first

The issue asks for a run on a copy before production. With a local stack ([setup](setup.md)):

```bash
docker compose up -d --wait
set -a; source .env; set +a
pnpm --filter @thrustq/api migrate
pnpm --filter @thrustq/api seed            # a workspace with teams, projects and people
pnpm --filter @thrustq/api build && PORT=3407 node apps/api/dist/main.js &
```

Make a **Read and write** token for the seeded owner on the **API tokens** page (sign in on the web app as the seeded owner), then run the commands above with `THRUSTQ_URL=http://127.0.0.1:3407` and a `--mapping` file that names the seed's team and projects.

## For developers

The importer has two parts. **`scripts/import-core/`** (`@thrustq/import-core`, [#452](https://github.com/Hagrid862/Thrustq/issues/452)) is everything every importer needs, and knows nothing of GitHub. **`scripts/import-github-issues/`** is the GitHub source on top of it. Linear ([`scripts/import-linear/`](import-linear.md#for-developers), [#454](https://github.com/Hagrid862/Thrustq/issues/454)) is a second source, and Jira ([`scripts/import-jira/`](import-jira.md#for-developers), [#458](https://github.com/Hagrid862/Thrustq/issues/458)) is a third.

### What the core does

| File | What it holds |
| --- | --- |
| `client.ts` | The API client: the token only in the `Authorization` header and scrubbed from every message, pacing under the write limit (50 writes a minute), a `429` waits for `Retry-After`, a network error or `5xx` is retried up to 5 times with a growing wait, `idempotencyKey(prefix, scope, item)`, `parseBaseUrl`, `checkToken` |
| `text.ts` | The limits of the API, `clip`, `labelColor`, the mapping file (`parseMapping`), and the header that is the identity: `headerLine(source, id, url)` and `parseHeader(source, description)` |
| `adf.ts` | `adfToMarkdown(adf)`: Jira's description format (ADF) to the Markdown Thrustq shows, and a list of what it lost ([below](#adf-to-markdown)) |
| `structure.ts` | `planStructure`: the [one level rule](#one-level-of-sub-issues), parent before sub-issues, loops broken |
| `source.ts` | The interface a source implements (below) |
| `relations.ts` | `planRelations`: the relations the issues list, each once, in the form Thrustq stores them |
| `run.ts` | `prepare` and `runImport`: workspace, team and projects of the mapping, what is already there, labels, issues, comments, then the relations, the report, and [when it stops](#how-it-stays-safe-to-repeat) |
| `verify.ts`, `report.ts` | `runVerify` (`--verify`) and the text of the report |
| `test-support.ts` | `FakeThrustq`, an in-memory stand-in for the issue API, for the tests of a source |

### Add a source

A source reads its own system with its own credentials (never stored, never printed), and hands the core one **`ImportSource`** (`import-core/src/source.ts`). The core never reads the source. It needs:

| What | How |
| --- | --- |
| `name` | As in the header: `Linear` gives `Imported from Linear ENG-42 · <url>` |
| `keyPrefix`, `scope` | The first part of every `Idempotency-Key`, and what the issues come from (the repository, a team). The key is `<keyPrefix>-<12 hex of the scope>-<item>` (the core adds the workspace to the scope, and an id of the run for the [writes that are safe to send again](#how-it-stays-safe-to-repeat)): another source or scope never shares a key. **Never change a prefix after a real run**: a retry would no longer find the earlier write |
| `issues` | The issues to make, **a parent before its sub-issues** (`planStructure` gives that order). Each is a `PlannedIssue`: `ref` (its id in the source, stable), `title`, `description` (starts with `headerLine(...)`), `status` (`backlog`, `todo`, `in_progress`, `in_review`, `done`, `canceled`, `triage`, `duplicate`), `statusName` and `estimate` (optional: a source with its own [statuses and estimates](import-linear.md#statuses-estimates-and-threads)), `priority` (leave it out when the source has none: the key is then not sent), `labels` (name and one of the five colours), `parentRef`, `projectKey` (a key of `mapping.projects`, or null: Triage, or the parent's project; a sub-issue whose key names another project than its parent's is made top-level), `comments` (oldest first), `relations` (optional, [below](#relations)) |
| `droppedLinks` | The parent links the one level rule could not keep (only counted in the report) |
| `labelOf(ref)`, `refOfHeader(description)` | How a person names an issue (`#42`), and the ref a description's header is the import of (`null` when the header is not of this source and scope: this is how a run finds what an earlier run made, on an issue under an id a run gives) |
| `scopeOfHeader(description)` | Optional: how that header spells `scope`, when an earlier run may have made its keys of another spelling (GitHub's `Owner/Name`) |
| `summary` | The report line about what the source had |

A comment is a `PlannedComment` with `id`, `body` and a `marker`: the first line of `body`. The run adds a comment only when no comment of the issue starts with its marker, so the marker names the author and the date (the author is not a Thrustq user). Where the source lets the author's name or the link change, `markerPattern` (`commentLinePattern`) also takes any first line with the comment's unchanging link; Linear and Jira do this. A source with threads gives a reply the `parentId` of the first comment of its thread (Linear).

Then a source needs a command like `scripts/import-github-issues/src/main.ts`: read the token from `THRUSTQ_TOKEN` (`checkToken`) and the address from `THRUSTQ_URL` (`parseBaseUrl`), make a `ThrustqClient`, call `preflight` before a source that takes long to read (it checks the token, its scope, the team and the projects), build the source, call `runImport(source, options, { client, mapping, out })` (or `runVerify(await prepare(source, options, deps), n)`), print `formatReport` and exit `1` when `hasFailed`. Ground rules from [P17](../roadmap-post-mvp.md#decisions): a source is built and tested on **recorded fixtures**, so no account is needed to build it, and nothing here calls a live service in a test.

### Relations

A source can list the relations of an issue in `PlannedIssue.relations`: `{ type, ref }`, where `type` is how **this** issue reads it (`blocks`, `blocked_by`, `related`, `duplicate_of`, `duplicated_by`) and `ref` is the other issue. Both ends may list the same relation; the core makes it once. Linear and Jira use this ([#526](https://github.com/Hagrid862/Thrustq/issues/526)), GitHub lists none.

- **When:** after all the issues of the run, so a relation may point at an issue made later than the one that lists it. It is written with `POST /api/issues/{id}/relations` ([the API](api.md#relations)).
- **Which:** both issues must be in Thrustq, made now or by an earlier run of the same source and scope. Otherwise (the other issue is outside the import or the `--limit`, or it failed) the report counts it as `not made (the other issue is not in Thrustq)`, and a later run that has both makes it.
- **Repeat:** a relation an imported issue already has is skipped. The `Idempotency-Key` is `<keyPrefix>-<12 hex of the scope>-r-<type>-<from>-<to>-<id of the run>` (hashed when too long for the key): a relation that was refused is tried again by the next run, and one that was removed in Thrustq is made again.
- **Refusals:** a relation the API refuses (`400`, `404`, `409`) is listed as a failure and does not count towards the 10 failures in a row that stop a run, so the relations after it are still made.
- **`--verify`** lists a relation as missing when both issues are there and the relation is not. A relation added by hand is not a difference, and the import never removes one. A `duplicate_of` relation does not change a status: the status is the one the source plans.

### The GitHub source

- `src/github.ts` reads GitHub with `gh api --paginate --slurp`; `src/plan.ts` is the pure part (status, the header and comment text, the `Part of #N` line, the structure through `planStructure`); `src/source.ts` hands the plan to the core as an `ImportSource` (`githubSource`); `src/import.ts`, `src/verify.ts`, `src/report.ts` and `src/thrustq.ts` are the core's `runImport`, `runVerify`, `formatReport` and client with the GitHub settings (`gh-import` keys, the `GitHub` header); `src/main.ts` is the command.
- Tests: `pnpm --filter @thrustq/import-core test` and `pnpm --filter @thrustq/import-github-issues test`. Both are part of `pnpm check` (`pnpm test` runs every package), with a fake `gh` and a fake API; no network. The core's own tests cover pacing, retries, the header, the idempotency key, the structure rule and a whole run with a source that is not GitHub.
- The files of the core are imported by relative path (`../../import-core/src/index.ts`), not as a package dependency: Node strips the types of a `.ts` file only outside `node_modules`, and these scripts run straight from the source.
- The one thing the issue API lacked is creating a label: `POST /api/workspaces/{workspaceId}/labels` (`label.create`) was added for this script, through the mutation registry, with contract tests and in the [leak suite](leak-suite.md). See [the issue API](api.md#write).

### ADF to Markdown

Jira Cloud returns descriptions and comments as ADF, a JSON tree. `adfToMarkdown(adf)` in `import-core/src/adf.ts` ([#455](https://github.com/Hagrid862/Thrustq/issues/455)) is the pure converter the Jira source ([#458](https://github.com/Hagrid862/Thrustq/issues/458)) uses. It takes the document (the object, or its JSON text) and returns `{ markdown, losses }`. It never throws and never calls anything: the same document gives the same text. `losses` lists, once each and in the order met, what the Markdown no longer says; an importer can count them in its report. The text is not cut here: the importer clips it to `TEXT_MAX` as it does for any description.

| ADF | Markdown | Loss noted |
| --- | --- | --- |
| `paragraph`, `text`, `hardBreak` | paragraphs, a `\` line break (a space inside a heading or a table cell); an empty paragraph is dropped | |
| `heading` (1 to 6) | `#` to `######` | |
| `strong`, `em`, `strike`, `code` marks | `**`, `*` (`_` next to a bold neighbour, so `***` is never written), `~~`, a code span (its fence is longer than any backticks inside) | |
| neighbours that share `strong`, `em` or `strike` but differ in other marks (bold, then bold and italic, with no space) | one span with the other marks inside, `**Hello*World***`, never `**Hello****_World_**` (the renderer would show the asterisks) | |
| an address written as plain text: `http://` and `https://`, `www.`, an e-mail with an underscore | `[address](target)`, the text escaped and the target as written, so `https://x.test/a_b?x=1&y=2` links to itself. The renderer would link it too, but with the backslashes of the escaping inside the target. The address ends where the renderer ends it: at a space or `<`, without the closing `.,:;!?'"*_~]` and a `)` that has no `(` (a `www.` target is `https://`). In a run that is no valid address (`www.x.test[`) every `www.` and `https:` gets a backslash and none is written as a link (an e-mail with an underscore in it still is); a `!` before a link gets one too, so it does not become an image | |
| `link` mark | `[text](url)` for `http:`, `https:` and `mailto:` only; the address is normalised and `(`, `)`, `<`, `>`, backticks and spaces are percent-encoded | other schemes (`javascript:`, `data:`, `file:`, a relative address): the text stays, the link goes |
| `bulletList`, `orderedList` (with `order`), nested | `-` and `1.` lists, nested by indentation | |
| `taskList`, `taskItem` | `- [ ]` and `- [x]` | |
| `decisionList`, `decisionItem` | a bullet list | |
| `codeBlock` | a fenced block, the language kept when it is plain letters, digits, `_`, `+` or `-`. In a table cell, which holds one line, a code span (the lines joined by a space, no language) | in a cell: `code block in a table cell written as inline code` |
| `blockquote` | `>` quote | |
| `panel` | a quote (its type, `info`, `warning`, ..., is dropped) | `panel shown as a quote` |
| `rule` | `---` | |
| `table`, `tableRow`, `tableHeader`, `tableCell` | a GFM table. A first row of header cells is the header; with none the header row is empty. A cell is one line (its paragraphs joined by a space, a `\|` for a pipe; a pipe that code already has a backslash before gets two more, so it cannot end the cell) | `merged table cells split` (a `colspan` becomes empty cells, a `rowspan` is lost); `backslash added before a pipe in a table cell`; `table with too many empty cells, written without its rows and columns` and `table inside a table cell, written without its rows and columns` (see below) |
| `mention` | the plain text `@Name`. Not a `mention:` link ([P9](../roadmap-post-mvp.md#decisions)): the author of a Jira mention is not a Thrustq user, and the account id is never written | |
| `emoji` | the character, else its `:short_name:` | |
| `date` | `YYYY-MM-DD` (UTC) | |
| `status` | its text | |
| `inlineCard`, `blockCard`, `embedCard` | a link to its address, when it is `http`, `https` or `mailto` | `<type> without an address dropped` (`inlineCard`, `blockCard` or `embedCard`; also for an unsafe address) |
| `mediaSingle`, `mediaGroup`, `media`, `mediaInline`, `caption` | a file of Jira (an attachment: the importer does not copy files) is the line _Attachment not imported: name_ (inside a line, a space keeps it apart from a letter); an external image is a link, never an image; a caption is a paragraph | `attachment not imported` |
| `expand`, `nestedExpand` | the title in bold, then the content (the folding is lost) | |
| `layoutSection`, `layoutColumn` | the columns one after the other | |
| `extension`, `bodiedExtension`, `inlineExtension` (macros) | the `text` of the macro, or its content | `macro "<key>" read as text` |
| `strong`, `em` or `strike` where the renderer could not open or close the mark (next to a letter on one side and a punctuation mark on the other, as in `x**(a)**y`; if a mix of marks would still leave one showing as text, the whole line loses its bold, italic and strike) | the text without the mark | `emphasis dropped next to a letter and a punctuation mark` |
| other marks (`underline`, `textColor`, `subsup`, `backgroundColor`, `annotation`, ...) | the text without the mark | `mark "<type>" dropped` |
| any other node | its content as blocks or inline text, else its `text`, `title`, `url` or `alt` attribute. A paragraph or another block found inside a line gets a line of its own, so its words do not run into the next ones. A `content` that is not a list is read as empty | `node "<type>" read as text` |
| not an ADF document (a string that is not JSON, a node that is not `doc`) | empty text | `not an ADF document` |

What the output never holds, so the [safe renderer](../../apps/web/components/markdown.tsx) shows it as written: raw HTML or an entity (`<`, `&` and the characters Markdown reads as syntax are escaped, so a word of the document is never a tag or a link), an image, a footnote, a `mention:` link, or a link to anything but `http`, `https` or `mailto`. A line that would start a heading, list or quote gets a backslash, and a line never starts with four spaces. Nesting deeper than 40 levels is written flat (`nesting too deep, written without the deeper levels`): the words, marks, links, dates, line breaks and task checkboxes stay, the indentation, list bullets and quote marks of those levels do not. A table is padded to its widest row, so one whose rows times columns are more than 1,000 and more than 4 for each row and cell it has is written as the content of its cells, one block after another (`table with too many empty cells, written without its rows and columns`). By this rule a table with no merged cells and rows of the same length is never flattened; a merged cell counts as one, so a large table of wide merged cells can be. Apart from that rule, a table inside a table cell is always written the same way, as the words of its cells (`table inside a table cell, written without its rows and columns`), whatever its size.

Tests: `import-core/src/adf.test.ts` runs one hand-made, Jira-shaped document per node and mark (`adf.fixtures.ts`, each with its Markdown, its losses and what the renderer shows of it), plus hostile and broken input. `apps/web/components/markdown-adf.fuzz.test.tsx` renders 4,000 random paragraphs (fixed seed) and checks that only their words show, with the marks of the ADF when no emphasis is reported as lost. `apps/web/components/markdown-adf.test.tsx` renders every fixture through the real `Markdown` component and checks the words, the elements and the links. No fixture was fetched from Jira, and no test calls it.
