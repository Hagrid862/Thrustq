'use client';

import { IconDots, IconPlus, IconUserMinus } from '@tabler/icons-react';
import { type RefObject, useRef } from 'react';
import { roleLabel } from '../lib/members';
import { personLabel } from '../lib/store';
import { Avatar } from './avatar';
import { Button } from './button';
import { IconButton } from './icon-button';
import { DropdownMenu } from './menu';
import { Picker, type PickerItem } from './picker';
import { Tooltip } from './tooltip';

type User = Parameters<typeof personLabel>[0] & { id: string };

/**
 * "Add member": a picker of the people who can be added (the team's page: the workspace's members who are not in the
 * team; the project's page: the team's people who are not listed). Adding needs a connection (ADR 0002): offline the
 * button stays focusable but `aria-disabled`, with the reason in a tooltip, and doesn't open.
 */
export function AddMemberButton({
  people,
  unavailable,
  onAdd,
}: {
  people: readonly User[];
  unavailable: string | null;
  onAdd: (userId: string) => void;
}) {
  const items: PickerItem[] = people.map((user) => ({
    value: user.id,
    label: personLabel(user),
    leading: <Avatar name={personLabel(user)} userId={user.id} size={16} />,
    keywords: [user.email],
  }));

  if (unavailable) {
    return (
      <Tooltip label={unavailable}>
        <Button icon={IconPlus} aria-disabled aria-haspopup="listbox">
          Add member
        </Button>
      </Tooltip>
    );
  }
  return (
    <Picker
      label="Add member"
      placeholder="Find a person…"
      items={items}
      value={null}
      onValueChange={(value) => {
        if (value) onAdd(value);
      }}
      trigger={<Button icon={IconPlus}>Add member</Button>}
    />
  );
}

/**
 * `member/row` (components.md): 44 px, the avatar, the name and the email in two columns, the person's role in
 * the workspace as text, and "⋯" with Remove in the danger tone. Offline the item is disabled with "Needs a
 * connection". Shared by the team and project settings pages.
 */
export function SettingsMemberRow({
  user,
  role,
  isYou,
  unavailable,
  onRemove,
}: {
  user: User;
  role: keyof typeof roleLabel;
  isYou: boolean;
  unavailable: string | null;
  onRemove: (returnFocus: RefObject<HTMLElement | null>) => void;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const name = personLabel(user);
  const named = Boolean(user.name?.trim());

  return (
    <li
      data-row={user.id}
      className="flex h-44 items-center gap-12 rounded-8 px-8 hover:bg-surface-hover max-md:h-auto max-md:py-8"
    >
      <Avatar name={name} userId={user.id} size={18} />
      {/* Name and address in two columns, as on the workspace's members. A phone has no room for both on one line:
          the address goes under the name, and the role under both. */}
      <div className="flex min-w-0 flex-1 flex-col md:grid md:grid-cols-2 md:items-baseline md:gap-12">
        <span className="flex min-w-0 items-baseline gap-8">
          <span className="min-w-0 truncate text-body text-text-primary max-md:whitespace-normal max-md:wrap-anywhere">
            {name}
          </span>
          {isYou && <span className="shrink-0 text-small text-text-tertiary">(you)</span>}
        </span>
        {named && (
          <span className="min-w-0 truncate text-small text-text-tertiary max-md:whitespace-normal max-md:wrap-anywhere">
            {user.email}
          </span>
        )}
        <span className="text-small text-text-secondary md:hidden">{roleLabel[role]}</span>
      </div>
      {/* One width, so the two columns before it line up whatever the role is. */}
      <span className="w-56 shrink-0 text-small text-text-secondary max-md:hidden">{roleLabel[role]}</span>
      <DropdownMenu
        label={`Actions for ${name}`}
        align="end"
        items={[
          {
            id: 'remove',
            label: `Remove ${name}`,
            icon: IconUserMinus,
            tone: 'danger',
            disabled: unavailable !== null,
            disabledReason: unavailable ?? undefined,
            onSelect: () => onRemove(moreRef),
          },
        ]}
        trigger={<IconButton ref={moreRef} icon={IconDots} label={`More for ${name}`} size="small" />}
      />
    </li>
  );
}
