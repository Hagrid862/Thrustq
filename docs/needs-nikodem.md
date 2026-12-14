# Needs Nikodem

Steps that need an account, billing, DNS, a secret or a merge to `main`. Agents cannot do these. Nothing here blocks development; each item says what it blocks.

Secrets never go in the repository. Put them in your local `.env` (see `.env.example`) and in the Railway service variables.

## #78 Resend account, sender domain and API key (021)

Blocks: real sign-in and invitation emails in production, and the first deploy (#141): the production API does not start without `RESEND_API_KEY` and `EMAIL_FROM`. Local development uses the local mail transport that prints emails.

1. Create an account at <https://resend.com>.
2. Domains → Add domain. Use a domain you own (a subdomain such as `mail.<your-domain>` is fine).
3. Add the DNS records Resend shows (SPF, DKIM) at your DNS provider. Wait until Resend shows the domain as verified.
4. API keys → Create API key with **Sending access** only, limited to that domain.
5. Put `RESEND_API_KEY=<key>` and `EMAIL_FROM="Thrustq <no-reply@<your-domain>>"` in your local `.env`, and later on the `api` service in Railway (there without the quotes).
6. Send one test email with the key and check that it arrives. Then close #78.

## #141 Deploy to Railway (084)

Blocks: #142 production configuration, #143 monitoring, #144 backups, and the release. Creating the project starts billing (about $5 a month on the Hobby plan).

1. Review `dev` and merge `dev` into `main` (agents never touch `main`).
2. Follow "Deploy to Railway" in [the setup guide](guides/setup.md): `railway login`, create the project in EU West, `railway config apply`.
3. Generate a public domain on the `web` service only. `api` must have no public domain.
4. Check that `https://<domain>/api/health` answers with status ok and database ok. Then close #141.

## #171 Sign-in settings on the `api` service

Blocks: the first deploy (#141): the production API does not start without `PUBLIC_APP_URL` and `SIGN_IN_CODE_SECRET`. Nothing blocks local development.

1. Generate the `web` domain first (#141 step 3).
2. On the `api` service in Railway, set `PUBLIC_APP_URL` to that origin, e.g. `https://thrustq-production.up.railway.app` (no trailing path).
3. Set `SIGN_IN_CODE_SECRET` to the output of `openssl rand -base64 48`. Keep it out of the repository. Changing it later only voids sign-in emails already sent.
4. Optional: `SIGN_IN_ALLOWLIST` with your own address, so you can create the workspace even if someone else signed in first (D17).

## #172 Check the client IP behind Railway once deployed

Blocks: nothing. `railway config apply` sets `TRUSTED_PROXY_HOPS=1` on `api`; you set nothing. Railway documents `X-Real-IP` but not how its edge writes `X-Forwarded-For`, which the per-IP sign-in limit reads, so check it once after the first deploy (#141):

1. From your computer, run (your own address, the `web` domain):
   `curl -X POST https://<web domain>/api/auth/sign-in -H 'Content-Type: application/json' -H 'X-Forwarded-For: 192.0.2.1' -d '{"email":"<your address>"}'`
2. On the Railway database, run `select key from rate_limit_counter where key like 'sign_in:ip:%' order by window_start desc;`.
3. The key must end with your own public IP (for IPv6: its first four groups and `::/64`). If it shows `192.0.2.1`, a client can choose its address; if it shows some other address, visitors are counted together. In both cases tell an agent, referencing #172.

## #183 Background jobs on the `api` service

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
