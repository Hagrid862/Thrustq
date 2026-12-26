/**
 * The pages of Settings: the one list the settings sidebar, the command menu and the workspace menu read, so a page is
 * added in one place. Settings is everything that is about the workspace or the account rather than about the work.
 */
import {
  IconAdjustments,
  IconBellCog,
  IconBrandGithub,
  IconDevices,
  IconKey,
  IconSettings,
  IconTag,
  IconTemplate,
  IconUserEdit,
  IconUsers,
  IconUsersGroup,
  IconWebhook,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import { isWorkspaceAdmin, type WorkspaceRole } from '@thrustq/shared';
import { routes } from '../routes';

export type SettingsPageId =
  | 'general'
  | 'members'
  | 'teams'
  | 'labels'
  | 'templates'
  | 'webhooks'
  | 'integrations'
  | 'profile'
  | 'preferences'
  | 'notifications'
  | 'sessions'
  | 'tokens';

export type SettingsPage = {
  id: SettingsPageId;
  label: string;
  href: string;
  icon: TablerIcon;
  /** Other words someone would type in the command menu to get here. */
  keywords: readonly string[];
};

export type SettingsGroup = { id: 'workspace' | 'account'; label: string; pages: SettingsPage[] };

/**
 * The settings pages a person with this role has: the workspace's apart from their own. General is for owners and admins,
 * Webhooks and Integrations are the owners' alone; the pages check the role themselves, this only leaves their links
 * out. `null` is a role the local copy doesn't know yet, which gets what every member has.
 */
export function settingsGroups(workspace: string, role: WorkspaceRole | null): SettingsGroup[] {
  const page = (
    id: SettingsPageId,
    label: string,
    href: string,
    icon: TablerIcon,
    keywords: readonly string[],
  ): SettingsPage => ({ id, label, href, icon, keywords });
  return [
    {
      id: 'workspace',
      label: 'Workspace',
      pages: [
        ...(isWorkspaceAdmin(role)
          ? [
              page('general', 'General', routes.settings(workspace), IconSettings, [
                'workspace',
                'name',
                'logo',
                'export',
                'files',
                'delete',
              ]),
            ]
          : []),
        page('members', 'Members', routes.members(workspace), IconUsers, ['people', 'roles']),
        page('teams', 'Teams', routes.teams(workspace), IconUsersGroup, ['join', 'leave']),
        page('labels', 'Labels', routes.labels(workspace), IconTag, ['tags', 'label groups']),
        page('templates', 'Templates', routes.templates(workspace), IconTemplate, ['recurring', 'repeat']),
        ...(role === 'owner'
          ? [
              page('webhooks', 'Webhooks', routes.webhooks(workspace), IconWebhook, ['slack', 'discord', 'events']),
              page('integrations', 'Integrations', routes.github(workspace), IconBrandGithub, [
                'github',
                'gitlab',
                'sentry',
                'branch',
              ]),
            ]
          : []),
      ],
    },
    {
      id: 'account',
      label: 'Your account',
      pages: [
        page('profile', 'Profile', routes.profile(workspace), IconUserEdit, [
          'account',
          'picture',
          'display name',
          'leave workspace',
        ]),
        page('preferences', 'Preferences', routes.preferences(workspace), IconAdjustments, [
          'theme',
          'dark',
          'light',
          'appearance',
          'keyboard',
          'shortcuts',
          'git',
        ]),
        page('notifications', 'Notifications', routes.notifications(workspace), IconBellCog, ['email', 'push']),
        page('sessions', 'Sessions', routes.sessions(workspace), IconDevices, ['devices', 'sign out everywhere']),
        page('tokens', 'API tokens', routes.tokens(workspace), IconKey, ['mcp', 'agent', 'key']),
      ],
    },
  ];
}

/** Where "Settings" leads: the workspace's own page for those who have one, else the person's. */
export function settingsHome(workspace: string, role: WorkspaceRole | null): string {
  return isWorkspaceAdmin(role) ? routes.settings(workspace) : routes.profile(workspace);
}

/**
 * Whether the address is a page of Settings, so the sidebar shows the settings pages. Labels, Templates, Teams and a
 * team's settings keep the addresses they had before Settings took them in. A project's settings stay with the project.
 */
export function isSettingsPath(pathname: string | null | undefined, workspace: string): boolean {
  if (!pathname) return false;
  const roots = [
    routes.settings(workspace),
    routes.labels(workspace),
    routes.templates(workspace),
    routes.teams(workspace),
  ];
  if (roots.some((root) => pathname === root || pathname.startsWith(`${root}/`))) return true;
  const [, , area, , rest] = pathname.split('/');
  return pathname.startsWith(`${routes.workspace(workspace)}/`) && area === 'team' && rest === 'settings';
}
