'use client';

import {
  IconChevronDown,
  IconEdit,
  IconInbox,
  IconSearch,
  IconSquareRounded,
  IconUserCircle,
  IconUserPlus,
} from '@tabler/icons-react';
import { usePathname } from 'next/navigation';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import { useSyncStatus } from '../lib/sync/provider';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { SidebarItem, sidebarRow } from './sidebar-item';
import { SignOutItem } from './sign-out-item';
import { SyncIndicator } from './sync-indicator';

/**
 * Static stand-ins for the person's teams and projects, so the frame can be judged at its real density.
 * #91 replaces them with the teams and projects from the local store, and drops this list.
 */
const placeholderTeams = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Team',
    projects: [
      { prefix: 'TRI', name: 'Triage', triage: true },
      { prefix: 'PRJ', name: 'Project', triage: false },
    ],
  },
];

type Props = {
  /** The workspace slug from the address. Shown as its name until #91 reads the real name. */
  workspace: string;
  className?: string;
};

/** The current page, or a page under it (a project's settings keep the project selected). */
function isAt(pathname: string | null, href: string) {
  return pathname === href || Boolean(pathname?.startsWith(`${href}/`));
}

/**
 * The Shell C sidebar (layout.md, "Shell C anatomy"): side padding 12, filling the box it is shown in. The dock
 * (`SidebarDock`, bare on `surface/bg`, 240 wide from 1280 px and 220 below) and the overlay or phone drawer
 * (`SidebarDrawer`) set its width. Top to bottom: the workspace menu and Create issue (in a 44 px row on the header
 * card's center line), Search issues and My issues, the teams with their projects, and Invite people at the
 * bottom.
 *
 * Here it is the frame: the workspace menu, Create issue, Search and Invite people are wired by their own
 * issues (#91, #117, #193, #94); teams and projects are placeholders until #91. The sync indicator in the footer
 * reads the engine's status (#168); #200 finishes it against the States prototype. Sign out is a temporary entry
 * above it (#84); #91 moves it into the workspace menu.
 */
export function Sidebar({ workspace, className }: Props) {
  const pathname = usePathname();
  const teamsHeading = useId();
  const sync = useSyncStatus();

  return (
    <nav aria-label="Sidebar" className={cx('flex min-w-0 flex-1 flex-col gap-16 px-12', className)}>
      <div className="flex h-header shrink-0 items-center gap-4">
        <button type="button" className={cx(sidebarRow, 'flex-1 text-text-primary hover:bg-surface-hover')}>
          <Avatar name={workspace} userId={workspace} size={20} aria-hidden />
          <span className="min-w-0 truncate text-body-medium">{workspace}</span>
          <Icon as={IconChevronDown} className="shrink-0 text-text-secondary" />
        </button>
        <IconButton icon={IconEdit} label="Create issue" shortcut="create-issue" variant="primary" />
      </div>

      <div className="flex flex-col gap-2">
        <SidebarItem icon={IconSearch} label="Search issues…" shortcut="search" />
        <SidebarItem
          icon={IconUserCircle}
          label="My issues"
          href={routes.myIssues(workspace)}
          selected={isAt(pathname, routes.myIssues(workspace))}
        />
      </div>

      <section aria-labelledby={teamsHeading} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        <h2
          id={teamsHeading}
          className="flex h-sidebar-item shrink-0 items-center px-8 text-small-medium text-text-tertiary"
        >
          Teams
        </h2>
        {placeholderTeams.map((team) => (
          <ul key={team.id} aria-label={team.name} className="flex flex-col gap-2">
            <li className="flex flex-col">
              <SidebarItem
                label={team.name}
                trailing={<Icon as={IconChevronDown} className="shrink-0" />}
                href={routes.team(workspace, team.id)}
                selected={pathname === routes.team(workspace, team.id)}
              />
            </li>
            {team.projects.map((project) => (
              <li key={project.prefix} className="flex flex-col">
                <SidebarItem
                  icon={project.triage ? IconInbox : IconSquareRounded}
                  label={project.name}
                  indent
                  href={routes.project(workspace, project.prefix)}
                  selected={isAt(pathname, routes.project(workspace, project.prefix))}
                />
              </li>
            ))}
          </ul>
        ))}
      </section>

      <div className="flex shrink-0 flex-col gap-2">
        <SidebarItem icon={IconUserPlus} label="Invite people" />
        <SignOutItem />
        <SyncIndicator state={sync.state} />
      </div>
    </nav>
  );
}
