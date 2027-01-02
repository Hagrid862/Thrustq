import type { Logger } from '@nestjs/common';
import { and, asc, eq, isNotNull, lte, sql } from 'drizzle-orm';
import type { Db, Transaction } from '../database/database.js';
import { picture, workspace } from '../database/schema.js';
import { lockForInvitationRevocation } from '../invitation/invitation-access.js';

/**
 * Removing a workspace whose grace period is over (#700), with everything in it. The accounts stay: a person is not
 * part of a workspace (D13).
 *
 * Every table that holds a workspace's data is named here, or goes with a row that is (`ON DELETE CASCADE`).
 * `workspace-purge.spec.ts` walks the foreign keys and fails for a table that is in neither; and the foreign keys
 * themselves stop a purge that would leave a row behind.
 */
export const PURGED_TABLES = [
  'activity_event_ref',
  'activity_event',
  'assignment_marker',
  'attachment',
  'reaction',
  'comment',
  'issue_relation',
  'issue_subscription',
  'issue_reminder',
  'due_notice',
  'notification',
  'page_notification',
  'page_subscription',
  'document_template',
  'issue_alias',
  'invitation',
  'saved_view',
  'dashboard',
  'notification_preference',
  'group_collapse',
  'favorite',
  'issue_template',
  'document_comment',
  'document',
  'webhook',
  'github_synced_issue',
  'github_sync',
  'push_device',
  'issue',
  'label',
  'cycle',
  'project_update_reaction',
  'project_update_comment',
  'project_update',
  'initiative_project',
  'initiative_update',
  'initiative',
  'milestone',
  'project',
  'team_status',
  'team',
  'workspace_member',
  'change',
  'workspace_counter',
  'workspace',
] as const;

