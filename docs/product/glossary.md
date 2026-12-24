# Glossary and naming

> Issue: [#9 Define glossary and naming](https://github.com/Hagrid862/Thrustq/issues/9) · Parent: [#2 Product definition & scope](https://github.com/Hagrid862/Thrustq/issues/2) · Milestone: Planning & Design
>
> **Status:** agreed. **This glossary is the naming authority** for UI copy, docs, designs and code. Meaning comes from the [MVP scope](mvp-scope.md) (D1–D26) and [user flows](user-flows.md); the words come from here. If another document uses a different word, this one wins and the other is fixed.
>
> Owner naming decisions: [N1–N5](#naming-decisions).

## How to use this

- **UI name:** exactly as shown in the product. Use it in docs, designs and copy.
- **Code name:** the word used in the data model, API and code, written here in `snake_case`. Each language keeps the same words in its own case (`projectMember` in TypeScript, `ProjectMember` as a type). Table and type names are singular.
- **Not:** what the term must not be confused with, or used for.
- One concept, one word. If a term isn't here, add it before using it in UI or code.

## Structure and people

| UI name | Definition | Not | Code name | Copy rule |
| --- | --- | --- | --- | --- |
| **Workspace** | The top level: one company or organization. Holds teams, people and labels. A person can be in several (#716). | Not a team, not a project. Never "org", "organization", "company" or "space" in the UI. | `workspace` | Sentence case: "workspace" in running text, "Workspace" only at the start of a label. |
| **Team** | A group of people inside a workspace. Owns projects. A person can be in several teams (D1). | Not a permission group: access is set per project. Not a "group" or "squad". | `team` | "team", plural "teams". Team names are written as the owner typed them. |
| **Project** | A body of work inside one team, with its own prefix and issue numbers (D1, D4). Public or private. | Not a "space", "board" or "epic". Not a team. Can't move between teams (D12). | `project` | "project", plural "projects". |
| **Milestone** | A named step of one project, with an optional target date. An issue is in at most one milestone of its own project; progress is the done issues out of those not canceled. | Not a cycle (a team's time box). Not a project. | `milestone` | "milestone", plural "milestones". |
| **Project update** | A report on how a project is going: On track, At risk or Off track, with text. The newest one's health is the project's. | Not a comment. Not "status" (that's the project's status field). | `project_update` | "update" on the project's page. |
| **Initiative** | A goal of the workspace that groups projects, with a status, an owner, a target date and updates ([initiatives](initiatives.md)). Everyone in the workspace sees it; each of its projects only who sees that project. | Not a project. Not an "epic" or a "roadmap". | `initiative` | "initiative", plural "initiatives". |
| **Default project** (named **Triage**) | The project every team gets automatically. Quick create uses it when no other project applies. Always public, can't be deleted or made private. Named "Triage" by default; the owner can rename it. Its prefix stays fixed (D8, D15, D21, N3). | Not an inbox, not an "unassigned" bucket. It's a normal project for everything else (issues, IDs, views). | `project` with `team.default_project_id` | Its name is whatever the owner set ("Triage" by default). In docs: "the team's Triage project"; "default project" only when explaining the concept. Code never relies on the name. |
| **Member** (membership) | A person who belongs to a workspace, team or private project. "In the team" and "member of the team" mean the same. | Not the **Member** role (below). Public projects have no members of their own: the whole team is in (D20). | `workspace_member`, `team_member`, `project_member` | Say which scope when it's unclear: "workspace members", "team members", "project members". |
| **Owner** | Role that manages the workspace, teams, members, invitations and projects. Sees every project. A workspace has at least one (D3, D10). | Not "admin" or "creator". Not the owner *of* an issue (that's the assignee). Not a per-project or per-team role. | `role = owner` | "Owner", plural "owners". Lowercase in running text ("only owners can…"). |
| **Members** (page) | The workspace members page: people, roles, pending invitations. Owners see invitations, change roles and remove people here; new invitations start from "Invite people" (bottom of the sidebar, or `⌘K`). Opened from the workspace menu. | Not "Users", "Team" or "People" as a page name. | `[WS-MEMBERS]` (screen) | Menu item and page title "Members". Team and project member lists are "Members" tabs in their settings. |
| **Member** (role) | Default role. Works on issues in the projects they can see (D3). | Not "guest", "user" or "editor". | `role = member` | Shown only next to people in member lists ("Owner", "Member"). |
| **Role** | Owner or Member. Set per workspace. | No roles on teams or projects. No admin or guest in the MVP. | `role` (enum on `workspace_member`) | "Change role". |
| **Person** | Anyone shown in the product: a member, an invitee, a former member. | — | `user` (the account), `workspace_member` (in a workspace) | UI says "people", not "users". "Former member" for people removed from the workspace. |
| **Display name** | The name a person chooses for themselves, shown wherever people are named. The same in every workspace. Until it is set, the person shows as their email address. | Not a "username", "nickname" or "handle". Not the workspace name. | `user.name` | Field label "Display name". "Name saved". |
| **Profile** (page) | The page where a person sets their own display name. Opened from the workspace menu. | Not "Account", "Settings" (the workspace's) or "My profile". | `profile` (route) | Menu item and page title "Profile". |
| **Access** (Public / Private) | Who can see a project. **Public:** everyone in the team. **Private:** only its project members. Owners see all (D2, D20). | Not "visibility", "shared", "secret" or "restricted" in the UI. Not about workspace access. | `project.access` (`public`, `private`) | Field label "Access". Values "Public" and "Private", capitalized as options, lowercase in running text ("a private project"). |
| **Invitation** | An offer to join a workspace, team or project. **Email invitation:** only for that address. **Invitation link:** single-use. Both expire after 7 days and can be revoked (D18). | Not a "share link" or "join code". Doesn't create a workspace. | `invitation` (`kind`: `email`, `link`) | Noun "invitation", verb "invite". Buttons: "Invite people", "Copy invitation link", "Revoke invitation". States: "Pending", "Expired", "Revoked". |
| **Invitee** | A person with a pending invitation. | Not a member until they accept. | `invitation.email` | Used in docs. In the UI show the email or name. |
| **Allowlist** | Operator setting: the emails allowed to create a workspace. No screen in the MVP (D17). | Not an invitation. Not visible to users. | `workspace_creation_allowlist` (server config) | Never shown in the UI. Users only see "Thrustq is invite-only for now." |
| **Sign in** | Getting into Thrustq with an email **magic link** or **sign-in code** (D16). | Not "log in", "login", "sign on". No password. | `session`, `magic_link` | Verb "sign in" (two words), noun "sign-in". "Sign out". |
| **Sign-in code** | The short one-time code in the sign-in email, next to the magic link. Typed in on the sign-in screen, e.g. when the link was opened on another device. Single-use, same expiry as the link (D16). | Not a password, not a "PIN", "OTP" or "verification code". Not an invitation code. | `sign_in_code` (stored hashed, with `magic_link`) | "sign-in code" in running text. Field label "Sign-in code". Shown and typed without spaces or dashes. Errors: "That code doesn't match…", "This code has expired, send a new one". |

## Issues

| UI name | Definition | Not | Code name | Copy rule |
| --- | --- | --- | --- | --- |
| **Issue** | A unit of work: title, description, status, priority, assignee, labels. Belongs to exactly one project. | Never "task", "ticket", "story", "card" or "item" in the UI. "Bug" is a label, not a type. | `issue` | "issue", plural "issues". |
| **Issue ID** | The project prefix plus the issue number: `WEB-42`. Changes when the issue moves to another project (D4). | Not the internal database id. Not "key", "ticket number" or "reference". | Display: `identifier`. Parts: `project.prefix`, `issue.number`. Internal: `issue.id` (never shown). | Always uppercase prefix, hyphen, number without leading zeros: `WEB-42`. Never split across lines. Temporary offline ID: `WEB-?`. (N2) |
| **Project prefix** | 2–5 uppercase letters that start every issue ID in a project. Unique in the workspace, fixed after creation (D4, D15). | Not the project name. Not a "key" or "code". | `project.prefix` | Field label "Prefix". Write prefixes in uppercase: `WEB`. |
| **Old ID** (redirect) | A previous ID of a moved issue. Opening it goes to the current ID, if you can see the issue (D4). | Not a second issue. Not reusable: a number is never given to another issue. | `issue_alias` (`prefix`, `number` → `issue_id`) | UI: "Moved to API-7". Docs: "old ID". Never "alias" in the UI. |
| **Title** | One-line name of the issue. Required. | Not "summary" or "name". | `issue.title` | Placeholder "Issue title". |
| **Description** | Markdown body of the issue. Optional. | Not "body", "details" or "notes". | `issue.description` | Placeholder "Add a description…". |
| **Status** | Where the issue is in its team's workflow ([statuses](statuses.md)). Every issue has exactly one. Each belongs to one of six fixed categories, the values below. | Not "state", "stage" or "column". Board columns *show* statuses. | `issue.status` | Label "Status". Values below. |
| **Priority** | How urgent the issue is. | Not "severity" or "importance". | `issue.priority` | Label "Priority". Values below. |
| **Label** | A colored, workspace-wide tag. Anyone can create one (D14, D22). An issue can have several. | Not "tag", "category", "type" or "component". | `label`, join `issue_label` | "label", plural "labels". Label names as typed. Button "Create label". |
| **Label group** | A named set of labels of which an issue has at most one, e.g. Type: Bug, Feature ([labels](labels.md), #697). | Not "category" or "folder". | `label` with `is_group`, members by `label.parent_id` |
| **Assignee** | The one person responsible for an issue. Must be able to see its project, or they're unassigned (D9). | Not the creator, not the owner. Only one per issue. | `issue.assignee_id` | Label "Assignee". Verbs "Assign", "Assign to me", "Unassign". Empty value "Unassigned"; in the filters it is the value "No assignee" (#422). |
| **Creator** | The person who created the issue. Shown in Activity and as the read-only "Created by" property in the issue view. | Not the assignee. | `issue.creator_id` | "Created by Ana". Property label "Created by". |
| **Due date** | The date an issue should be done by. Optional, Should. | Not a "deadline" or "target date". | `issue.due_date` | Label "Due date". Values as dates ("Dec 12"). Empty value "No due date". Screen readers: "Due Dec 12". |
| **Estimate** | How big an issue is, on the scale of its team ([estimates](estimates.md)). Optional. | Not "story points", "size" or "effort" as the field's name. | `issue.estimate`, `team.estimate_scale` | Label "Estimate". Values as "3 points" or "M". Empty value "No estimate". |
| **Sub-issue** | An issue with a parent issue in the same project. One level in the UI. Should, not Must. | Not a "subtask", "child task" or "checklist item". | `issue.parent_id` | "sub-issue", plural "sub-issues". "Parent issue". Section label "Sub-issues". Action "Add sub-issue". Progress "1/3" (done of total), read as "1 of 3 sub-issues done". |
| **Relation** | A link between two issues, in any project or team: **blocks** (the other issue reads "blocked by"), **related**, or **duplicate of** (the other reads "duplicated by"). One per pair and type, stored once for both sides. Seen only by people who can see both issues. Post-MVP (P15). | Not "dependency", "link", "reference" or "ticket link". Not a sub-issue (a sub-issue has a parent, in one project). | `issue_relation` | "relation", "relations". Types "Blocks", "Blocked by", "Related to", "Duplicate of", "Duplicated by". Activity "marked the issue as blocking WEB-12". |
| **Template** | A named preset of an issue and its sub-issues, of the workspace or of one team (#703). Using it fills the create dialog. Post-MVP. | Not "preset" or "blueprint". | `issue_template` | "Templates", "New template", "Use a template". |
| **Recurring issue** | An issue the server makes from a team's template on a schedule (#703). Post-MVP. | Not "repeated task" or "cron". | `issue_template.repeat_*`, job `template.recur` | "Repeats", "Every 2 weeks", "Next on 4 Jan". |
| **Comment** | A Markdown message on an issue. Authors can edit and delete their own. | Not a "reply", "note" or "message". Not part of the description. | `comment` | "Comment" (button and noun). Edited comments show "edited". |
| **Thread** | A comment and the replies to it, one level deep. Anyone who sees the issue can **resolve** it, which folds it away, and reopen it. | A **reply** is a comment in a thread, not a separate thing. Not a "discussion" or "conversation". Resolving is not deleting. | `comment.parent_id`, `comment.resolved_at` | "Reply", "Reply in thread", "Resolve thread", "Reopen thread", "Resolved". |
| **Reaction** | One person's emoji on a comment or on an issue's description. | Not a comment, and not Activity. | `reaction` | "Add reaction". Notification "reacted 👍". |
| **Activity** | The record of every change to an issue: who, what, when (status, assignee, move, unassign because of lost access…). Recorded from day one, shown on the issue (Should). | Not comments, not notifications. Never edited. | `activity_event` | Section label "Activity". Entries in past tense: "Ana changed status to Done". Always "Activity", never "history" or "activity log" (N4). |
| **"New" marker** | A dot on a newly assigned issue's row in My issues, plus the count next to My issues in the sidebar. Cleared by opening the issue or "Mark all as seen", a command in `⌘K` and a button in the My issues header while something is unseen (D7, D24). | Not a notification inbox, not "unread". No email or push. | `assignment_seen_at` (per issue and assignee) | In docs: "the 'new' marker" (dot and count). No text on the dot. Accessible label: "New assignment". Action: "Mark all as seen". |
| **Notification** | One line in a person's Inbox, about an issue: it was **assigned** to them, they were **mentioned**, a new **comment** on an issue they follow, its **status** changed (post-MVP, P7 to P11), or someone **reacted** to their comment or to the description of an issue they created; also a **reminder** they set came due, or an issue they follow is **due soon** or overdue (#704). The person can **snooze** it until later or delete it. Made by the server, never for the person who did the thing, and only when the person has the in-app or the email switch for its type on. The Inbox shows it only while the in-app switch is on; a row made for the email digest alone stays out of the Inbox. Unread until read; "Mark all as read" marks only what the Inbox shows, so a row kept for the email digest alone stays unread; deleted after 90 days. A notification about an issue the person can no longer see never shows (P8). | Not Activity (the issue's record, for everyone) and not the "New" marker (D24, which stays). Not a "message" or an "alert". | `notification`, `read_at` (null while unread) | "Notification", plural "notifications". "Unread", "Mark as read", "Mark as unread", "Mark all as read". Types: "Assigned to you", "Mentioned you", "New comment", "Status changed", "Reactions", "Reminder", "Due soon", "Overdue". "Snooze until", "Delete notification", "Remind me…", "Remove reminder". |
| **Inbox** | The place where a person reads their notifications, newest first, unread ones marked. It can be filtered by type, sender, team and project, or to unread only, and it shows snoozed notifications only when asked; the filters are kept per browser and workspace. Post-MVP; the screen is #436, the data is #431. | Not My issues (the issues assigned to you) and not an email inbox. | none (the person's `notification` rows) | "Inbox" (navigation label, page title). Empty state "You're all caught up". |
| **Mention** | Naming a person in a description or a comment so they are told (post-MVP, P8, P9). Stored in Markdown as `[@Name](mention:<user id>)`, shown as `@` and the person's **current** name ("Unknown person" for someone the app doesn't know), never as a link. Makes a "Mentioned you" notification for a person who can see the issue and wasn't mentioned in that text before, and subscribes them. | Not an "@-tag", "ping" or "tag". Not a link: it goes nowhere. | `mention:<user id>` in a Markdown link target; `notification.type = 'mentioned'` | "Mention", "mentioned". "Unknown person". |
| **Subscribe** | To follow an issue, so its new comments and status changes become notifications (P7). You are subscribed automatically to issues you created, are assigned to, commented on or were mentioned in (the first three are worked out when a notification is made; a mention writes a `subscribed = true` row, once); **Subscribe** and **Unsubscribe** do it by hand, and a manual unsubscribe wins over the automatic rules. | Not "watch", "follow" or "subscribe to a project" (there is no such thing). | `issue_subscription.subscribed` (`true` subscribe, `false` unsubscribe; no row: the automatic rules decide) | Buttons "Subscribe" and "Unsubscribe". State "Subscribed". |

### Statuses

The categories, which are also what every team's statuses are called to start with ([statuses per team](statuses.md)). The table lists the six steps of the work; **Triage** (waiting in the team's [triage queue](triage.md), before Backlog) and **Duplicate** (closed as a copy of another issue, after Canceled) stand beside them. The table is the **workflow order**, used in pickers, filters, menus and the board. **Issue list groups are the one exception:** they show active work first: In Progress, In Review, Todo, Backlog, Done, Canceled (owner decision, #19). Status names are fixed names, capitalized like proper nouns ("In Progress", not "In progress"), even inside sentences (N5).

| UI name | Meaning | Code |
| --- | --- | --- |
| **Backlog** | Captured, not planned yet. Default for new issues. | `backlog` |
| **Todo** | Planned, not started. | `todo` |
| **In Progress** | Someone is working on it. | `in_progress` |
| **In Review** | Done by the assignee, waiting for review. | `in_review` |
| **Done** | Finished. | `done` |
| **Canceled** | Won't be done. The issue stays in the record; [deleting](issue-lifecycle.md) is for what should not be there at all. | `canceled` |

"Todo" is one word. "Canceled" uses US spelling, one "l". "Open" means any status before Done, Canceled or Duplicate; "closed" means one of those three. These two are filter words, not statuses.

### Priorities

Listed from highest to lowest. Sorting uses this order, with No priority last.

| UI name | Code |
| --- | --- |
| **Urgent** | `urgent` |
| **High** | `high` |
| **Medium** | `medium` |
| **Low** | `low` |
| **No priority** | `none` |

The README lists the lowest level as "None". In menus and on issues, "No priority" reads better next to a value; the code value stays `none`.

## Working with issues

| UI name | Definition | Not | Code name | Copy rule |
| --- | --- | --- | --- | --- |
| **My issues** | The person's own page: the issues assigned to them across the projects they can see (the Assigned tab, shown first), with tabs for Created, Subscribed and Activity. Default landing page. | Not "my tasks", "inbox" or "assigned to me". | `my_issues` (view) | Always "My issues", capital M only. |
| **List** | Issues as rows, grouped by status. | Not "table" or "grid". | `layout = list` | "List". |
| **Board** | Issues as cards in status columns. | Never "kanban" in the UI. Not a separate object: it's a layout of the same issues. | `layout = board` | "Board". "Switch to board", "Switch to list". An empty column says "No issues" (no action). |
| **View** | What you're looking at: a project, team or My issues, with a layout and filters. | Not a page, not a "perspective". | `view` | "view" in running text. |
| **Saved view** | A view you saved with its filters. Personal; its creator can share it with its team (P5), and then it is a **shared view** under "Team views" that the team's people open and only the creator changes. Should, not Must. | Not "saved search", "saved filter" or "smart list". Not "public view" or "team filter". Not shared in the MVP. | `saved_view`, `shared_with_team_id` | "Save view", "Saved views", "Share with team", "Stop sharing", "Team views". |
| **Filter** | A condition on status, priority, label, assignee, creator, project, cycle, due date, created or updated. Fields combine with AND, or with OR under "Match any"; values within a field with OR. | Not search. | `filter` | "Filter", "Clear filters". Chips show "Status: Todo". |
| **Search** | Finding issues by title, ID, description or comment (`/`). Includes old IDs. | Not filtering. Only searches what you can see. | `search` | Placeholder "Search issues…". |
| **Command menu** | The `⌘K` menu: run any action, jump to any issue, project or team. | Not "command palette", "spotlight" or "quick search". | `command_menu` | "command menu" in running text. Items are verb-first commands: "Create issue", "Move to project". Placeholder "Type a command or search…". Footer key hints: "Navigate" (`↑↓`), "Select" (`Enter`), "Close" (`Esc`), and "Back" (`Esc`) inside a step. The step chip's accessible name is the step name it shows, then "back" ("Blocked by, back"). No matches: "No results". |
| **Copy issue ID** | Copies the issue ID (`WEB-42`) to the clipboard. | Not "Copy key" or "Copy number". | `copy_issue_id` | Menu item and command "Copy issue ID". Toast "Issue ID copied". |
| **Copy link** | Copies the issue's URL. | Not "Share" or "Copy URL". | `copy_issue_link` | Menu item and command "Copy link". Toast "Link copied". |
| **Copy prompt** | Copies a Markdown prompt for an AI coding agent with the issue's ID, link, title, description, status, priority, assignee, labels, project, parent, sub-issues, relations (type, ID, title and status of the other issue) and comments. Only what the person copying can see. Fixed format in the MVP (D26). | Not "Copy for AI", "Export" or "Copy as Markdown". Not a template (Later). | `copy_issue_prompt` | Button, menu item and command "Copy prompt". Toast "Prompt copied". If the browser blocks the clipboard: "Couldn't copy. Allow clipboard access and try again." |
| **Quick create** | Creating an issue with `C` → title → `Enter`, in under 3 seconds. Uses the current, last-used or default project. | Not a separate issue type. Same issue as the full form. | `quick_create` | Docs only. In the UI the action is "Create issue". |
| **Move** (to project) | Moving an issue to another project, including another team's. Gives a new ID, the old one redirects (D4, D23). | Not "transfer" or "convert". Not moving a project between teams (not possible, D12). | `move_issue` | "Move to project". Confirmation names both IDs. |
| **Archived** | A project hidden from navigation, read-only. Or an issue put away: in no list or board, still in search and the Archive ([issue lifecycle](issue-lifecycle.md)). | Not deleted, not Canceled. An archived issue keeps its status. | `project.archived_at`, `issue.archived_at` | "Archive project", "Archive issue", "Unarchive", "Archived". |
| **Trash** | Where a deleted issue stays for 30 days, restorable, before it is removed for good ([issue lifecycle](issue-lifecycle.md)). | Not the Archive. Not "bin" or "recycle bin". | `issue.deleted_at` | "Trash", "Delete issue", "Restore". |
| **Not found** (page) | The page shown when something doesn't exist **or** you can't see it. Same wording for both, so private projects don't leak. | Never "Access denied", "Forbidden" or "You don't have permission" for content. Called the "Not found" page in docs, not "no access page". | `not_found` | Title "Not found". Body: "This page doesn't exist, or you don't have access to it." Action: "Go to My issues". |
| **App error page** | The page shown when the app hits an unexpected error. | Not "Oops", "Crash" or an error code. | `app_error` | Title "Something went wrong". Body "Reload the page to try again." Action "Reload". |
| **Sync indicator** (Offline / Syncing) | The calm indicator in the sidebar footer and, while the sidebar is out of sight, in the header (#441), shown only while the connection is down or queued changes sync (D11), or when sync has stopped until a reload or until a refused change is discarded. **Nothing is shown when everything is synced.** | Not an error. No modal. Not a "Synced" or "Saved" badge. | `sync_status` (`online`, `offline`, `syncing`, a stop that only a reload ends, and a stop at a change the server refuses); `online` renders nothing | Two texts: "Offline, changes will sync" and "Syncing…", and, when only a reload starts sync again, "Sync stopped. Reload the page." When the server keeps refusing a change: "Sync stopped. A change couldn’t be sent." with "Review change". No wording for the synced state. |

## Words to avoid or normalize

| Avoid | Use | Why |
| --- | --- | --- |
| org, organization, company, account, space | **workspace** | One word for the top level (D1). "Company" is fine when explaining what a workspace is. |
| group, squad, department | **team** | |
| space, folder, epic | **project** | One word for a body of work. |
| task, ticket, story, item, bug (as a type), card | **issue** | "Card" only when describing the board's visual. "Bug" can be a label. |
| key, issue number, ticket number, reference | **issue ID** | "Number" only for the numeric part in code. |
| state, stage, column, lane | **status** | Board columns show statuses. |
| severity, importance | **priority** | |
| tag, category, component, type | **label** | |
| owner (of an issue), responsible | **assignee** | "Owner" is a role. |
| admin, administrator, manager | **owner** | No admin role (D3). |
| user, account (in UI copy) | **person, people, member** | "User" is a code word for the account. |
| kanban | **board** | |
| sprint, iteration | **cycle** | A team's stretch of 1 to 8 whole weeks, numbered per team ("Cycle 5"). Not in the MVP; rules in [cycles](cycles.md). Don't use "cycle" for anything else (e.g. a sync or billing period). |
| inbox, notifications, unread | **Inbox**, **notification** (post-MVP), **"New" marker**, **My issues** | No inbox in the MVP (D24); the "New" marker stays after it. "Inbox" and "notification" are the post-MVP words for the notification inbox, rules in the [roadmap](../roadmap-post-mvp.md#decisions) (P7 to P11). |
| command palette, spotlight | **command menu** | |
| log in, login, sign on, sign up | **sign in**, **sign-in** | No sign-up in the MVP: people are invited (D17). |
| share, share link, join link | **invite**, **invitation link** | |
| delete, remove, revoke, archive, cancel | Each has one meaning | **Delete:** gone for good (comments, labels); a deleted issue can be restored from the trash for 30 days first. **Remove:** take someone out of a scope. **Revoke:** cancel an invitation. **Archive:** hide a project, or put an issue away. **Canceled:** an issue status. **Cancel:** close a dialog without saving. |
| close / reopen (an issue) | **set status** to Done or Canceled, or back | "Closed" is only a filter word. |
| visibility, restricted, secret | **access**, **private** | |
| alias, redirect (in UI) | **"Moved to …"** | Docs may say "old ID". |

## UI writing rules

**Case**
- Sentence case for everything: buttons, menu items, titles, field labels, empty states ("Create issue", "My issues", "Invite people").
- Proper nouns and fixed values keep their capitals: Thrustq, team and project names, status names ("In Progress", "In Review", N5), priority values, roles ("Owner"), and "Activity" as the section name.
- Never all caps, except project prefixes and IDs (`WEB-42`) and key names.

**Buttons and commands**
- Start with a verb and name the thing: "Create issue", "Remove member", "Revoke invitation", "Move to project".
- Never "OK", "Yes", "Submit" or "Confirm" alone. A destructive confirmation repeats the verb: "Remove Ana", then "Cancel".
- Same action, same words, everywhere (command menu, buttons, tooltips).

**Messages and errors**
- Say what happened, then what to do: "Couldn't save: you no longer have access." "This link has expired, send a new one."
- Calm and plain. No "Oops", no exclamation marks, no blame ("you entered an invalid…" → "Use 2–5 letters"). No error codes unless someone needs them for support.
- Empty states: one short sentence, one action. "Nothing assigned to you." "No issues yet. Create issue (`C`)."
- Impact before destructive actions, with numbers: "Ana will lose access to 3 private projects. 12 issues will be unassigned."

**Numbers, names and dates**
- Counts with the noun: "1 issue", "12 issues". No "issue(s)".
- People by display name. Fall back to email when there's no name. "(former member)" after removed people.
- Recent times relative: "just now", "5 min ago", "2 h ago", "Yesterday". Older: "Dec 6", and "Dec 6, 2025" for other years. Hover shows the full date and time. Times follow the browser's locale (12 h or 24 h).
- Code and API: ISO 8601 in UTC (`2026-12-06T14:03:00Z`).
- English is US English: "canceled", "colored", "organization".

**IDs and shortcuts**
- Issue IDs in a monospace or tabular style, never split, never lowercased: `WEB-42`.
- Shortcuts shown as keys: `⌘K`, `⌘Enter`, `C`, `Esc`. Letters uppercase. On Windows and Linux, `⌘` is shown as `Ctrl` (`Ctrl K`).
- In docs, shortcuts and IDs go in backticks: `⌘K`, `WEB-42`.
- Tooltips add the shortcut after the action: "Create issue `C`".

## Naming decisions

Decided by the owner. The terms and rules above follow them.

| # | Topic | Decision |
| --- | --- | --- |
| N1 | Word for the top level | **Workspace.** Never "organization", "org" or "company" in the UI. |
| N2 | Issue ID format | **`WEB-42`**: uppercase prefix, hyphen, number. |
| N3 | Team's default project | Named **"Triage"** by default. **The owner can rename it.** Still always public, not deletable, prefix fixed (D21). |
| N4 | Record of changes on an issue | **Activity.** Not "history" or "activity log". |
| N5 | Status capitalization | **As in the README:** Backlog, Todo, In Progress, In Review, Done, Canceled. Treated as proper names. The rest of the UI is sentence case. |

## Inconsistencies found

Found while writing this glossary, and fixed in the other docs.

| # | Where | What | Resolution |
| --- | --- | --- | --- |
| 1 | README, mvp-scope, user-flows | "Activity log" vs "history" / "issue history". | Fixed: "Activity" everywhere (N4). |
| 2 | README | "identifier prefix". | Fixed: "prefix for issue IDs". |
| 3 | README | "saved filters" vs "saved views". | Fixed: "saved views" (also in the scope's Saved views row). |
| 4 | README, mvp-scope | Lowest priority "None". | Fixed: "No priority" (code stays `none`). |
| 5 | user-flows F2 | "Copy invite link". | Fixed: "Copy invitation link". |
| 6 | user-flows F2, F3 | "Already a member" (ambiguous with the Member role). | Fixed: "Already in this workspace / team / project". |
| 7 | mvp-scope, user-flows | "new" marker, "new" dot, new-assignment count. | Fixed: "the 'new' marker" (a dot on the row and a count in the sidebar). |
| 8 | user-flows | "Not found" state vs "not found or no access" page. | Fixed: the "Not found" page. |
| 9 | user-flows F14 | `[MOVE]` used but not in the screens inventory. | Fixed: added as a nested `[CMDK]` step, #22. |
| 10 | mvp-scope, user-flows | "default project", "Triage project", "default Triage project". | Fixed: "the team's Triage project"; D8 and D21 now say it's named "Triage" by default and the owner can rename it (N3). |
| 11 | GitHub issue #21 title | "Prototype board (kanban)". | Not in the docs. Left to the coordinator. |
| 12 | mvp-scope D2 vs D20 | D2 said every project has a member list. | Fixed: D2 now says public projects have no member list, private ones have project members. |
| 13 | glossary vs the issue list prototype (#19) | Statuses "listed in this order everywhere", but list groups show active work first. | Fixed: workflow order everywhere except list groups. |
