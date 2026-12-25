'use client';

import Link from 'next/link';
import { selectTimeline } from '../lib/initiative/select';
import { dayLabel } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { InitiativeTabs } from './initiative-tabs';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { Timeline, type TimelineSection } from './timeline';

const TITLE = 'Timeline';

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
      <h2 className="sticky left-0 flex w-max items-baseline gap-8 pt-16 pb-4 text-section text-text-primary">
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
      </h2>
    ),
  }));

  return (
    <>
      <ShellHeader title={TITLE} views={<InitiativeTabs workspace={workspace} current="timeline" />} />
      <ShellContent>
        <div className="px-24 py-24 max-md:px-16 max-md:py-16">
          {sections.length === 0 ? (
            <p role="status" className="py-48 text-center text-reading text-text-secondary">
              No projects to show.
            </p>
          ) : (
            <Timeline workspace={workspace} sections={sections} />
          )}
        </div>
      </ShellContent>
    </>
  );
}
