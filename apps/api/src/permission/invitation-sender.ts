import { type SQL, sql } from 'drizzle-orm';
import { invitation, workspaceMember } from '../database/schema.js';

/** True for an invitation whose sender (`invited_by_id`) is a current owner of its workspace. */
export const sentByCurrentOwner: SQL = sql`exists (select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${invitation.workspaceId}
    and ${workspaceMember.userId} = ${invitation.invitedById}
    and ${workspaceMember.role} = 'owner'
    and ${workspaceMember.removedAt} is null)`;

/** True for an invitation that was made before `userId` was removed from its workspace, while they are still out. */
export const madeBeforeRemovalOf = (userId: string): SQL => sql`exists (select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${invitation.workspaceId}
    and ${workspaceMember.userId} = ${userId}
    and ${workspaceMember.removedAt} >= ${invitation.createdAt})`;