async function removeRows(tx: Transaction, workspaceId: string, logoId: string | null): Promise<void> {
  const projects = sql`(select id from project where workspace_id = ${workspaceId})`;
  const issues = sql`(select id from issue where project_id in ${projects})`;
  const run = (statement: ReturnType<typeof sql>) => tx.execute(statement);

  // The order of the foreign keys: what points at a row goes before the row.
  await run(sql`delete from activity_event_ref where project_id in ${projects}
    or activity_event_id in (select id from activity_event where issue_id in ${issues})`);
  await run(sql`delete from activity_event where issue_id in ${issues}`);
  await run(sql`delete from assignment_marker where issue_id in ${issues}`);
  // By workspace: files of an issue not made yet have no issue to go with. A trigger releases the bytes.
  await run(sql`delete from attachment where workspace_id = ${workspaceId}`);
  await run(sql`delete from reaction where issue_id in ${issues}`);
  await run(sql`delete from comment where issue_id in ${issues}`);
  await run(sql`delete from issue_relation where workspace_id = ${workspaceId}`);
  await run(sql`delete from issue_subscription where issue_id in ${issues}`);
  await run(sql`delete from issue_reminder where workspace_id = ${workspaceId}`);
  await run(sql`delete from due_notice where issue_id in ${issues}`);
  await run(sql`delete from notification where workspace_id = ${workspaceId}`);
  await run(sql`delete from page_notification where workspace_id = ${workspaceId}`);
  await run(sql`delete from page_subscription where workspace_id = ${workspaceId}`);
  await run(sql`delete from document_template where workspace_id = ${workspaceId}`);
  await run(sql`delete from issue_alias where project_id in ${projects} or issue_id in ${issues}`);
  await run(sql`delete from invitation where workspace_id = ${workspaceId}`);
  await run(sql`delete from saved_view where workspace_id = ${workspaceId}`);
  await run(sql`delete from dashboard where workspace_id = ${workspaceId}`);
  await run(sql`delete from notification_preference where workspace_id = ${workspaceId}`);
  await run(sql`delete from group_collapse where workspace_id = ${workspaceId}`);
  await run(sql`delete from favorite where workspace_id = ${workspaceId}`);
  await run(sql`delete from issue_template where workspace_id = ${workspaceId}`);
  // Their history goes with the rows. Before the projects and teams they are in.
  await run(sql`delete from document_comment where workspace_id = ${workspaceId}`);
  await run(sql`delete from document where workspace_id = ${workspaceId}`);
  await run(sql`delete from webhook where workspace_id = ${workspaceId}`);
  // Before the issues and projects they name. Their comments' rows go with them.
  await run(sql`delete from github_synced_issue
    where sync_id in (select id from github_sync where workspace_id = ${workspaceId})`);
  await run(sql`delete from github_sync where workspace_id = ${workspaceId}`);
  // Devices of the mobile app go with their API token; named here because the token is not.
  await run(sql`delete from push_device where api_token_id in
    (select id from api_token where workspace_id = ${workspaceId})`);
  // A sub-issue points at its parent, and `RESTRICT` checks row by row.
  await run(sql`update issue set parent_id = null where parent_id is not null and project_id in ${projects}`);
  await run(sql`delete from issue where project_id in ${projects}`);
  await run(sql`delete from label where workspace_id = ${workspaceId}`);
  await run(sql`delete from cycle where workspace_id = ${workspaceId}`);
  // After the issues, which name their milestone.
  await run(sql`delete from project_update_reaction where workspace_id = ${workspaceId}`);
  await run(sql`delete from project_update_comment where workspace_id = ${workspaceId}`);
  await run(sql`delete from project_update where workspace_id = ${workspaceId}`);
  // Before the projects the links name.
  await run(sql`delete from initiative_project where workspace_id = ${workspaceId}`);
  await run(sql`delete from initiative_update where workspace_id = ${workspaceId}`);
  await run(sql`delete from initiative where workspace_id = ${workspaceId}`);
  await run(sql`delete from milestone where workspace_id = ${workspaceId}`);
  // After the issues, which name their status.
  await run(sql`delete from team_status where workspace_id = ${workspaceId}`);
  // A team points at its Triage project and every project at its team: both go in one statement.
  await run(sql`with gone as (delete from project where workspace_id = ${workspaceId})
    delete from team where workspace_id = ${workspaceId}`);
  await run(sql`delete from workspace_member where workspace_id = ${workspaceId}`);
  await run(sql`delete from change where workspace_id = ${workspaceId}`);
  await run(sql`delete from workspace_counter where workspace_id = ${workspaceId}`);
  await run(sql`delete from workspace where id = ${workspaceId}`);
  if (logoId) await tx.delete(picture).where(eq(picture.id, logoId));
}

const due = () => and(isNotNull(workspace.deleteAfter), lte(workspace.deleteAfter, sql`now()`));

/**
 * Removes every workspace whose deletion date has passed, each in its own transaction, and returns how many went.
 * The date is read again under the row's lock, so an owner who keeps the workspace at the last moment keeps it. The
 * invitation lock comes first, as for a removal: nobody joins while it goes.
 *
 * One that fails (a write that got in between, say) doesn't hold back the others: the failure is logged and the run
 * ends by throwing, so pg-boss retries it.
 */
export async function purgeDueWorkspaces(
  db: Db,
  { signal, logger }: { signal?: AbortSignal; logger?: Logger } = {},
): Promise<number> {
  const candidates = await db.select({ id: workspace.id }).from(workspace).where(due()).orderBy(asc(workspace.id));
  let purged = 0;
  const failed: string[] = [];
  for (const { id } of candidates) {
    if (signal?.aborted) break;
    try {
      purged += await db.transaction(async (tx) => {
        await lockForInvitationRevocation(tx, id);
        const [row] = await tx
          .select({ logoId: workspace.logoId })
          .from(workspace)
          .where(and(eq(workspace.id, id), due()))
          .for('update');
        if (!row) return 0;
        await removeRows(tx, id, row.logoId);
        return 1;
      });
    } catch (error) {
      failed.push(id);
      logger?.error(`Removing workspace ${id} failed: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failed.length > 0) throw new Error(`Removing failed for ${failed.length} of ${candidates.length} workspaces`);
  return purged;
}
