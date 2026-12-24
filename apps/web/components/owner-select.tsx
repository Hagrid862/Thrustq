'use client';

import { personLabel, useUser, useWorkspaceMembers } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Select } from './select';

/** Picks the owner of an initiative (#709): a current member of the workspace who is not a guest, or nobody. */
export function OwnerSelect({
  value,
  disabled,
  onChange,
}: {
  value: string | null;
  disabled?: boolean;
  onChange: (userId: string | null) => void;
}) {
  // A guest sees no initiative, so can't own one (#715).
  const members = useWorkspaceMembers(useSyncIdentity()?.workspaceId ?? '').filter(
    ({ membership }) => membership.role !== 'guest',
  );
  const owner = useUser(value);
  return (
    <Select value={value ?? ''} disabled={disabled} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">No owner</option>
      {/* An owner the list doesn't hold (not yet pulled) is still shown as the value. */}
      {owner && !members.some(({ user }) => user.id === owner.id) && (
        <option value={owner.id}>{personLabel(owner)}</option>
      )}
      {members.map(({ user }) => (
        <option key={user.id} value={user.id}>
          {personLabel(user)}
        </option>
      ))}
    </Select>
  );
}
