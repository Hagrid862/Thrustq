# Needs Nikodem

Steps that need an account, billing, DNS, a secret or a merge to `main`. Agents cannot do these. Nothing here blocks development; each item says what it blocks.

Secrets never go in the repository. Put them in your local `.env` (see `.env.example`) and in the Railway service variables.

## #78 Resend account, sender domain and API key (021)

**Done on 2026-12-14** (#78 is closed). The domain `thrustq.hagrido.com` is verified in Resend, a sending-only key is set on the Railway `api` service, and a real sign-in email logged you in on production. The steps stay below for a second environment or a key rotation.

Blocks (for a new environment): real sign-in and invitation emails, and the first deploy: the API does not start without `RESEND_API_KEY` and `EMAIL_FROM`. Local development uses the local mail transport that prints emails.

1. Create an account at <https://resend.com>.
2. Domains → Add domain. Use a domain you own (a subdomain such as `mail.<your-domain>` is fine).
3. Add the DNS records Resend shows (SPF, DKIM) at your DNS provider. Wait until Resend shows the domain as verified.
4. API keys → Create API key with **Sending access** only, limited to that domain.
5. Put `RESEND_API_KEY=<key>` and `EMAIL_FROM="Thrustq <no-reply@<your-domain>>"` in your local `.env`, and later on the `api` service in Railway (there without the quotes).
6. Send one test email with the key and check that it arrives. Then close #78.

## #141 Deploy to Railway (084)

**Done on 2026-12-14** (#141 is closed). The Railway project has `postgres`, `api` (no public domain) and `web`, `https://thrustq.hagrido.com/api/health` answers status ok and database ok, and `dev` was merged into `main` in #401. The steps stay below for a second environment. Database backups run as the `db-backup` cron service, not as Railway volume backups, which are a Pro plan feature (#144, [backups](guides/backups.md)).

Blocks (for a new environment): #142 production configuration, #143 monitoring, #144 backups, and the release. Creating the project starts billing (about $5 a month on the Hobby plan).

1. Review `dev` and merge `dev` into `main` (agents never touch `main`).
2. Follow "Deploy to Railway" in [the setup guide](guides/setup.md): `railway login`, create the project in EU West, `railway config apply`.
3. Generate a public domain on the `web` service only. `api` must have no public domain.
4. Check that `https://<domain>/api/health` answers with status ok and database ok. Then close #141.

## #171 Sign-in settings on the `api` service

Done on production: the API runs there, so both variables are set. Blocks (for a new environment): the first deploy: the production API does not start without `PUBLIC_APP_URL` and `SIGN_IN_CODE_SECRET`. Nothing blocks local development.

1. Generate the `web` domain first (#141 step 3).
2. On the `api` service in Railway, set `PUBLIC_APP_URL` to that origin, e.g. `https://thrustq-production.up.railway.app` (no trailing path).
3. Set `SIGN_IN_CODE_SECRET` to the output of `openssl rand -base64 48`. Keep it out of the repository. Changing it later only voids sign-in emails already sent.
4. Optional: `SIGN_IN_ALLOWLIST` with your own address, so you can create the workspace even if someone else signed in first (D17).

## #172 Check the client IP behind Railway once deployed

Blocks: nothing. Checked on 2027-01-02: Railway's edge replaces a client's `X-Forwarded-For` and `X-Real-IP`, writes the client's address in `X-Real-IP`, and ends `X-Forwarded-For` with a node of its own. The API therefore reads `X-Real-IP` (`TRUSTED_CLIENT_IP_HEADER=x-real-ip`). Before the next release, that variable has to be set on `api` and `web` (`railway config apply`, [release](guides/release.md#before-the-release)); until then production keeps counting by the edge's node.

After that release:

1. From your computer, run (the `web` domain; a made-up token signs nobody in and sends no email):
   `curl -X POST https://<web domain>/api/auth/sign-in/confirm -H 'Content-Type: application/json' -H 'X-Real-IP: 192.0.2.2' -d '{"token":"0000000000000000000000000000000000000000000"}'`
2. On the Railway database, run `select key from rate_limit_counter where key like 'sign_in_confirm:ip:%' order by window_start desc limit 5;`.
3. The key must end with your own public IP (for IPv6: its first four groups and `::/64`). If it shows `192.0.2.2`, a client can choose its address; if it shows some other address, visitors are counted together. In both cases tell an agent, referencing #172.

## #183 Background jobs on the `api` service

Step 1 is done: the `Job runner started` log line is there.

Blocks: nothing. The job runner (pg-boss) runs inside the `api` process: no new service and no new variable. `railway config apply` sets `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30` on `api`, so a deploy lets running jobs finish before the old instance is killed. The pre-deploy step creates pg-boss's `pgboss` schema in the database. Once, after the first deploy (#141):

1. In the `api` service's deploy logs, find `Job runner started: maintenance.cleanup`. If the API fails to start with a pg-boss error instead, tell an agent, referencing #183.
2. Optional, a day later: on the Railway database, `select name, state, count(*) from pgboss.job group by 1, 2;` should show `maintenance.cleanup` jobs `completed` (one an hour).


## #91 Compare the sidebar with Figma

Blocks: nothing. The Figwright plugin was not connected while the sidebar was built, so the page "Prototype: Navigation" was not read; the sidebar follows `docs/design` and the tokens.

1. Open the Thrustq file in Figma with the Figwright plugin running, so an agent can read the page, or compare `/{workspace}/my-issues` against it by eye.
2. Check the project rows (lock placement for private projects, no team chevron) and the workspace menu (Members, Settings, Sign out). Open an issue for anything that differs.

## Compare the new screens with Figma and click through them

Blocks: nothing. The Figwright plugin never connected while these screens were built, so they follow `docs/design` and the tokens, and most were only tested in jsdom.

1. Open the Thrustq file in Figma with the Figwright plugin running, or compare by eye. Screens: team settings (#180), project settings (#182), create project (#181), create issue (#105), invite people and pending invitations (#98), issue page with properties, description, comments, activity and sub-issues (#187, #188, #107, #120, #125, #203), project list (#189, #190), board (#111, #191, #192), My issues and team list (#110), filters (#198, #199), command menu and search (#193, #194, #195, #118, #131).
2. Click through in a real browser: sign in, create a team and a project, create issues with `C`, edit one by keyboard, drag a card, filter, press `⌘K` and `/`, go offline and back. Open an issue for anything that is wrong.

## #404 API tokens: compare the screen with Figma and try it on the live app

Blocks: nothing. There is no Figma page for "API tokens" (the Figwright plugin was not connected either), so the page follows `docs/design`: the workspace menu has a new item **API tokens** (its own group, below Settings), the page is `/{workspace}/settings/tokens`.

1. Decide whether the screen needs a design. If so, ask an agent for a Figma page, referencing #404. Otherwise nothing to do.
2. After the first deploy with it (#141), make a token for yourself on the live app, call `GET /api/auth/me` with it (`curl -H 'Authorization: Bearer tq_pat_…'`), check **Last used** in the list, then revoke it and check the call answers 401. This also confirms on the real edge that `TRUSTED_PROXY_HOPS` counts failed token lookups per your own address.

## #405 Try the issue API once against production

Blocks: nothing. The endpoints work and are tested without it; this is the check that the production deploy, the proxy and a real token agree (#141 first).

1. In the web app open **API tokens** (workspace menu), make a **Read only** token that expires in 7 days, and copy it.
2. Run the first two examples of [the issue API guide](guides/api.md) against your domain (`GET /api/auth/me`, then `GET /api/workspaces/$WS/issues?limit=3`) and check that the answers are your own issues.
3. Make a **Read and write** token only when an agent needs it (#406), and keep it out of the repository.

## #143 Turn on monitoring

Blocks: closing #143. The code and the [runbook](guides/monitoring.md) are in `dev` (#538, #539) and the Sentry projects and monitors exist. The uptime monitor already watches `/api/health`; errors and backup runs are not reported from production until these are done.

1. In Railway set `SENTRY_DSN` on `api` (the DSN of the Sentry project `thrustq-api`) and on `web` (of `thrustq-web`).
2. Set `BACKUP_MONITOR_URL` on `db-backup` ([how the URL is made](guides/monitoring.md#backup-monitor)).
3. Release `dev` into `main` when you want it ([release](guides/release.md)).
4. Send the [test errors](guides/monitoring.md#test-error), check that both projects get an event with the release and without the address, then close #143.
5. Check that deployment emails are on in your Railway notification settings; a spending soft limit is optional ([alerts](guides/monitoring.md#alerts)).

## #407 Run the GitHub import against production

Blocks: planning in Thrustq (#403): the issues of this repository are not in the production workspace until you run it. Needs the deploy (#141) and the workspace.

1. In the workspace, make the team and the three projects of `scripts/import-github-issues/mapping.json` (team `Thrustq`, projects `Backend`, `Frontend`, `Infra`), or edit the file to the names you have. Issues with none of the labels `backend`, `frontend`, `infra` go to the team's Triage project.
2. In the web app open **API tokens**, make a **Read and write** token that expires in 7 days, and keep it out of the repository.
3. Log in to the GitHub CLI (`gh auth status`), then from the repository root, with your own domain (the `web` one):

   ```bash
   export THRUSTQ_URL=https://<web domain>
   read -rs THRUSTQ_TOKEN && export THRUSTQ_TOKEN
   node scripts/import-github-issues/src/main.ts --dry-run      # counts must match `gh issue list --state all`
   node scripts/import-github-issues/src/main.ts --limit 10     # a trial
   node scripts/import-github-issues/src/main.ts                # the import, about 10 minutes
   node scripts/import-github-issues/src/main.ts                # again: must say 0 created
   node scripts/import-github-issues/src/main.ts --verify       # all match; check the 20 listed issues by hand
   ```

4. Revoke the token. Details and what to do when it stops half way: [the import guide](guides/import-github.md).

## #406 Connect Claude to Thrustq through the MCP server

Blocks: nothing in development (the server is tested against the real API and has been run with Claude Code against a local stack). This is the one step that needs your account and your machine, after the deploy (#141); it blocks the switch of planning to Thrustq (#408).

1. Build the server on your machine: `pnpm install && pnpm --filter '@thrustq/mcp...' build`.
2. In the web app make a **Read only** token (7 to 30 days). Add the server to Claude Code with the line in [the MCP guide](guides/mcp.md#claude-code), `THRUSTQ_URL=https://thrustq.hagrido.com`. Never `--scope project`: that would commit the token.
3. Ask Claude to "list my Thrustq teams and my open issues". Check `/mcp` says Connected.
4. Only when the planning agents need to change issues, make a **Read and write** token, and replace the server (`claude mcp remove thrustq`, add it again). If a token ever leaks, follow [If a token leaks](guides/mcp.md#if-a-token-leaks).
5. Decide whether the package should be published to npm (a public name, `npm publish` from `packages/mcp`). Nothing is published, and nothing needs it: the server runs from a clone.

## #408 Switch planning from GitHub Issues to Thrustq

Blocks: nothing in development. Until you set the switch date, GitHub Issues stay the source and the old rules (`gh issue`, `Closes #N`) apply. This is the last step of the epic #403 and needs #141 (deploy), #407 (import) and #406 (MCP). The rules for agents are written already ([How work is tracked](progress-mvp.md#how-work-is-tracked)); nothing on GitHub is frozen, locked or changed until you run the commands below. Nothing is deleted at any step.

1. **Run the production import** ([#407 above](#407-run-the-github-import-against-production)). Open issues are imported as Todo, so the open work moves with it, for example #143, #146 and the pixel comparison left in #373 (the dry run lists each of them as `would #143 todo`, and so on). Nothing else is needed to move them. Closed issues come as Done or Canceled.
2. **Check the open work is there.** List the open issues with `gh issue list --state open`, then in Thrustq search for some of them, for example `Imported from GitHub #143`, `#146` and `#373`. Check that the header link of one of them opens its GitHub issue.
3. **Make the tokens and add two servers** ([#406 above](#406-connect-claude-to-thrustq-through-the-mcp-server)). Keep the tokens out of the repository. The server for everyone, workers included, is read only and in the user scope; the one that can write is added only for the orchestrator's own directory (the `local` scope of `claude mcp add` is per directory):

   ```bash
   # a Read only token: every session, so the workers read their issue with get_issue
   claude mcp add thrustq --scope user -e THRUSTQ_URL=https://thrustq.hagrido.com -e THRUSTQ_TOKEN=<read token> -- node /absolute/path/to/Thrustq/packages/mcp/dist/index.js
   # a Read and write token: run in the orchestrator's directory only (never --scope project)
   claude mcp add thrustq-write -e THRUSTQ_URL=https://thrustq.hagrido.com -e THRUSTQ_TOKEN=<read and write token> -- node /absolute/path/to/Thrustq/packages/mcp/dist/index.js
   ```

   This is a convention, not isolation: do not start a worker in the directory that has `thrustq-write`.
4. **Set the date.** In `docs/progress-mvp.md` replace `Planning moved to Thrustq on: not yet` by the date (`2026-MM-DD`), by hand or by telling the orchestrator, and say "the switch is on" in the thread. From then on the agents read, write and close issues in Thrustq.
5. **Tell GitHub** (run these yourself on the switch date; an agent does not touch the issues). Set the date first: `SWITCH=2026-MM-DD`, and your Thrustq address in `THRUSTQ=https://thrustq.hagrido.com`.

   Nothing was pinned on 2026-12-22. To see whether something is pinned now (read only):

   ```bash
   gh api graphql -f query='query { repository(owner:"Hagrid862", name:"Thrustq") { pinnedIssues(first: 10) { nodes { issue { number title } } } } }' \
     --jq '.data.repository.pinnedIssues.nodes[].issue | "#\(.number) \(.title)"'
   ```

   Put the note on the epic #403, as a comment (nothing is edited):

   ```bash
   gh issue comment 403 --body "Planning moved to Thrustq on $SWITCH. New work is planned in Thrustq ($THRUSTQ). The issues and the roadmap (docs/roadmap-mvp.md) here are frozen and stay readable: every issue in Thrustq that came from here starts with \`Imported from GitHub #N · <link>\`, which links back. GitHub stays for code, pull requests and CI."
   ```

   Lock the issues opened from the switch date on, each with a short message that points to Thrustq. First run the `gh issue list` line alone and look at what it lists (it leaves out locked issues, so running the loop again later only handles the new ones):

   ```bash
   gh issue list --state all --limit 200 --search "created:>=$SWITCH is:unlocked" --json number --jq '.[].number' | while read -r n; do
     gh issue comment "$n" --body "Planning moved to Thrustq ($THRUSTQ). This issue is locked; please raise it there."
     gh issue lock "$n" --reason resolved
   done
   ```

   Optional, so that nobody opens a new issue by mistake: ask an agent for a pull request with `.github/ISSUE_TEMPLATE/config.yml` (`blank_issues_enabled: false` and a `contact_links` entry that points to Thrustq). Do **not** turn off Issues for the repository (`gh repo edit --enable-issues=false`): that would hide every existing issue, and the issues must stay readable.
6. **Optional: make the pull request check required.** The workflow `Pull request body` (`.github/workflows/pr-body.yml`, [what it checks](guides/setup.md#pull-request-check)) runs on every pull request. Add `names-an-issue` to the required checks of `dev` in the repository settings (branch protection) if you want a failing check to block the merge; the orchestrator reads it anyway.

If the switch goes wrong (the MCP does not work, a token leaks), set the date line back to `not yet`: the agents go back to GitHub issues, which were never changed.

## Post-MVP plan

Blocks: nothing. The [post-MVP roadmap](roadmap-post-mvp.md) is planned so that every issue can be built by an agent. These are the parts only you can do, whenever you like:

1. **Decide** and tell an agent, referencing the issue:
   - Archived projects: should their issues leave My issues and search, and should archived projects be listed and unarchived (#204)?
   - The first-user rule (D17, finding 1 of the [security review](guides/security-review-mvp.md)).
   - Choices made when deleting and archiving issues were built (#697, [issue lifecycle](product/issue-lifecycle.md)): anyone who sees an issue may delete and restore it; sub-issues stay when their parent is deleted; auto-close and auto-archive are off; tokens have no delete or archive route. Say so if one should differ.
   - Choices made when label management was built (#697, [labels](product/labels.md)): any member edits labels and groups, only owners merge and delete; an issue has one label of a group; merging and deleting write no Activity; saved views are not rewritten. Say so if one should differ.
   - Whether to turn web push on ([#704](https://github.com/Hagrid862/Thrustq/issues/704)). It is built and off: it needs a VAPID key pair you generate and keep, set as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` on the Railway `api` service ([Web push](guides/setup.md#web-push)).
   - Whether to turn on push in the mobile app. It is built and off: it needs an APNs key from a paid Apple Developer membership for iOS, and a Firebase project with its `google-services.json` and service account key for Android ([steps](guides/mobile.md#turning-it-on)).
   - 28 cycle details the cycles issues had to choose, listed in [cycles, open points](product/cycles.md#open-points) (points 1 to 5 are from [#419](https://github.com/Hagrid862/Thrustq/issues/419), 16 to 20 from [#425](https://github.com/Hagrid862/Thrustq/issues/425), the hourly job, 21 to 28 from [#427](https://github.com/Hagrid862/Thrustq/issues/427), the cycle pages; points 11 to 15 are from [#426](https://github.com/Hagrid862/Thrustq/issues/426), the settings and the picker: the picker offers only the running and upcoming cycles of a team with cycles on, the Cycle row is hidden for an issue in no cycle of a team with cycles off, the row has no key of its own, the create form drops its cycle when the project is of another team, and an empty name takes a cycle's name off. There is no Figma frame for the cycle settings or the picker: they follow the settings pages and the existing pickers; points 6 to 10 are from [#421](https://github.com/Hagrid862/Thrustq/issues/421): an issue may be put in a cycle of a team with cycles off or in an ended cycle, the entry for a cycle cleared by a move names no cycle, the workspace export carries cycles as format version 2, and an offline create in a cycle is dropped if its empty upcoming cycle is deleted first): days between two cycles after a start-day change, where the first cycle starts when cycles are turned on, turning off keeps the running cycle, number reuse, and a first cycle that is shorter than its length after cycles were off. Say so if one should differ.
   - Three relation details the first relations issue ([#424](https://github.com/Hagrid862/Thrustq/issues/424)) had to choose, decision 48 of the [sync protocol](architecture/sync-protocol.md#decisions-made-here): a relation cannot be added or removed while either issue is in an archived project (the same rule as every issue change); `A blocks B` and `B blocks A` may both exist (nothing in P15 forbids a loop, and a cycle of blocks is not checked); and a person who sees only one issue reads "another issue" in its Activity, never the other's key. Say so if one should differ.
   - Four relation details the relations-in-the-API issue ([#430](https://github.com/Hagrid862/Thrustq/issues/430)) had to choose, in [the API guide](guides/api.md#relations): adding a duplicate relation through the API or the MCP does **not** cancel the issue (P15's "mark as duplicate of" is the web screen's two mutations; an agent sends `set_issue_status` itself); the export gets a `relations` member and `version` stays `1`, because adding a member is not a break by the format's own rule; an issue answers at most 100 relations, oldest first, as it does for sub-issues; the MCP's `remove_relation` names a relation by its type and the other issue, not by an id. Say so if one should differ.
   - Adding an existing sub-issue and setting or removing a parent ([#451](https://github.com/Hagrid862/Thrustq/issues/451)): four details it had to choose, listed in [#451 Parent screens](#451-the-add-existing-sub-issue-and-set-parent-screens-have-no-figma-frame). Say so if one should differ.
   - Relations in the screens ([#429](https://github.com/Hagrid862/Thrustq/issues/429)): four details it had to choose, listed in [#429 Relations screens](#429-the-relations-screens-have-no-figma-frame). Say so if one should differ.
   - Five notification details the first notifications issue ([#431](https://github.com/Hagrid862/Thrustq/issues/431)) had to choose, decision 50 of the [sync protocol](architecture/sync-protocol.md#decisions-made-here): the in-app switch is **on** for every type when a person has set nothing (P11 only gives the email defaults); the switches are **per workspace**, not per account; a notification about an issue the person lost is hidden, not deleted, and comes back if access does; a notification keeps its comment's id after the comment is deleted (what the Inbox then shows is #436's); and subscribing, unsubscribing and reading ignore the archived state of the project. Say so if one should differ.
2. **Look** at the new screens. None has a Figma frame: inbox, notification settings, cycles, webhooks, relations, the bulk edit bar, the new filter controls. Draw them, or accept the build. The pixel comparison left in #373 needs the Figwright plugin open in Figma.
3. **Run** the Linear ([#454](https://github.com/Hagrid862/Thrustq/issues/454), [steps](#454-run-the-linear-import-against-a-real-workspace)) and Jira ([#458](https://github.com/Hagrid862/Thrustq/issues/458), [steps](#458-run-the-jira-import-against-a-real-site)) importers against real accounts, with your own keys, only if you want that data in Thrustq. They are built and tested on recorded fixtures.
4. **Production:** nothing new to set. Email notifications ([#445](https://github.com/Hagrid862/Thrustq/issues/445)) use the Resend setup of #78 (keep click tracking off in Resend: tracked links would hand the `#token=…` of the unsubscribe page to the tracking server; and after the first real digest check that the `DKIM-Signature` of the received message lists `List-Unsubscribe` and `List-Unsubscribe-Post` in its `h=` tag, which RFC 8058 needs for the mail client's Unsubscribe button), and their unsubscribe links are signed with a key derived from `SIGN_IN_CODE_SECRET`, so changing that variable also voids the unsubscribe links already sent; webhook secrets ([#440](https://github.com/Hagrid862/Thrustq/issues/440)) are encrypted with a key derived from `SIGN_IN_CODE_SECRET`, so changing that variable means rotating every webhook secret.

## #422 The new filter controls have no Figma frame

Blocks: nothing. Filters v2 ([#422](https://github.com/Hagrid862/Thrustq/issues/422)) added a "Match all / any" switch, an "is / is not" switch per section, "No label" and "No assignee" rows, the operator in chips ("Label is not Bug") and the "+n" overflow chip. They are built from `segmented/control` and `filter/chip`, following the filter page of the design. Draw them in Figma (the Figwright plugin did not answer when this was built) or accept the build; what was built is in [components.md](design/components.md#filters-and-saved-views-24).

## #429 The relations screens have no Figma frame

Blocks: nothing. Relations in the issue view and the command menu ([#429](https://github.com/Hagrid862/Thrustq/issues/429)) are built from the design documents, not from a frame: the Relations block follows the sub-issues rows, the blocked icon is Tabler's `ban`, and the issue menu and `⌘K` use the same four commands. What was built is in [components.md](design/components.md#issue-view-blocks-38-page-components-21604) and [icons.md](design/icons.md). Draw it in Figma or accept the build. Four details the roadmap does not decide, so the build chose:

1. **"Duplicated by" is shown.** P15 names "duplicate of" only. The other end of a duplicate (the issue that was duplicated) needs a place and a remove button, so its block has a fifth group "Duplicated by". Without it that side could not remove the relation.
2. **"Mark as duplicate of" was two mutations** (the relation, then Canceled). Since #708 it is one, `issue.mark_duplicate`, which gives the status Duplicate. Removing a duplicate relation later does not change the status back; it is changed like any status.
3. **The blocked icon ignores the issue's own status.** It shows while a blocker is open, also on an issue that is Done or Canceled itself (P15 says "an open blocker", nothing else). Say so if closed issues should not show it.
4. **Adding is from `⌘K` and the issue menu only** (the issue's scope). The Relations block has no "Add relation" button, and there is no shortcut key: P15 and the shortcut table name none.

## #451 The add-existing sub-issue and set-parent screens have no Figma frame

Blocks: nothing. "Add existing issue…" in the Sub-issues block, "Set parent…" and "Remove parent" in `⌘K` and the issue menu ([#451](https://github.com/Hagrid862/Thrustq/issues/451)) are built from the design documents: the button sits next to "Add sub-issue", the pickers are the command menu's issue search in a step, the two new menu items follow the relation items. What was built is in [components.md](design/components.md#issue-view-blocks-38-page-components-21604) and [icons.md](design/icons.md). Draw it in Figma or accept the build. Four details the roadmap does not decide, so the build chose:

1. **"Set parent…" on a sub-issue moves it under another parent.** The server allows it (last write wins), so the picker lists the other top-level issues of the project and marks the current parent "Current". Nothing else changes: the old parent just loses a sub-issue.
2. **"Set parent…" is not listed while the issue has sub-issues, and "Add existing issue…" is not drawn on a sub-issue.** Both would only be answered with `invalid_parent` (one level); the rule is checked before the request, so the rejection only appears after a race with someone else's change, with the usual notice "it can’t be a sub-issue there".
3. **Nothing is added to the other issue's Activity beyond what the server already writes.** A change is one `parent_changed` entry on the issue that moved; the parent's own Activity does not mention it (the existing rule of `issue.set_parent`).
4. **The words a screen reader hears after a pick** are mine: "WEB-43 added as a sub-issue", "Parent set to WEB-43" and "Parent removed".

## #454 Run the Linear import against a real workspace

Blocks: nothing in development. The importer is built and tested on recorded fixtures ([guide](guides/import-linear.md)); only run it if you want the Linear data in Thrustq.

1. In Linear make a **personal API key** (Settings → Account → Security & access → Personal API keys). In Thrustq make a **Read and write** token on the API tokens page. Keep both out of the repository.
2. In the Thrustq workspace make the team and the projects that [`scripts/import-linear/mapping.json`](../scripts/import-linear/mapping.json) names (it maps a Linear project or team to a Thrustq project, and everything else goes to the Triage project of `triageTeam`), or edit the file to the names you have.
3. Run, with the two keys in the environment (`read -rs`, as in the guide):

   ```bash
   node scripts/import-linear/src/main.ts --dry-run --limit 10   # reads Linear: if it fails on a field, the queries need a fix (the fixtures are hand-made)
   node scripts/import-linear/src/main.ts --dry-run             # the counts must match Linear's, per team
   node scripts/import-linear/src/main.ts --limit 10            # a trial
   node scripts/import-linear/src/main.ts                       # the import
   node scripts/import-linear/src/main.ts                       # again: must say 0 created
   node scripts/import-linear/src/main.ts --verify              # all match; check the 20 listed issues by hand
   ```

4. Decide the [open points](guides/import-linear.md#open-points) (Triage as Backlog, relations both as Thrustq relations and as header text, archived issues included) if one should differ, then revoke both keys.

## #458 Run the Jira import against a real site

Blocks: nothing in development. The importer is built and tested on recorded fixtures ([guide](guides/import-jira.md)); only run it if you want the Jira data in Thrustq.

1. In Atlassian make an **API token** (<https://id.atlassian.com/manage-profile/security/api-tokens> → **Create API token**; the plain one, not "with scopes"). The account must be able to browse the projects you want. In Thrustq make a **Read and write** token on the API tokens page. Keep both out of the repository.
2. In the Thrustq workspace make the team and the projects that [`scripts/import-jira/mapping.json`](../scripts/import-jira/mapping.json) names (it maps a Jira project, by key or name, to a Thrustq project, and everything else goes to the Triage project of `triageTeam`), or edit the file to the names you have.
3. Run, with the secrets in the environment (`read -rs`, as in the guide) and `JIRA_URL=https://<your site>.atlassian.net`, `JIRA_EMAIL=<your Atlassian email>`:

   ```bash
   node scripts/import-jira/src/main.ts --dry-run --limit 10   # reads Jira: if it fails on a field, the requests need a fix (the fixtures are hand-made). --limit still reads the whole scope first, so use --project KEY to make a trial quick
   node scripts/import-jira/src/main.ts --dry-run             # the counts must match Jira's, per project
   node scripts/import-jira/src/main.ts --limit 10            # a trial
   node scripts/import-jira/src/main.ts                       # the import
   node scripts/import-jira/src/main.ts                       # again: must say 0 created
   node scripts/import-jira/src/main.ts --verify              # all match; check the 20 listed issues by hand
   ```

4. Decide the [open points](guides/import-jira.md#open-points) (a Backlog status is Todo, In Review is In Progress, resolutions other than Won't Do and Duplicate are Done, links both as Thrustq relations and as header text) if one should differ, then revoke both tokens.
