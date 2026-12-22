'use client';

import { IconDots, IconUserMinus } from '@tabler/icons-react';
import { type RefObject, useRef } from 'react';
import { cx } from '../lib/cx';
import { LAST_OWNER_TEXT, roleLabel, type WorkspaceRole } from '../lib/members';
import { type Person, personLabel } from '../lib/store';
import { Avatar } from './avatar';
import { Button } from './button';
import { IconButton } from './icon-button';
import { DropdownMenu, type MenuItem, type MenuItems, type MenuSection } from './menu';

type Props = {
  person: Person;
  /** The role to show: the one a pending change is moving to, else the synced one. */
  role: WorkspaceRole;
  /** The person looking at the page. Their row says "(you)" and has no Remove. */
  isYou: boolean;
  /** Whether the viewer is an owner: only they get the role button and the menu. Members see the list read-only. */
  canManage: boolean;
  /** This person is the only owner (read from the synced rows): they can't be demoted or removed (D10). */
  soleOwner: boolean;
  /** Why a change can't run right now ("Needs a connection"); `null` when it can. */
  unavailable: string | null;
  /** A role change of this person is on its way. */
  busy: boolean;
  onSetRole: (role: WorkspaceRole) => void;
  /** Opens the remove dialog; `returnFocus` is the "⋯" button, which stays when the menu closes. */
  onRemove: (returnFocus: RefObject<HTMLElement | null>) => void;
};

/** The two role choices, the person's current one disabled and the last owner's "Member" explained (D10). */
function roleItems({ person, role, soleOwner, unavailable, onSetRole }: Props, name: string): MenuItem[] {
  return (['owner', 'member'] as const).map((choice) => {
    const reason =
      role === choice
        ? `${name} is already ${choice === 'owner' ? 'an owner' : 'a member'}`
        : choice === 'member' && soleOwner
          ? LAST_OWNER_TEXT
          : (unavailable ?? undefined);
    return {
      id: `role-${choice}-${person.user.id}`,
      label: roleLabel[choice],
      disabled: reason !== undefined,
      disabledReason: reason,
      onSelect: () => onSetRole(choice),
    };
  });
}

/**
 * `member/row` (components.md): 44 px, the avatar, the name (`type/body`) over nothing else but the email
 * (`type/small`, `text/tertiary`) beside it, a small secondary button for the role and "⋯". The button opens the two
 * roles; the "⋯" menu has Change role (a submenu) and, behind a divider, Remove in the danger tone (`menu` `member`).
 * A member sees the role as plain text and no menu. Both menus are `DropdownMenu`s: `Enter` or `Space` opens, the
 * arrows move, `Enter` picks, `Esc` closes.
 */
export function MemberRow(props: Props) {
  const { person, role, isYou, canManage, soleOwner, busy, onRemove } = props;
  const moreRef = useRef<HTMLButtonElement>(null);
  const name = personLabel(person.user);
  const named = Boolean(person.user.name?.trim());

  // Offline, Remove still opens its dialog, which says "Needs a connection" (`ConfirmDialog` `unavailable`).
  const removeReason = soleOwner ? LAST_OWNER_TEXT : isYou ? 'Another owner can remove you' : undefined;
  // The last owner's greyed rows say why in the menu itself, not only in a tooltip (D10).
  const roles: MenuSection[] = [
    { id: 'roles', items: roleItems(props, name), footnote: soleOwner ? LAST_OWNER_TEXT : undefined },
  ];
  const menu: MenuItems = [
    { id: 'role', items: [{ id: 'change-role', label: 'Change role', submenu: roles }] },
    {
      id: 'remove',
      items: [
        {
          id: 'remove',
          label: `Remove ${name}`,
          icon: IconUserMinus,
          tone: 'danger',
          disabled: removeReason !== undefined,
          disabledReason: removeReason,
          onSelect: () => onRemove(moreRef),
        },
      ],
    },
  ];

  return (
    <li data-row={person.user.id} className="flex h-44 items-center gap-12 rounded-6 pr-8 pl-12 hover:bg-surface-hover">
      <Avatar name={name} userId={person.user.id} size={18} />
      <div className="flex min-w-0 flex-1 items-baseline gap-8">
        <span className="min-w-0 truncate text-body text-text-primary">{name}</span>
        {isYou && <span className="shrink-0 text-small text-text-tertiary">(you)</span>}
        {named && <span className="min-w-0 truncate text-small text-text-tertiary">{person.user.email}</span>}
      </div>
      {canManage ? (
        <>
          <DropdownMenu
            label={`Role of ${name}`}
            items={roles}
            align="end"
            trigger={
              <Button
                size="small"
                aria-label={`${roleLabel[role]}, change role of ${name}`}
                aria-busy={busy || undefined}
              >
                {roleLabel[role]}
              </Button>
            }
          />
          <DropdownMenu
            label={`Actions for ${name}`}
            items={menu}
            align="end"
            trigger={<IconButton ref={moreRef} icon={IconDots} label={`More for ${name}`} size="small" />}
          />
        </>
      ) : (
        <span className={cx('shrink-0 text-small text-text-secondary')}>{roleLabel[role]}</span>
      )}
    </li>
  );
}
