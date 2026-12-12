# @thrustq/web

The Next.js web app: UI only, it talks to the API through `/api/*` on its own origin ([ADR 0003](../../docs/architecture/decisions/0003-backend-and-database.md)). Setup and commands: [docs/guides/setup.md](../../docs/guides/setup.md).

## Routes

Every page of the signed-in app sits under the workspace slug, so addresses are stable and the same on every client (`/{workspace}/issue/WEB-42`, [ADR 0001](../../docs/architecture/decisions/0001-native-apps-approach.md), rule 7). The builders are in [`lib/routes.ts`](lib/routes.ts): build links with them, never by hand. `lib/routes.test.ts` checks that every pattern below has its page and is listed here.

| Pattern                                  | Page                                         | Built by         |
| ---------------------------------------- | -------------------------------------------- | ---------------- |
| `/[workspace]`                           | Redirects to My issues, the start page       | #169             |
| `/[workspace]/my-issues`                 | My issues                                    | #110             |
| `/[workspace]/team/[teamId]`             | The team list: issues of the team's projects | #110             |
| `/[workspace]/team/[teamId]/settings`    | Team settings                                | #180             |
| `/[workspace]/project/[prefix]`          | A project's issues, list or board            | #189, #190, #111 |
| `/[workspace]/project/[prefix]/settings` | Project settings                             | #182             |
| `/[workspace]/issue/[issue]`             | The issue view, by ID (`WEB-42`) or UUID     | #187, #114       |
| `/[workspace]/settings`                  | Workspace settings (name)                    | #224             |
| `/[workspace]/settings/members`          | Members                                      | #95              |

