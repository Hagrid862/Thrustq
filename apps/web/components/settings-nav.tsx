'use client';

import {
  IconBellCog,
  IconBrandGithub,
  IconDevices,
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
import { useParams, usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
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

type SettingsLink = { label: string; icon: TablerIcon; href: string };

/** The settings pages the person may open: their own, then the workspace's, some of which are for whoever runs it. */
function usePages(workspace: string): { label: string; pages: SettingsLink[] }[] {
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
            ]
          : []),
      ],
    },
  ];
}

/** Where the mark of the open page was on the last settings page: each page draws its own list. */
let lastMark: { top: number; at: number } | null = null;
/** After this long it is a new visit to the settings, and the mark is simply there. */
const VISIT_MS = 3000;

/** The fill behind the open page's name. It slides there from the page the person came from. */
function CurrentMark() {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = mark.current;
    const list = node?.closest('nav');
    if (!node || !list) return;
    const topNow = () => node.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const top = topNow();
    const from = lastMark;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    if (from && performance.now() - from.at < VISIT_MS && Math.abs(from.top - top) > 1 && !still) {
      node.animate?.([{ transform: `translateY(${from.top - top}px)` }, { transform: 'none' }], {
        duration: 240,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      });
    }
    return () => {
      lastMark = { top, at: performance.now() };
    };
  }, []);
  return (
    <span
      ref={mark}
      aria-hidden
      className="absolute inset-0 rounded-md bg-surface-selected forced-colors:border"
      data-settings-mark=""
    />
  );
}

/**
 * A page of the person's or the workspace's settings: the list of all of them beside its 760 px column, the two together
 * in the middle of the card. The list stays in view while the page scrolls. Where there is no room beside, it is a
 * select over the column. The column is a container, so that a list in it can drop what doesn't fit.
 */
export function SettingsPageColumn({ children }: { children: ReactNode }) {
  const { workspace } = useParams<{ workspace: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const groups = usePages(workspace);
  // A team's settings are under "Teams". General's address is the start of every other one.
  const current =
    groups
      .flatMap((group) => group.pages)
      .find(
        ({ href }) =>
          pathname === href || (href !== routes.settings(workspace) && Boolean(pathname?.startsWith(`${href}/`))),
      )?.href ?? pathname;
  return (
    <div className="mx-auto flex w-full max-w-190 flex-col gap-2 lg:max-w-248 lg:flex-row lg:items-start">
      <nav
        aria-label="Settings"
        // As high as the card at most: it scrolls by itself in a low window.
        className={cx(
          settingsTile,
          'sticky top-0 max-h-[calc(100dvh-6rem)] w-56 shrink-0 gap-2 overflow-y-auto max-lg:hidden',
        )}
      >
        {groups.map((group) => (
          <div key={group.label} className="flex flex-col">
            <h2 className="m-0 flex h-7 shrink-0 items-center px-2 text-small text-text-tertiary">{group.label}</h2>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {group.pages.map((page) => (
                <li key={page.href}>
                  <Link
                    href={page.href}
                    aria-current={current === page.href ? 'page' : undefined}
                    className={cx(
                      'relative flex h-8 items-center gap-2 rounded-md px-2 text-body text-text-secondary no-underline outline-hidden motion-state',
                      'hover:bg-surface-pressed hover:text-text-primary focus-visible:shadow-focus-accent',
                      'aria-[current=page]:text-text-primary',
                    )}
                  >
                    {current === page.href && <CurrentMark />}
                    <Icon
                      as={page.icon}
                      className={cx('relative shrink-0', current === page.href && 'text-accent-text')}
                    />
                    <span className="relative truncate">{page.label}</span>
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
          value={current}
          onValueChange={(href) => router.push(href)}
          options={groups.map((group) => ({
            label: group.label,
            options: group.pages.map((page) => ({ value: page.href, label: page.label })),
          }))}
        />
      </div>
      <div className="@container min-w-0 flex-1">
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
