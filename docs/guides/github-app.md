# GitHub App

A GitHub App of your own for one workspace. It adds to the [repository webhook](github.md) what a webhook can't do: two-way issue sync, a comment on pull requests and commits that links their issue, and checks and reviews on the issue. Why it is built this way: [the plan](../architecture/github-app.md).

## Turning it on

The app is **off** unless the server has `GITHUB_APP=on` (on the `api` service). While it is off:

- Its routes answer `404`, the webhook included, whatever is stored.
- Its background job does nothing and has no schedule, so nothing is sent to or read from GitHub.
- **Settings → Integrations** and **Profile** show nothing of it.

Turning it off again keeps what was stored: apps, syncs and connected accounts, and an issue that was synced still shows **Synced with owner/repo#12**, although nothing is sent meanwhile. After it is on again the syncs go on, and what was written in Thrustq in between is sent (except while a sync was paused for [privacy](#privacy)). To stop for good, **Remove app** before turning it off.

## Requirements

- Thrustq at a public **https** address (`PUBLIC_APP_URL`). GitHub must reach it, so the app can't be registered from `localhost`.
- An owner of the workspace, and a GitHub account or organization that may register apps.

Nothing else to configure on the server: the app's keys are made by GitHub during registration and stored encrypted in the database. `GITHUB_API_URL` and `GITHUB_WEB_URL` ([setup](setup.md#production-variables)) are only for another GitHub server.

## Set it up

1. In Thrustq, open **Settings → Integrations**. In **GitHub App**, choose **My account** or **An organization** (type its name), then **Register GitHub App**.
2. GitHub shows the app's name; change it if it is taken, and confirm. It sends you back to Thrustq.
3. Choose **Install on GitHub**, pick the repositories the app may see, and install. The app is private: it installs only on the account that owns it.
4. Back in Thrustq, choose **Sync a repository**: the repository, the project and the direction.
5. Each member can choose **Connect GitHub account** on their **Profile** page. Without it their GitHub account is not matched to them.

If the repository already has the webhook of [the webhook guide](github.md), remove it on GitHub and **Disconnect** it in Thrustq. Both at once is safe (links are not doubled), but it delivers everything twice.

## Issue sync

Only issues **made after** the sync was turned on. Nothing that exists on either side is touched.

| Direction | What happens |
| --- | --- |
| Both ways | An issue made on either side is made on the other. Title, description, status, labels, assignee and comments follow |
| Import only | Issues made on GitHub are brought over and kept up to date. Nothing is sent to GitHub |

An issue or comment that an [import](import-in-app.md) brought into a synced project is not sent to GitHub. Import history before you turn the sync on: an import does not know which issues a sync already brought, and makes them again.

A repository syncs with one project. A project takes any number of imports and at most one two-way sync. An issue of a synced project shows **Synced with owner/repo#12**, and says whether what you write there is sent to GitHub.

- **Status.** Done closes the GitHub issue as *completed*, Canceled and Duplicate as *not planned*. Every other status is open; a reopened issue becomes To Do.
- **Labels** match by name, case aside. A label GitHub lacks is created there; one only GitHub has is **not** created in Thrustq.
- **Assignee** follows only between members who connected their GitHub account and can see the project.
- **Both sides changed the same field:** Thrustq wins (GitHub keeps the history of its edits). A field changed in Thrustq is never overwritten, also in an import.
- **Comments** belong to the side that wrote them; the other holds a copy. Editing or deleting the original changes the copy. Deleting a copy leaves the original. A comment from GitHub shows the person's login and **via GitHub**, unless they are a connected member. The [API](api.md), MCP, webhooks and the export name that login (`external_author`, `externalAuthor` in the export): the author they give is then only whom the comment is recorded under.
- **Limits.** At most 60 new issues and 300 comments an hour for one sync; the rest follow later. A description longer than GitHub's 65,536 characters is sent cut, and edits made to it on GitHub are not brought back.
- **Unlinking.** Moving an issue to another project or removing a sync leaves both issues and their comments where they are. They are not linked again.
- **Delay.** A change is sent within about 10 seconds. A delivery GitHub failed to send is found within 10 minutes.

### Public repositories

Adding one asks you to confirm that anyone may read what is synced. Only issues opened by an owner, member or collaborator of the repository are brought over. Comments on a synced issue are copied from anyone.

### Privacy

- A private project, or a project of a private team, can only **import**.
- If a synced project or its team becomes private, the sync pauses. When it is public again it goes on, and **what was written meanwhile is never sent**. A title, description, status or assignee changed meanwhile also stays as it is in Thrustq until it is changed again there.
- If a private repository becomes public, the sync pauses until an owner chooses **Resume**.
- An issue ID that a person typed into a synced title, description or comment is sent as typed. So are the names of the people who comment (never their email).

## Pull requests and commits

The app delivers them to the same linking and [status automation](github.md#status-automation) as the webhook, with the same [magic words](github.md#linking). In addition:

- **Link comment.** One comment on a pull request or a commit lists the issues it names, each with its link. The **title** is added only when the repository is private and the issue's project and team are public. Turn it off with **Comment on pull requests and commits**.
- **Checks and reviews.** An open pull request on an issue shows *Checks running / passed / failed* and *Approved / Changes requested*. On a public repository only reviews of its own people count.
- **Failed checks in the Inbox.** The followers of an issue the pull request closes or fixes are told when its checks fail, once for each commit (a rerun that fails again says nothing). It is the "Pull requests" type of the [other results](github.md#inbox-notifications).

## Who does things

Writes into Thrustq are recorded under the owner who connected the app and shown as **GitHub** (a connected member's own comments are theirs). Text from GitHub mentions nobody and relates no issues.

If that owner stops being an owner, the app is **paused** until another owner chooses **Take over**. If the server's `SIGN_IN_CODE_SECRET` changes, the stored keys can't be read: **Remove app**, delete it on GitHub, and register again.

**Remove app** stops everything and takes the GitHub link off the issues. Delete the app on GitHub too (its page, **Advanced**).

## What the app may do

Read metadata, contents, checks and commit statuses; write issues and pull requests (for the comments). It can't push code or change repository settings. Events: pull requests and reviews, pushes, issues and comments, check suites, statuses and repository changes.

## The endpoint

`POST /api/integrations/github-app/{workspaceId}/webhook` is public: `X-Hub-Signature-256` over the raw body is the only proof. An unknown workspace and a wrong signature answer the same `401`.

## When something does not work

- **Nothing received yet:** on GitHub, open the app's settings, **Advanced → Recent Deliveries**. A delivery can be sent again from there.
- **A sync shows a problem:** the line under it in Settings says which issue and why. It is retried; after 8 failures it waits until the issue changes again.
- **The app has no repository:** **Install on GitHub**, or change the installation's repository access.

Not there: code review in Thrustq, importing issues made before the sync ([the import guide](import-github.md) does that), priority, sub-issues, milestones and GitHub Projects.
