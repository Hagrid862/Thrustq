import { useWorkspaceMembers } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';

/** Who can own an initiative (#709): the current members of the workspace who are not guests. */
export function useOwnerChoices() {
  // A guest sees no initiative, so can't own one (#715).
  return useWorkspaceMembers(useSyncIdentity()?.workspaceId ?? '')
    .filter(({ membership }) => membership.role !== 'guest')
    .map(({ user }) => user);
}
