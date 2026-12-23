import type { Client } from '../database/database.js';
import type { PermissionService } from '../permission/permission.service.js';

/**
 * Whether the integration answers to nobody: the owner who connected it or last rotated its secret, the only one who was
 * shown that secret, is no longer an owner of the workspace. Asked each time, so no removal or demotion is missed.
 */
export async function isPaused(
  permissions: PermissionService,
  client: Client,
  integration: { readonly createdBy: string; readonly workspaceId: string },
): Promise<boolean> {
  const membership = await permissions.findMembership(client, {
    userId: integration.createdBy,
    workspaceId: integration.workspaceId,
  });
  return membership?.role !== 'owner';
}
