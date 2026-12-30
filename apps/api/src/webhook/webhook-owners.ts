import type { Client } from '../database/database.js';
import type { WebhookRow } from '../database/schema.js';
import type { PermissionService } from '../permission/permission.service.js';

/**
 * The people who answer for a webhook (P12): its creator, and whoever last set its address or its secret after that.
 * These are those of them who are no longer owners of the workspace, asked now. Any of them turns it off.
 */
export async function formerOwners(
  permissions: PermissionService,
  client: Client,
  hook: Pick<WebhookRow, 'workspaceId' | 'createdBy' | 'urlSetBy' | 'secretSetBy'>,
): Promise<string[]> {
  const former: string[] = [];
  for (const userId of new Set([hook.createdBy, hook.urlSetBy, hook.secretSetBy])) {
    if (userId === null) continue;
    const membership = await permissions.findMembership(client, { userId, workspaceId: hook.workspaceId });
    if (membership?.role !== 'owner') former.push(userId);
  }
  return former;
}
