'use client';

import { SidebarGroup, SidebarNav } from '@lurtia/lurt';
import {
  IconArrowLeft,
  IconBellCog,
  IconBrandGithub,
  IconDevices,
  IconDownload,
  IconKey,
  IconKeyboard,
  IconSettings,
  IconSunMoon,
  IconTag,
  IconTemplate,
  IconUserEdit,
  IconUsers,
  IconUsersGroup,
  IconWebhook,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { routes } from '../lib/routes';
import { lastAppPage } from '../lib/settings/return';
import { useProjectByPrefix, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Icon } from './icon';
import { projectIconColors, projectIconOf } from './project-icon';
import { SidebarItem } from './sidebar-item';
import { SidebarSyncLine } from './sidebar-sync-line';

type SettingsLink = { label: string; icon: TablerIcon; href: string };

/** The settings pages the person may open: their own, then the workspace's, some of which are for whoever runs it. */
function useSettingsPages(workspace: string): { label: string; pages: SettingsLink[] }[] {
  const role = useWorkspaceRole(useSyncIdentity()?.userId);
  return [
    {
      label: 'You',
      pages: [
        { label: 'Profile', icon: IconUserEdit, href: routes.profile(workspace) },
        { label: 'Notifications', icon: IconBellCog, href: routes.notifications(workspace) },
        { label: 'Appearance', icon: IconSunMoon, href: routes.appearance(workspace) },
        { label: 'Keyboard shortcuts', icon: IconKeyboard, href: routes.keyboard(workspace) },
        { label: 'Sessions', icon: IconDevices, href: routes.sessions(workspace) },
        { label: 'API tokens', icon: IconKey, href: routes.tokens(workspace) },
      ],
    },
    {
      label: 'Workspace',
      pages: [
        { label: 'General', icon: IconSettings, href: routes.settings(workspace) },
        { label: 'Members', icon: IconUsers, href: routes.members(workspace) },
        { label: 'Teams', icon: IconUsersGroup, href: routes.teams(workspace) },
        { label: 'Labels', icon: IconTag, href: routes.labels(workspace) },
        { label: 'Templates', icon: IconTemplate, href: routes.templates(workspace) },
        ...(role === 'owner'
          ? [
              { label: 'Integrations', icon: IconBrandGithub, href: routes.github(workspace) },
              { label: 'Webhooks', icon: IconWebhook, href: routes.webhooks(workspace) },
              { label: 'Import', icon: IconDownload, href: routes.importIssues(workspace) },
            ]
          : []),
      ],
    },
  ];
}

/** The project whose settings are open, over the others: it is reached from its own gear, not from a list here. */
function ProjectGroup({ workspace, prefix }: { workspace: string; prefix: string }) {
  const project = useProjectByPrefix(prefix, useSyncIdentity()?.userId);
  if (!project) return null;
  return (
    <SidebarGroup label="Project">
      <SidebarItem
        icon={projectIconOf(project)}
        iconClassName={project.color ? projectIconColors[project.color] : undefined}
        mark={project.prefix}
        label={project.name}
        href={routes.projectSettings(workspace, project.prefix)}
        selected
      />
    </SidebarGroup>
  );
}

/** "Back to app", as high as the workspace menu it takes the place of: to the page the person came from. */
function BackToApp({ workspace }: { workspace: string }) {
  const [href, setHref] = useState(() => routes.myIssues(workspace));
  const userId = useSyncIdentity()?.userId;
  // The tab's own memory: the server doesn't have it.
  useEffect(() => setHref(lastAppPage(userId, workspace)), [userId, workspace]);
  return (
    <div className="mb-2 flex h-11 shrink-0 items-center pt-1">
      <Link
        href={href}
        data-back-to-app=""
        className="group/back flex h-11 min-w-0 flex-1 items-center gap-3 rounded-control ps-0.5 text-text-primary no-underline outline-hidden motion-state hover:bg-surface-hover focus-visible:shadow-focus-accent"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-panel shadow-soft-2">
          <Icon as={IconArrowLeft} />
        </span>
        <span className="truncate text-body-medium motion-state in-data-collapsed:opacity-0">Back to app</span>
      </Link>
    </div>
  );
}

/**
 * The sidebar while a settings page is open, in the place of the app's (`Sidebar`): "Back to app", then every settings page the
 * person may open. A team's settings are under "Teams"; those of a project have a group of their own.
 */
export function SettingsSidebar({ workspace }: { workspace: string }) {
  const pathname = usePathname() ?? '';
  const home = routes.settings(workspace);
  const [, , area, prefix] = pathname.split('/');
  return (
    <>
      <BackToApp workspace={workspace} />
      <SidebarNav aria-label="Settings" className="flex-auto">
        {area === 'project' && prefix && <ProjectGroup key="project" workspace={workspace} prefix={prefix} />}
        {useSettingsPages(workspace).map((group) => (
          <SidebarGroup key={group.label} label={group.label}>
            {group.pages.map(({ label, icon, href }) => (
              <SidebarItem
                key={href}
                icon={icon}
                label={label}
                href={href}
                // General's address is the start of every other one.
                selected={pathname === href || (href !== home && pathname.startsWith(`${href}/`))}
              />
            ))}
          </SidebarGroup>
        ))}
      </SidebarNav>
      <SidebarSyncLine />
    </>
  );
}
