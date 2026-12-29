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
import { settingsRow } from './settings-section';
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
        <Button size="small" icon={IconPlus} aria-disabled aria-haspopup="listbox">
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
      trigger={
        <Button size="small" icon={IconPlus}>
          Add member
        </Button>
      }
    />
  );
}

/**
 * `member/row` (components.md): 40 px (44 on phones), the avatar, the name over nothing but the email beside it, the person's role in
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
    <li data-row={user.id} data-motion-key={user.id} className={settingsRow}>
      <Avatar name={name} userId={user.id} size={18} />
      {/* A phone has no room for both on one line: the address goes under the name. */}
      <div className="flex min-w-0 flex-1 items-baseline gap-2 max-md:flex-wrap max-md:gap-y-0">
        <span className="min-w-0 truncate text-body text-text-primary">{name}</span>
        {isYou && <span className="shrink-0 text-small text-text-tertiary">(you)</span>}
        {named && (
          <span className="min-w-0 truncate text-small text-text-tertiary max-md:basis-full">{user.email}</span>
        )}
      </div>
      <span className="shrink-0 text-small text-text-secondary">{roleLabel[role]}</span>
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
