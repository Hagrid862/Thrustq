'use client';

import { IconArrowUpRight } from '@tabler/icons-react';
import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type ComponentPropsWithRef, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { timeLabel } from '../lib/inbox/times';
import { issueKey } from '../lib/issue/issue-key';
import { useNow, useRelativeTime } from '../lib/issue/use-now';
import { teamViewState } from '../lib/list/view-state';
import { routes } from '../lib/routes';
import {
  personLabel,
  selectTriageIssues,
  useQuery,
  useRow,
  useStoreStatus,
  useTeamOfPerson,
  useUser,
} from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { isSnoozed } from '../lib/triage/model';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { DESKTOP_QUERY, useMediaQuery } from '../lib/use-media-query';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { buttonClass } from './button';
import { EmptyState } from './empty-state';
import { FoldList } from './fold-list';
import { IssueSummary } from './issue-summary';
import { PriorityIcon } from './priority-icon';
import { arrival } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';
import { SlaBadge } from './sla-badge';
import { Toggle } from './toggle';
import { TRIAGE_KEYS, TriageActions, type TriageHandle } from './triage-actions';

type RowProps = {
  workspace: string;
  issue: SyncRow<'issue'>;
  now: number;
  /** The issue is beside the queue, where one click reads it. */
  current: boolean;
  /** There is room for an issue beside the queue. */
  beside: boolean;
};

/** `ArrowDown` / `J` and `ArrowUp` / `K` go along the rows; `1`, `2`, `3` and `H` act on the focused one. */
function onRowKeys(event: KeyboardEvent<HTMLDivElement>, act: TriageHandle | null) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  // Not while typing in a dialog or a menu opened from the row: its events reach here through the portal.
  if (!event.currentTarget.contains(event.target as Node)) return;
  const row = event.currentTarget.closest('li');
  const key = event.key.toLowerCase();
  const step = key === 'j' || key === 'arrowdown' ? 1 : key === 'k' || key === 'arrowup' ? -1 : 0;
  if (step !== 0) {
    // Past a row that is folding away: it can't take focus.
    let sibling = step === 1 ? row?.nextElementSibling : row?.previousElementSibling;
    while (sibling?.matches('[inert]'))
      sibling = step === 1 ? sibling.nextElementSibling : sibling.previousElementSibling;
    const link = sibling?.querySelector('a');
    if (link) {
      event.preventDefault();
      link.focus();
    }
    return;
  }
  const action = TRIAGE_KEYS[key];
  if (action) {
    event.preventDefault();
    act?.(action);
  }
}

function TriageRow({ workspace, issue, now, current, beside }: RowProps) {
  const project = useRow('project', issue.project_id);
  const creator = useUser(issue.creator_id);
  const act = useRef<TriageHandle>(null);
  if (!project) return null;
  const key = issueKey(project.prefix, issue);
  return (
    // As tall and as round as a row of a list. On a phone the title has a line, and what is known and done has the next.
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys of the row; what they do is on its buttons.
    <div
      onKeyDown={(event) => onRowKeys(event, act.current)}
      className={cx(
        'relative flex min-h-row flex-wrap items-center gap-x-3 rounded-lg pr-2 pl-4 motion-state max-md:py-1',
        current && beside
          ? 'bg-surface-selected'
          : 'group-focus-within/triage:bg-surface-selected hover:bg-surface-hover',
      )}
    >
      <PriorityIcon priority={issue.priority} />
      <Link
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        aria-current={current && beside ? 'true' : undefined}
        onClick={(event) => {
          // With the issue beside, a click shows it there: the focus it brings does that. The second of a double click,
          // `Enter` and a click for a new tab open the page as anywhere.
          const plain = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
          if (!beside || !plain || event.detail !== 1) return;
          event.preventDefault();
          event.currentTarget.focus();
        }}
        // Over the whole row, under its buttons.
        className="flex min-w-0 flex-1 items-baseline gap-2 rounded-xs -outline-offset-2 after:absolute after:inset-0 after:rounded-lg max-md:min-h-7 max-md:basis-[calc(100%-3rem)] max-md:items-center"
      >
        <span className="shrink-0 text-small text-text-tertiary tabular-nums">{key}</span>
        <span className="min-w-0 truncate text-body text-text-primary">{issue.title}</span>
      </Link>
      <SlaBadge times={issue} />
      {issue.snoozed_until && isSnoozed(issue, now) && (
        <span className="shrink-0 text-small text-text-tertiary">
          Until {timeLabel(new Date(issue.snoozed_until), new Date(now))}
        </span>
      )}
      {creator && (
        <span className="flex min-w-0 shrink-0 items-center gap-1.5 text-small text-text-tertiary">
          <Avatar name={personLabel(creator)} userId={creator.id} size={18} aria-hidden />
          <span className="truncate lg:sr-only">{personLabel(creator)}</span>
        </span>
      )}
      {/* Its height is kept while the row folds and its buttons with it. */}
      <div className="relative ml-auto flex min-h-7 items-center max-md:min-h-11">
        <TriageActions ref={act} issueId={issue.id} fold compact />
      </div>
    </div>
  );
}

