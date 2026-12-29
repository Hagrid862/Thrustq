'use client';

import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type KeyboardEvent, useMemo, useState } from 'react';
import { timeLabel } from '../lib/inbox/times';
import { issueKey } from '../lib/issue/issue-key';
import { useNow } from '../lib/issue/use-now';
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
import { Appear } from './appear';
import { EmptyState } from './empty-state';
import { FoldList } from './fold-list';
import { PriorityIcon } from './priority-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';
import { SlaBadge } from './sla-badge';
import { Toggle } from './toggle';
import { TRIAGE_KEYS, TriageActions } from './triage-actions';

type RowProps = { workspace: string; issue: SyncRow<'issue'>; now: number };

/** `ArrowDown` / `J` and `ArrowUp` / `K` go along the rows; `1`, `2`, `3` and `H` act on the focused one. */
function onRowKeys(event: KeyboardEvent<HTMLLIElement>) {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  const row = event.currentTarget;
  // Not while typing in a dialog opened from the row: its events reach here through the portal.
  if (!row.contains(event.target as Node)) return;
  const key = event.key.toLowerCase();
  const step = key === 'j' || key === 'arrowdown' ? 1 : key === 'k' || key === 'arrowup' ? -1 : 0;
  if (step !== 0) {
    // Past a row that is folding away: it can't take focus.
    let sibling = step === 1 ? row.nextElementSibling : row.previousElementSibling;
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
    row.querySelector<HTMLButtonElement>(`[data-triage="${action}"]`)?.click();
  }
}

function TriageRow({ workspace, issue, now }: RowProps) {
  const project = useRow('project', issue.project_id);
  const creator = useUser(issue.creator_id);
  if (!project) return null;
  const key = issueKey(project.prefix, issue);
  return (
    // As tall and as round as a row of a list; two lines where the buttons don't fit beside the title.
    <div className="flex min-h-row flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-4 py-1.5 motion-state group-focus-within/triage:bg-surface-selected hover:bg-surface-hover">
      <PriorityIcon priority={issue.priority} />
      <Link
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        className="flex min-w-0 flex-1 basis-60 items-baseline gap-2 rounded-xs -outline-offset-2"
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
      {creator && <span className="shrink-0 text-small text-text-tertiary max-md:hidden">{personLabel(creator)}</span>}
      {/* A line of its own on a phone, kept while the row folds and its buttons with it. */}
      <div className="flex min-h-7 items-center max-md:min-h-11 max-md:w-full">
        {/* On a phone the four buttons fit one line without their icons, as in the bulk bar. */}
        <TriageActions issueId={issue.id} fold className="max-sm:[&_button]:px-3 max-sm:[&_svg]:hidden" />
      </div>
    </div>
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
                  <Toggle
                    label={`Show snoozed (${snoozed})`}
                    checked={showSnoozed}
                    onChange={(event) => setShowSnoozed(event.target.checked)}
                  />
                </span>
              </span>
            )}
          </Appear>
        }
      />
      <ShellContent>
        {/* Kept with an empty queue: the last row folds away, and the first one to arrive opens. */}
        {(kind === 'list' || kind === 'empty') && (
          <FoldList
            aria-label="Issues in triage"
            onFocus={rows.onFocus}
            items={issues}
            keyOf={(issue) => issue.id}
            rowProps={(issue) => ({ 'data-row': issue.id, onKeyDown: onRowKeys, className: 'group/triage' })}
          >
            {(issue) => <TriageRow workspace={workspace} issue={issue} now={now} />}
          </FoldList>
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
