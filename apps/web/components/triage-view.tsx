'use client';

import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { type KeyboardEvent, useState } from 'react';
import { cx } from '../lib/cx';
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
import { useNoBoard, usePhone } from '../lib/use-phone';
import { Avatar } from './avatar';
import { EmptyState } from './empty-state';
import { IssueGroupHeader } from './issue-group-header';
import { IssueStatusIcon } from './issue-status-icon';
import { PriorityIcon } from './priority-icon';
import { DateDetail } from './row-details';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { SkeletonList } from './skeleton-list';
import { SlaBadge } from './sla-badge';
import { StatusIcon } from './status-icon';
import { Toggle } from './toggle';
import { TRIAGE_KEYS, TriageActions } from './triage-actions';

type RowProps = {
  workspace: string;
  issue: SyncRow<'issue'>;
  now: number;
  /** The two-line row of a narrow screen. */
  phone: boolean;
  /** A touch phone: the actions are behind the row's "…". */
  touch: boolean;
};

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

/**
 * The row of an issue list (`list/issue-row`): priority, ID, status and title in the same places, two lines on a phone.
 * What only the queue says follows (the SLA, a snooze's end, who filed it). The actions have their own place before
 * that, filled while the row is pointed at or has focus, and are behind "…" on a touch phone.
 */
function TriageRow({ workspace, issue, now, phone, touch }: RowProps) {
  const project = useRow('project', issue.project_id);
  const creator = useUser(issue.creator_id);
  if (!project) return null;
  const key = issueKey(project.prefix, issue);
  const link = (
    <Link
      href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
      className="block min-w-0 flex-1 truncate text-body text-text-primary outline-none after:absolute after:inset-0 after:content-['']"
    >
      <span className="sr-only">{key} </span>
      {issue.title}
    </Link>
  );
  const priority = (
    <span className="flex shrink-0 items-center">
      <PriorityIcon priority={issue.priority} />
    </span>
  );
  const idCell = (
    <span
      aria-hidden
      translate="no"
      className="min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums"
    >
      {key}
    </span>
  );
  const facts = (
    <>
      <SlaBadge times={issue} />
      {issue.snoozed_until && isSnoozed(issue, now) && (
        <span className="shrink-0 text-small text-text-tertiary">
          Until {timeLabel(new Date(issue.snoozed_until), new Date(now))}
        </span>
      )}
    </>
  );
  const filedBy = creator && (
    <span className="flex shrink-0 items-center" title={`Created by ${personLabel(creator)}`}>
      <Avatar name={personLabel(creator)} userId={creator.id} size={phone ? 14 : 18} aria-hidden />
      <span className="sr-only">Created by {personLabel(creator)}</span>
    </span>
  );
  return (
    <li
      data-row={issue.id}
      onKeyDown={onRowKeys}
      className={cx(
        'group/triage relative flex shrink-0 rounded-8 px-16 hover:bg-surface-hover pointer-fine:focus-within:bg-surface-hover',
        'has-[a:focus-visible]:outline-1 has-[a:focus-visible]:-outline-offset-1 has-[a:focus-visible]:outline-accent-focus has-[a:focus-visible]:outline-solid',
        !phone && 'h-row items-center gap-12 pl-32',
        phone && 'flex-col justify-center gap-2',
        // A narrow window with a mouse has its buttons on a line of their own.
        phone && (touch ? 'h-56 pr-52' : 'py-8'),
      )}
    >
      {phone ? (
        <>
          <span className="flex min-w-0 items-center gap-8">
            {priority}
            <IssueStatusIcon issue={issue} />
            {link}
          </span>
          <span className="flex min-w-0 items-center gap-8 overflow-hidden whitespace-nowrap">
            <span aria-hidden className="w-16 shrink-0" />
            <span aria-hidden className="w-14 shrink-0" />
            {idCell}
            {filedBy}
            {facts}
          </span>
          <TriageActions
            issueId={issue.id}
            menu={touch}
            className={touch ? 'absolute! top-1/2 right-8 z-10 -translate-y-1/2' : 'relative z-10 pl-44'}
          />
        </>
      ) : (
        <>
          {priority}
          {idCell}
          <IssueStatusIcon issue={issue} />
          {link}
          {facts}
          {/* A place of their own before the row's data, which they never cover. With a mouse it opens while the row is
              pointed at or has focus (the title gives up the room), and takes none before that, so a narrow window keeps
              its titles. The buttons stay in the tab order. On touch they are always there. */}
          <TriageActions
            issueId={issue.id}
            className={cx(
              'relative z-10 shrink-0 flex-nowrap',
              // `-ml-12` takes back the row's gap while the place is closed.
              'pointer-fine:pointer-events-none pointer-fine:-ml-12 pointer-fine:w-0 pointer-fine:overflow-hidden pointer-fine:opacity-0',
              'pointer-fine:group-hover/triage:pointer-events-auto pointer-fine:group-hover/triage:ml-0 pointer-fine:group-hover/triage:w-auto pointer-fine:group-hover/triage:overflow-visible pointer-fine:group-hover/triage:opacity-100',
              'pointer-fine:group-focus-within/triage:pointer-events-auto pointer-fine:group-focus-within/triage:ml-0 pointer-fine:group-focus-within/triage:w-auto pointer-fine:group-focus-within/triage:overflow-visible pointer-fine:group-focus-within/triage:opacity-100',
            )}
          />
          {filedBy}
          <DateDetail
            at={issue.created_at}
            label="Created"
            className="w-col-date shrink-0 whitespace-nowrap text-right text-small text-text-tertiary"
          />
        </>
      )}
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
  const phone = usePhone();
  const touch = useNoBoard();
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
          <>
            <IssueGroupHeader
              name="Triage"
              icon={<StatusIcon status="triage" />}
              count={issues.length}
              inset={!phone}
            />
            <ul aria-label="Issues in triage" onFocus={rows.onFocus} className="flex flex-col">
              {issues.map((issue) => (
                <TriageRow key={issue.id} workspace={workspace} issue={issue} now={now} phone={phone} touch={touch} />
              ))}
            </ul>
          </>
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
