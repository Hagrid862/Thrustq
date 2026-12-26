'use client';

import { IconArrowLeft } from '@tabler/icons-react';
import { isWorkspaceAdmin } from '@thrustq/shared';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import { settingsGroups } from '../lib/settings/pages';
import { forgetSettingsFocus, lastAppPage, settingsFocusAsked } from '../lib/settings/return';
import { selectVisibleTeams, useQuery, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { needsReload } from '../lib/sync/status';
import { useRefusedChange } from '../lib/sync/use-refused-change';
import { nestTeams } from '../lib/team/tree';
import { Icon } from './icon';
import { SidebarItem, sidebarRow } from './sidebar-item';
import { SyncIndicator } from './sync-indicator';
import { TeamInitial } from './team-initial';

function Section({ label, children }: { label: string; children: ReactNode }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="flex shrink-0 flex-col gap-2">
      <h2
        id={heading}
        className="flex h-sidebar-item items-center px-8 text-small-medium text-text-tertiary max-md:h-44"
      >
        {label}
      </h2>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

/**
 * The sidebar while a page of Settings is open: it takes the app's sidebar's place in the same box (dock, peek, overlay
 * or phone drawer), so there is never a second bar beside the first. Top to bottom: "Back to app" on the header card's
 * center line, the workspace's pages, the person's own, and for owners and admins the settings of each team they can see,
 * with the sync indicator at the bottom. It reads the role from the local copy, so it lists only what the person may open.
 */
export function SettingsSidebar({ workspace, className }: { workspace: string; className?: string }) {
  const pathname = usePathname() ?? '';
  const userId = useSyncIdentity()?.userId ?? null;
  const role = useWorkspaceRole(userId);
  const sync = useSyncStatus();
  const refused = useRefusedChange();
  const teams = useQuery(`settings-teams:${userId}`, (query) => (userId ? selectVisibleTeams(query, userId) : []));
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!settingsFocusAsked()) return;
    // Below 1024 px the dock's copy is hidden and can't take focus, the drawer's can: both try, in the same commit.
    nav.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
    setTimeout(forgetSettingsFocus, 0);
  }, []);

  return (
    <nav
      ref={nav}
      aria-label="Settings pages"
      className={cx(
        'relative flex min-w-0 flex-1 flex-col gap-16 overflow-y-auto px-12 [--surface-hover:var(--surface-chip)]',
        className,
      )}
    >
      <div className="flex h-header shrink-0 items-center">
        <Link
          href={lastAppPage(workspace)}
          className={cx(sidebarRow, 'flex-1 text-text-secondary hover:bg-surface-chip hover:text-text-primary')}
        >
          <Icon as={IconArrowLeft} className="shrink-0" />
          <span className="min-w-0 truncate text-body-medium">Back to app</span>
        </Link>
      </div>

      {settingsGroups(workspace, role).map((group) => (
        <Section key={group.id} label={group.label}>
          {group.pages.map((entry) => (
            <li key={entry.id} className="flex flex-col">
              {/* By the whole address: "General" is `/settings`, which the other pages are under. */}
              <SidebarItem icon={entry.icon} label={entry.label} href={entry.href} selected={pathname === entry.href} />
            </li>
          ))}
        </Section>
      ))}

      {isWorkspaceAdmin(role) && teams.length > 0 && (
        <Section label="Team settings">
          {nestTeams(teams).map(({ team, sub }) => {
            const href = routes.teamSettings(workspace, team.id);
            return (
              <li key={team.id} className={cx('flex flex-col', sub && 'pl-24')}>
                <SidebarItem
                  leading={<TeamInitial name={team.name} />}
                  label={team.name}
                  href={href}
                  selected={pathname === href}
                />
              </li>
            );
          })}
        </Section>
      )}

      <div className="mt-auto flex shrink-0 flex-col gap-2 empty:hidden">
        <SyncIndicator
          state={sync.state}
          stopped={needsReload(sync.stopped)}
          refused={refused}
          className="empty:hidden"
        />
      </div>
    </nav>
  );
}
