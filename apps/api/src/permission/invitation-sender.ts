import { type SQL, sql } from 'drizzle-orm';
import { invitation, team, workspaceMember } from '../database/schema.js';
import { projectVisibleTo, teamVisibleTo } from './visibility.js';

/**
 * True for an invitation whose sender (`invited_by_id`) could send it now: a current owner of its workspace, or an admin
 * for a role below `owner`, who still sees the team, its parent and the project it names. Asked each time, so a
 * demotion, a removal or a team turned private needs no write here.
 */
export const senderMayInvite: SQL = sql`(exists (select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${invitation.workspaceId}
    and ${workspaceMember.userId} = ${invitation.invitedById}
    and (${workspaceMember.role} = 'owner' or (${workspaceMember.role} = 'admin' and ${invitation.role} <> 'owner'))
    and ${workspaceMember.removedAt} is null)
  and (${invitation.teamId} is null or (${teamVisibleTo(invitation.invitedById, invitation.teamId)} and not exists (
    select 1 from ${team}
    where ${team.id} = ${invitation.teamId} and ${team.parentId} is not null
      and not ${teamVisibleTo(invitation.invitedById, team.parentId)})))
  and (${invitation.projectId} is null or ${projectVisibleTo(invitation.invitedById, invitation.projectId)}))`;

/** True for an invitation that was made before `userId` was removed from its workspace, while they are still out. */
export const madeBeforeRemovalOf = (userId: string): SQL => sql`exists (select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${invitation.workspaceId}
    and ${workspaceMember.userId} = ${userId}
    and ${workspaceMember.removedAt} >= ${invitation.createdAt})`;