Outside the workspace: `/` ([start](#first-run): the person's My issues, or the first run), `/invite` ([accepting an invitation](#invitations), public), `/sign-in` and its pages (public, [`lib/auth/return-to.ts`](lib/auth/return-to.ts)), `/dev/*` (specimen pages, development only).

**Values in addresses.** `[workspace]` is `workspace.slug` (lower case, digits, hyphens, up to 40). `[prefix]` is the project prefix (2–5 capitals), which never changes and is unique in the workspace. `[teamId]` is the team's UUID: teams have no slug. `[issue]` is the issue ID or the issue's UUID; a UUID is replaced by the ID, and an old ID by the current one, in the browser from the local copy (#114). A value that can't be valid is Not found before any data is read. The slugs `api`, `dev`, `sign-in` and `_next` are taken by the app (`RESERVED_WORKSPACE_SLUGS` in `@thrustq/shared`), and `workspaceSlugSchema` refuses them, so no workspace can take one.

**Files.** The pages are in `app/(app)/[workspace]/`. The route group `(app)` holds everything that needs a session: its `layout.tsx` wraps them in `SessionGate`, which asks `GET /api/auth/me` and sends a signed-out visitor to sign-in, and someone in no workspace to `/`. `[workspace]/layout.tsx` starts sync ([below](#sync)) and draws Shell C around every page.

## Issue view

`/{workspace}/issue/{ID or UUID}` ([`issue-view.tsx`](components/issue-view.tsx), #187) reads the local copy through `useIssuePage` ([`lib/issue/use-issue-page.ts`](lib/issue/use-issue-page.ts)): `WEB-42` (current or old, `selectIssueByKey`) or the UUID, which is what an issue the server hasn't numbered yet (`WEB-?`) is opened by. A missing issue, an unknown ID and an issue in a private project the person can't see all give the shell's Not found, from the same check, so the page never says which. Until the copy has had its first pull a skeleton shows after 150 ms.

| Piece                                                       | What it does                                                                                                                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`issue-title.tsx`](components/issue-title.tsx)             | The title, the page's `h1`: `Enter` or leaving saves (`issue.set_title`), `Esc` restores, an empty title isn't saved                                 |
| [`issue-header-row.tsx`](components/issue-header-row.tsx)   | The ID and the "⋯" menu (Copy issue ID, Copy link)                                                                                                   |
| [`issue-description.tsx`](components/issue-description.tsx) | The description, read-only: this is the seam for the editor and autosave (#107)                                                                      |
| [`issue-properties.tsx`](components/issue-properties.tsx)   | The properties: the four pickers by mouse and `S P A L`, `I` assigns to you, Created by, Project (a link until #116) and the date input for Due date |

Not here yet: sub-issues, comments and Activity (their own issues), Copy prompt (F18), moving to another project (#116), the layout below 1024 px beyond one column (#188), and the redirects of a UUID or an old ID to the current address (#114).

## Project view

`/{workspace}/project/{prefix}` ([`project-view.tsx`](components/project-view.tsx), #189) reads everything from the local copy. [`lib/project/view-state.ts`](lib/project/view-state.ts) decides what the content card shows, in one pure function:

| State        | When                                                                                                                                             | Shows                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `loading`    | The copy isn't open or read yet, or the project may still be on its way (no first pull yet, or the copy is catching up, as after Create project) | `SkeletonList`, drawn only after 150 ms                                            |
| `not-found`  | The copy has had its first pull, isn't catching up, and the project isn't in it, or it is private and the person isn't in it (the same page, D3) | `ShellNotFound`                                                                    |
| `offline`    | The project isn't on this device and there is no connection                                                                                      | "You're offline. This opens when you're back online."                              |
| `error`      | The project isn't on this device and sync failed or stopped                                                                                      | "This couldn't be loaded." and Reload                                              |
| `empty`      | The project has no issues (also while offline)                                                                                                   | "No issues yet." and Create issue, with this project preselected                   |
| `no-results` | Filters hide every issue (no filter exists until #122)                                                                                           | "No issues match these filters." and Clear filters                                 |
| `list`       | The project has issues                                                                                                                           | [`ProjectIssueList`](components/project-issue-list.tsx): the rows by status (#190) |

`?first-run` (right after the workspace was created) only swaps the `empty` state, and `loading` before the Triage row has arrived, for the first-run state with both hints (F1 step 7). The header (`project-header.tsx`) is the breadcrumb "Team / Project" (a lock after a private project), the List | Board switch (Board greyed until #111, hidden on phones), the Filter toggle (disabled until the panel, #122) and Create issue.

### Issue list (#190)

[`ProjectIssueList`](components/project-issue-list.tsx) draws one group per status, active work first (In Progress, In Review, Todo, Backlog, Done, Canceled), with Done and Canceled collapsed on every visit (remembering is post-MVP, #41). It reads `useIssueGroups({ projectId })`; each [`IssueRow`](components/issue-row.tsx) reads its own issue, labels and assignee, so a change to one issue re-renders one row. The title is the row's link to `/{workspace}/issue/WEB-42`, stretched over the whole row so the editable cells of #109 can sit above it.

The list is **virtualized** with no library: the groups become one flat sequence of headers (32 px) and rows (36, 44 on phones) of fixed heights ([`lib/list/windowing.ts`](lib/list/windowing.ts)), and [`useWindowedRange`](lib/list/use-windowed-range.ts) finds the scrolling ancestor (the content card), turns where the viewport sits into a slice with a binary search and keeps only that slice, plus about eight rows each side, in the DOM. State changes only when the slice does. Only the slice is in the DOM, so a focused row that scrolls out of it is removed and find-in-page sees the drawn rows only: the keyboard selection of #109 has to scroll to an item by its offset and keep the selected or focused item drawn outside the slice. The ID column is a minimum width (`size/col-id`, 56): longer IDs such as `THRUS-1000` push the title instead of running into the status icon. The heights in `project-issue-list.tsx` must match the CSS (`h-row`, `max-md:h-44`, header `h-32`).

`/dev/issue-list?n=1000` shows the list on generated data (development only) for looking at it and measuring a scroll. Measured there in headless Chromium, development build, 1,000 issues, scrolling the whole list at 60 px per frame: median frame 10.0 ms, 99th percentile 10.9 ms, none over 20 ms, never more than 40 rows (814 elements) in the DOM, also with every group open (36,192 px of list).

## Invitations

`/invite` is `[INVITE-ACCEPT]` (F3), the page an invitation link opens (`PUBLIC_APP_URL/invite#token=…`, [`components/invitation-accept.tsx`](components/invitation-accept.tsx)). It is public and outside the `(app)` group: its own API client doesn't redirect on a 401, so a signed-out visitor sees the invitation first. Like the magic-link page it reads the token from the fragment, takes it out of the address and the history entry, and signs nobody in or accepts nothing on load.

- It looks the invitation up (`POST /api/invitations/lookup`, the token in the body) and asks `GET /api/auth/me` who is looking. States: **valid** (details card, Accept), **wrong account** ("Sign out and use the invited address", D18), **blocked** (D19: only "Go to My issues"), **expired, revoked, used** ("Ask the owner for a new invitation"), and "This link doesn't work" for a missing or unknown token.
- **Signed out:** "Sign in to accept" opens `/sign-in?returnTo=/invite`. The token can't travel in that query string, so [`lib/invitation/pending.ts`](lib/invitation/pending.ts) keeps it in `localStorage` (a new tab, as the magic link opens, has no session storage of the first) and the email form sends it as `invitationToken` with the sign-in request, which lets an invited address sign in (D18). Every end state forgets it.
- **Used is not always an error:** a repeat accept by the same person answers `used`. If who is signed in is a member of a workspace, the page opens their My issues instead.
- **After Accept:** the invited project (`/{workspace}/project/{prefix}`), the team page for a team invitation, or My issues for the workspace only, by a full page load: the app starts for a person with no local copy yet.

## Sign-in

`/sign-in` is `[SIGNIN]` (F1). The page reads `returnTo` once, through `safeReturnTo`, and hands it to [`sign-in-screen.tsx`](components/sign-in-screen.tsx), which holds the steps on this one page: the email form, "Check your email" with the sign-in code field and "Resend link", and the invite-only state. The address stays in memory, never in the URL. Someone already signed in (`GET /api/auth/me` answers) goes straight on to `returnTo`.

`/sign-in/confirm` is `[SIGNIN-CONFIRM]`, the page the magic link opens (`/sign-in/confirm#token=…`). Opening it signs nobody in (mail scanners follow links, ADR 0003): it reads the token from the fragment, takes it out of the address and the history entry, and only the "Sign in" button POSTs it. The page sends no `Referer`.

After either one signs in, the browser loads the API's `redirectPath` (the `returnTo` sent with the request), checked again with `safeReturnTo`, or `/`, with `location.replace` so Back doesn't return to sign-in.

| Piece                                                                                                              | What it does                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`auth-layout.tsx`](components/auth-layout.tsx)                                                                    | The split layout: form column left, `auth-brand-panel` right from 1024 px; below that `auth-brand-hero` above the form and 44 px controls                                                                                             |
| [`auth-brand-panel.tsx`](components/auth-brand-panel.tsx), [`auth-brand-hero.tsx`](components/auth-brand-hero.tsx) | `auth/brand-panel` (preview passed in: `auth-product-preview.tsx` for `product`) and its phone version                                                                                                                                |
| [`sign-in-layout.tsx`](components/sign-in-layout.tsx)                                                              | The frame both sign-in pages share: the layout, the panel with its "New" strip, the hero headline and the footer line                                                                                                                 |
| [`sign-in-sent.tsx`](components/sign-in-sent.tsx), [`sign-in-code-form.tsx`](components/sign-in-code-form.tsx)     | "Check your email": the sign-in code field (wrong code, expired, pending) and "Resend link" after 30 s, which waits out a 429 too                                                                                                     |
| [`sign-in-confirm.tsx`](components/sign-in-confirm.tsx)                                                            | The magic-link page: the "Sign in" button, expired, broken link and invite-only                                                                                                                                                       |
| [`lib/auth/sign-in-request.ts`](lib/auth/sign-in-request.ts)                                                       | `POST /api/auth/sign-in` through `api`, every answer mapped to a state (sent, invite-only, invalid, rate-limited with the wait, not sent, offline, failed) and its copy                                                               |
| [`lib/auth/sign-in-confirm.ts`](lib/auth/sign-in-confirm.ts)                                                       | `POST /api/auth/sign-in/confirm` with the code and address or the link token, every answer mapped to a state (signed in with the checked path, wrong code, expired, invite-only, invalid, rate-limited, offline, failed) and its copy |

The address is checked with the API's own `emailSchema` when the form is sent, not while typing; the code with `signInCodeSchema`, so a typo never uses up one of the five tries.

## First run

`/` ([`start-screen.tsx`](components/start-screen.tsx)) is where sign-in leads without a `returnTo` (F1). `GET /api/auth/me` decides, and nothing is drawn before it answers:

| Answer                       | What happens                                                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| In a workspace               | Replaced by My issues. Nobody with a workspace sees the screens below                                                                                                            |
| No workspace, may create one | `[WS-CREATE]`: the workspace name, one field ([`workspace-create-form.tsx`](components/workspace-create-form.tsx), in [`first-run-layout.tsx`](components/first-run-layout.tsx)) |
| No workspace, may not        | The invite-only state of sign-in                                                                                                                                                 |
| 401                          | The API client sends the person to sign-in                                                                                                                                       |
| No answer, or a server error | A message with "Try again"                                                                                                                                                       |

The form sends only the name ([`lib/workspace/create-workspace.ts`](lib/workspace/create-workspace.ts)): the API derives the address and the Triage prefix, and the field's hint shows both, because neither can be changed. A name without Latin letters gives `workspace` and `TRI`. "Use a different email" signs out first.

Creating opens the Triage project's list with `?first-run` (`firstRunPath`), which shows the first-run empty state: Create issue and Create project. The buttons get their dialogs in #105 and #181; #108 lets the data, not the address, decide when a list is empty.

## Sync

The local-first data layer ([sync protocol](../../docs/architecture/sync-protocol.md), [ADR 0002](../../docs/architecture/decisions/0002-offline-and-sync-model.md)). Three layers, none of them React:

- [`lib/local-db`](lib/local-db): the IndexedDB database per person and workspace (Dexie): the confirmed copy, the queue, the cursor and held sets. `applyPullChanges` writes a pull in one transaction.
- [`lib/store`](lib/store): the in-memory store the UI reads through selector hooks: the confirmed copy with the queue replayed on top.
- [`lib/sync`](lib/sync): the engine. `mutate` applies a mutation optimistically and queues it; `push` sends the queue; `pull` applies changes, purge and bootstrap with the new cursor, then rebases the queue on top. Every push and pull runs under one Web Lock per database, so tabs never interleave.

**Start.** `SyncProvider` (in `[workspace]/layout.tsx`) gives the pages the store at once, `loading` until the local copy is read. It reads the local copy of the person who was signed in to this workspace last time (a hint in `localStorage`) without waiting for the network, read-only (`openWorkspaceSync`: nothing is pushed or pulled). Sync starts only when `GET /api/auth/me` names the same person and workspace; then `useSyncEngine()` returns the engine for `mutate`. Someone else: the remembered copy is never synced, every other person's local database is deleted and the confirmed person's copy opens in a fresh store. A `401`, or a person signed in to another workspace: the copy is hidden and kept on disk. Offline: the copy stays on screen, read-only, and `/api/auth/me` is asked again on the next wake-up (decision 34 of the protocol).

**When it syncs.** `engine.start()` runs a round (push what is pending, then pull) at start, when the tab shows again, gets focus or comes back online; a pull after every push that sent something; and a pull every 30 seconds while the tab is visible. A hidden tab never pulls. Each pull rebuilds the layers from the queue as stored, so changes another tab queued show up here; when another tab pulled since this store was filled, the whole confirmed copy is read again instead of applying only the delta.

**Answers.** `reset` (any reason, `cursor_expired` too) deletes the confirmed copy at once, keeps the queue and pulls again from scratch; a second `reset` in a row gives up until the next round. An answer to a pull sent from a state that is no longer stored (two tabs without Web Locks, a late answer) is dropped unwritten. A failed pull changes nothing. `upgrade_required` stops syncing and reloads the page once (`reloadForUpgrade`, a marker in `sessionStorage`), never in a loop.

**Rejections and drops.** A rejected mutation, one given up after five `error` results, and every entry the [dangling rule](../../docs/architecture/sync-protocol.md#dangling-mutations) strands with it leave the queue and the view in one go; the rule also runs inside each pull's local transaction, so a purge removes the rows and the pending mutations for them together (`lib/sync/dangling.ts`; `applied` entries are never dropped). The engine reports each batch through `onRollback`; `showRollbackNotices` (`lib/sync/rollbacks.ts`) raises **one `rollback` toast per issue** with the text the docs define ("Couldn’t save WEB-42: you no longer have access."), named as the person saw the issue before the rollback (`WEB-?` for one created offline). Codes the dialogs show inline (`label_name_taken`, `prefix_taken`, …) raise no toast; codes that mean a bug here are reported. `MutationHandle.settled` also resolves when another tab pushed the mutation: `applied` with its result when this tab sees it in the stored queue, `elsewhere` when it is already gone.

**Status, retries, 401.** `engine.getStatus()` / `subscribeStatus()` give `idle`, `syncing`, `offline` (from `online` / `offline` events) or `error`, the queue's `pending` count, `stopped` and `hasCopy`; pages read them with `useSyncStatus()` and ask "can I edit now?" with `useCanEdit()` (`false` while the copy is read-only before the session is confirmed, and once sync stopped). `SyncIndicator` in the sidebar footer shows them: "Offline, changes will sync" for `offline` and `error`, "Syncing…", nothing when idle. A failed push or pull (and an `error` result) retries with backoff (`lib/sync/backoff.ts`: 1 s doubling to 60 s, +20 % jitter, at least `Retry-After`), one retry at a time, reset on success, paused while offline or hidden; a request that failed across a connection change doesn't count. A `401` stops sync, keeps the copy and the queue on disk and hides them (`onUnauthorized`; the API client sends the person to sign-in); the next provider after sign-in pushes the queue. A `400` stops sync until reload.

**Sign-out and removal (#84).** `useSignOut` (the last item of the workspace menu in the sidebar, #91; it returns `start` and the `dialog` to render) runs `prepareSignOut`: online, `engine.push()` first (bounded to 8 s), then `countUnsentChanges()` counts the `pending` queue entries of **every** Thrustq database on the origin. `0` signs out at once; more asks in a destructive `ConfirmDialog` ("N changes have not reached the server yet…"), so the dialog appears only when the queue is not empty. `signOut` (`lib/auth/sign-out.ts`) marks the sign-out in `localStorage` (the provider then opens and syncs nothing), closes the engine, deletes every local database and the identity hints, signals the other tabs, ends the session (`POST /api/auth/sign-out`) and opens `/sign-in`. The data goes before the session: when the request fails (offline) the mark stays and `checkSession` (the `SessionGate` and the sign-in screen use it) retries the revoke before asking who is signed in; a new sign-in clears the mark. Other tabs hear a `storage` event on `thrustq:signed-out` and `SessionGate` sends them to `/sign-in`. A `404 not_found` from a push or pull (only the API's own body; a proxy's `404` is an ordinary failure) stops the engine (`stopped: 'removed'`, `onRemoved`), and the provider deletes that person's database of the workspace, queue included, forgets the hint and opens the start page.

**Purged while looking.** `useRowPresence(entity, id)` says `found`, `loading` or `missing`; `RowGate` ends a missing row (one that was there and went, or one the synced copy doesn't have) in the shell's Not found. The issue view (#187) asks `usePresence` (the same rule, for an issue found by its ID) and draws `ShellNotFound` itself; the project views follow with #108.

Tests: [`lib/sync/vectors.test.ts`](lib/sync/vectors.test.ts) runs the shared vectors against the engine; [`rejections.test.ts`](lib/sync/rejections.test.ts) and [`connection.test.ts`](lib/sync/connection.test.ts) cover the above.

## Not found and errors

| Case                                                                   | What shows                                             | File                                                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Unknown address under a workspace, or `notFound()` in one of its pages | Not found **inside** the shell                         | `app/(app)/[workspace]/[...rest]/page.tsx` sends unclaimed addresses to `app/(app)/[workspace]/not-found.tsx` |
| Anything else unknown (e.g. a segment that isn't a slug)               | Not found in the bare window                           | `app/not-found.tsx`                                                                                           |
| An error thrown while rendering, the shell included                    | "Something went wrong", replacing the **whole window** | `app/error.tsx`; `app/global-error.tsx` for the root layout itself                                            |

There is deliberately no `error.tsx` under `app/(app)/`: one there would keep the shell around the error, and the approved prototype replaces the whole window ([prototypes](../../docs/design/prototypes.md#empty-loading-and-error-states-25), States, open point 1).

## Shell C

**Sidebar data (#91).** `Sidebar` reads the open local copy: `useSyncIdentity()` (the provider's person and workspace, the remembered person's while the copy is read-only) gives the user ID; `useWorkspaceRole`, `useSidebarTeams` and `useSidebarProjects` (`lib/store/query.ts`) give the role, the teams (every team for an owner, the person's own otherwise) and each team's projects. The projects are filtered again on the client with the permission rule (data-model.md, `visible_project`), so a private project the person isn't in, or one of a team they aren't in, never shows even if the copy held it; archived projects are left out; the team's default (Triage) project comes first. Owners also get a settings icon link after each team's name (`Settings of {team}`, #180) and one at the end of each project row (`Project settings of {project}`, #182). The workspace menu holds Members, Settings (owners) and Sign out; Invite people is at the bottom, for owners. The phone drawer renders the same `Sidebar`.

**Members page (#95).** `MembersPage` ([`components/members-page.tsx`](components/members-page.tsx)) lists the workspace's current members from the local copy (`useWorkspaceMembers`: the synced `workspace_member` and `user` rows), so it shows at once and offline. A member sees it read-only: the role as text, no buttons. An owner gets a role button (the two roles) and "⋯" (Change role, Remove in the danger tone) per row. Role change and removal are online mutations (`workspace_member.set_role`, `workspace_member.remove`): offline, role items are disabled with "Needs a connection", and the remove dialog stays open with its confirm button unavailable. The role shows as changed from the click until the pull brings the row; a refusal puts the old role back and says why in a toast ([`lib/members.ts`](lib/members.ts)). Remove opens `RemoveMemberDialog`, which asks `GET /api/workspaces/{workspaceId}/members/{userId}/removal-impact` and says what the person will lose (F15); the confirm button waits for the numbers. The last owner (the only current owner in the synced rows, D10) can be neither demoted nor removed: the items are disabled with "A workspace needs at least one owner". Nobody removes themselves here: leaving a workspace has no screen. Pending invitations are added by the invitation issues.

**Workspace settings (#224).** `/[workspace]/settings` (`components/workspace-settings.tsx`) is the workspace name field with Save, for owners. The page decides from the local copy: an owner gets the form, a member (or someone with no current membership in a copy that has had its first pull) gets the shell's Not found, and until the role is known the skeleton shows. Saving sends the `workspace.rename` mutation through `lib/workspace/rename-workspace.ts` and waits for the server's answer (an online mutation has no optimistic effect); the new name reaches the sidebar with the pull that follows, and other clients with theirs. Offline, Save is `aria-disabled` with "Needs a connection" in a tooltip and beside the button. The address and issue IDs are fixed (D15) and not editable.

**Team settings (#180).** `/[workspace]/team/[teamId]/settings` (`components/team-settings.tsx`) is for owners, reached from the settings icon next to the team in the sidebar. The page decides from the local copy: an owner of a team in the copy gets the page, a member (or an owner for a team that is not in the copy, once the first pull has happened) gets the shell's Not found, and until then the skeleton shows. The name field and Save are `RenameForm` ([`components/rename-form.tsx`](components/rename-form.tsx), shared with workspace settings) and send `team.rename` through `lib/team/team-settings.ts`. Below it, Members lists the team's current members from the local copy with their role in the workspace and a "⋯" menu with Remove. "Add member" opens a picker of the workspace's current members who are not in the team (`team_member.add`). Remove opens `RemoveTeamMemberDialog`, which asks `GET /api/teams/{teamId}/members/{userId}/removal-impact` and says how many projects the person will lose and how many issues will be unassigned (F15); the confirm button waits for the numbers. All of these are online mutations: offline, Save, Add member and Remove are `aria-disabled` or disabled with "Needs a connection". An added member shows with the pull that follows the mutation. Not compared with the Figma prototype (the Figwright plugin was not connected): built from [prototypes](../../docs/design/prototypes.md) and [components](../../docs/design/components.md).

**Project settings (#182).** `/[workspace]/project/[prefix]/settings` (`components/project-settings.tsx`) is for owners, reached from the settings icon at the end of each project row in the sidebar (`Project settings of {project}`; on a pointer device it shows on hover and focus). The gate is the team page's: an owner of a project in the copy gets the page, a member (or an owner for a prefix that is not in the copy, once the first pull has happened) gets the shell's Not found, and until then the skeleton shows. The name is `RenameForm` and `project.rename` (`lib/project/project-settings.ts`); the prefix is a read-only field (D15). Access is a Public / Private `SegmentedControl` that opens a dialog and changes nothing until it is confirmed; the Triage project has no toggle (D21). Making it private is `MakePrivateDialog`: step one picks who stays from the team (nobody ticked to start; owners always see it, D20), step two asks `POST /api/projects/{id}/access-impact` with the very arguments of `project.set_access` and shows who loses access and how many issues are unassigned; "Make private" waits for the numbers. Making it public is a confirm dialog with no numbers (nobody loses access). A private project lists its members (`project_member` rows of current workspace members) with Add member and Remove; a public one has no list (D20). **The remove dialog's number is counted in the local copy**: `access-impact` answers zeros when the access does not change, so it can't be asked for one member; the local copy holds every issue of a project an owner sees, and D9 unassigns exactly the issues assigned to the person who loses access (an owner keeps access, so nothing). Every change is an online mutation: offline the toggle, Save, Add member and Remove are disabled with "Needs a connection". Not compared with the Figma prototype (the Figwright plugin was not connected): built from [prototypes](../../docs/design/prototypes.md) and [components](../../docs/design/components.md).

The frame is [`components/app-shell.tsx`](components/app-shell.tsx) with [`sidebar.tsx`](components/sidebar.tsx), and each page renders [`shell-header.tsx`](components/shell-header.tsx) and [`shell-content.tsx`](components/shell-content.tsx) itself (pages without their screen yet use `shell-placeholder.tsx`). Measurements: [layout.md](../../docs/design/layout.md#shell-c-anatomy).

Landmarks, in focus order: the skip link ("Skip to content", to the content card), the sidebar (`nav` "Sidebar"), the header card (`header`, the page's `h1`), the content card (`main`).

### Sidebar

The sidebar is rendered once and shown by two parts, both under [`sidebar-provider.tsx`](components/sidebar-provider.tsx) (the shared state) ([layout.md](../../docs/design/layout.md#sidebar-behavior)):

| Width    | Form                                                                                                 | File                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| ≥ 1024   | Docked; resizable 200–320 by its edge; collapses to the 8 px margin and peeks on hover of that strip | [`sidebar-dock.tsx`](components/sidebar-dock.tsx), [`sidebar-resize-handle.tsx`](components/sidebar-resize-handle.tsx) |
| 768–1023 | Hidden; opens as a level-3 overlay without a scrim                                                   | [`sidebar-drawer.tsx`](components/sidebar-drawer.tsx)                                                                  |
| < 768    | Full-bleed cards, 48 px header with the menu button; the sidebar is a drawer on the scrim            | [`sidebar-drawer.tsx`](components/sidebar-drawer.tsx)                                                                  |

The header's button ([`sidebar-toggle.tsx`](components/sidebar-toggle.tsx)) and `⌘\` / `Ctrl \` toggle the form the width shows. The overlay and drawer are modal: focus is trapped, `Esc` or a click outside closes them, and focus returns to the button. `⌘\` is bound by `SidebarProvider` in the [shortcut registry](#keyboard-shortcuts).

Collapse and width are remembered per browser in cookies ([`lib/sidebar-state.ts`](lib/sidebar-state.ts)), read by `app/(app)/[workspace]/layout.tsx`, so the server renders the remembered state: no flash and no hydration mismatch. Tests fake the window width with [`lib/testing/viewport.ts`](lib/testing/viewport.ts) (jsdom has no `matchMedia`).

## Keyboard shortcuts

Every shortcut is defined once, in [`lib/shortcuts/definitions.ts`](lib/shortcuts/definitions.ts): its scope, its keys and its words. A key may mean one thing per scope; a duplicate throws, in the table and when two handlers are bound at once (in production the second binding is only logged with `console.error`, and the first one stays). There are no key sequences and no customization.

| To                                  | Use                                                                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Act on a shortcut                   | `useShortcut(id, handler)` ([`hooks.ts`](lib/shortcuts/hooks.ts)); return `false` to decline the key                       |
| Close something or go back on `Esc` | `useEscape(handler, { level })`                                                                                            |
| Handle a key inside a field         | `matchesShortcut(event, id)` (`⌘Enter` in a composer)                                                                      |
| Show a hint                         | `shortcut={id}` on `Button`, `IconButton`, `Tooltip`, menu and picker items, `TextInput`, `SidebarItem`; or `ShortcutKeys` |
| Move a selection in a list or board | [`useSelection`](lib/use-selection.ts), on the headless model in [`lib/selection.ts`](lib/selection.ts)                    |

**When a key fires** ([`registry.ts`](lib/shortcuts/registry.ts)). Not while typing (inputs, textareas, `contenteditable`, comboboxes), unless it is a `⌘` / `Ctrl` shortcut marked `whileTyping` (`⌘K`, `⌘\`, `⌘Enter`). Not while a menu, popover, picker or dialog is open, unless it is in the `dialog` scope or the handler accepts that overlay (`⌘\` inside the sidebar drawer). `Enter` stays with a focused button or link.

**`Esc`**, one press per step: an open tooltip or overlay, then the field being typed in, then the newest `layer` (the peeking sidebar), then `back` (the issue view returns to the page it came from, or to My issues).

**`key` or `code`** ([`keys.ts`](lib/shortcuts/keys.ts)):

| Shortcut                      | Matches                                      | Why                                                                                                                      |
| ----------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Letters (`C`, `J`, `⌘K`)      | `key`; `code` when the layout types no Latin | The letter on the key (AZERTY, Dvorak), and still usable on Cyrillic or Greek layouts                                    |
| `/`                           | `key`, with `Shift` or `AltGr` allowed       | Some layouts need them to type it                                                                                        |
| `⌘\`                          | `key`, or the physical key `code: Backslash` | Windows reports `AltGr` as `Ctrl Alt`, so a typed `\` can't count. `Ctrl` + the key left of `Enter` (`#` in German) does |
| `Enter`, `Esc`, arrows, `Tab` | `key`, exact modifiers                       | The same on every layout                                                                                                 |

**Selection** is one item, where `J` / `K`, the arrows, `Enter` and `S P A I L` act; it also holds focus (one roving `tabindex`) and is remembered per `memoryKey` while the app is open. It stops at the ends. There is no multi-row selection. Try it on `/dev/components`.

**Editor keys** (`editor` scope) are never registered: [`markdown-editor.tsx`](components/markdown-editor.tsx) matches them on its own `keydown` with `matchesShortcut`, so they work only while it has focus. Single letters never fire in it, because it is a text field.

## Markdown editor

[`markdown-editor.tsx`](components/markdown-editor.tsx) is the multi-line editor of descriptions and comments (#186): a native `textarea`, plain Markdown in and out, `type/reading`, min height 120, growing with its text up to 480 and then scrolling (`field-sizing: content`, measured by hand where the browser lacks it). It is controlled (`value`, `onChange`) and knows nothing about sync or autosave.

| Key or action                 | What it does                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------- |
| ⌘B, ⌘I, ⌘E (`Ctrl` elsewhere) | Bold `**`, italic `_`, code: wraps the selection, unwraps it when wrapped, or inserts the pair around the caret |
| ⌘] and ⌘[                     | Indent the selected lines under the list item above (2 or 3 spaces), or outdent one level                       |
| Enter in a list or quote      | Continues it (the next number, an unchecked task box); on an empty item ends it with a blank line               |
| Shift Enter                   | A plain line break                                                                                              |
| Paste a URL over a selection  | `[text](url)`. `⌘K` stays the command menu                                                                      |
| Tab                           | Moves focus on: the field never traps the keyboard                                                              |
| ⌘Enter                        | `onSubmit` when given (and stops there); otherwise the key goes on to the host (the dialog's `submit`)          |
| Esc                           | `onEscape` when given; otherwise leaves the field and keeps the text. Never stopped, so a dialog still sees it  |

- **Undo.** Formatting goes through the browser's `insertText` (`document.execCommand`), so `⌘Z` / `⌘⇧Z` undo and redo it like typing (checked in Chromium, Firefox and WebKit). WebKit (Safari) merges it into the typing just before it, so one `⌘Z` undoes both; redo brings both back. Where the browser refuses it, the text changes with `setRangeText` and that one step is not on the undo stack.
- **Input methods.** Nothing is formatted or continued while composing (`isComposing`, `compositionstart`, and Safari's `keyCode` 229 for the committing `Enter`).
- **Preview.** `previewToggle` shows the Write / Preview `SegmentedControl` ("Editor mode"); the description has none (components.md: no buttons, no helper line). Preview uses `Markdown`, so what is previewed is what is shown, raw HTML stays text, and it renders only while previewing: typing in a long description never renders Markdown. The field stays in the page (hidden) so its undo history survives.
- **Seams for autosave (#107).** `onBlur`, `onIdle` (once after `idleDelay` ms without a change) and `onSubmit`. A new `value` from outside keeps the caret with its text (`mapOffset`); the same text leaves it alone.
- **Name.** `Field` gives the label and hint; the composer uses `aria-label="Add a comment"` (accessibility.md, Issue view).
