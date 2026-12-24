import { Injectable } from '@nestjs/common';
import { TRASH_PURGE_MAX, type TrashPurge, type TrashPurgeBody } from '@thrustq/shared';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { Database, isAnyUuid } from '../database/database.js';
import { issue, project } from '../database/schema.js';
import { removeIssues } from '../jobs/issue-lifecycle.js';
import { PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo } from '../permission/visibility.js';

/**
 * Empties the trash early (#776): what the purge job does after 30 days, when an owner asks for it. Only the projects
 * the owner can see, the same the trash lists, and none that is archived: nothing of those changes.
 */
@Injectable()
export class TrashPurger {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  purge(userId: string, workspaceId: string, body: TrashPurgeBody): Promise<TrashPurge> {
    return this.database.transaction(async (tx) => {
      const actor = { userId, workspaceId };
      await this.permissions.lockCurrentMembers(tx, workspaceId, [userId]);
      await this.permissions.assertOwner(tx, actor);
      const found = await tx
        .select({ id: issue.id })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(
          and(
            eq(project.workspaceId, workspaceId),
            projectVisibleTo(userId, project.id),
            isNull(project.archivedAt),
            isNotNull(issue.deletedAt),
            ...(body.issue_ids ? [isAnyUuid(issue.id, body.issue_ids)] : []),
          ),
        )
        .orderBy(asc(issue.id))
        .limit(TRASH_PURGE_MAX + 1)
        .for('update', { of: issue });
      const ids = found.slice(0, TRASH_PURGE_MAX).map((row) => row.id);
      await removeIssues(tx, ids);
      return { purged: ids, more: found.length > ids.length };
    });
  }
}
