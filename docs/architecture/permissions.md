# Roles, teams and access

> Issue: [#715](https://github.com/Hagrid862/Thrustq/issues/715). The tables are in the [data model](data-model.md); the sync side is in the [sync protocol](sync-protocol.md).

Who may see and change what. Every check in the API comes from one place, `apps/api/src/permission/`; a new feature asks there and adds a row here.

## Where the rule lives

| What | Where |
| --- | --- |
| Who sees a project or a team | the views `visible_project` and `visible_team` (`database/schema.ts`), read only through `permission/visibility.ts` or `PermissionService` |
| Who sees which people (guests) | `peopleVisibleTo` in `permission/visibility.ts`, `PermissionService.visiblePeople` |
| Who may manage | `PermissionService.assertAdmin` (owner or admin), `assertOwner` (owner only), `assertNotGuest` |
| Which role may change which | `isWorkspaceAdmin` and `canManageRole` in `packages/shared` (the web uses the same two) |
| Who may still invite | `permission/invitation-sender.ts` |

`access-sql.spec.ts` fails when another file names the membership tables or the views.

The order of checks does not change: **visibility first, then the role**. Something the person can't see is `not_found`; `forbidden` is only for something they see.

## One workspace at a time

A person can be in several workspaces (#716), with a role in each. Every rule below is asked for one person in one workspace (`Actor`): a request takes it from the row it is about, else from the workspace it names (`?workspace_id=`, a path, or a push or pull body), and a workspace the person is not in is `404`. An API token is held to the one workspace it was made in. Nothing a person holds in one workspace counts in another.

## Workspace roles

| Role | Sees | Manages |
| --- | --- | --- |
| `owner` | every team and project of the workspace | everything |
| `admin` | what a member sees: public teams, and their own teams and private projects | the workspace, within what they see |
| `member` | public teams, and their own teams and private projects | their issues and content |
| `guest` | **only the teams they are a member of**, never a public team they were not added to | the content of those teams |

An admin does **not** see private teams or private projects they are not in, and can't add themselves to them; an owner adds them. (Linear shows private teams to admins in settings and lets them join; here the stricter rule holds.)

So that an admin can't shut themself out: a team they create has them as a member, a private project they create or make private keeps them on its list (they must be in its team), and they can't make a team private that they are not in.

### What each role may do

| Action | Owner | Admin | Member | Guest |
| --- | --- | --- | --- | --- |
| Work with issues, comments, reactions, attachments, saved views, dashboards, team templates, project overview, milestones and updates (with the comments and reactions on an update), where they can see them; accept, decline, snooze and mark as duplicate in [triage](../product/triage.md) | yes | yes | yes | yes |
| Read and write the [documents](../product/documents.md) of a team or project, and comment on them, where they can see them | yes | yes | yes | yes |
| Read and write the documents of the workspace itself | yes | yes | yes | no, they see none |
| Create and edit labels | yes | yes | yes | no |
| See, create and edit [initiatives](../product/initiatives.md), post updates on them | yes | yes | yes | no, they see none |
| Delete another person's initiative or initiative update | yes | yes | no | no |
| Delete and merge labels; workspace issue and document templates | yes | yes | no | no |
| Rename the workspace, set its logo | yes | yes | no | no |
| Create teams; rename them, their members, access, parent, cycles, statuses, estimates, automations, triage and SLA rules | yes | yes, teams they see | no | no |
| Create projects; rename, access, members, archive | yes | yes, projects they see | no | no |
| Join a public team | yes | yes | yes | no (they can't see it) |
| Leave a team | yes | yes | yes | yes |
| Delete another person's shared view or dashboard (its creator lost access), project update, comment on an update or attachment, where they see it | yes | yes | no | no |
| Invite people | yes, any role | yes, not `owner` | no | no |
| Change a role, remove a person | yes | yes, never an owner and never to `owner` | no | no |
| Remove deleted issues for good before their 30 days are over (empty the trash) | yes | no | no | no |
| List the workspace's files with their sizes (Settings → Files) | yes | no | no | no |
| Schedule the workspace's deletion, or keep it | yes | no | no | no |
| Webhooks, GitHub and GitLab, Sentry, git settings, export | yes | no | no | no |
| Personal API tokens, leave the workspace, own profile and notifications | yes | yes | yes | yes |

**Anything that holds a secret or sends workspace data out stays with owners.** A webhook's delivery log and the export carry what an owner sees, private projects included, so an admin gets neither.

## Teams

`team.access` is `private` or `public`. Teams that existed before stay `private`, and `private` is the default for a new one.

- **Public**: every current owner, admin and member sees the team and its public projects and can work in them, member or not. Membership says whose sidebar it is in and who can be put on its private projects. Anyone who sees it can join.
- **Private**: its members and the owners.
- A private project stays private inside a public team: only its members (and owners) see it.
- Making a team private takes access away: issues assigned to people who lose it are unassigned, and project leads cleared, as for any access change. Someone who is not an owner must be a member of the team to make it private.

### Sub-teams

A team can have a parent team. **One level**: a parent has no parent, and a team with sub-teams can't get one.

- Adding someone who is not a guest to a sub-team also adds them to the parent. Guests are added only to the team named. Promoting a guest adds nothing by itself.
- Removing someone from a parent team (or their leaving it) also removes them from its sub-teams.
- Making a team a sub-team adds its non-guest members to the parent.
- Whoever adds people to a sub-team must be able to see the parent.
- A sub-team of a private team is private. A private team can't get a public sub-team, and a team with public sub-teams can't be made private.
- Being in a parent team gives no access to its private sub-teams. A sub-team's access is its own.
- A sub-team's row names its parent by id, also to someone who can't see the parent (a guest in a sub-team only). The id is all they get.

## Guests and people

A member, admin or owner knows everyone in the workspace. A **guest** knows only the people who can see a team the guest is in (that team's members and the owners; for a public team, every non-guest), and themselves. This holds for:

- sync: `user` and `workspace_member` rows;
- `GET /api/workspaces/{workspaceId}/members`;
- avatars.

Someone outside that set who once wrote something the guest can see (they left the team) is not in the guest's copy, so the web app shows no name for them. The issue API and emails still name the author on the content itself, as they do for everyone. Workspace issue and document templates, initiatives (with the notifications and subscriptions about them, #810) and the documents of the workspace don't reach guests either.

## Every read and write path

| Path | Admin | Guest | Public team | Sub-team |
| --- | --- | --- | --- | --- |
| Sync pull: workspace rows | as a member | people filtered, no workspace issue or document templates, no workspace documents, no initiatives | - | - |
| Sync pull: team and project rows, bootstrap and purge | as a member, through the views | member teams only | every non-guest | its own members and access |
| Sync pull: after a membership or access change | - | the guest's copy is rebuilt (`reset`) | bootstrap or purge | bootstrap or purge |
| Sync push: content mutations | as a member | as a member; no label or initiative mutations | allowed to every non-guest | as any team |
| Sync push: management mutations | `assertAdmin`, on what they see | `forbidden` or `not_found` | `team.join` | hierarchy rules |
| Issue API and search, and the routes of everything around issues (session or API token; a write is its mutation) | the token is the person | the token is the person; members list filtered | listed for every non-guest | `parent_id` on teams |
| MCP, local or hosted (`/api/mcp`) | the API above with a token | same | same | same |
| Document history and trash (session or API token) | as a member | team and project documents only; a workspace document is `not_found` and not listed in the trash | every non-guest | its own members and access |
| Impact previews (team, project, workspace member) | counts only projects they see | `forbidden` | - | counts sub-teams too |
| Invitations (list, send, link, revoke) | never `owner`; only scopes they see | `forbidden` | - | the sender sees the parent |
| Export | `forbidden` | `forbidden` | - | carries `access` and `parent_id` |
| Webhooks: management and deliveries | `forbidden`; a webhook answers to an owner | `forbidden` | filtered by the owner who made it | - |
| GitHub, GitLab, Sentry: settings and incoming events | `forbidden`; they answer to an owner | `forbidden` | - | - |
| Attachments (session or API token) | as a member; may delete others' where they see the issue or document | only on issues and documents they see | every non-guest | - |
| Pictures | logo: may set it | avatars of the people they know | - | - |
| Jobs: digest, push, due-soon, snooze-end and SLA notices, cycle rollover, recurring issues, auto-close | filtered by the same views | filtered by the same views | filtered by the same views | each team on its own |

## Invitations

An invitation holds only while its sender could still send it: an owner, or an admin for a role below `owner`, who still sees the team, its parent and the project it names. An admin doesn't see pending `owner` invitations and can't revoke or resend one. A guest invitation must name a team or a project. Links give the role `member`.

A new or former member gets the invitation's role. Accepting never changes the role of someone already in the workspace.
