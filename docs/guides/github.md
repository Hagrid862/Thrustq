# GitHub and GitLab integration

Pull requests and commits of your repositories link to issues and move their status ([#693](https://github.com/Hagrid862/Thrustq/issues/693)). This page is about the **repository webhook**: there is no app to install and Thrustq never calls GitHub over it, it only reads what GitHub sends. For issue sync, comments on pull requests and check status, use the [GitHub App](github-app.md); the linking and automation below are the same for both. The behaviour follows Linear's GitHub integration where a webhook can.

## Set it up

Only an owner can.

1. In Thrustq, open the workspace menu, then **Settings**, then **Integrations**, then, under **Repository webhook**, **Connect GitHub**. You get the **payload URL** and the **secret**. The secret is shown this once.
2. In the repository on GitHub, open **Settings → Webhooks → Add webhook**:
   - **Payload URL:** the URL from step 1.
   - **Content type:** `application/json` (`application/x-www-form-urlencoded` works too).
   - **Secret:** the secret from step 1.
   - **Which events:** *Let me select individual events*, then **Pull requests**, **Pull request reviews** and **Pushes**.
3. Save. GitHub sends a `ping`; **Check again** on the Integrations page then shows its time.

One workspace has one integration: one URL and one secret, for any number of repositories (add the same webhook to each, or add it to the organisation). **Rotate secret** makes a new secret and the old one stops at once. **Disconnect** stops it; the links already made stay on their issues.

The integration acts for the whole workspace, **private projects included**: whoever can push to a connected repository can link to, and move, any issue of an active project whose ID they know. The people who see a link are the people who can see the issue.

The secret was shown to one owner: the one who connected GitHub or last rotated it. Once that person is **no longer an owner**, deliveries are refused (`403`) and the Integrations page says so, until an owner rotates the secret and gives GitHub the new one.

## People outside the repository

On a public repository anyone can open a pull request from a fork or submit a review, and GitHub signs those deliveries like any other. So:

- A pull request whose branch is in a fork, by someone who is not an owner, member or collaborator of the repository, does **nothing until it is merged**. The merge links it and moves the issues by its title and description as they read then; later edits by its author are not read.
- A review counts only from an owner, member or collaborator.

In a private repository everybody was let in, so both count at once. GitHub reads an organisation member whose membership is private as an outsider on a public repository: their pull requests from a branch of the repository still count, their pull requests from a fork count once merged, and their review alone doesn't put a pull request in review (asking them for one does).

## Linking

An **issue ID** is a project prefix and a number, in any case: `WEB-42`, `web-42`. An ID from before a move still finds the issue.

- In a pull request's **branch name** or **title**, an ID links by itself.
- In its **description**, an ID needs a magic word before it. So does an ID in a **commit message**.
- A magic word covers a list: `Fixes WEB-1, API-2 and WEB-3`.
- The address of an issue (`https://<your app>/<workspace>/issue/WEB-42`) counts as its ID after a magic word.
- A branch name copied from an issue writes any ID of its title without the `-` (`web12`), so it links that issue alone.
- HTML comments and code in backticks are not read, so a pull request template can show an example.

| Kind | Words | Merging the pull request |
| --- | --- | --- |
| Closing | close, closes, closed, closing, fix, fixes, fixed, fixing, resolve, resolves, resolved, resolving, complete, completes, completed, completing, implement, implements, implemented, implementing, thrustq issue, linear issue | Finishes the issue |
| Non-closing | ref, refs, references, part of, contributes to, toward, towards | Doesn't apply the "merged" status |
| Relation | relates to, related to | Only a link; no status change at all |
| Skip | skip, ignore | Unlinks, whatever else names the ID (`skip WEB-42`) |

A branch or title mention is closing, unless a magic word says otherwise (`part of WEB-42` in the description wins). Editing a pull request updates its links: an ID it no longer names is unlinked. A commit's link stays.

One pull request can link many issues and one issue many pull requests and commits.

## Status automation

Each team chooses the status an issue gets at four moments of a pull request, in team settings under **Pull request automations**:

| Moment | When | Default |
| --- | --- | --- |
| Draft | The pull request is a draft | No change |
| Open | Opened, or made ready for review | In Progress |
| Review | A review is requested, or someone other than the author submits one. It stays so until the pull request goes back to draft or the last request is removed | In Review |
| Merged | Merged | Done |

Each moment can be any status or "no change".

**Branch rules** override these by the branch a pull request merges into (that of the pull request which brings the issue to the moment), for example "into `dev`: merged → In Review". A pattern is a branch name where `*` stands for any characters (`release/*`); it is not a regular expression. Up to 20 rules; the first that matches wins, and a moment it leaves empty keeps the team's.

How the status moves:

- With several pull requests, the issue follows the one furthest behind (draft, then open, then review, then merged). It is Done only when the last one is merged.
- A pull request closed without a merge doesn't count. A related one never does.
- A merge finishes the issue only if one of its merged pull requests is closing.
- The status changes only when the pull requests reach a new moment. A status a person set by hand stays until then.
- A **canceled** issue is never moved. Issues of **archived** projects and issues in the [trash](../product/issue-lifecycle.md) are never touched. A move to an open status unarchives an archived issue.
- The change shows in Activity as made by GitHub. The status change itself notifies nobody; how the pull request went does ([Inbox notifications](#inbox-notifications)).

## Inbox notifications

The subscribers of an issue are told in the Inbox when a pull request that closes or fixes it is **merged**, **closed without a merge**, **approved** or **asked for changes**. A pull request that only mentions the issue tells nobody. Reviews count as for the status: not the author's own, and from GitHub only from someone who belongs to the repository. Each result is told once, however often it is delivered. The type is "Pull requests" in the notification settings: in the Inbox by default, not in the email digest.

With the [GitHub App](github-app.md) they are also told when the checks of an open pull request **fail**, once for each commit.

A member is told only about issues they can see. Nobody is matched to a GitHub user, so whoever did it on GitHub is told too if they follow the issue.

## Commits

A push links every commit whose message names an issue with a magic word. Turn it off with **Link commits** on the Integrations page.

- A commit on another branch starts an issue in Backlog or To Do (the team's "open" status), unless the issue has a pull request.
- A closing commit that reaches the **default branch**, or a branch with a rule for merges, finishes the issue ("merged" status), unless a pull request of the issue is still to be merged.

GitHub lists at most 2,048 commits in one push; Thrustq reads the newest 500, and makes at most 500 commit links of one push. A push whose delivery is over 5 MB is refused.

## Branch names

**Copy git branch name** is `⌘⇧.` (`Ctrl Shift .`), in the issue's **⋯** menu, in the context menu of a row or card and in `⌘K`. On the **Profile** page each person can also have it move the issue from Backlog or To Do to In Progress, and assign it to them; both are off by default and kept per browser.

The format is the workspace's (the Integrations page), `{username}/{key}-{title}` by default. It must contain `{key}`, separated from letters, digits and the other variables; besides `{username}`, `{key}` and `{title}` only letters, digits and `. _ / -` are allowed. The parts are cut to lowercase ASCII words joined by `-`, so `kim/web-42-filter-chips`.

## GitLab

Merge requests and pushes of GitLab projects (gitlab.com or your own server) link and move issues the same way ([#707](https://github.com/Hagrid862/Thrustq/issues/707)). They use the same connection, so everything above applies: connect on the Integrations page first.

1. Copy the **GitLab URL** and the **GitLab secret token** from the Integrations page. The token is shown when you connect or rotate the secret. If you connected before, **Rotate secret** (and give GitHub the new secret).
2. In the GitLab project or group, open **Settings → Webhooks → Add new webhook**: paste the URL, paste the token into **Secret token**, choose **Push events** and **Merge request events**, and save.

What differs from GitHub:

- Thrustq checks the **secret token**, which GitLab sends as it is in `X-Gitlab-Token`; it does not read the signing token of GitLab 19.0 and later. The token is its own, made from the secret, so it can't sign a GitHub delivery.
- GitLab lists only the newest 20 commits of a push, so older ones of the same push neither link nor finish an issue. It sends no push event at all when one push changes more than 3 branches or tags (GitLab's `push_event_hooks_limit`). Merging through a merge request is not affected.
- GitLab turns a webhook off after 4 failed answers in a row, for good after 40. After you rotate the secret, give GitLab the new token and send a **Test** event.
- A repository is shown with its host (`gitlab.com/group/app`), and a merge request as `!12`.
- A **review** is a merge request with reviewers, or an approval by someone other than its author.
- A merge request from a **fork** of a public or internal project does nothing until it is merged: GitLab doesn't say whether its author belongs to the project.
- GitLab names who did something, not who opened the merge request: the author shows once one of the author's own events has arrived.

## The endpoint

`POST /api/integrations/github/{integrationId}/webhook` is public: the signature is the only proof. `POST /api/integrations/gitlab/{integrationId}/webhook` is the same for GitLab, with the token as the proof and the same limits.

- `X-Hub-Signature-256` is checked against the raw body, in constant time. A wrong or missing signature and an unknown integration answer the same `401`.
- A body over 5 MB is refused (`400`).
- At most 600 signed deliveries a minute for one integration. After 30 deliveries with a bad signature in 15 minutes, further bad ones from that address get `429`; signed ones are never refused for it, since GitHub sends everyone's from the same addresses.
- A signed delivery is answered `200 {"status":"ok"}` whatever it names (`403` while the secret's owner is no longer an owner), so the answer says nothing about which issues exist. IDs resolve only among the integration's workspace's projects.
- A delivery older than the last one applied to the same pull request is ignored, so a late or redelivered one doesn't take a status back. A merged pull request stays merged.
- The secret is stored encrypted (AES-256-GCM) with a key derived from `SIGN_IN_CODE_SECRET`. Changing that variable makes it unreadable: rotate the secret and give GitHub the new one.

A failed delivery is not retried by GitHub on its own. Redeliver it from the webhook's **Recent Deliveries** tab.

## What is not there

With the webhook alone (the [GitHub App](github-app.md) does these): Thrustq doesn't comment on pull requests, doesn't read check results, and doesn't sync GitHub Issues. A GitHub user is not matched to a member, so opening a pull request doesn't assign anyone. The workspace export, the issue API and the MCP server don't include the links yet.
