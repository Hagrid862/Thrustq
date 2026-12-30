'use client';

import { IconDots, IconUserMinus } from '@tabler/icons-react';
import { canManageRole, isWorkspaceAdmin } from '@thrustq/shared';
import { type RefObject, useRef } from 'react';
import { cx } from '../lib/cx';
import { LAST_OWNER_TEXT, roleLabel, type WorkspaceRole } from '../lib/members';
import { type Person, personLabel } from '../lib/store';
import { Avatar } from './avatar';
import { Button } from './button';
import { IconButton } from './icon-button';
import { listRow } from './list-heading';
import { DropdownMenu, type MenuItem, type MenuItems, type MenuSection } from './menu';

type Props = {
  person: Person;
  /** The role to show: the one a pending change is moving to, else the synced one. */
  role: WorkspaceRole;
  /** The person looking at the page. Their row says "(you)" and has no Remove. */
  isYou: boolean;
  /**
   * The role of the person looking at the page. Owners and admins get the role button and the menu, an admin not on an
   * owner's row. Members and guests see the list read-only.
   */
  viewerRole: WorkspaceRole | null;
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

const ROLES: readonly WorkspaceRole[] = ['owner', 'admin', 'member', 'guest'];

const AS_ROLE: Record<WorkspaceRole, string> = {
  owner: 'an owner',
  admin: 'an admin',
  member: 'a member',
  guest: 'a guest',
};

/** The roles the viewer may give, the person's current one disabled and the last owner's others explained (D10). */
function roleItems({ person, role, viewerRole, soleOwner, unavailable, onSetRole }: Props, name: string): MenuItem[] {
  return ROLES.filter((choice) => canManageRole(viewerRole, choice)).map((choice) => {
    const reason =
      role === choice
        ? `${name} is already ${AS_ROLE[choice]}`
        : choice !== 'owner' && soleOwner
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
 * `member/row` (components.md): 40 px (44 on phones, taller with two lines), the avatar, the name (`type/body`) over nothing else but the email
 * (`type/small`, `text/tertiary`) beside it, a small secondary button for the role and "⋯". The button opens the
 * roles the viewer may give; the "⋯" menu has Change role (a submenu) and, behind a divider, Remove in the danger tone (`menu` `member`).
 * Without the right to manage the person, the role is plain text with no menu. Both menus are `DropdownMenu`s: `Enter` or `Space` opens, the
 * arrows move, `Enter` picks, `Esc` closes.
 */
export function MemberRow(props: Props) {
  const { person, role, isYou, viewerRole, soleOwner, busy, onRemove } = props;
  const canManage = canManageRole(viewerRole, role);
  const manages = isWorkspaceAdmin(viewerRole);
  const moreRef = useRef<HTMLButtonElement>(null);
  const name = personLabel(person.user);
  const named = Boolean(person.user.name?.trim());

  // Offline, Remove still opens its dialog, which says "Needs a connection" (`ConfirmDialog` `unavailable`).
  const yourself = viewerRole === 'admin' ? 'An owner or another admin can remove you' : 'Another owner can remove you';
  const removeReason = soleOwner ? LAST_OWNER_TEXT : isYou ? yourself : undefined;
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
    <li
      data-row={person.user.id}
      data-motion-key={person.user.id}
      className={cx(listRow, 'h-row pr-2 max-md:h-auto max-md:min-h-11 max-md:py-1')}
    >
      <Avatar name={name} userId={person.user.id} size={18} />
      {/* A phone has no room for both on one line: the address goes under the name. */}
      <div className="flex min-w-0 flex-1 items-baseline gap-2 max-md:flex-wrap max-md:gap-y-0">
        {/* Where the list is wide the addresses stand in a column of their own. */}
        <span className="flex min-w-0 items-baseline gap-2 @min-[60rem]:w-2/5 @min-[60rem]:shrink-0">
          <span className="min-w-0 truncate text-body text-text-primary">{name}</span>
          {isYou && <span className="shrink-0 text-small text-text-tertiary">(you)</span>}
        </span>
        {named && (
          <span className="min-w-0 truncate text-small text-text-tertiary max-md:basis-full">{person.user.email}</span>
        )}
      </div>
      {manages ? (
        // A column as wide as the longest role, then one for "⋯", in every row: the addresses are placed by what is left.
        <>
          <span className="flex min-w-17 shrink-0 justify-end">
            {canManage ? (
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
            ) : (
              <span className="self-center pr-2 text-small text-text-secondary">{roleLabel[role]}</span>
            )}
          </span>
          {canManage ? (
            <DropdownMenu
              label={`Actions for ${name}`}
              items={menu}
              align="end"
              trigger={<IconButton ref={moreRef} icon={IconDots} label={`More for ${name}`} size="small" />}
            />
          ) : (
            <span aria-hidden className="size-7 shrink-0" />
          )}
        </>
      ) : (
        <span className="min-w-14 shrink-0 pr-2 text-right text-small text-text-secondary">{roleLabel[role]}</span>
      )}
    </li>
  );
}
