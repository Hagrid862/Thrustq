'use client';

import { personLabel, useUser, useWorkspaceMembers } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Avatar } from './avatar';
import { DropdownSelect, NONE } from './dropdown-select';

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
  const people = members.map(({ user }) => user);
  // An owner the list doesn't hold (not yet pulled) is still shown as the value.
  if (owner && !people.some((user) => user.id === owner.id)) people.unshift(owner);
  return (
    <DropdownSelect
      value={value ?? NONE}
      disabled={disabled}
      onValueChange={(next) => onChange(next === NONE ? null : next)}
      options={[
        { value: NONE, label: 'No owner' },
        ...people.map((user) => ({
          value: user.id,
          label: personLabel(user),
          leading: <Avatar aria-hidden name={personLabel(user)} userId={user.id} size={16} />,
        })),
      ]}
    />
  );
}
