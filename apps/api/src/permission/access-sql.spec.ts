import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The rule (README, "Permissions"): nothing outside `src/permission` decides who may see what. So no other file
// names the membership tables or the visibility views, in Drizzle or in SQL. Code that has to (the schema, the
// factories, a mutation that adds or removes a member) is listed here, with the reason, and reviewed when added.
const allowed: Record<string, string> = {
  'leak-suite/workspaces.spec.ts': 'gives one person two workspaces of the leak fixture, then removes them from one',
  'database/schema.ts': 'defines the tables and the views',
  'github-app/github-app.spec.ts': 'makes its people members of a private project, and takes an ownership away',
  'database/migrate.spec.ts': 'lists the tables and views a migration creates',
  'database/schema.spec.ts': 'tests the constraints of the membership tables',
  'test/factories.ts': 'creates members for tests',
  'test/leak.ts': 'the leak-test fixture',
  'sync/change-scope.ts': 'derives the sync scope of membership rows, and the workspaces a `user` change goes to',
  'sync/change-scope.spec.ts': 'deletes a team member to test the scope of the delete',
  'sync/handlers/index.ts': 'names the membership mutations (`team_member.add`, …), not their tables',
  'sync/push.spec.ts': 'removes a member during a push to test the per-mutation re-check',
  'sync/handlers/project-member.ts':
    '`project_member.add` writes the membership row, `project_member.remove` deletes it',
  'sync/handlers/project-member.spec.ts': 'checks the membership rows the project member mutations write and delete',
  'sync/handlers/project.ts': '`project.create` writes the members of a private project, checked against its team',
  'sync/handlers/project-access.spec.ts':
    'checks the member rows and the viewers `project.set_access` and its dry run leave, and lists the removal it races',
  'sync/handlers/project.spec.ts': 'checks the members `project.create` writes, and lists the project mutations',
  'sync/handlers/project-overview.spec.ts':
    'removes members through the real mutations to test that a lead who loses the project is cleared',
  'sync/handlers/dashboard.spec.ts': 'takes a team membership away to test a dashboard whose creator lost its team',
  'sync/handlers/initiative.spec.ts':
    'removes a member through the real mutation to test that an initiative they owned loses its owner',
  'sync/handlers/team.ts':
    '`team.create` and `team_member.add` write team memberships, `team_member.remove` deletes them',
  'sync/handlers/team.spec.ts': 'checks the membership rows the team mutations write and delete',
  'sync/handlers/workspace-member.ts':
    "`workspace_member.remove` sets `removed_at` and deletes the person's team and project memberships",
  'sync/handlers/workspace-member.spec.ts': 'checks the memberships the workspace member mutations change',
  'sync/handlers/mutations.spec.ts': 'checks the membership rows `project_member.remove` deletes',
  'test/sync-world.ts':
    'the oracle of the property-based sync tests: the permission rule written again from the membership rows, to check the server against it',
  'test/sync-world.spec.ts': 'checks that oracle on small hand-made worlds',
  'test/sync-plan.ts':
    'plans mutations of the property-based sync tests: who is in which team and project, and who to add or remove',
  'sync/sync-properties.spec.ts': 'the property-based sync tests: lists the people of the workspace under test',
  'sync/sync-rows.ts': 'maps every synced entity to its table, the membership tables included, to send their rows',
  'sync/earlier-build.ts':
    'names the synced entity `workspace_member`, whose `role` an earlier web build reads (no access decision)',
  'sync/earlier-build.spec.ts': 'checks the member rows of that answer',
  'sync/pull.spec.ts': "pulls as the leak fixture's team member (`fixture.viewers.teamMember`)",
  'sync/pull-organization.spec.ts':
    'adds team and project members, and names who gets which membership row, to test pull',
  'sync/pull-scopes.spec.ts': 'adds and removes members to test the scopes over HTTP',
  'invitation/invitation-accept.service.ts':
    'accepting an invitation writes the workspace, team and project memberships of the invitation',
  'invitation/invitation-accept.spec.ts': 'checks the memberships accepting an invitation writes',
  'workspace/workspace.service.ts': "creating a workspace writes the owner's workspace and team memberships",
  'workspace/workspace.spec.ts': 'checks the memberships a new workspace gets',
  'workspace/workspace-purge.ts':
    'removes a workspace that is due for deletion, its membership rows with it (no access decision)',
  'workspace/workspace-purge.spec.ts':
    'checks that a purge removes the membership rows of its workspace and keeps those of another',
  'workspace/workspace-export.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`, …) as who may export, and demotes an owner",
  'jobs/inbox-notices.spec.ts': "names the leak fixture's people (`teamMember`, …) as who a job tells",
  'push/push-device.spec.ts':
    "names the leak fixture's people (`teamMember`, …) as whose devices are pushed to, and leaves a second workspace",
  'push/push.spec.ts': "names the leak fixture's people (`teamMember`, …) as whose browsers are pushed to",
  'sync/handlers/inbox-actions.spec.ts': "names the leak fixture's people (`teamMember`, …) as who acts on their Inbox",
  'live/live.spec.ts': "names the leak fixture's people (`teamMember`, `owner`) as who listens and who makes a change",
  'sync/handlers/issue-lifecycle.spec.ts':
    "names the leak fixture's people (`teamMember`, …) for who may delete, restore and archive",
  'sync/handlers/issue-create.spec.ts':
    "removes a project member to test the re-check of a queued create, and names the leak fixture's people",
  'sync/handlers/triage.spec.ts':
    "names the leak fixture's people (`teamMember`) as who files, snoozes and marks duplicates and is refused settings",
  'sync/handlers/label.spec.ts': "names the leak fixture's people (`teamMember`, …) for who sees what",
  'sync/handlers/thread.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as who replies, resolves and reacts, and who is told",
  'sync/handlers/references.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as who writes an ID of an issue they see or don't",
  'sync/handlers/comment.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as the viewers who see one project or both",
  'sync/handlers/issue-fields.spec.ts':
    "names the leak fixture's people, and adds project members to test assigning someone who loses access",
  'sync/handlers/issue-move.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as the viewers who see one project or both",
  'sync/handlers/activity-order.spec.ts':
    "names the leak fixture's people (`teamMember`) as who comments and who is assigned",
  'sync/handlers/assignment.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as the assignees and the viewers who see one project or both",
  'sync/handlers/estimate.spec.ts':
    "names the leak fixture's people (`teamMember`) as who sets estimates and is refused a change of the team's scale",
  'sync/handlers/issue-set-cycle.spec.ts':
    "names the leak fixture's people (`teamMember`) as the viewer who sees the team's public project and its cycles",
  'sync/handlers/issue-set-parent.spec.ts':
    "names the leak fixture's people (`teamMember`) as the viewer who sees the public project only",
  'sync/handlers/issue-relation.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as the viewers who see one side of a relation or both",
  'sync/handlers/mention.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as who mentions and who is mentioned, and who can't see the private project",
  'sync/handlers/notification.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as the owners of notifications and the viewers who see one project or both",
  'sync/handlers/notify.spec.ts':
    "names the leak fixture's people (`teamMember`, `projectMember`) as who assigns, comments and is told, and who can't see the private project",
  'notification-digest/notification-digest.spec.ts':
    'removes a person from their workspace to test that a person who left is not emailed',
  'webhook/webhook-manual.spec.ts':
    'demotes the creator of a webhook to test that an owner who turns it on again becomes its creator',
  'github/github.spec.ts': 'demotes the owner who connected GitHub to test that their secret stops working',
  'sentry/sentry.spec.ts': 'demotes the owner who entered the Sentry secret to test that deliveries stop',
  'webhook/webhook-delivery.spec.ts':
    'removes an owner from the workspace and demotes them to test that a webhook of someone who is no longer an owner is turned off',
  'sync/handlers/saved-view.spec.ts':
    "names the leak fixture's people, and removes a project member to test a view of a lost project",
  'seed/seed.ts': 'writes the seeded workspace, so it inserts the membership rows (no access decision)',
  'seed/seed.spec.ts': "names the seed's membership rows as the entities a pull must return",
  'leak-suite/world.ts':
    'the leak suite world: creates the people and lists the membership rows it declares as who may receive what',
  'leak-suite/paths.ts': 'names the membership mutations (`team_member.add`, …) in the inventory of the leak suite',
  'leak-suite/owner-cases.ts': 'the owner mutations of the leak suite, which add and remove members, and its people',
  'leak-suite/pull-paths.spec.ts': "names the leak suite's people (`teamMember`, `projectMember`, …) as who pulls",
  'leak-suite/rest-paths.spec.ts': "names the leak suite's people as who calls the routes",
  'leak-suite/issue-api-paths.spec.ts':
    "names the leak suite's people (`teamMember`, `projectMember`, …) as the owners of the API tokens that call the issue routes",
  'leak-suite/token-reach.spec.ts':
    "names the leak suite's people as the owners of the API tokens that call the routes",
  'leak-suite/resource-api-paths.spec.ts':
    "names the leak suite's people (`teamMember`, `projectMember`, …) as the owners of the API tokens that call the routes",
  'leak-suite/mcp-paths.spec.ts':
    "names the leak suite's people (`teamMember`, `projectMember`, …) as the owners of the API tokens that call the tools",
  'leak-suite/owner-actions.spec.ts': "names the leak suite's people as who sends the owner actions",
  'database/migrate.ts': 'names the tables a migration locks, one of them `workspace_member` (no access decision)',
  'database/migrate-locks.spec.ts': 'holds and reads the tables a migration locks (no access decision)',
  'database/rollback-scripts.spec.ts': 'writes and reads the rows the rollback scripts change (no access decision)',
  'leak-suite/roles.spec.ts': "names the roles suite's people and reads memberships to check what a change did",
  'leak-suite/access-loss.spec.ts':
    "names the leak suite's people, and removes members through the real mutations to test losing access",
  'sync/handlers/workspace.spec.ts': "names the leak fixture's people (`teamMember`, …) for the role check",
  'sync/handlers/label-management.spec.ts': "names the leak fixture's people (`teamMember`) for the role checks",
  'sync/handlers/user.spec.ts': 'removes a member to test that they can no longer set their name in that workspace',
  'invitation/invitation-revocation.spec.ts':
    'demotes and removes people, directly and through the mutations, to test that their invitations stop working',
  'resource-api/organization.controller.ts':
    'lists member rows through the pull’s filter and adds and removes them with the member mutations (no access decision)',
  'resource-api/organization.spec.ts': 'checks the memberships left after a person takes themself out of a team',
  'data-import/import.spec.ts': 'demotes the owner who started an import to test that it is not continued',
  'sync/sync-user.spec.ts': "names the leak fixture's people (`projectMember`) as the session's person",
};

const ACCESS =
  /\b(workspaceMember|teamMember|projectMember|visibleProject|visibleTeam)\b|\b(workspace_member|team_member|project_member|visible_project|visible_team)\b/;

const src = fileURLToPath(new URL('..', import.meta.url));

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return files(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('access SQL', () => {
  it('is written only in src/permission', () => {
    const offenders = files(src)
      .map((path) => relative(src, path).split('\\').join('/'))
      .filter((path) => !path.startsWith('permission/') && !(path in allowed))
      .flatMap((path) =>
        readFileSync(join(src, path), 'utf8')
          .split('\n')
          .flatMap((line, index) => (ACCESS.test(line) ? [`${path}:${index + 1}: ${line.trim()}`] : [])),
      );
    expect(offenders, 'Use PermissionService or src/permission/visibility.ts instead').toEqual([]);
  });

  it('allows only files that still exist and still need it', () => {
    for (const path of Object.keys(allowed)) {
      expect(ACCESS.test(readFileSync(join(src, path), 'utf8')), path).toBe(true);
    }
  });
});
