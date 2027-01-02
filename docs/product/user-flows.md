# User flows

> Issue: [#8 Document user flows](https://github.com/Hagrid862/Thrustq/issues/8) · Parent: [#2 Product definition & scope](https://github.com/Hagrid862/Thrustq/issues/2) · Milestone: Planning & Design
>
> **Source of truth:** [MVP scope](mvp-scope.md). Decisions are referenced as D1–D26. All **Must** flows are covered, plus three Should flows: F18 (Copy prompt), F19 (saved views) and F20 (archive a project).
>
> **Status:** agreed, and in line with the [screen prototypes](../design/prototypes.md) (#19–#26, #29), which the owner approved on 2026-12-07. The owner decisions from the flows review are D16–D25 in the scope. The offline assumptions are settled in [ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md), see [Decisions and assumptions](#decisions-and-assumptions).

## How to read this

- **Roles:** _Owner_ and _Member_ (D3). "Anyone" means any signed-in user who can see the project ([permission rule](mvp-scope.md#decisions)).
- **Keyboard:** shortcuts come from the README table (`⌘K C S P A L I / J K Enter Esc ⌘Enter Tab`, arrows on the board). Everything else is reachable through `⌘K`.
- **_(proposed)_** marks small UI details that no prototype shows. They are not owner decisions. The other small defaults (Backlog as default status, 2–5 letter prefixes, "Mark all as seen", layout remembered per project) are approved.
- **Screens:** codes like `[LIST]` refer to the [Screens and states inventory](#screens-and-states-inventory), with the prototype that shows each one.
- **Every edit is optimistic** (shown instantly, synced in the background, D11) and **recorded in the issue's Activity** with who made it. This is not repeated in each flow.
- **No access looks like not found.** Anywhere a user hits something they can't see, they get the same "Not found" page, so private projects don't leak their existence.

## Flows

| # | Flow | Actor |
| --- | --- | --- |
| F1 | [Sign in and first run](#f1-sign-in-and-first-run) | Anyone |
| F2 | [Invite people](#f2-invite-people) | Owner |
| F3 | [Accept an invitation](#f3-accept-an-invitation) | Invitee |
| F4 | [Create a team](#f4-create-a-team) | Owner |
| F5 | [Create a project](#f5-create-a-project) | Owner |
| F6 | [Create an issue (full form)](#f6-create-an-issue-full-form) | Anyone |
| F7 | [Quick create (`C`)](#f7-quick-create-c) | Anyone |
| F8 | [Edit inline from list and board](#f8-edit-inline-from-list-and-board) | Anyone |
| F9 | [Browse list and board](#f9-browse-list-and-board) | Anyone |
| F10 | [My issues](#f10-my-issues) | Anyone |
| F11 | [Search and filter](#f11-search-and-filter) | Anyone |
| F12 | [Command menu (`⌘K`)](#f12-command-menu-k) | Anyone |
| F13 | [Comment on an issue](#f13-comment-on-an-issue) | Anyone |
| F14 | [Move an issue to another project](#f14-move-an-issue-to-another-project) | Anyone |
| F15 | [Remove a member](#f15-remove-a-member) | Owner |
| F16 | [See a new assignment](#f16-see-a-new-assignment) | Assignee |
| F17 | [Work through a connection drop](#f17-work-through-a-connection-drop) | Anyone |
| F18 | [Copy an issue for an AI coding agent](#f18-copy-an-issue-for-an-ai-coding-agent) (Should) | Anyone |
| F19 | [Save a view](#f19-save-a-view) (Should) | Anyone |
| F20 | [Change or archive a project](#f20-change-or-archive-a-project) (archive is Should) | Owner |
| F21 | [Sign out](#f21-sign-out) | Anyone |

On a phone, see [phone web](#phone-web).

---

### F1. Sign in and first run

**Actor:** anyone. **Trigger:** opens the app URL while signed out.

1. `[SIGNIN]` asks for an email address (D16). The address is checked when the form is sent, not while typing.
2. User gets one email (sent through Resend, D25) with a magic link **and** a short sign-in code (D16). They open the link and press "Sign in" on the page it opens, which names the address (in a browser signed in to another account it asks before switching) ([ADR 0003](../architecture/decisions/0003-backend-and-database.md#sign-in)), or type the code on `[SIGNIN]`, which shows "Check your email" with a code field meanwhile.
3. **Has a workspace:** lands on `[MYISSUES]` (F10). Done.
4. **Has a pending invitation:** continues in F3.
5. **Neither, and allowed to create one** (first user or on the allowlist, D17): `[WS-CREATE]` asks for the workspace name, with one field.
6. The workspace is created. The user is its **owner** (D10). A first team, named like the workspace, is created with its Triage project (the team's default project, D8, D21), so quick create works immediately.
7. Lands on `[LIST]` of the Triage project in its empty state, with two hints: create an issue (`C`) and create a project (F5).

**Alternatives and errors**
- **Neither, and not allowed to create one** (D17): `[SIGNIN]` no-access state, "Thrustq is invite-only for now. Ask someone to invite you."
- Magic link expired or already used: back to `[SIGNIN]` with "This link has expired, send a new one".
- Wrong code: inline "That code doesn't match. Check the email or send a new one." After a few wrong tries, the code stops working and a new email is needed.
- Code expired or already used (same expiry as the link, single-use): inline "This code has expired, send a new one".
- Link opened on another device than the one that asked: that device is signed in; the original screen keeps waiting, and the code still works there until it's used or expires.
- Email doesn't arrive: "Resend link" after a short delay.
- Session expired while working: signed-out state. Unsynced local changes are kept and sync after sign-in (F17).
- A link into a workspace the person is not in: "Not found". A link into another of their own workspaces opens it (#716).

**Screens:** `[SIGNIN]`, `[SIGNIN-CONFIRM]`, `[WS-CREATE]`, `[LIST]` empty state, `[SHELL]`.

---

### F2. Invite people

**Actor:** owner (D3). **Trigger:** "Invite people" at the bottom of the sidebar, or in `⌘K`.

1. `[INVITE]` opens, scoped to the page you are on: a team or a project on its pages and settings, otherwise the workspace.
2. Owner enters one or more email addresses (sent through Resend, D25), or chooses "Copy invitation link". Email invitations work only for that address, links are single-use, both expire after 7 days (D18).
3. Scope rules, shown in the dialog:
   - **Workspace:** joins the workspace only, sees nothing until added to a team.
   - **Team:** joins the workspace and the team, sees the team's public projects.
   - **Project:** joins the workspace, the project's team and the project, sees that project (and the team's public projects).
   An email invitation can make the person an **owner** of the workspace (#700); a link always invites a member. Someone already in the workspace keeps their role.
4. Owner sends. The invitation appears as **Pending** in the member list of that scope, with Revoke, Resend and its expiry date.

**Alternatives and errors**
- Email belongs to someone already in that scope: inline "Already in this workspace" / "Already in this team" / "Already in this project".
- Email belongs to someone in the workspace but not in this team or project: added directly, no invitation needed. They see it on next sync.
- Email belongs to someone in **another** workspace: invited like anyone else, and they join this one as well (#716). The owner is told nothing about their other workspaces.
- Invalid email: inline error, the rest of the list still sends.
- Member (not owner): the sidebar entry isn't shown.

**Screens:** `[INVITE]`, `[WS-MEMBERS]`, `[TEAM-SETTINGS]`, `[PROJECT-SETTINGS]` (pending invitations), toast.

---

### F3. Accept an invitation

**Actor:** invitee (new or existing user). **Trigger:** opens an invitation link or email.

```mermaid
flowchart TD
  A[Open invitation link] --> B{Signed in?}
  B -- no --> C[Sign in, then return to link]
  B -- yes --> D{Invitation valid?}
  C --> D
  D -- expired / revoked / used --> E[Invitation invalid: ask the owner for a new one]
  D -- valid --> F{Email invite: same address? D18}
  F -- no --> G[Wrong account: sign in with the invited address]
  F -- yes --> J[Join workspace / team / project]
  J --> K[Land on the invited scope]
```

1. `[INVITE-ACCEPT]` shows who invited them, to which workspace and which team or project, and an Accept button.
2. Not signed in: F1 sign-in, then return to the invitation automatically.
3. Accept. The user joins the scope (F2 step 3 rules).
4. Lands on the invited project's `[LIST]`, or the team's first public project, or `[MYISSUES]` for workspace-only invites.

**Alternatives and errors**
- Expired (after 7 days), revoked or already used (links are single-use): `[INVITE-ACCEPT]` invalid state with "Ask the owner for a new invitation" (D18).
- Email invitation, signed in with a different address: wrong-account state with "Sign out and use the invited address" (D18).
- Already in that workspace, team or project: goes straight to it.

**Screens:** `[INVITE-ACCEPT]` (valid, invalid, wrong account), `[SIGNIN]`.

---

### F4. Create a team

**Actor:** owner. **Trigger:** `⌘K` → "Create team", or "+" next to Teams in the sidebar.

1. `[TEAM-CREATE]` asks for a name and the prefix of its Triage project (D21), proposed from the name (e.g. "Web" → `WEB`).
2. Optionally add members from the workspace, or invite new ones (F2).
3. Create. The team appears in the sidebar with its Triage project: always public, can't be deleted or made private. The owner can rename it later; the prefix stays (D21). The creator does not have to be a member: owners see everything.

**Alternatives and errors**
- Prefix taken in the workspace (D4): inline "WEB is already used by Web Platform", with a suggestion.
- Prefix format invalid: inline error (allowed format: 2–5 letters).
- Name empty: Create stays disabled.

**Screens:** `[TEAM-CREATE]`, `[TEAM-SETTINGS]` (members tab), `[SHELL]` sidebar.

---

### F5. Create a project

**Actor:** owner. **Trigger:** `⌘K` → "Create project", "+" next to a team's projects in the sidebar, or "Create project" in the first-run empty state.

1. `[PROJECT-CREATE]` asks for:
   - **Team** (prefilled with the current team, D1).
   - **Name.**
   - **Prefix**, proposed from the name, fixed after creation (D15). The dialog says so.
   - **Access:** Public (whole team, default) or Private (chosen members) (D2).
   - **Members:** private projects only, pick from the team. Nobody is preselected, not even the creator: owners see every project without a membership (D20), so a private project with nobody picked is "Owner alone". Public projects have no member list: the whole team is in (D20).
2. Create. The project appears under its team in the sidebar and opens in `[LIST]` empty state.

The three setups from the scope:

| Setup | Access | Members |
| --- | --- | --- |
| Owner alone | Private | Owner only |
| Half the team | Private | Chosen subset |
| Whole team | Public | No list, the whole team is in (D20) |

**Alternatives and errors**
- Prefix taken: inline error naming who has it ("WEB is already used by Web.") and a free prefix to use. Prefixes are letters only (D15), so the suggestion is a longer or shorter start of the name or its initials (`WEBP`, `WP`), never with a digit.
- Picking someone not in the team: not possible. Inviting them from that project (F2) adds them to the team too.
- Later change of access (`[PROJECT-SETTINGS]`):
  - Public → Private: the owner picks who stays (D20), then a confirm dialog lists people who lose access and how many issues get unassigned (D9).
  - The Triage project has no access toggle (D21).
  - Private → Public: confirm dialog "Everyone in the team will see this project".

**Screens:** `[PROJECT-CREATE]`, `[PROJECT-SETTINGS]` (access, members), confirm dialog, `[LIST]` empty state.

---

### F6. Create an issue (full form)

**Actor:** anyone with access to at least one project. **Trigger:** `⌘K` → "Create issue", or `C` then "Add details" (`⇧Enter`).

1. `[CREATE]` opens with focus in **Title**.
2. Optional fields, all keyboard-reachable from the open form: **Description** (Markdown), **Project** (prefilled, see F7 rule), **Status** (Backlog by default), **Priority** (`P`), **Assignee** (`A`), **Labels** (`L`), **Cycle**, **Estimate**, **Due date**, **Parent** and **Relation**.
3. `⌘Enter` creates. The dialog closes, a toast shows the new ID (`WEB-43`) with "Open". With **Create more** on, it stays open for the next issue instead, keeping every property and the parent.
4. The issue appears in all open lists that match.

**Alternatives and errors**
- Empty title: Create disabled.
- Assignee picker only lists people who can see the selected project. Changing the project to one the chosen assignee can't see clears the assignee with a short notice.
- Offline: created locally with a temporary ID (`WEB-?`), which becomes final after sync (F17).
- `Esc` with content typed: "Discard this issue?" with "Discard issue". Drafts are not saved. `Esc` on an empty form just closes it.

**Screens:** `[CREATE]` (collapsed and expanded), inline pickers `[PICKER]`, toast.

---

### F7. Quick create (`C`)

**Actor:** anyone. **Trigger:** `C` from anywhere outside a text field, the Create issue button, or "+" on a board column header (which also sets that status).

1. `[CREATE]` opens collapsed on a scrim, where the command menu opens: a title field, a small project chip and "Add details".
2. Type the title, `Enter`. Created. Target: **under 3 seconds** (success criterion 6).

**Which project the issue goes to**
1. The project currently open, if any.
2. Otherwise, the last project the user created an issue in.
3. Otherwise, the Triage project of the user's first team (D8).

The project chip shows the choice. Change it with `Tab` → type to filter; after a pick the focus is back in the title, so `Enter` creates.

**Alternatives and errors**
- User is in no team: `C` and the Create issue button show a toast, "You're not in a team yet. Ask an owner to add you." (no dead-end form).
- The last-used project is no longer visible (access removed): falls back to the next rule.

**Screens:** `[CREATE]` collapsed, toast.

---

### F8. Edit inline from list and board

**Actor:** anyone who can see the issue. **Trigger:** an issue is selected (focused row or card) or hovered.

1. Press `S` (status), `P` (priority), `A` (assignee) or `L` (labels).
2. `[PICKER]` opens next to the issue, with type-to-filter and `J`/`K` or arrows.
3. `Enter` applies. Labels are multi-select: `Enter` toggles, `Esc` closes.
4. The row or card updates instantly. On the board, a status change moves the card to its new column and keeps it selected.

With the mouse: click the status, priority, assignee or label cell to open the same picker. On the board, drag a card between columns to change status. A drop changes only the status: there is no manual ordering.

**Alternatives and errors**
- Assignee picker lists only people who can see the project (permission rule). `I` assigns the selected issue to yourself, from the list, board or picker.
- Sync rejected by the server (e.g. access removed meanwhile): the change is rolled back with a toast "Couldn't save: you no longer have access". The row or card shows the old value again, with no extra highlight.
- New label: typing a name that doesn't exist offers "Create label". Anyone can create one, and it's workspace-wide (D14, D22). Creating a label needs a connection; applying existing labels works offline ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md)).

**Screens:** `[LIST]`, `[BOARD]`, `[PICKER]` (status, priority, assignee, labels), toast.

---

### F9. Browse list and board

**Actor:** anyone. **Trigger:** picks a project or team in the sidebar.

1. `[SHELL]` sidebar lists: My issues, then each team the user is in, with the projects they can see.
2. A project opens in `[LIST]`, grouped by status: active work first (In Progress, In Review, Todo, Backlog, Done, Canceled), with Done and Canceled collapsed. A click on a group header opens or closes it. The choice is [remembered per account](../architecture/group-collapse-state.md) (#41). A filtered list hides empty groups. A team opens all its visible projects' issues together.
3. `J`/`K` move the selection, `Enter` opens `[ISSUE]`, `Esc` goes back to the list with the selection kept. In `[ISSUE]` the title and description edit in place: the description saves when focus leaves the field or on `⌘Enter` (no Save button); if someone else changed it meanwhile, your text is kept as a draft ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md)). Sub-issues (Should) are listed under the description with "Add sub-issue".
4. `⌘K` → "Switch to board" (or the view toggle) opens `[BOARD]`: all six statuses as columns, scrolling sideways, with the same filters. Inside a column cards sort by priority, then newest. Arrow keys move between cards and columns. A filtered board keeps every column and says "No issues" in the empty ones.
5. The chosen layout is remembered per project.

**Alternatives and errors**
- Empty project: empty state with "Create issue (`C`)", on the board too (not six empty columns).
- Team member who can see none of the team's projects (all private, not a member): the team still shows in the sidebar, with an empty state.
- Loading on first open: skeleton rows if it takes longer than 150 ms, never a spinner for cached data.
- Opening a URL for a project the user can't see: "Not found", inside the app shell.
- An unexpected app error: the "Something went wrong" page with Reload replaces the whole window. Queued changes stay in the local queue.

**Screens:** `[SHELL]`, `[LIST]`, `[BOARD]`, `[ISSUE]`, empty, loading, not-found states.

---

### F10. My issues

**Actor:** anyone. **Trigger:** default landing page, the sidebar, or `⌘K` → "My issues".

1. `[MYISSUES]` lists every issue assigned to the user, across all visible projects, grouped by status in the same order as `[LIST]`. Done and Canceled are collapsed. Rows show the project and no assignee avatar.
2. Newly assigned issues carry the "new" marker, a dot on the row (F16).
3. Same keyboard, inline editing and filters as `[LIST]`.
4. Three more tabs sit above the list, and the address keeps the open one (`?tab=`). **Created**: issues the user created. **Subscribed**: issues the user is subscribed to. **Activity**: issues the user changed or commented on, last updated first; automatic changes (auto-close, auto-archive, cycle rollover) do not count. Archived issues are left out. Saved views and the "new" marker belong to Assigned only.

**Alternatives and errors**
- Nothing assigned: calm empty state ("Nothing assigned to you").
- Unassigned because of lost access (D9): the issue disappears from the list on next sync. No notification.

**Screens:** `[MYISSUES]` (variant of `[LIST]`), empty state.

---

### F11. Search and filter

**Actor:** anyone.

**Search.** Trigger: `/`.
1. `[SEARCH]` opens with focus in the field. Results update as you type: title matches and ID matches first, then issues whose description or a comment has the words, with the matching snippet after the title ("Comment: …" for a comment). It runs on the local copy, so it works offline.
2. Typing an ID (`WEB-42`) jumps to it as the top result. **Old IDs** (D4) work too and show "moved to API-7".
3. `J`/`K` or arrows, `Enter` opens `[ISSUE]`.

**Search page** (#706). Trigger: `⌘K` → "Go to Search", "See all N results" in `/`, or a recent search. It lists projects (name, prefix, description) and issues for the words, narrowed by the filters; filters alone list the issues that pass them. `↑`/`↓` move over the results. The last 8 searches are kept in this browser and forgotten on sign-out.

**Find in view** (#706). Trigger: `⌘F` / `Ctrl+F` on a list or a board. A field narrows what is on screen by title and ID, says how many are left and `Esc` closes it. With no list or board on screen the key is the browser's find.

**Filter.** Trigger: `⌘K` → "Filter", or the filter button in `[LIST]` / `[BOARD]`.
1. `[FILTERS]` is a panel on the right, toggled by the filter button: one collapsible section per field (status, priority, label, assignee, creator, project, cycle, due date, created, updated). Picking a value applies it at once.
2. Filters combine (AND across fields, or OR with "Match any"; OR within a field). Active filters show as removable chips, which stay when the panel is closed.
3. On first open, Status and Label are expanded. Which sections are collapsed is remembered per browser.
4. Filters stay while switching between list and board. To keep a set of filters, save it as a view (F19).
5. Filters are part of the page address (`?status=todo,in_progress&priority=urgent&label=<id>&assignee=<id|none>&project=<id>`), so a reload or a shared link brings the same view back. Each change replaces the address, not adds to the history. A project's list has no Project filter and My issues no Assignee filter; a link that carries one is read without it. Filters v2 (#420) keeps these parameters as they are and adds `f=<field>:<operator>:<values>` for the conditions the MVP had no word for (`in` is any of, `nin` is none of, `empty`, `set` is not empty) and `match=any` for "any of the conditions" instead of all; the panel also writes "is not" and "match any" (#422). A link written before v2 opens with the same issues.

**Alternatives and errors**
- No results: empty state with "Clear filters". The chips stay above it. A board that nothing matches keeps its six columns, each saying "No issues"; "Clear filters" in the filter bar is the way out.
- Between 768 and 1023 px the panel lies over the list with a scrim, and "Show N issues" closes it.
- Only issues the user can see are searchable: a private issue ID returns no result, same as a non-existent one.

**Screens:** `[SEARCH]`, `[FILTERS]`, filter chips in `[LIST]` / `[BOARD]`, no-results state.

---

### F12. Command menu (`⌘K`)

**Actor:** anyone. **Trigger:** `⌘K` anywhere.

1. `[CMDK]` opens. Empty query shows context actions first (for the selected issue: set status, assign, move to project…), then navigation.
2. Typing matches: actions, issues (by ID, title, description or comment), projects, teams.
3. `Enter` runs the action or opens the item. Actions that need a value continue in the same menu (e.g. "Set status" → status list); the step shows as a chip in the input.
4. `Esc` closes, or goes back one step. Clicking the step chip (×, "<step>, back") or `Backspace` on an empty query also goes back one step; clicking outside, on the scrim, closes.

Typing "copy" with an issue selected or open lists Copy issue ID, Copy link and Copy prompt (F18).

**Alternatives and errors**
- The menu has no action to remove a member. "Create team", "Create project", "Invite people" and "Go to Settings" are listed for owners only.
- No matches: "No results", with "Create issue '…'" as a fallback action _(proposed)_.

**Screens:** `[CMDK]` (root, nested step, no results).

---

### F13. Comment on an issue

**Actor:** anyone who can see the issue. **Trigger:** in `[ISSUE]`, focus the comment box (`⌘K` → "Comment", or click).

1. Write Markdown, `⌘Enter` posts. The comment appears instantly at the bottom of the thread.
2. Own comments: Edit and Delete on the comment (shown on hover and keyboard focus). Editing shows Save comment and Cancel. Edited comments show "edited".
3. Delete asks for confirmation. Activity records that a comment was deleted.

**Alternatives and errors**
- Lost access while writing: posting fails, the text is kept as a draft with a notice.
- Offline: queued (F17).
- Comments by people no longer in the workspace stay, with their name marked as a former member (D9).

**Screens:** `[ISSUE]` (comment thread, composer, edit state), confirm dialog.

---

### F14. Move an issue to another project

**Actor:** anyone who can see both projects, also across teams (D23). **Trigger:** `⌘K` → "Move to project" on a selected or open issue.

```mermaid
flowchart LR
  A[WEB-42 selected] --> B[⌘K: Move to project]
  B --> C[Pick API]
  C --> D{Assignee can see API?}
  D -- yes --> E[Confirm: becomes API-?]
  D -- no --> F[Confirm: becomes API-?, assignee removed, D9]
  E --> G[API-7 created, WEB-42 redirects]
  F --> G
```

1. `[MOVE]` (in `[CMDK]`) lists projects the user can see, except the current one.
2. Pick the target. A confirm step explains: "WEB-42 will get a new ID in API. Links to WEB-42 will keep working."
3. If the assignee can't see the target, the step also says "Ana will be unassigned" (D9).
4. Confirm. The issue gets the next number in the target (`API-7`). Comments, Activity, labels and status stay.
5. Anyone opening `WEB-42` (URL, search, `⌘K`) is sent to `API-7`, **if they can see API**. Otherwise "Not found".

**Alternatives and errors**
- Offline: the action is disabled with "Needs a connection" (the new ID is assigned by the server, ADR 0002).
- Moving back to the original project gives a **new** number there, not the old one. Both old IDs redirect.

**Screens:** `[CMDK]` move step, confirm dialog, `[ISSUE]` with new ID, redirect, not-found state.

---

### F15. Remove a member

**Actor:** owner. **Trigger:** member list in `[WS-MEMBERS]` (Settings → "Members"), `[TEAM-SETTINGS]` or `[PROJECT-SETTINGS]` → "Remove".

1. Confirm dialog shows the impact: "Ana will lose access to 3 private projects. 12 issues assigned to Ana will be unassigned."
2. Confirm. Effect by scope:
   - **Project (private):** loses access to that project.
   - **Team:** loses access to the team's public projects and its private projects.
   - **Workspace:** loses all access. Signed out of the workspace on next request.
3. Issues they can no longer see are unassigned automatically. Each unassignment is recorded in the issue's Activity ("Unassigned: lost access"). Their comments and Activity entries stay (D9).
4. On the removed member's side: the project disappears from the sidebar on next sync. An open issue in that project switches to "Not found". Unsynced changes to it are dropped with a notice, and the local copy is deleted on that sync ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md#access-loss-the-guarantee)).

**Alternatives and errors**
- Removing the last owner, or yourself as the last owner: blocked with "A workspace needs at least one owner" (D10).
- Public projects have no member list (D20). To take someone off a public project, remove them from the team or make the project private.
- Make someone owner or member: same list, "Change role" (D3, D10).

**Screens:** `[WS-MEMBERS]`, `[TEAM-SETTINGS]`, `[PROJECT-SETTINGS]`, confirm dialog with impact, removed-member's not-found state.

---

### F16. See a new assignment

**Actor:** the assignee. **Trigger:** someone else assigns them an issue (D7).

1. On next sync, the "new" marker appears: a dot on the issue row in `[MYISSUES]` and a count next to My issues in the sidebar (D24). The assignment also shows in the Inbox (#436).
2. Opening the issue clears its marker.
3. "Mark all as seen" clears all: ⌘K, or the button in the `[MYISSUES]` header, shown only while something is unseen.

**Alternatives and errors**
- Assigning yourself: no marker.
- Unassigned before seen: the marker disappears with the issue.
- No push. An assignment notification still unread after 15 minutes goes into the email digest, unless the person turns that off (P11).

**Screens:** `[SHELL]` sidebar count, `[MYISSUES]` row marker.

---

### F17. Work through a connection drop

**Actor:** anyone. **Trigger:** the connection drops while working (D11).

1. A calm indicator appears (e.g. "Offline, changes will sync") in `[SHELL]`. No modal, no blocking.
2. The user keeps working with the local copy, which holds everything they can see: edit status, priority, assignee, labels, title and description, create issues (temporary IDs), comment, search and filter. Each change is queued.
3. Connection returns: the queue syncs in order, the indicator shows "Syncing…", then disappears. Temporary IDs become real ones.

**Alternatives and errors**
- Needs a connection, disabled with a tooltip: move issue (F14), invitations, team and project management, member removal, creating a new label ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md)).
- A queued change is rejected (lost access, issue moved or deleted, conflict): rolled back with a toast that names the issue. A description changed by someone else meanwhile is kept as your draft ([conflict rules](../architecture/decisions/0002-offline-and-sync-model.md#conflicts)).
- Tab closed while offline: the queue survives and syncs on next open (success criterion 9).
- Offline for a long time: still works with the local copy. Full long-term offline is later (D11).
- A new device while the server is busy: it keeps loading, and the page says it is waiting for its turn ([layout](../design/layout.md#sync-indicator-441)).

**Screens:** `[SHELL]` offline / syncing indicator, toast for rejected changes, disabled states.

---

### F18. Copy an issue for an AI coding agent

**Should** (D26). **Actor:** anyone who can see the issue. **Trigger:** the "Copy prompt" button in the `[ISSUE]` header, the issue menu ("⋯" in `[ISSUE]`) or `⌘K` → "Copy prompt".

1. Thrustq builds a Markdown prompt: issue ID, link, title, description, status, priority, assignee, labels, project, the parent issue and the sub-issues (ID, title, status, description), the relations (a "Relations" section: how this issue reads each one, and the other issue's ID, title and status), and the comments.
2. Only what the person copying can see goes in (permission rule): a sub-issue, relation or comment they can't see is left out, never named. A relation shows only when they can see both issues (P15).
3. It goes to the clipboard; a toast confirms ("Prompt copied").

The same menus also offer **Copy issue ID** (`WEB-42`) and **Copy link** (the issue URL), each with its own toast.

**Alternatives and errors**
- Offline: works from the local copy (it only reads what is already visible).
- Clipboard blocked by the browser: a toast says so ("Couldn't copy. Allow clipboard access and try again.").
- Relations are in the prompt since [#430](https://github.com/Hagrid862/Thrustq/issues/430) (P15). Custom instructions or a prompt template are Later (D26).

**Screens:** `[ISSUE]` header, issue menu, `[CMDK]` (query "copy"), toast.

---

### F19. Save a view

**Should.** **Actor:** anyone. A view is personal until its creator shares it with a team. **Trigger:** "Save view" in the filter bar, shown while filters are set; or "Save view" in the "⋯" menu of a project, a team or My issues, and in the command menu, with or without filters.

1. A popover (a dialog from a menu) asks for the name. A view of a team or a project also offers "Share with <team>", off to start with. The view stores the scope, the filters, the grouping and ordering (the display options) and the layout.
2. The view appears under "Saved views" in the sidebar. The section is hidden until a view exists. The page header shows only the view name.
3. Changing filters, display options or the layout of a saved view does not save them. The button reads "Update view", and the header menu offers "Save as new view".

Shared views (post-MVP, P5, [#444](https://github.com/Hagrid862/Thrustq/issues/444)):

- The header menu of a view of a team or a project offers its creator "Share with team", which asks first ("Share “…” with <team>?"). The view then moves from "Saved views" to "Team views" in the sidebar, for everyone in the team, each item with the team's name. "Stop sharing" (same menu, asks first) puts it back under the creator's Saved views and takes it from the team's.
- A person a view is shared with opens it like their own: they see the issues they can see, the filters can be changed on screen, and "Save as new view" and "Duplicate view" make a personal copy. There is no "Update view", "Rename view", "Share with team" or "Delete view" for them. Sharing, stopping and deleting work offline like the rest.
- A view of a private project reaches only the team's people who are in that project. Leaving the team, or the project, removes the shared view from the person's copy.
4. The menu of a view (in its header, on its row in the sidebar, and in the command menu while its page is open) has "Rename view", "Duplicate view" (a personal copy of what is stored, named "… (copy)") and "Copy link"; the sidebar row also pins it with "Add to favorites". Renaming is the creator's only.
5. Delete from the same menus, after a confirmation.

**Alternatives and errors**
- A view never shows more than the person can see now. A lost project simply has no issues in it.
- No results: the same empty state as F11.

**Screens:** `[SAVEDVIEW]` (name popover, open, changed, menu, delete), `[SHELL]` sidebar.

---

### F20. Change or archive a project

**Actor:** owner. **Trigger:** the project's settings page.

1. `[PROJECT-SETTINGS]` is a page in the content card: name, access (Public | Private), members of a private project.
2. Access changes follow F5. Member changes follow F2 and F15. Making a project private also revokes its pending invitations, and the confirm dialog says so.
3. **Archive** (Should) asks for confirmation, which says that an owner can unarchive it, then the project leaves the navigation. Its issues stay in team lists, My issues and search, read-only.

**Alternatives and errors**
- The prefix can't be changed (D15). The Triage project has no access toggle and can't be deleted (D21).
- The projects page lists archived projects when asked to; an owner unarchives one there, on its overview or in its settings.
- The projects page remembers its sort and filters, per browser and workspace.
- Offline: these actions need a connection (F17).

**Screens:** `[PROJECT-SETTINGS]`, confirm dialog.

---

### F21. Sign out

**Actor:** anyone. **Trigger:** workspace menu → "Sign out" (last, behind a divider).

1. Online: queued changes are sent first.
2. The session ends and the **whole local copy is deleted** ([ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md#access-loss-the-guarantee)).
3. `[SIGNIN]`.

**Alternatives and errors**
- Offline with unsent changes: a dialog says they will be lost and asks to confirm _(proposed layout, the destructive dialog)_. The dialog appears only when something is unsent: it also appears online when the queue could not be sent (the server is down), and it counts changes in every local copy on this browser. A description draft (a text the server refused) counts as unsent, and the dialog names drafts apart from changes. With nothing unsent there is no dialog.
- Offline with nothing unsent: signs out at once. The session can't be ended without a connection, so the browser deletes its copy and opens `[SIGNIN]`, and ends the session at the next check once online.
- Other tabs of this browser go to `[SIGNIN]` at once.
- Removed from the workspace: the next sync answers `404` and the whole local copy is deleted the same way, then the start page opens.

**Screens:** `[SHELL]` workspace menu, confirm dialog, `[SIGNIN]`.

---

## Phone web

Desktop web is the target. A phone can read everything and make light edits: status and comments (D6, [platform differences](platform-differences.md), D-N3).

- The sidebar becomes a drawer. List rows show priority, ID, status, title and the "new" dot. Labels, assignee and date are hidden.
- The issue view lists all properties under the title, before the description.
- Pickers open as floating bottom sheets, without shortcut hints.
- Filters open in a drawer; chips show above the list, without "Save view".
- Sign-in and invitation screens put the brand block above the form, with 44 px inputs and buttons.

Prototypes: [navigation](../design/prototypes.md#navigation-23), [mobile variants](../design/prototypes.md#mobile-variants-26). The iPhone app frames there are for the later native app.

---

## Screens and states inventory

Derived from the flows above. "Proto" is the Figma prototype issue that should cover it.

| Code | Screen or state | Flows | Proto |
| --- | --- | --- | --- |
| `[SHELL]` | App shell: sidebar (My issues with the "new" marker count, teams, projects), offline / syncing indicator | all | #23 |
| `[LIST]` | Issue list: grouped by status, selection, inline cells, filter chips, empty state | F1, F8, F9, F11 | #19 |
| `[MYISSUES]` | My issues: list variant with "new" marker dots | F10, F16 | #19 |
| `[BOARD]` | Board: status columns, cards, drag, keyboard selection | F8, F9 | #21 |
| `[ISSUE]` | Issue view: header (ID, Copy prompt, "⋯" menu), properties (incl. Created by, Due date), description (autosaves), sub-issues, comments, Activity, new ID after move | F9, F13, F14, F18 | #20 |
| `[CREATE]` | Create issue: collapsed (quick create) and expanded | F6, F7 | #22 |
| `[CMDK]` | Command menu: root, nested step (clickable step chip), no results, copy actions; on the scrim | F12, F14, F18 | #22 |
| `[MOVE]` | Move to project: a nested `[CMDK]` step with project list and confirm (new ID, unassign notice) | F14 | #22 |
| `[SEARCH]` | Search: as-you-type results, old-ID "moved to" hint | F11 | #22 |
| `[FILTERS]` | Filters panel on the right, and chips | F11 | #24 |
| `[SAVEDVIEW]` | Saved views: name popover, open, changed, menu, delete | F19 | #24 |
| `[PICKER]` | Inline pickers: status, priority, assignee, labels (+ create label) | F6, F8, F11 | #19 / #21 |
| `[SIGNIN]` | Sign-in: email field, "check your email" with sign-in code field, wrong code, expired link or code, invite-only (no access) | F1, F3 | #29 |
| `[SIGNIN-CONFIRM]` | The page a magic link opens, with one "Sign in" button ([ADR 0003](../architecture/decisions/0003-backend-and-database.md#sign-in)) | F1 | _none yet_ |
| `[WS-CREATE]` | First run: name the workspace | F1 | #29 |
| `[INVITE]` | Invite dialog: emails, copy link, scope explanation | F2 | #29 |
| `[INVITE-ACCEPT]` | Accept invitation: valid, expired / revoked, wrong account, blocked | F3 | #29 |
| `[WS-MEMBERS]` | Workspace members: list, roles, pending invitations, remove. In Settings → "Members" | F2, F15 | #29 |
| `[PROFILE]` | Your display name. In Settings → "Profile". Not prototyped (#585) | | _none yet_ |
| `[TEAM-CREATE]` / `[TEAM-SETTINGS]` | Create team, team members | F4, F15 | #29 |
| `[PROJECT-CREATE]` / `[PROJECT-SETTINGS]` | Create project, access toggle, members | F5, F15 | #29 |
| Confirm dialog | Impact confirmations: access change, move, remove member, delete comment, discard issue, delete view, archive, sign out offline | F5, F6, F13, F14, F15, F19, F20, F21 | #22, #24, #29 |
| Toast | Created (with ID), rolled back, rejected sync, copied (bottom-right) | F6, F8, F17, F18 | #25 |
| Empty states | Empty project, no results, nothing assigned, no team yet | F1, F7, F9, F10, F11 | #25 |
| Loading state | Skeleton rows on first load | F9 | #25 |
| Not found | The shared "Not found" page (doesn't exist or no access, same copy) | F1, F9, F14, F15 | #25 |
| App error | "Something went wrong" with Reload | F9 | #25 |
| Offline states | Indicator, disabled actions, temporary IDs (`WEB-?`) | F6, F14, F17 | #25 |
| Narrow screen | Readable list and issue view on a phone | F9, F10 | #26 |

**Not prototyped:** `[SIGNIN-CONFIRM]` (use the auth split layout with one button), the list of archived projects, and leaving a workspace (the blocked invitation offers only "Go to My issues").

## Decisions and assumptions

### Owner decisions from this review

Recorded as D16–D25 in the [MVP scope](mvp-scope.md#decisions). Former question numbers in brackets.

| # | Topic | Decision |
| --- | --- | --- |
| D16 (G1) | Sign-in method | Email magic link, plus a sign-in code in the same email (added in the platform review, #13). |
| D17 (G2) | Workspace creation | First user or an allowlist only. Everyone else joins through an invitation. |
| D18 (G3) | Invitation rules | Email invitations work only for that address. Link invitations are single-use. Both expire after 7 days. |
| D19 (G4) | Already in another workspace | Was: blocked, with a message to leave first (D13). Since #716 the person joins it as well. |
| D20 (G5) | Public project membership | No member list, the whole team is in. Turning private, the owner chooses who stays. |
| D21 (G6) | Default Triage project | Always public, can't be deleted, prefix chosen when the team is created. The owner can rename it. |
| D22 (G7) | Label creation | Anyone, from the label picker. |
| D23 (G8) | Moving issues across teams | Allowed to any project the mover can see. Assignee losing access is unassigned (D9). |
| D24 (G10) | Assignment notification | The "new" marker: a dot on rows in My issues, a count in the sidebar. No inbox page. |
| D25 | Transactional email | Resend sends magic links and invitations. |
| — | Shortcuts | `⌘Enter` submit, `Tab` switch project in quick create, `I` assign to me, arrow keys on the board. Added to the README table. |

### Offline and sync (#12)

Settled in [ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md).

| # | Assumption |
| --- | --- |
| A1 (G9) | Confirmed in [ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md), with two changes: search works offline, and creating a new label needs a connection. Offline, issue edits, creation (temporary IDs) and comments queue. Moving issues, invitations, member and project management need a connection, because they change IDs or access. |
| A2 | Confirmed: rejected queued changes roll back with a toast naming the issue. Conflict rules and the removed member's local copy are defined in ADR 0002. |

### Not covered on purpose

- Deleting issues: not in the Must list. Canceled covers it. Delete can come later.
- Due dates, sub-issues and Activity on the issue: Should, with no flow of their own. They are fields and blocks of the issue view ([components](../design/components.md#issue-view-blocks-38-page-components-21604)).
- Leaving and deleting a workspace: not prototyped. Built since (#700): "Leave workspace" and "Delete workspace" in the workspace settings, with 14 days to take it back ([deletion](../architecture/data-model.md#deletion)).
- Allowlist management (who maintains it, where): an operator setting, not a product flow in the MVP.
