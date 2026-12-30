'use client';

import {
  IconBellCog,
  IconBrandGithub,
  IconDevices,
  IconKey,
  IconSettings,
  IconUserEdit,
  IconWebhook,
} from '@tabler/icons-react';
import { isWorkspaceAdmin } from '@thrustq/shared';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import { useWorkspaceRole } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { DropdownSelect } from './dropdown-select';
import { Icon } from './icon';
import { SettingsColumn, settingsTile } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

/** The settings pages the person may open: their own, then the workspace's for whoever runs it. */
function usePages(workspace: string) {
  const role = useWorkspaceRole(useSyncIdentity()?.userId);
  const groups = [
    {
      label: 'You',
      pages: [
        { label: 'Profile', icon: IconUserEdit, href: routes.profile(workspace) },
        { label: 'Notifications', icon: IconBellCog, href: routes.notifications(workspace) },
        { label: 'Sessions', icon: IconDevices, href: routes.sessions(workspace) },
        { label: 'API tokens', icon: IconKey, href: routes.tokens(workspace) },
      ],
    },
    {
      label: 'Workspace',
      pages: [
        ...(isWorkspaceAdmin(role) ? [{ label: 'General', icon: IconSettings, href: routes.settings(workspace) }] : []),
        ...(role === 'owner'
          ? [
              { label: 'Integrations', icon: IconBrandGithub, href: routes.github(workspace) },
              { label: 'Webhooks', icon: IconWebhook, href: routes.webhooks(workspace) },
            ]
          : []),
      ],
    },
  ];
  return groups.filter((group) => group.pages.length > 0);
}

/**
 * A page of the person's or the workspace's settings: the list of all of them beside its 760 px column, the two together
 * in the middle of the card. The list stays in view while the page scrolls. Where there is no room beside, it is a
 * select over the column.
 */
export function SettingsPageColumn({ children }: { children: ReactNode }) {
  const { workspace } = useParams<{ workspace: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const groups = usePages(workspace);
  return (
    <div className="mx-auto flex w-full max-w-190 flex-col gap-2 lg:max-w-248 lg:flex-row lg:items-start">
      <nav aria-label="Settings" className={cx(settingsTile, 'sticky top-0 w-56 shrink-0 gap-3 max-lg:hidden')}>
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col">
            <h2 className="m-0 flex h-7 items-center px-2 text-small text-text-tertiary">{group.label}</h2>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {group.pages.map((page) => (
                <li key={page.href}>
                  <Link
                    href={page.href}
                    aria-current={pathname === page.href ? 'page' : undefined}
                    className={cx(
                      'flex h-8 items-center gap-2 rounded-md px-2 text-body text-text-secondary no-underline outline-hidden motion-state',
                      'hover:bg-surface-pressed hover:text-text-primary focus-visible:shadow-focus-accent',
                      'aria-[current=page]:bg-surface-selected aria-[current=page]:text-text-primary forced-colors:aria-[current=page]:border',
                    )}
                  >
                    <Icon as={page.icon} className={pathname === page.href ? 'text-accent-text' : undefined} />
                    {page.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="lg:hidden">
        <DropdownSelect
          aria-label="Settings page"
          value={pathname}
          onValueChange={(href) => router.push(href)}
          options={groups.map((group) => ({
            label: group.label,
            options: group.pages.map((page) => ({ value: page.href, label: page.label })),
          }))}
        />
      </div>
      <div className="min-w-0 flex-1">
        <SettingsColumn>{children}</SettingsColumn>
      </div>
    </div>
  );
}

/** A settings page before the local copy has said who the person is. */
export function SettingsPlaceholder({ title }: { title: string }) {
  return (
    <>
      <ShellHeader title={title} />
      <ShellContent>
        <SettingsPageColumn>
          <SkeletonList />
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}
