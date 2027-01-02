# The access leak suite, client half

> Issues: [#135](https://github.com/Hagrid862/Thrustq/issues/135) (umbrella), [#212](https://github.com/Hagrid862/Thrustq/issues/212) (client read paths). Its other half, the server, is [#211](https://github.com/Hagrid862/Thrustq/issues/211) (`apps/api/src/leak-suite`, guide [`leak-suite.md`](leak-suite.md)). Proves success criterion 2 of the [MVP scope](../product/mvp-scope.md#success-criteria) on the web client.

A non-member never sees a private project's issues through list, board, My issues, search, `⌘K`, direct URL, old-ID redirect, Activity, comments or a copied prompt. A person who loses access, or is removed, keeps nothing.

The suite is `apps/web/lib/leak-suite/`: `world.ts` and `leak.test.tsx`. It runs with `pnpm test` (so in CI, job `test-web`) and needs no database or browser: jsdom, `fake-indexeddb` and the real code.

## How it works

Two or more people run the **real sync engine** (pull loop, purge, bootstrap, local database, store, queue) against one scripted server (`LeakServer` in `world.ts`). The server answers a pull as the API does: a row reaches a person only when every scope column it has passes for them (data model, "Sync scopes"). That rule is written once, in a few lines. That the real API keeps it is the other half of the proof (#211). So the two suites meet at the pull answer: the server suite proves what is sent, this one proves what the client does with it.

The world: a team with a public project (`OPEN`), a private project (`SECR`, member Ana), an archived private project (`ARCH`), a project of another team (`OTHR`), two issues that moved between `OPEN` and `SECR` (their old IDs and move entries name a private project), assigned issues with their markers, comments, Activity. People: the owner, Ana (in the private project), Ben (in the team, not in the project), Cal (in the workspace, in no team), Dee (removed), Eve (member of another workspace). Text of a hidden row contains `zq-`, so a leak is a plain substring.

## What each test names

| Path | How it is tested |
| --- | --- |
| The local copy | After a first sync nothing hidden is in the copy of any person, and every person holds their own rows (so an empty copy can't pass) |
| List, board | The groups of every project and of the team, for every person; the rendered project page is Not found for someone outside a private project, the same as for a prefix that does not exist; the rendered board of the open project |
| My issues | Own assigned issues only, the new-assignment count, the rendered page; the marker of a lost project is gone from the count and the "Mark all as seen" control |
| Search, `⌘K` | `searchIssues` with probes by title, ID, old ID, description and comment text for every person; the rendered command menu for Ben (nothing) and Ana (the issue) |
| Direct URL | The rendered issue page by ID and by UUID: Not found for Ben and for someone in no team, the issue for Ana |
| Old-ID redirect | The old ID of an issue that left a private project, and of one that went into it: not found for Ben, followed for Ana |
| Activity, comments | Move entries read "moved the issue from another project" for Ben; no thread, comment or Activity text of a hidden issue |
| Copied prompt | `buildIssuePrompt` is `null` for a hidden issue, has nothing hidden for a visible one, and builds nothing in the name of someone who may not see the project |
| Saved views | A personal view is its owner's only: nobody else holds it, its address is Not found for the owner of the workspace too; a personal view of a lost project stays, lists no issue and names nothing of the project |
| Shared views (#444) | A view shared with a team is held by that team's people and the owners only, and the one of a private project only by those who also see the project; a person outside has no address for it (Not found, nothing of it on the page); leaving the team purges it, the creator's own too; losing the project purges a shared view of it but keeps the personal one |
| Collapsed list groups (#449) | A person holds only their own `group_collapse` rows, never another person's, and a lost project does not touch them (they name no project). |
| Favorites (#699) | A person holds only their own `favorite` rows, and one whose target they lost is listed nowhere. |
| Losing access | Removed from the private project, from the team, a project made private: the next pull purges, and every path above comes back empty; a queued change to a lost project is dropped with a notice and never sent |
| Removed, other workspace | A 404 `not_found` stops the engine once and says so; what the app then does (delete the database) leaves nothing; a member of another workspace asking for this one gets the same 404 |

## Not shipped

Marked `it.todo` in `leak.test.tsx`, not skipped silently: search by the server (the API has a search route, but the web client doesn't use it; it searches its local copy). Saved views (#129, #368) and assignment markers (#357, #358) are shipped and tested; for markers, the count and the dot of My issues, and that "Mark all as seen" can't see the marker of a lost project.

## Release checklist (#145)

List this line in the release checklist: **`pnpm test` passes, including `apps/api/src/leak-suite` (server) and `apps/web/lib/leak-suite` (client).** Both run in CI on every pull request.

## Add a read path

1. Add its rows to `createWorld` in `world.ts` with the scope columns the real server gives them (`project`, `refProject`, `team`, `user`).
2. Add the strings that name the hidden rows to `IN_SECRET` and the lists next to it in `leak.test.tsx`.
3. Add a test under the group of its path, for every person.
4. Break the rule on purpose (make `LeakServer.passes` return `true`, skip `purgeScopes` in `store/pull.ts`) and check the suite fails.
