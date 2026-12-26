'use client';

import type { SyncRow } from '@thrustq/shared';
import type { VisibleProperties } from '../lib/display/options';
import { personLabel, useIssueLabels } from '../lib/store';
import { Avatar } from './avatar';
import { LabelChip } from './label-chip';
import { MoreChip } from './more-chip';
import { CycleDetail, DueDateDetail, EstimateDetail } from './row-details';
import { SlaBadge } from './sla-badge';

type Props = {
  issue: SyncRow<'issue'>;
  properties: VisibleProperties;
  /** The issue's project's name. */
  project: string;
  assignee: SyncRow<'user'> | undefined;
};

/**
 * What follows the ID on a phone row's second line, only where the row has a value: assignee (the avatar), due date,
 * SLA, the first label and "+N", project, estimate and cycle. The dates of creation and change stay on the issue. To read
 * only: the pickers are in the row's menu and on the issue. One line: what doesn't fit whole wraps out of sight, so
 * nothing is cut to a few letters.
 */
export function PhoneRowMeta({ issue, properties, project, assignee }: Props) {
  return (
    <span className="flex h-20 min-w-0 flex-1 flex-wrap items-center gap-x-8 overflow-hidden text-small whitespace-nowrap text-text-tertiary">
      {/* Keeps the first line 20 px high when the rest wraps: under a line of text alone the next one would show. */}
      <span aria-hidden="true" className="-mr-8 h-20" />
      {properties.assignee && assignee && (
        <span className="flex h-20 shrink-0 items-center">
          <Avatar name={personLabel(assignee)} userId={assignee.id} size={14} aria-hidden />
          <span className="sr-only">{personLabel(assignee)}</span>
        </span>
      )}
      {properties.due_date && <DueDateDetail dueDate={issue.due_date} status={issue.status} />}
      <SlaBadge times={issue} running />
      {properties.labels && <Labels issueId={issue.id} />}
      {properties.project && <span className="max-w-140 shrink-0 truncate leading-20">{project}</span>}
      {properties.estimate && <EstimateDetail projectId={issue.project_id} estimate={issue.estimate} />}
      {properties.cycle && <CycleDetail cycleId={issue.cycle_id} className="shrink-0" />}
    </span>
  );
}

/** The first label whole, as on a wide row, and how many more there are. */
function Labels({ issueId }: { issueId: string }) {
  const [first, ...more] = useIssueLabels(issueId);
  if (!first) return null;
  return (
    <span className="flex max-w-full shrink-0 items-center gap-4">
      <LabelChip color={first.color}>{first.name}</LabelChip>
      {more.length > 0 && <MoreChip count={more.length} />}
    </span>
  );
}
