# Import the GitHub issues into Thrustq

> Issue: [#407](https://github.com/Hagrid862/Thrustq/issues/407), part of the epic [#403](https://github.com/Hagrid862/Thrustq/issues/403) (plan Thrustq in Thrustq). The script is `scripts/import-github-issues/`. It is the minimum of #57; a general importer for Linear and Jira stays post-MVP.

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

# 3. The real run. It takes about 10 minutes: the API allows 60 writes a minute per token and the script stays under it.
node scripts/import-github-issues/src/main.ts

# 4. Run it again: it must say "0 created".
node scripts/import-github-issues/src/main.ts

# 5. Compare Thrustq with GitHub (read only token is enough) and list 20 issues with their links to check by hand.
node scripts/import-github-issues/src/main.ts --verify
```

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
| Closed as "not planned" or as a duplicate | Canceled |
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

### Open work moves with it

Planning moves to Thrustq on a date Nikodem sets ([#408](https://github.com/Hagrid862/Thrustq/issues/408), [how work is tracked](setup.md#how-work-is-tracked)). The work that is still open on GitHub, the deploy follow-ups #142 to #146, the decisions in #373 and the follow-up #391, is **imported by this script like every other issue**, as Todo (the dry run prints `would    #142 todo (sub-issue of #55)`, `would    #373 todo`, and so on). No separate step moves it, and nothing is closed or edited on GitHub by the import. After the run, find an issue by its GitHub number with `search_issues` (MCP) or the search of the web app: `Imported from GitHub #373` (look at the number in the header of the hit: the search matches words, so check it is the one you want). The header link goes back to the GitHub issue, which stays readable.

### One level of sub-issues

GitHub nests issues as deep as it likes. Thrustq has one level: an issue is top-level or the sub-issue of a top-level issue, in the same project. So an issue that has sub-issues of its own stays **top-level**, and its parent is only named in its header (`GitHub parents: #12 › #3`, nearest first). Every other link is kept: the native sub-issue link of GitHub, or a `Part of #N` line at the start of a body when there is none. The dry run and the report say how many links could not be kept (`Parent links GitHub has that Thrustq's one level cannot keep`).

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
- A sub-issue is always in its parent's project.
- The run **stops before writing anything** when the team or a project is not found, with all the problems in one message. Make them first, or point the file at the ones you have.

## How it stays safe to repeat

- **The header is the identity.** Before it writes, the script reads the issues of the workspace whose description starts with `Imported from GitHub #N · <url>` for this repository (the same `GET …/issues?q=` of the API), and skips those. It adds only the comments that are missing, found by their first line, and the labels an imported issue lacks (it never removes a label). So a run that stopped half way (a network error, a `429`, your laptop going to sleep) is finished by running it again, with no duplicate.
- **Every write has an `Idempotency-Key`** made from the repository and the GitHub number, so a retry of a write that the server did run answers with the first result instead of making a second issue ([retrying safely](api.md#retrying-safely-idempotency-key)).
- **Pacing:** at most 50 writes a minute (the limit is 60 per token). A `429` waits for `Retry-After`; a network error or a `5xx` is retried up to 5 times with a growing wait. After 10 failures in a row, or a `401` or `403`, it stops and the report says why.
- **Order:** a parent is made before its sub-issues, so `--limit N` never leaves a sub-issue without its parent.
- **Keys are safe for any text:** a label name with a space or an accent (`good first issue`) is hashed into its `Idempotency-Key`, since the API accepts only printable ASCII without spaces.
- **A failure of one issue does not stop the run**: it is listed in the report, and a second run tries it again.

## Check the result

`--verify` compares every issue with what the plan says it should be (title, description, status, labels, parent, comments) and lists the differences; then it prints 20 issues with a parent or sub-issues, evenly spaced, as `#GitHub → KEY: status, parent, GitHub parent, labels, comments`, to open and check by hand. A row whose parent is `top-level` while `GitHub parent` is shown is a link of the [one level rule](#one-level-of-sub-issues).

`gh issue list --state all --limit 1000 --json number --jq length` is the number the dry run prints under `In scope` (pull requests are not in it).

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

- `src/plan.ts` is the pure part (status, label colour, parent rule, header, description), `src/github.ts` reads GitHub with `gh api --paginate --slurp`, `src/thrustq.ts` is the API client (pacing, retries, `Idempotency-Key`, token scrubbing), `src/import.ts` is the run, `src/verify.ts` and `src/report.ts` are the check and the summary, `src/main.ts` is the command.
- Tests: `pnpm --filter @thrustq/import-github-issues test`. They are part of `pnpm check` (`pnpm test` runs every package), with a fake `gh` and a fake API; no network.
- The one thing the issue API lacked is creating a label: `POST /api/workspaces/{workspaceId}/labels` (`label.create`) was added for this script, through the mutation registry, with contract tests and in the [leak suite](leak-suite.md). See [the issue API](api.md#write).