/** The issue of the current row in full, beside the queue: what it takes to decide without leaving. */
function TriagePreview({
  workspace,
  issue,
  ...presence
}: { workspace: string; issue: SyncRow<'issue'> } & Pick<ComponentPropsWithRef<'section'>, 'ref' | 'inert'>) {
  const project = useRow('project', issue.project_id);
  const creator = useUser(issue.creator_id);
  const ago = useRelativeTime(issue.created_at);
  const key = project ? issueKey(project.prefix, issue) : '';
  return (
    <section
      {...presence}
      aria-label="Issue beside the queue"
      // The height that is left under the header, so that a long issue scrolls in its panel and the buttons stay.
      className="sticky top-0 flex max-h-[calc(100dvh-6rem)] w-100 shrink-0 motion-item flex-col gap-2 rounded-lg bg-surface-group-header p-2 forced-colors:border"
    >
      <div className="flex min-h-8 items-center gap-2 pl-2">
        <p className="m-0 min-w-0 flex-1 truncate text-small text-text-tertiary">
          {key}
          {project && ` in ${project.name}`}
        </p>
        <Link
          href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
          className={cx(buttonClass('text', 'small'), 'shrink-0')}
        >
          Open issue
          <IconArrowUpRight aria-hidden size={14} />
        </Link>
      </div>
      {/* A scrolling box of plain text needs the keyboard too. */}
      <div
        key={issue.id}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: see above.
        tabIndex={0}
        data-scroll-keys=""
        className={cx(arrival, 'min-h-0 overflow-y-auto rounded-md bg-surface-panel p-4 -outline-offset-2')}
      >
        <IssueSummary issue={issue} />
        {creator && (
          <p className="m-0 mt-4 text-small text-text-tertiary">
            Added by {personLabel(creator)}, {ago}
          </p>
        )}
      </div>
      <TriageActions issueId={issue.id} />
    </section>
  );
}

type Props = {
  /** The workspace slug of the address. */
  workspace: string;
  /** The team's id from the address, already checked to be one. */
  teamId: string;
};

/**
 * A team's triage queue (#708, docs/product/triage.md): the issues waiting to be accepted, of the team's projects the
 * person can see, the nearest SLA deadline first and then the longest waiting. Snoozed ones are hidden until their time,
 * unless asked for. Read from the local copy, so it works offline.
 */
export function TriageView({ workspace, teamId }: Props) {
  const identity = useSyncIdentity();
  const storeStatus = useStoreStatus();
  const sync = useSyncStatus();
  const userId = identity?.userId;
  const team = useTeamOfPerson(teamId, userId);
  // Not gated on `team`: a selector that reads nothing is never run again, and the team can arrive after the first render.
  const all = useQuery(`triage:${teamId}:${userId}`, (query) => selectTriageIssues(query, teamId, userId));
  const now = useNow();
  const [showSnoozed, setShowSnoozed] = useState(false);
  const snoozed = all.filter((issue) => isSnoozed(issue, now)).length;
  const issues = useMemo(
    () => (showSnoozed ? all : all.filter((issue) => !isSnoozed(issue, now))),
    [all, now, showSnoozed],
  );

  const beside = useMediaQuery(DESKTOP_QUERY, false);
  // The row last focused; before that, and once its issue has left, the first one.
  const [chosen, setChosen] = useState<string | null>(null);
  const current = issues.find((issue) => issue.id === chosen) ?? issues[0];

  // Accepting or declining takes the row away: focus goes on to the next one, so the keys keep working.
  const rows = useFocusAfterRemoval(identity && team ? issues.map((issue) => issue.id) : null);

  const { kind } = teamViewState({
    identified: identity !== null,
    storeReady: storeStatus === 'ready',
    teamFound: team !== undefined,
    sync,
    issueCount: issues.length,
  });

  if (kind === 'not-found') return <ShellNotFound />;

  return (
    <>
      <ShellHeader
        title={
          team ? (
            <span className="flex min-w-0 items-baseline">
              <Link
                href={routes.team(workspace, team.id)}
                className="min-w-0 truncate rounded-xs text-text-tertiary outline-offset-2 hover:text-text-secondary"
              >
                {team.name}
              </Link>
              <span aria-hidden className="shrink-0 px-1.5 text-text-tertiary">
                /
              </span>
              <span className="min-w-0 truncate">Triage queue</span>
            </span>
          ) : (
            'Triage queue'
          )
        }
        actions={
          <Appear>
            {(snoozed > 0 || showSnoozed) && (
              <span className="motion-item">
                {/* On a phone the header leaves 4 px beside its last button, which has room of its own; a label has none.
                    Taken from the gap before it: 4 px more would put it on a second line. */}
                <span className="flex max-md:-ml-1 max-md:pr-1">
                  <Toggle label={`Show snoozed (${snoozed})`} checked={showSnoozed} onCheckedChange={setShowSnoozed} />
                </span>
              </span>
            )}
          </Appear>
        }
      />
      <ShellContent width="page">
        {/* Kept with an empty queue: the last row folds away, and the first one to arrive opens. */}
        {(kind === 'list' || kind === 'empty') && (
          <div className="flex items-start gap-2">
            <FoldList
              className="min-w-0 flex-1"
              aria-label="Issues in triage"
              onFocus={rows.onFocus}
              items={issues}
              keyOf={(issue) => issue.id}
              rowProps={(issue) => ({
                'data-row': issue.id,
                onFocus: () => setChosen(issue.id),
                className: 'group/triage',
              })}
            >
              {(issue) => (
                <TriageRow
                  workspace={workspace}
                  issue={issue}
                  now={now}
                  beside={beside}
                  current={issue.id === current?.id}
                />
              )}
            </FoldList>
            <Appear>{beside && current && <TriagePreview workspace={workspace} issue={current} />}</Appear>
          </div>
        )}
        {kind === 'list' ? null : kind === 'empty' ? (
          // Over the row that is folding, not under it: together they would be taller than the card.
          <EmptyState kind="triage" className="absolute inset-0" />
        ) : kind === 'offline' ? (
          <EmptyState kind="offline" />
        ) : kind === 'error' ? (
          <EmptyState kind="load-error" onReload={() => window.location.reload()} />
        ) : (
          <SkeletonList />
        )}
      </ShellContent>
    </>
  );
}
