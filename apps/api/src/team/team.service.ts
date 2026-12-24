import { Injectable, NotFoundException } from '@nestjs/common';
import type { TeamMemberRemovalImpact } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { Database, isAnyUuid } from '../database/database.js';
import { project } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { countLostAccess } from '../sync/handlers/lost-access.js';
import { issuesOfProjects, removeFromTeam, teamAndSubTeamIds } from '../sync/handlers/team.js';

/** Thrown to roll back a dry run's transaction with its answer. */
class DryRun extends Error {
  constructor(readonly impact: TeamMemberRemovalImpact) {
    super('dry run');
  }
}

/** The plain team endpoints. Changing a team goes through the sync mutations (`sync/handlers/team.ts`). */
@Injectable()
export class TeamService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * What removing `memberId` from the team would do now (F15's confirm dialog). The removal runs in a transaction
   * that is rolled back: the same deletes as the mutation (`removeFromTeam`), then the same D9 rule counts the issues
   * it would unassign, so the dry run and the removal agree by construction.
   *
   * The checks of the mutation, as HTTP answers: the team visible to the person (else 404, like a team that doesn't
   * exist), then the role (a member or guest who sees the team gets 403). The workspace is the person's current one (D13).
   */
  async removalImpact(userId: string, teamId: string, memberId: string): Promise<TeamMemberRemovalImpact> {
    const workspace = await this.permissions.currentWorkspace(this.database.db, userId);
    if (!workspace) throw new NotFoundException();
    const actor: Actor = { userId, workspaceId: workspace.id };
    try {
      await this.database.transaction(async (tx) => {
        await this.permissions.assertCanSeeTeam(tx, actor, teamId);
        await this.permissions.assertAdmin(tx, actor);
        const teamIds = await teamAndSubTeamIds(tx, actor.workspaceId, teamId);
        const projectIds = (
          await tx
            .select({ id: project.id })
            .from(project)
            .where(and(isAnyUuid(project.teamId, teamIds), eq(project.workspaceId, actor.workspaceId)))
        ).map((row) => row.id);
        // The dialog counts only what the caller sees: an admin may not see every private project of the team.
        const ownIds = new Set(await this.permissions.visibleProjectIds(tx, actor));
        const counted = projectIds.filter((id) => ownIds.has(id));
        const member: Actor = { userId: memberId, workspaceId: actor.workspaceId };
        const visible = async () => {
          const ids = new Set(await this.permissions.visibleProjectIds(tx, member));
          return counted.filter((id) => ids.has(id));
        };

        const before = await visible();
        const removed = await removeFromTeam(tx, projectIds, teamId, teamIds, memberId);
        if (removed.teamMembers.length === 0) throw new DryRun({ lostProjects: 0, unassignedIssues: 0 });
        const after = new Set(await visible());
        throw new DryRun({
          lostProjects: before.filter((id) => !after.has(id)).length,
          unassignedIssues: await countLostAccess(tx, issuesOfProjects(counted)),
        });
      });
    } catch (error) {
      if (error instanceof DryRun) return error.impact;
      throw error;
    }
    throw new Error('The dry run did not roll back');
  }
}
