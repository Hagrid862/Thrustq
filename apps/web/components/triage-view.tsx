'use client';

import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type KeyboardEvent, useState } from 'react';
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
import { Avatar } from './avatar';
import { EmptyState } from './empty-state';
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
    const sibling = step === 1 ? row.nextElementSibling : row.previousElementSibling;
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
    <li
      data-row={issue.id}
      onKeyDown={onRowKeys}
      // A phone draws each issue as its own card, so its buttons are plainly its own.
      className="group/triage flex flex-wrap items-center gap-x-12 gap-y-8 rounded-8 px-8 focus-within:bg-surface-selected hover:bg-surface-hover max-md:rounded-12 max-md:border max-md:border-transparent max-md:bg-surface-raised max-md:p-12 max-md:shadow-control md:min-h-44"
    >
      <PriorityIcon priority={issue.priority} />
      <Link
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        className="touch-target flex min-w-0 flex-1 basis-240 items-baseline gap-8 rounded-4 -outline-offset-2 max-md:basis-0"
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
      {/* From `md` with a mouse the actions take the creator's place while the row is pointed at or has focus. */}
      <span className="flex shrink-0 items-center justify-end gap-12 max-md:w-full max-md:justify-start max-md:pl-24 md:pointer-fine:grid md:pointer-fine:justify-items-end md:pointer-fine:*:[grid-area:1/1]">
        {creator && (
          <span className="flex items-center gap-6 text-small text-text-tertiary max-md:hidden md:pointer-fine:group-focus-within/triage:invisible md:pointer-fine:group-hover/triage:invisible">
            <Avatar name={personLabel(creator)} userId={creator.id} size={16} aria-hidden />
            {personLabel(creator)}
          </span>
        )}
        <TriageActions
          issueId={issue.id}
          className="md:pointer-fine:opacity-0 md:pointer-fine:group-focus-within/triage:opacity-100 md:pointer-fine:group-hover/triage:opacity-100"
        />
      </span>
    </li>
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
  const issues = showSnoozed ? all : all.filter((issue) => !isSnoozed(issue, now));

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
                className="-mx-4 -my-2 min-w-32 shrink-9999 truncate rounded-4 px-4 py-2 text-text-tertiary -outline-offset-2 hover:text-text-secondary max-md:-mx-6 max-md:-my-12 max-md:px-6 max-md:py-12"
              >
                {team.name}
              </Link>
              <span aria-hidden className="shrink-0 px-6 text-text-tertiary">
                /
              </span>
              <span className="min-w-0 truncate">Triage queue</span>
            </span>
          ) : (
            'Triage queue'
          )
        }
        views={
          kind === 'list' && (
            <span className="shrink-0 text-small text-text-tertiary tabular-nums max-md:hidden">
              {issues.length} {issues.length === 1 ? 'issue' : 'issues'}
            </span>
          )
        }
        actions={
          (snoozed > 0 || showSnoozed) && (
            // A toggle gets no inset from the header, unlike a filled text button.
            <div className="max-md:pr-12">
              <Toggle
                label={`Show snoozed (${snoozed})`}
                checked={showSnoozed}
                onChange={(event) => setShowSnoozed(event.target.checked)}
              />
            </div>
          )
        }
      />
      <ShellContent>
        {kind === 'list' ? (
          <ul aria-label="Issues in triage" onFocus={rows.onFocus} className="flex flex-col gap-2 p-8 max-md:gap-8">
            {issues.map((issue) => (
              <TriageRow key={issue.id} workspace={workspace} issue={issue} now={now} />
            ))}
          </ul>
        ) : kind === 'empty' ? (
          <EmptyState kind="triage" />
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
