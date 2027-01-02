# The access leak suite

> Issues: [#135](https://github.com/Hagrid862/Thrustq/issues/135) (umbrella), [#211](https://github.com/Hagrid862/Thrustq/issues/211) (server paths and owner actions), [#212](https://github.com/Hagrid862/Thrustq/issues/212) (client paths). Proves success criterion 2 of the [MVP scope](../product/mvp-scope.md#success-criteria). The rules it checks: the [permission rule and its read paths](../architecture/data-model.md#read-paths-that-must-use-it), [sync scopes](../architecture/data-model.md#sync-scopes) and [access loss](../architecture/decisions/0002-offline-and-sync-model.md#access-loss-the-guarantee).

Criterion 2: a non-member never sees a private project's issues, through list, board, My issues, search, `⌘K`, direct URL, old-ID redirect, Activity, comments or a copied prompt. A member can't perform owner actions. A removed member loses access immediately.

The suite is `apps/api/src/leak-suite/`. It runs with `pnpm test` (and so in CI, job `test-api`), against the real API and a real database. Without `DATABASE_URL` the database specs are skipped locally, as everywhere in the API; CI always has one.

## The people

One workspace (W) has everything a person could be kept from, and one person for every way of being kept from it (`world.ts`):

| Person | Who they are | Sees |
| --- | --- | --- |
| `owner` | owner of W, in no team | everything |
| `teamMember` | in team T, not in the private project | the public project P |
| `projectMember` | in T and a member of the private project S (and the archived private project A) | P, S, A |
| `nonMember` | in W, in no team | nothing but the workspace-wide rows |
| `otherTeamMember` | in team B only | team B |
| `former` | removed from W, but the removal left its team and project memberships behind | nothing: `removed_at` alone keeps them out |
| `outsider` | owner of another workspace X, acting in X or naming W's rows | nothing of W |
| `stranger` | has an account, is in no workspace | nothing |

Rows that name something hidden carry `zq-` text (titles, bodies, names), so a leak is a plain substring of an answer. The world also has two issues that move (S to P, P to S), so old IDs and Activity references that name a private project are in it, and an assigned issue, a saved view, a notification, a subscription and a notification switch for each of the user-scope rows, and two saved views shared with team T, one of T and one of the private project S (#444: the people of T and the owners receive the first, only those who also see S the second) (a notification and a subscription about an issue the person can't see are in it too, and must never be delivered).

## The files

| File | What it proves |
| --- | --- |
| `pull-paths.spec.ts` | `POST /api/sync/pull`, the route the web app gets its issues, aliases, comments, Activity, labels, markers and saved views from: every row of the world reaches exactly the people it is declared for, in a first sync, as an up-to-date client pulling the whole log, and as a client that holds nothing. One group of tests per read path of the criterion (list and board, direct URL, old-ID redirect, Activity, comments, My issues, saved views, shared views, archived projects, search and `⌘K`, copied prompt). No hidden id or text appears anywhere in any answer, a purge and a bootstrap included. A person who is not in the workspace gets the answer of a workspace that doesn't exist |
| `rest-paths.spec.ts` | The routes that read workspace data: the export (owners only, and only their own workspace), the pending invitations, the invitation lookup and accept (the token is the access), the one-click unsubscribe of the email digest (#445: a signed token is the access, the answer is a status only, a forged or foreign token is `404`, and a signed-in person gets nothing more from it), `/api/auth/me` |
| `owner-actions.spec.ts` | Every owner endpoint (the webhook routes of #440 included: a member is `403`, the secret and the url of W's webhooks are in no answer to anyone else) and every owner mutation, sent by every kind of person. The owner gets through. A member is `forbidden` for what they may see and `not_found` for what they may not, a person outside the workspace gets 404 for the whole request, and nothing is written (the change log does not move). The writes under a hidden project (`issue.*`, `comment.*`, `saved_view.*` naming S) are `not_found` to everyone who may not see it |
| `access-loss.spec.ts` | A removed member loses access at once: removed from the workspace, from a private project, from the team, demoted from owner, a project made private. The next requests of the same session (a pull with its cursor, a queued push, the export, the owner endpoints) are refused or purged, and nothing of what happened after comes back |
| `token-reach.spec.ts` | [API tokens](api-tokens.md) (#404): tokens are deny-by-default. The reach inventory in `paths.ts` (`public`, `cookie`, `read`, `read_write` for every route) equals the OpenAPI contract and the `@AllowApiToken` and `@Public` markers on the controllers (no public route may open to tokens), and a valid `read_write` and `read` token of every kind of person is sent to every route that is not open: 403, no row changed, no use written, no failure counted. The routes that opened with #405 have their own cases in `issue-api-paths.spec.ts` |
| `workspaces.spec.ts` | [Several workspaces per person](../product/mvp-scope.md) (#716): someone who is in W's other workspace X as well. Pushes to X that name W's rows are refused and write nothing in W, X's pull holds nothing of W, the settings endpoints asked for X find no row of W and refuse without a workspace, and a token made in X reaches nothing of W. After leaving W, X works as before |
| `issue-api-paths.spec.ts` | The [issue endpoints](api.md) (#405), called with API tokens as every kind of person: the issue list holds exactly the issues the world declares for the person, a key or an old key of a private project answers `404` like a missing one, search, comments, Activity, teams, projects, members and labels name nothing hidden, every write that names the private project is `404` and writes nothing, a `read` token is `403` on every write, and a filter that names a hidden id answers like a missing one. Also the Inbox (#439): the notification list holds exactly the notifications the world declares for the person (their own, about issues they can see), never the leftovers about a hidden issue, in one page or many; `POST /api/notifications/read` is `403` for a read token, marks nothing of anyone else's or about a hidden issue, and answers those ids like one that does not exist. Also the cycles (#432): `GET …/cycles` holds exactly the cycles the world declares for the person (their team's, and everything for an owner), a team they can not see is the same empty list as one that is not there, and `cycle=current`, `cycle=<id>` and `cycle=none` in the issue list answer only the issues the person sees, a cycle of a team they do not see like one that does not exist |
| `coverage.spec.ts` | The guard, below. Needs no database |

Every pull is checked against every row of the world, not only the ones a test is about, so a row can't leak through another field.

## The guard

`paths.ts` lists every route of `apps/api/openapi.json` with what it is for access (`public`, `own`, `token`, `read`, `owner`, `write`, `scaffold`) and the suite file that names it, and every mutation of the registry (`member`, `own`, `owner`, `not_built`). `coverage.spec.ts` fails when:

- the contract has a route that is not listed (a new read route can't ship without a leak test), or a listed route is gone;
- a `read`, `owner`, `write` or `token` route has no test file, or that file doesn't name the route in a test title;
- a mutation is in the registry and not classified, an owner mutation has no case in `owner-cases.ts`, or one still marked `not_built` has a handler now;
- a synced entity has no scope (the compiler already stops this), or no row in the world (`pull-paths.spec.ts`): **a new pull scope or entity without a leak test fails**;
- a route whose path looks like it returns an issue, comment, alias, Activity entry or search result is not on the test's list (the web app reads those through pull; the [issue API](api.md)'s routes are listed there).

## Add a read path

1. A new synced entity: register its scope in `sync/change-scope.ts`, then add one row of it to `world.ts` with the people who may receive it. Add it to a path in `READ_PATHS` (`pull-paths.spec.ts`) if it is a new path.
2. A new route: add it to `ROUTES` in `paths.ts`, and write its tests in the file you named, with the route in the title of the `describe`.
3. A new owner mutation: classify it `owner` in `paths.ts` and add a case to `owner-cases.ts`.
4. Run the suite. Then break the rule on purpose (make `projectVisibleTo` return `true`, drop an `assertOwner`) and check that the suite fails; a test that can't fail proves nothing.

## What the suite does not cover

- The web client. #212 covers it with two users through the real sync (list, board, My issues, search, `⌘K`, direct URL, old-ID redirect, Activity, comments, copied prompt). This suite covers what the server sends, which is all the client can ever show.
- Routes that return issues, comments, Activity or search results as JSON (#405) are listed by name in `coverage.spec.ts` and tested in `issue-api-paths.spec.ts`; the guard fails when another route of that kind appears. A mutation that is registered but has no handler is `not_built` in `paths.ts`; the guard fails when it gets one, so it must be classified then.
- What a **webhook** sends (#443) is not a route, so the guard above does not list it: `apps/api/src/webhook/webhook-delivery.spec.ts` ('who the webhook acts as') holds the leak tests. A payload is built as the webhook's creator, through the issue API's reader, so a private project's issue and comments are never built for someone who cannot see them; a webhook made by an owner who is then demoted delivers nothing, about private projects or anything else (it is turned off); a team's webhook gets that team only.
- The cursor of a pull is the workspace's change counter, so it counts hidden changes too. It says how many, never what ([sync protocol](../architecture/sync-protocol.md), "Collapse").
