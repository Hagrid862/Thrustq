# MVP scope

> Issue: [#7 Define MVP scope](https://github.com/Hagrid862/Thrustq/issues/7) · Parent: [#2 Product definition & scope](https://github.com/Hagrid862/Thrustq/issues/2) · Milestone: Planning & Design
>
> **Status:** agreed. All owner decisions are recorded in [Decisions](#decisions). There are no open questions.

## Goal

Ship the smallest Thrustq that a small company would rather use than GitHub Issues or a spreadsheet to run its work, and that already *feels* like Thrustq: instant, keyboard-first, calm.

The MVP is **a workspace with a few teams and their projects, where several people create, assign, discuss and finish issues, on the web**. It proves the core loop (capture, triage, assign, discuss, done), the feel (speed and keyboard), and safe sharing (people see exactly the projects they should). Breadth comes after.

**How we cut.** Multi-user makes the MVP bigger, so everything else stays as small as possible. Every feature is judged against the README principles:

- **Speed is a feature:** anything that makes the core loop slower, or the app heavier, waits.
- **Fewer decisions:** fixed defaults (one workflow, two roles), settings later.
- **Consistency:** one permission rule applied everywhere beats many special cases.
- **Calm UI:** if a feature mostly adds screens, menus or noise, it's not MVP.

## Decisions

Owner decisions that this scope is built on. D1–D15 replace all former open questions (Q1–Q11). D16–D25 come from the [user flows](user-flows.md) review (#8). D26 comes from the component review (#16).

| # | Topic | Decision |
| --- | --- | --- |
| D1 | **Hierarchy** | Workspace (a company) → Teams (groups of users) → Projects (belong to one team) → Issues (belong to one project). A user can be in several teams. |
| D2 | **Project access** | Each project is public or private. Public: the whole team sees it, and it has no member list (D20). Private: only its project members, a subset of the team, see it. This covers a project with one person (private, owner alone), with half the team (private, chosen members) and with the whole team (public). |
| D3 | **Roles** | Two roles: **owner** manages the workspace, teams, members, invitations and projects. **Member** works on issues in projects they can see. No admin or guest roles yet. |
| D4 | **Issue IDs** | The prefix and numbering come from the **project** (`WEB-42`). Moving an issue to another project gives it a new ID (`WEB-42` → `API-7`). Old IDs keep working as redirects in URLs, search and `⌘K`. Prefixes are unique in the workspace. |
| D5 | **Auth** | One sign-in method (D16), plus invitations to a workspace, team or project (D18). Both are Must. |
| D6 | **Platform and hosting** | Desktop web only, readable on a phone. Private and owner-first, on a cheap managed host. Public launch is post-MVP. |
| D7 | **Notifications** | In-app only and minimal: the "new" marker for issues assigned to you (form: D24). No email or push notifications, no mentions yet. |
| D8 | **Issues without a project** | Each team gets an automatic default project, named "Triage", used when none is chosen, so quick create stays one step and every issue has a prefix. Rules: D21. |
| D9 | **Losing access** | When a member is removed from a private project or team, or an issue moves to a project its assignee can't see, the assignee is removed automatically. Comments and Activity stay. The change is recorded in the issue's Activity. |
| D10 | **Owners** | A workspace can have several owners, with at least one always required. |
| D11 | **Offline** | Local copy with a sync queue: the app keeps working through short connection drops, and changes sync when back online. Full long-term offline editing is later. Details (conflicts, removed members' local copies) are designed in #12. |
| D12 | **Moving projects between teams** | Not in the MVP. |
| D13 | **Workspaces per user** | One in the MVP. **Replaced after the MVP by [#716](https://github.com/Hagrid862/Thrustq/issues/716): a person can be in several, with a switcher.** |
| D14 | **Labels** | Workspace-wide, one list for all teams. |
| D15 | **Project prefix** | Fixed after creation, because renaming would renumber every issue in the project. |
| D16 | **Sign-in method** | Email magic link. The same email also contains a short one-time **sign-in code** that can be typed in instead (for a link opened on another device than the app or browser that asked for it). Link and code are single-use and share the same expiry. No passwords, no OAuth providers in the MVP. |
| D17 | **Workspace creation** | Only the first user, or someone on an allowlist, can create a workspace. Everyone else joins through an invitation. The allowlist is an operator setting (a list of emails in the server configuration), with no screen in the MVP. Open sign-up comes with the public launch. |
| D18 | **Invitation rules** | Email invitations work only for the invited address. Link invitations are single-use. Both expire after 7 days and can be revoked. |
| D19 | **Invited to a second workspace** | Blocked, with a message to leave the current workspace first. **Replaced by #716: they join it as well.** |
| D20 | **Public project membership** | Public projects have no member list: the whole team is in. When a project turns private, the owner chooses who stays. "Member" always means "has access". |
| D21 | **Default Triage project** | Always public, can't be deleted or made private. Named "Triage" by default; the owner can rename it. Its prefix is chosen when the team is created and stays fixed (D15). |
| D22 | **Labels** | Anyone can create a label, straight from the label picker. |
| D23 | **Moving issues across teams** | An issue can move to any project the person moving it can see, including other teams' projects. An assignee who loses access is unassigned (D9). |
| D24 | **Assignment notification form** | The "new" marker: a dot on rows in My issues and a count next to My issues in the sidebar. No inbox page. |
| D25 | **Transactional email** | Resend sends sign-in emails (magic link and sign-in code) and invitation emails. It is the only email the MVP sends. |
| D26 | **Copy prompt** | An issue action (issue menu, `⌘K`, and a button in the issue view header) that copies a Markdown prompt for an AI coding agent: issue ID, link, title, description, status, priority, assignee, labels, project, the parent issue and the sub-issues (ID, title, status, description), and the comments. **Only content the copying person can see goes in** (the permission rule; private projects never leak, success criterion 2). Relations (blocks, related, duplicate of) join the prompt since relations shipped ([#430](https://github.com/Hagrid862/Thrustq/issues/430), P15). The format is fixed in the MVP; custom instructions or a prompt template are Later. Linear offers the equivalent with templates. |

**Permission rule (one rule, everywhere):** you see an issue if you can see its project. You can see a project if it's public and you're in its team, or it's private and you're one of its members. Owners see everything. This applies to list, board, search, `⌘K`, direct URLs, old-ID redirects, Activity, comments, copied prompts (D26) and the API the web app uses.

## Scope

**Must:** MVP is not done without it. **Should:** planned for MVP, first thing to drop if time runs short. **Later:** explicitly after MVP.

### Core

| Feature | Split | Rationale |
| --- | --- | --- |
| Issues: title, Markdown description | Must | The product *is* this. |
| Status, fixed workflow (Backlog → Todo → In Progress → In Review → Done / Canceled) | Must | Core loop. One workflow for the whole workspace: fewer decisions. |
| Priorities (Urgent → No priority) | Must | Cheap, and needed for triage and sorting. |
| Labels (colored, workspace-wide, anyone can create) | Must | Main grouping and filtering tool. Workspace-wide keeps one list instead of one per team (D14, D22). |
| Assignee (one person, must be able to see the project) | Must | Multi-user is pointless without "who's on it". |
| Comments (Markdown, edit and delete your own) | Must | Discussion has to happen next to the issue. |
| Activity, recorded | Must | Recording Activity must start on day one. It can't be backfilled. |
| Activity, shown on the issue | Should | Cheap once events are recorded. Comments cover the essentials. |
| Due date | Should | Useful, but not part of the core loop. |
| Sub-issues (same project, one level in the UI) | Should | Breaking work down is common. Same project keeps IDs and access simple. |
| Relations (blocks, duplicate of) | Later | Rarely used in early backlogs. Adds UI surface. |
| @mentions in comments | Later | Only useful together with notifications. |

### Organizing work

| Feature | Split | Rationale |
| --- | --- | --- |
| Workspace: create, rename | Must | D1. Created at first sign-in by the first user or an allowlisted one (D17). The creator becomes owner. |
| Teams: create, rename, add and remove members | Must | D1. Owner only (D3). |
| Projects: create, rename, prefix, public / private, member list (private only) | Must | D1, D2, D4, D20. Owner only. Each team's Triage project is created automatically (D21). |
| Project progress (done / total) | Should | Cheap once projects exist. Nice at a glance, not needed for the loop. |
| Moving issues between projects, also across teams (new ID, old ID redirects) | Must | D4, D23. Without it, a mis-filed issue is stuck. |
| Renaming a project prefix | Later | Renumbers every issue. Fixed after creation in the MVP. |
| Moving a project to another team | Later _(D12)_ | Changes who can see it. Rare. |
| Archiving projects | Should | Done projects shouldn't clutter navigation. |
| Several workspaces per user, workspace switcher | Later _(D13)_ | One workspace per user covered a private, owner-first launch. Built after the MVP (#716). |
| Cycles (sprints, rollover) | Later ([rules](cycles.md)) | Process feature. Rollover adds scheduled logic. Projects and statuses are enough to start. |
| List view (project, team, My issues) | Must | Default way to browse. |
| Board view (by status) | Must | Second core layout. Same data and filters as the list. |
| My issues (assigned to me, across projects) | Must | The daily starting point for every member. |
| Saved views (personal) | Should | Views you save for the queries you run every day. Shared views later. |

### People and access

| Feature | Split | Rationale |
| --- | --- | --- |
| Sign-in by email magic link or sign-in code (one email, both) | Must | D5, D16. Emails sent through Resend (D25). The email template carries both the link and the code. |
| Invitations by email or single-use link, to workspace, team or project | Must | D5, D18, D19. Inviting to a project adds the person to its team and workspace. Invitation emails are sent through Resend (D25). |
| Removing members (workspace, team, project) | Must | Access you can't take back is not access control. |
| Permission checks (the rule above), enforced on the server | Must | A private project leaking is the worst possible bug. |
| Roles: owner, member | Must | D3. |
| Admin, guest, per-project roles | Later | D3. |
| Several owners per workspace | Must | Avoids locking a workspace if one owner leaves. Same role, no extra concept. |

### Speed and ergonomics

| Feature | Split | Rationale |
| --- | --- | --- |
| Command menu (`⌘K`): actions and jump to issue | Must | The keyboard-first promise depends on it. Only shows what you can see. |
| Quick create (`C`), under 3 seconds | Must | The README's headline speed claim. Defaults to the current or last-used project, else the team's Triage project. |
| Inline editing (status, priority, assignee, labels from list and board) | Must | Removes the open, edit, close round trip. |
| Default shortcuts (`C S P A L I / J K Enter Esc ⌘Enter Tab ⌘\`, arrows on the board) | Must | The README's shortcut table. |
| Instant (optimistic) updates, no spinners on core actions | Must | "Speed is a feature." Shapes the architecture (#12), so it can't wait. |
| Seeing others' changes without a full reload | Should _(D11)_ | Refresh on focus or polling is enough. Live multi-cursor is a non-goal. |
| Search (issue title and ID, old IDs too) | Must | Finding an issue must be instant. Respects permissions. |
| Filters: status, priority, label, assignee, project | Must | Basic triage across a team. |
| Advanced filters (and / or, negation) | Later | Basic filters cover the daily queries. |
| Remembering which list groups are collapsed, per account across sessions ([#41](https://github.com/Hagrid862/Thrustq/issues/41), [design](../architecture/group-collapse-state.md)) | Later | The default (Done and Canceled collapsed) is enough to start. |
| Full-text search in descriptions and comments | Should | Nice to have, adds backend work. |
| In-app notification for assignment (the "new" marker: dot in My issues, count in the sidebar) | Must | D7, D24. Without it, people miss new assignments. |
| Notification inbox (mentions, status changes), email and push notifications | Later | Calm UI by default. Email is used only for sign-in and invitations (D25). |
| Dark and light themes (follow system) | Must | Stated in the README. Cheap if designed into the tokens from the start (#14). |
| Shortcut customization | Later | Fewer decisions. Good defaults first. |
| Copy issue ID, Copy link, Copy prompt (Markdown prompt for an AI coding agent) | Should _(D26)_ | Cheap, and hands an issue to a coding agent in one step. Fixed format, only what you can see. |
| Custom prompt instructions or prompt template for Copy prompt | Later _(D26)_ | A setting; the fixed format comes first. |

### Platform and data

| Feature | Split | Rationale |
| --- | --- | --- |
| Web app, desktop browsers | Must | D6. |
| Readable on a narrow screen (responsive, not mobile-optimized), with light edits (status, comment) | Should | D6. Checking an issue on a phone matters, triaging there doesn't. Light edits come with the shared components at no extra cost (see [platform differences](platform-differences.md), D-N3). |
| Export (JSON or Markdown), owner only | Should | Cheap, and builds trust: your data is never trapped. |
| API and webhooks (public) | Later | No consumers yet. A public API this early freezes the model. |
| Import (Linear, GitHub Issues, Jira) | Later | An adoption feature. GitHub Issues import is the likely first. |
| iOS and macOS apps | Later | Stated: later. The approach (#11) still shapes the web stack now. |

### Roadmap milestones mapped to MVP

| Milestone | MVP split |
| --- | --- |
| Issues with statuses, priorities, assignees, and labels | **Must** |
| List and board views | **Must** |
| Command menu and keyboard shortcuts | **Must** |
| Teams, projects, and cycles | **Partial:** workspace, teams and projects with access control (Must), cycles (Later) |
| Comments, activity, and notifications | **Partial:** comments and recorded Activity (Must), Activity shown on the issue (Should), in-app assignment notification (Must, D7), full notifications (Later) |
| Saved views and advanced filters | **Partial:** basic filters (Must), personal saved views (Should), advanced filters (Later) |
| Authentication and workspace invitations | **Must:** one sign-in method and invitations to workspace, team and project |
| API and webhooks | **Later** |
| Import from Linear / GitHub Issues / Jira | **Later** |

## Non-goals

These are out of scope for the MVP. Some are out of scope for good.

- **Custom workflows, custom fields, issue templates.** The configuration maze Thrustq exists to avoid. _Issue templates and recurring issues were built after the MVP, for parity with Linear ([#703](https://github.com/Hagrid862/Thrustq/issues/703))._
- **Roles beyond owner and member.** No admins, guests, per-project roles or fine-grained permissions.
- **Cycles and sprints.**
- **Notifications by email or push**, and any in-app inbox page (D7, D24). Email is only for sign-in and invitations (D25).
- **Real-time multi-cursor collaboration.** Others' changes appear on refresh or sync, not character by character.
- **File attachments and image uploads.** Need storage, quotas and access control per project. Links in Markdown are enough for now. Built after the MVP ([#701](https://github.com/Hagrid862/Thrustq/issues/701), [setup](../guides/setup.md#attachments)).
- **Integrations** (GitHub PR linking, Slack, email-to-issue).
- **Estimates, time tracking, roadmaps, Gantt charts, reports and analytics.**
- Public signup, billing, marketing site. (Several workspaces per user was on this list until #716.)
- **Native iOS and macOS apps.**
- **Full offline editing** (D11).

## Success criteria

The MVP is done when all of these hold:

1. **Dogfooding:** at least 2 people track Thrustq's own work in Thrustq for 2 consecutive weeks, assigning and commenting on each other's issues, without falling back to GitHub Issues.
2. **Access is right, tested:** automated tests show that a non-member never sees a private project's issues, through list, board, My issues, search, `⌘K`, direct URL, old-ID redirect, Activity, comments or a copied prompt (Copy prompt). A member can't perform owner actions. A removed member loses access immediately.
3. **All three project setups work:** a private project with only the owner, a private project with half the team, and a public project for the whole team.
4. **Invitations:** an owner can invite someone who has never used Thrustq to a project, and that person sees it after signing in, in under 2 minutes.
5. **Keyboard-complete:** every Must issue action works without a mouse, and the README shortcut table is accurate. Admin screens (teams, members) may need the mouse.
6. **Quick create:** from anywhere, `C` → type a title → `Enter` takes under 3 seconds, and the issue appears immediately.
7. **Fast:** core actions feel instant (UI updates in under 100 ms, optimistic). Search returns results as you type. Measured with at least 1,000 issues across several projects.
8. **IDs are stable:** moving an issue to another project gives it a new ID, and every old ID still opens it (for people who can see it).
9. **No data loss:** changes survive a refresh, a closed tab and a flaky connection. Every change is in the issue's Activity with who made it.
10. **Deployed:** reachable at a stable URL on the chosen host, behind sign-in.
11. **Everything Must is shipped.** Dropped Should items are moved to post-MVP issues, not left open-ended.

## Dependencies

| Issue | Why it blocks or shapes this scope |
| --- | --- |
| [#10 Initial user model](https://github.com/Hagrid862/Thrustq/issues/10) | **Decided** (D1–D3). Still needs a written data model (workspace, team, membership, project, project membership, issue, ID aliases) and the permission rule in `docs/architecture/`, before building starts. Done: [data model](../architecture/data-model.md). |
| [#12 Offline and sync model](https://github.com/Hagrid862/Thrustq/issues/12) | Instant updates are Must, and now several people edit the same issues. Sync must also handle losing access (a removed member's local copy). Must be decided before the data layer. Done: [ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md). |
| [#11 Native app approach](https://github.com/Hagrid862/Thrustq/issues/11) | Natives are Later, but the choice picks the web stack, so it must be settled before building starts. Done: [ADR 0001](../architecture/decisions/0001-native-apps-approach.md). |
| [#9 Glossary](https://github.com/Hagrid862/Thrustq/issues/9) | Now blocking: workspace, team, project, member, owner, prefix and public / private must be defined before UI copy and code names are written. Cycle can wait. Done: the [glossary](glossary.md) is the naming authority. |
| [#8 User flows](https://github.com/Hagrid862/Thrustq/issues/8) | Documented in [user flows](user-flows.md). Its open questions became D16–D25. |

## Open questions

None. All questions are decided (see [Decisions](#decisions)). New ones are added here as they come up.

## What changed from the single-user draft

- Single user, one implicit team → workspace, teams and projects with access control (D1–D3).
- Issue IDs moved from a team prefix (`THQ-42`) to project prefixes (`WEB-42`), with redirects when issues move (D4).
- Moved to Must: assignee, comments, My issues, creating workspaces, teams and projects, managing members, invitations, permission checks, moving issues between projects, assignee and project filters.
- Sign-in went from a minimal single-user sign-in to one sign-in method **plus** invitations (D5).
- All former open questions are now decisions (D1–D15). The user flows review (#8) added D16–D25, including email magic-link sign-in and Resend for sign-in and invitation emails.
- Success criteria now require dogfooding with 2+ people and tested access control.
- #10 is decided but needs a written data model. #9 and #8 now block more.
