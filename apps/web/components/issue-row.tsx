'use client';

import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { memo } from 'react';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { fullDate, listDate } from '../lib/list/format-date';
import { routes } from '../lib/routes';
import { personLabel, useIssue, useIssueLabels, useUser } from '../lib/store';
import { Avatar } from './avatar';
import { LabelChip } from './label-chip';
import { MoreChip } from './more-chip';
import { PriorityIcon } from './priority-icon';
import { StatusIcon } from './status-icon';

type Props = {
  issueId: string;
  /** The project prefix and the workspace slug of the address: the row's link. */
  prefix: string;
  workspace: string;
};

/** Labels shown on a row before the "+n" chip (layout.md, "List row columns"). */
const SHOWN_LABELS = 2;

function RowLabels({ issueId }: { issueId: string }) {
  const labels = useIssueLabels(issueId);
  if (labels.length === 0) return null;
  const hidden = labels.length - SHOWN_LABELS;
  return (
    // Hidden first when the row runs out of room (layout.md), and on phones.
    <span className="shrink-0 max-md:hidden">
      <span className="hidden items-center gap-6 @2xl:flex">
        {labels.slice(0, SHOWN_LABELS).map((label) => (
          <LabelChip key={label.id} color={label.color}>
            {label.name}
          </LabelChip>
        ))}
        {hidden > 0 && <MoreChip count={hidden} />}
      </span>
    </span>
  );
}

function RowAssignee({ userId }: { userId: string | null }) {
  const user = useUser(userId);
  // The slot keeps its width without an assignee, so the date column stays under the other rows' dates.
  return (
    <span className="flex size-18 shrink-0 max-md:hidden">
      {user && <Avatar name={personLabel(user)} userId={user.id} size={18} />}
    </span>
  );
}

/**
 * `list/issue-row` (components.md, layout.md "List row columns"): priority, ID, status, title, labels, assignee and
 * date, 36 px high (44 on phones, which keep only priority, ID, status and title). The title is the row's link, stretched
 * over the whole row (to the issue's UUID until the server has numbered it, like the issue page), so the cells #109 makes editable can sit above it as their own buttons. It reads its own issue, so
 * a change to one issue re-renders one row.
 */
export const IssueRow = memo(function IssueRow({ issueId, prefix, workspace }: Props) {
  const issue = useIssue(issueId);
  if (!issue) return null;
  const key = issueKey(prefix, issue);

  return (
    <div
      className={cx(
        '@container relative flex h-row items-center gap-12 rounded-6 px-16 max-md:h-44',
        'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in)',
        'has-focus-visible:-outline-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-accent-focus',
      )}
    >
      <PriorityIcon priority={issue.priority} className="shrink-0" />
      <span className="min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums">{key}</span>
      <StatusIcon status={issue.status} />
      <Link
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        className="block min-w-0 flex-1 truncate text-body text-text-primary outline-none after:absolute after:inset-0 after:content-['']"
      >
        {issue.title}
      </Link>
      <RowLabels issueId={issueId} />
      <RowAssignee userId={issue.assignee_id} />
      <time
        dateTime={issue.created_at}
        title={fullDate(issue.created_at)}
        className="w-col-date shrink-0 whitespace-nowrap text-right text-small text-text-tertiary max-md:hidden"
      >
        {listDate(issue.created_at)}
      </time>
    </div>
  );
});
