import { ForbiddenException, Injectable } from '@nestjs/common';
import { canManageRole, type WorkspaceMemberRemovalImpact } from '@thrustq/shared';
import { and, eq, type SQL } from 'drizzle-orm';
import { Database, isAnyUuid } from '../database/database.js';
import { issue, project } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { countLostAccess } from '../sync/handlers/lost-access.js';
import { issuesAssignedInWorkspace, removeFromWorkspace } from '../sync/handlers/workspace-member.js';

/** Thrown to roll back a dry run's transaction with its answer. */
class DryRun extends Error {
  constructor(readonly impact: WorkspaceMemberRemovalImpact) {
    super('dry run');
  }
}

const NOTHING: WorkspaceMemberRemovalImpact = { lostProjects: 0, lostPrivateProjects: 0, unassignedIssues: 0 };

/**
 * The plain workspace member endpoint. Changing a role and removing a person go through the sync mutations
 * (`sync/handlers/workspace-member.ts`); the list of members is the synced membership and `user` rows.
 */
@Injectable()
export class WorkspaceMemberService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * What removing `memberId` from the workspace would do now (F15's confirm dialog). The removal runs in a transaction
   * that is rolled back: the same writes as the mutation (`removeFromWorkspace`), then the same D9 rule counts the
   * issues it would unassign, so the dry run and the removal agree by construction.
   *
   * The checks of the mutation, as HTTP answers: the person a current member of the workspace (else 404, like a
   * workspace that doesn't exist), then an owner or admin (anyone else gets 403, as an admin does for an owner). Someone who isn't a current member, or is
   * unknown, has nothing to lose: all zero. It doesn't say whether this is the last owner; the client knows it from
   * the synced rows, and the mutation refuses it with `last_owner`.
   */
  async removalImpact(userId: string, workspaceId: string, memberId: string): Promise<WorkspaceMemberRemovalImpact> {
    const actor: Actor = { userId, workspaceId };
    try {
      await this.database.transaction(async (tx) => {
        const { role } = await this.permissions.assertAdmin(tx, actor);
        const member: Actor = { userId: memberId, workspaceId };
        const membership = await this.permissions.findMembership(tx, member);
        if (!membership) throw new DryRun(NOTHING);
        if (!canManageRole(role, membership.role)) throw new ForbiddenException();

        // The dialog counts only what the caller sees: an admin may not see every private project of the person.
        const own = new Set(await this.permissions.visibleProjectIds(tx, actor));
        const visible = (await this.permissions.visibleProjectIds(tx, member)).filter((id) => own.has(id));
        const privateProjects =
          visible.length === 0
            ? []
            : await tx
                .select({ id: project.id })
                .from(project)
                .where(and(isAnyUuid(project.id, visible), eq(project.access, 'private')));
        await removeFromWorkspace(tx, workspaceId, memberId);
        throw new DryRun({
          lostProjects: visible.length,
          lostPrivateProjects: privateProjects.length,
          unassignedIssues: await countLostAccess(
            tx,
            and(issuesAssignedInWorkspace(workspaceId, memberId), isAnyUuid(issue.projectId, [...own])) as SQL,
          ),
        });
      });
    } catch (error) {
      if (error instanceof DryRun) return error.impact;
      throw error;
    }
    throw new Error('The dry run did not roll back');
  }
}
