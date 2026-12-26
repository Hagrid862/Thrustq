'use client';

import { IconDots, IconUserMinus } from '@tabler/icons-react';
import { canManageRole, isWorkspaceAdmin } from '@thrustq/shared';
import { type RefObject, useRef } from 'react';
import { cx } from '../lib/cx';
import { LAST_OWNER_TEXT, roleLabel, type WorkspaceRole } from '../lib/members';
import { type Person, personLabel } from '../lib/store';
import { Avatar } from './avatar';
import { IconButton } from './icon-button';
import { memberColumns } from './member-columns';
import { DropdownMenu, type MenuItem, type MenuSection } from './menu';
import { SelectTrigger } from './select';

type Props = {
  person: Person;
  /** The role to show: the one a pending change is moving to, else the synced one. */
  role: WorkspaceRole;
  /** The person looking at the page. Their row says "(you)" and has no Remove. */
  isYou: boolean;
  /**
   * The role of the person looking at the page. Owners and admins get the role button and the menu, an admin not on an
   * owner's row (which keeps the menu's room, so the columns line up). Members and guests see the list read-only.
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

/** The roles the viewer may give, the person's current one checked and the last owner's others explained (D10). */
function roleItems({ person, role, viewerRole, soleOwner, unavailable, onSetRole }: Props): MenuItem[] {
  return ROLES.filter((choice) => canManageRole(viewerRole, choice)).map((choice) => {
    const reason = role !== choice && soleOwner ? LAST_OWNER_TEXT : (unavailable ?? undefined);
    return {
      id: `role-${choice}-${person.user.id}`,
      label: roleLabel[choice],
      checked: role === choice,
      exclusive: true,
      disabled: reason !== undefined,
      disabledReason: reason,
      // Picking the current role changes nothing.
      onSelect: () => {
        if (choice !== role) onSetRole(choice);
      },
    };
  });
}

/**
 * `member/row` (components.md): 44 px, the avatar, the name (`type/body`) and the email (`type/small`,
 * `text/tertiary`) in their columns, a small secondary button for the role and "⋯". The button opens the roles the
 * viewer may give; the "⋯" menu has Remove in the danger tone (`menu` `member`). Without the right to manage the
 * person, the role is plain text with no menu. Both menus are `DropdownMenu`s: `Enter` or `Space` opens, the arrows
 * move, `Enter` picks, `Esc` closes. A phone row stacks the name, the email and the role, so that neither the name nor
 * the address is cut by the role's control.
 */
export function MemberRow(props: Props) {
  const { person, role, isYou, viewerRole, soleOwner, busy, onRemove } = props;
  const canManage = canManageRole(viewerRole, role);
  const moreRef = useRef<HTMLButtonElement>(null);
  const name = personLabel(person.user);
  const named = Boolean(person.user.name?.trim());

  // Offline, Remove still opens its dialog, which says "Needs a connection" (`ConfirmDialog` `unavailable`).
  const yourself = viewerRole === 'admin' ? 'An owner or another admin can remove you' : 'Another owner can remove you';
  const removeReason = soleOwner ? LAST_OWNER_TEXT : isYou ? yourself : undefined;
  // The last owner's greyed rows say why in the menu itself, not only in a tooltip (D10).
  const roles: MenuSection[] = [
    { id: 'roles', items: roleItems(props), footnote: soleOwner ? LAST_OWNER_TEXT : undefined },
  ];
  const remove: MenuItem = {
    id: 'remove',
    label: `Remove ${name}`,
    icon: IconUserMinus,
    tone: 'danger',
    disabled: removeReason !== undefined,
    disabledReason: removeReason,
    onSelect: () => onRemove(moreRef),
  };
  // A disabled Remove says why in the menu itself: a tooltip never opens on touch.
  const menu: MenuSection[] = [{ id: 'remove', items: [remove], footnote: removeReason }];

  return (
    <li data-row={person.user.id} className={cx('h-44 rounded-8 px-8 hover:bg-surface-hover', memberColumns.row)}>
      <Avatar name={name} userId={person.user.id} size={18} />
      {/* A phone has no room for both on one line: the address goes under the name, the role under both. */}
      <div className="flex min-w-0 flex-1 items-baseline gap-12 max-md:flex-col max-md:gap-0">
        <span className={cx('flex min-w-0 items-baseline gap-8 max-md:max-w-full', memberColumns.name)}>
          {/* Without a name the address is in its own column, not twice. */}
          {named ? (
            <span className={cx('text-body text-text-primary', memberColumns.wrap)}>{name}</span>
          ) : (
            <span className={cx('text-body text-text-tertiary', memberColumns.wrap)}>No name</span>
          )}
          {isYou && <span className="shrink-0 text-small text-text-tertiary">(you)</span>}
        </span>
        <span className={cx('min-w-0 flex-1 text-small text-text-tertiary max-md:max-w-full', memberColumns.wrap)}>
          {person.user.email}
        </span>
      </div>
      <span className={memberColumns.role}>
        {canManage ? (
          <DropdownMenu
            label={`Role of ${name}`}
            items={roles}
            align="end"
            trigger={
              <SelectTrigger
                size="compact"
                quiet
                // On a phone the text starts where the name's does.
                className="w-full max-md:-ml-8 max-md:w-auto"
                aria-label={`${roleLabel[role]}, change role of ${name}`}
                aria-busy={busy || undefined}
              >
                {roleLabel[role]}
              </SelectTrigger>
            }
          />
        ) : (
          <span className="px-8 text-small text-text-secondary max-md:px-0">{roleLabel[role]}</span>
        )}
      </span>
      {isWorkspaceAdmin(viewerRole) && (
        <span className={memberColumns.more}>
          {canManage && (
            <DropdownMenu
              label={`Actions for ${name}`}
              items={menu}
              align="end"
              trigger={<IconButton ref={moreRef} icon={IconDots} label={`More for ${name}`} size="small" />}
            />
          )}
        </span>
      )}
    </li>
  );
}
