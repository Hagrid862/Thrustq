'use client';

import { IconChevronDown } from '@tabler/icons-react';
import { isWorkspaceAdmin } from '@thrustq/shared';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import { useWorkspaceRole } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useCurrentSection } from '../lib/use-current-section';
import { Button } from './button';
import { tallButtonsOnPhone } from './header-button';
import { Icon } from './icon';
import { DropdownMenu } from './menu';
import { forcedColorsSelected } from './tabs';

/** A card of a settings page without padding, for one whose rows bring their own. */
export const settingsSurface = 'rounded-12 border border-transparent bg-surface-raised shadow-card';
/** The surface of one section of a settings page: every setting stands on one. */
export const settingsCard = `${settingsSurface} p-16`;
/** A section with its heading, text and controls, one under the other. */
export const settingsSection = `${settingsCard} flex flex-col gap-12`;

export type SettingsPageId =
  | 'general'
  | 'members'
  | 'webhooks'
  | 'integrations'
  | 'profile'
  | 'notifications'
  | 'sessions'
  | 'tokens';

type Entry = { id: string; label: string; href: string };
type Group = { id: string; label: string; entries: readonly Entry[] };

/** The pages of Settings this person has, the workspace's apart from their own. */
function usePageGroups(workspace: string): Group[] {
  const role = useWorkspaceRole(useSyncIdentity()?.userId);
  const page = (id: SettingsPageId, label: string, href: string): Entry => ({ id, label, href });
  return [
    {
      id: 'workspace',
      label: 'Workspace',
      entries: [
        ...(isWorkspaceAdmin(role) ? [page('general', 'General', routes.settings(workspace))] : []),
        page('members', 'Members', routes.members(workspace)),
        ...(role === 'owner'
          ? [
              page('webhooks', 'Webhooks', routes.webhooks(workspace)),
              page('integrations', 'Integrations', routes.github(workspace)),
            ]
          : []),
      ],
    },
    {
      id: 'account',
      label: 'Your account',
      entries: [
        page('profile', 'Profile', routes.profile(workspace)),
        page('notifications', 'Notifications', routes.notifications(workspace)),
        page('sessions', 'Sessions', routes.sessions(workspace)),
        page('tokens', 'API tokens', routes.tokens(workspace)),
      ],
    },
  ];
}

const railLink = 'flex h-28 shrink-0 items-center rounded-8 px-8 text-body -outline-offset-2';
const railIdle = 'text-text-secondary hover:bg-surface-hover';
const railCurrent = cx('bg-surface-raised font-medium text-text-primary shadow-control', forcedColorsSelected);

/** The column left of the settings, from `xl`. */
const rail = 'hidden w-180 xl:sticky xl:top-16 xl:col-start-1 xl:row-start-1 xl:flex xl:flex-col xl:self-start';

/** The name over a group of the column's links. */
const railHeading = 'px-8 pb-4 text-small-medium text-text-tertiary';

/** The list of settings pages beside the settings, and below `xl` a menu over them. */
function PagesNav({ workspace, current }: { workspace: string; current: SettingsPageId }) {
  const groups = usePageGroups(workspace);
  const label = groups.flatMap((group) => group.entries).find((entry) => entry.id === current)?.label;
  if (!label) return null;
  return (
    <>
      <nav aria-label="Settings pages" className={cx(rail, 'xl:gap-16')}>
        {groups.map((group) => (
          <div key={group.id} className="flex flex-col gap-2">
            <p className={railHeading}>{group.label}</p>
            {group.entries.map((entry) => (
              <Link
                key={entry.id}
                href={entry.href}
                aria-current={entry.id === current ? 'page' : undefined}
                className={cx(railLink, entry.id === current ? railCurrent : railIdle)}
              >
                {entry.label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <PagesMenu groups={groups} current={current} label={label} />
    </>
  );
}

/** The same list where the window has no room for it: a menu named after the page that is open. */
function PagesMenu({ groups, current, label }: { groups: Group[]; current: SettingsPageId; label: string }) {
  const router = useRouter();
  return (
    <div className="flex xl:hidden">
      <DropdownMenu
        label="Settings pages"
        items={groups.map((group) => ({
          id: group.id,
          label: group.label,
          items: group.entries.map((entry) => ({
            id: entry.id,
            label: entry.label,
            checked: entry.id === current,
            exclusive: true,
            onSelect: () => router.push(entry.href),
          })),
        }))}
        trigger={
          <Button variant="secondary" className="max-md:min-h-36" aria-label={`Settings pages: ${label}`}>
            {label}
            <Icon as={IconChevronDown} className="ml-6 text-text-secondary" />
          </Button>
        }
      />
    </div>
  );
}

/**
 * The sections of one long settings page, as links down to them, the one being read marked as the pages' list marks the
 * open page. From `xl`, where there is room beside the column.
 */
function SectionsNav({ title, sections }: { title?: string; sections: readonly { id: string; label: string }[] }) {
  const { current, pick } = useCurrentSection(sections.map((section) => section.id));
  return (
    <nav aria-label="On this page" className={cx(rail, 'xl:gap-2')}>
      {/* The list of pages starts with its group's name: so does this one, and both start at the same height. */}
      {title && <p className={railHeading}>{title}</p>}
      {sections.map((section) => (
        <a
          key={section.id}
          href={`#${section.id}`}
          aria-current={section.id === current ? 'location' : undefined}
          onClick={() => pick(section.id)}
          className={cx(railLink, section.id === current ? railCurrent : railIdle)}
        >
          {section.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * Every settings page: one column of up to 760 with its sections on surfaces, and beside it either the other settings
 * pages (`page`) or this page's sections (`sections`, under `sectionsTitle`). The two are centred as one block.
 */
export function SettingsLayout({
  page,
  sections,
  sectionsTitle,
  children,
}: {
  page?: SettingsPageId;
  sections?: readonly { id: string; label: string }[];
  sectionsTitle?: string;
  children: ReactNode;
}) {
  const workspace = useParams<{ workspace?: string }>()?.workspace;
  const pages = page && workspace;
  return (
    <div
      className={cx(
        'grid min-h-full grid-cols-[minmax(0,760px)] justify-center gap-x-24 gap-y-16 p-16 max-md:p-12',
        'xl:grid-cols-[180px_minmax(0,760px)]',
        // Below `xl` the menu of the pages has a row of its own, as tall as it is.
        pages && 'grid-rows-[auto_1fr] xl:grid-rows-[1fr]',
      )}
    >
      {sections && <SectionsNav title={sectionsTitle} sections={sections} />}
      {pages && <PagesNav workspace={workspace} current={page} />}
      <div className={cx('flex min-w-0 flex-col gap-16 xl:col-start-2 xl:row-start-1', tallButtonsOnPhone)}>
        {children}
      </div>
    </div>
  );
}
