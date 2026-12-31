# GitHub App: plan

A GitHub App next to the [repository webhook](../guides/github.md) (#693), which stays as it is. Reference: [Linear's GitHub integration](https://linear.app/docs/github). Guide for owners: [docs/guides/github-app.md](../guides/github-app.md).

## Scope

In: register the app from Thrustq (manifest flow), install it and pick repositories, two-way issue sync (title, description, open/closed, labels, assignee, comments), one linkback comment on a pull request or commit that names an issue, review and check status on the issue, the existing linking and status automation fed by the app's deliveries, "Connect GitHub account" for each member.

Out: code review in the app, `{TEAM}-NEW`, magic words in pull request comments, a "ready for merge" automation, priority, sub-issues, milestones and GitHub Projects, importing old issues ([import guide](../guides/import-github.md) does that), one app shared by many workspaces.

## Decisions

**Off by default.** `GITHUB_APP=on` turns the feature on for a server ([guide](../guides/github-app.md#turning-it-on)). The check is in the API: a guard on the module's controllers, and in the job. The web app only follows what the API answers.

**One app per workspace.** An owner registers it with the manifest flow; its id, private key, client secret and webhook secret are stored in the database. No app is shared between workspaces: whoever owns an app on GitHub holds its private key and could read every installation of it, so a shared one would let one workspace reach another's repositories. The app is private (`public: false`): it can be installed only on the account that owns it (personal, or the organisation chosen before registering).

**Installations are read with the app's own JWT** (`GET /app/installations`), never taken from the redirect's `installation_id`, which anyone can write. The setup URL only brings the person back.

**Permissions:** metadata read, contents read (push events, commit comments), issues write, pull requests write (linkback), checks read, commit statuses read. **Events:** pull_request, pull_request_review, push, issues, issue_comment, check_suite, status, repository (and installation and installation_repositories, which every app gets).

**Sync is reconciliation, not event replay.** A delivery or a change in Thrustq only marks an issue dirty. One background job at a time (across instances) reads both sides and merges each field three ways. It keeps what it last saw on **each side separately** (`CRLF`, a cut description or a rewritten mention must not read as a change made on GitHub):

| Since last time | Result |
| --- | --- |
| Neither side changed | Nothing |
| One side changed | Written to the other |
| Both changed the same field | Thrustq wins: GitHub keeps an edit history, an overwritten Thrustq text would be gone |

Thrustq wins in a one-way sync too: a field changed here is never overwritten from GitHub. A description longer than GitHub takes is not brought back either (an edit of its cut copy would cut it here), and a label longer than 50 characters stays in Thrustq. The sync says so in Settings.

So an echo of our own write changes nothing (loop protection does not depend on who sent the event), and a redelivered or late event changes nothing. Before creating something on GitHub a mapping row is written, and what the app creates carries a hidden marker, so a run that died in between finds it instead of making it twice. GitHub never retries a delivery, so every ten minutes each sync also asks GitHub what changed since the last look. No transaction is open during a request to GitHub. A marked row is taken on a lease, so a process that dies leaves it marked. An installation that hits GitHub's rate limit is not asked again before the time GitHub gives. An issue GitHub no longer shows is unlinked only when its repository is still there, under the same name, with issues on. Labels and assignees are changed by add and remove, so values only GitHub has stay.

**Field mapping.** Title and description as they are (mentions become plain names; the description is cut to GitHub's 65,536 characters on the way out). Status: Done is closed *completed*, Canceled and Duplicate are closed *not planned*, every other status is open; a reopened issue becomes To Do. A change between two open statuses sends nothing. Labels by name, case aside: a label missing on GitHub is created there, a GitHub label Thrustq does not have is **not** created. Assignee: only members who connected their GitHub account (matched by GitHub's numeric user id); other assignees are left alone. Priority is not synced.

**Comments belong to the side that wrote them.** The other side holds a copy. An edit to the original is copied over; an edit to a copy stays where it was made until the original changes again. Deleting a copy does not delete the original (nor bring the copy back). Deleting the original deletes the copy. A comment written on GitHub shows its author's login and "via GitHub" unless that account is a connected member.

**Which issues sync.** A sync joins one repository to one project (and so to its team). Only issues **created after** it was turned on: nothing that exists on either side is touched. Direction is *GitHub → Thrustq* or *two-way*. A repository is in one sync; a project has at most one two-way sync. **On a public repository only issues opened by an owner, member or collaborator of it are brought over** (as the webhook ignores outsiders), and a sync brings at most 60 new issues and 300 comments an hour. Comments on an issue that is synced are copied from anyone. Moving an issue to another project, or removing a sync, unlinks: both issues and their comments stay where they are. A database trigger marks the move, so an issue moved away and back before the job ran is unlinked too, and an issue that was ever in another project is never published. An issue that came from GitHub is never published to a repository, also after its sync is removed.

**Privacy.** A two-way sync cannot be made on a private project or a project of a private team. If one becomes private, or a private repository becomes public, the whole sync pauses and Settings says why (an owner resumes the second case). What is written in Thrustq while a sync is paused for privacy is never sent, not even after it runs again; a database trigger holds the sync the moment its project or team turns private, so a time shorter than a run of the job counts too. A field changed in that time is not overwritten from GitHub either, until it is changed again in Thrustq (which sends it). A repository that was taken from the installation and given back is asked about (name, visibility) before anything is sent to it. The linkback comment names the issue ID and link; the title only when the repository is private (as GitHub says just before it is posted) and the issue's project and team are public. An issue that moved into a private project is left out: its new ID would say where it went. Issue IDs a person typed into a synced text are sent as typed.

**Who acts.** Writes into Thrustq are made through the ordinary mutations, as the owner who connected the app, marked "via GitHub". Text from GitHub notifies no mention and makes no issue relation. If that owner stops being one, the app is paused until another owner takes it over (as the webhook is).

**Existing webhook.** Both paths run the same code and links are keyed by repository and number, so a repository with both is safe; the guide says to remove the old webhook.

## Security

| Threat | Answer |
| --- | --- |
| Forged delivery | `X-Hub-Signature-256` over the raw body, constant time, per app; unknown app and bad signature answer alike; the existing rate limits |
| Replayed delivery | Sync deliveries only mark things dirty; linking keeps its `updated_at` check |
| Leaked key or secret | Encrypted at rest (AES-256-GCM, key derived from `SIGN_IN_CODE_SECRET`, bound to the row and field); never returned by the API, logged or sent to the client |
| Long-lived GitHub tokens | App JWT lives under 10 minutes; installation tokens (1 hour) are kept in memory only, asked for one repository; a member's user token is used once to read their login and then dropped |
| CSRF on the manifest and account redirects | Random single-use `state`, stored hashed, bound to the person, the workspace and the purpose, expiring; the web page posts the code with the session and Origin check |
| Outsiders on a public repository | Their issues are not imported; their pull requests and reviews count as for the webhook |
| Server-side request forgery | API addresses come from operator configuration and validated names, never from a payload |
| Another workspace | Every delivery and job resolves issues only among the workspace of its app |
| Members acting as owners | Registering, syncs and removal are owner-only, session only (no API token) |
| Hostile text from GitHub | Stored as Markdown and rendered by the safe renderer (no remote images fetched by anything new); creates no relations and notifies no mentions |

## Data

New tables: `github_app`, `github_state`, `github_account`, `github_sync`, `github_synced_issue`, `github_synced_comment`, `github_linkback`. A changed `SIGN_IN_CODE_SECRET` makes the stored key unreadable: the app has to be removed and registered again. New synced entity `issue_github` (the badge on an issue), so tabs of an older build skip it. New nullable columns: `comment.external_author`, review and check status on `issue_git_link` and `github_pull_request`.
