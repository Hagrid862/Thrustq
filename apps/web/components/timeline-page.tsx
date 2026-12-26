'use client';

import { IconTimeline } from '@tabler/icons-react';
import Link from 'next/link';
import { selectTimeline } from '../lib/initiative/select';
import { dayLabel } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { EmptyBody } from './empty-state';
import { InitiativeTabs } from './initiative-tabs';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { Timeline, type TimelineSection } from './timeline';

// The header keeps the list's title, so the Initiatives | Timeline switch doesn't move.
const TITLE = 'Initiatives';

/** The workspace's projects and milestones on a time axis, grouped by initiative (#709), `/{workspace}/timeline`. */
export function TimelinePage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const userId = identity?.userId;
  const guest = useWorkspaceRole(userId) === 'guest';
  const groups = useQuery(`timeline:${userId}`, (query) => (userId ? selectTimeline(query, userId) : []));

  if (!identity || status !== 'ready' || (groups.length === 0 && !sync.hasCopy)) {
    return <ShellPlaceholder title={TITLE} />;
  }
  // The timeline is a page of the initiatives, which a guest has none of (#715).
  if (guest) return <ShellNotFound />;

  const sections: TimelineSection[] = groups.map(({ initiative, projects }) => ({
    key: initiative?.id ?? 'none',
    projects,
    heading: (
      // The group band of the other lists, over the whole axis; what it says stays in view while the axis scrolls.
      <h2 className="mt-8 flex h-32 items-center rounded-8 bg-surface-group-header text-body-medium text-text-primary">
        <span className="sticky left-0 flex items-center gap-8 pl-16">
          {initiative ? (
            <>
              <Link
                href={routes.initiative(workspace, initiative.id)}
                className="rounded-4 outline-offset-2 hover:underline"
              >
                {initiative.name}
              </Link>
              {initiative.target_date && (
                <span className="text-small text-text-tertiary">Target {dayLabel(initiative.target_date)}</span>
              )}
            </>
          ) : (
            'No initiative'
          )}
        </span>
      </h2>
    ),
  }));

  const dated = groups.some(({ projects }) =>
    projects.some(
      ({ project, milestones }) =>
        project.start_date !== null || project.target_date !== null || milestones.some((m) => m.target_date !== null),
    ),
  );

  return (
    <>
      <ShellHeader title={TITLE} views={<InitiativeTabs workspace={workspace} current="timeline" />} />
      <ShellContent>
        {/* No side padding: the group bands and names have their own 16 px, as in the other lists. */}
        <div className="bg-surface-panel py-12">
          {sections.length === 0 ? (
            <EmptyBody
              icon={IconTimeline}
              sentence="No projects to show"
              hint="Projects you can see show here."
              status
            />
          ) : (
            <>
              <Timeline workspace={workspace} sections={sections} />
              {/* Without one date the axis is a list of names beside an empty grid. */}
              {!dated && (
                <EmptyBody
                  compact
                  icon={IconTimeline}
                  sentence="No dates yet"
                  hint="Give a project a start or target date, and it draws a bar here."
                  className="m-12"
                />
              )}
            </>
          )}
        </div>
      </ShellContent>
    </>
  );
}
