'use client';

import type { SyncRow } from '@thrustq/shared';
import type { VisibleProperties } from '../lib/display/options';
import { listDate } from '../lib/list/format-date';
import { personLabel, useIssueLabels } from '../lib/store';
import { Avatar } from './avatar';
import { LabelDot } from './label-chip';
import { CycleDetail, DueDateDetail, EstimateDetail } from './row-details';

type Props = {
  issue: SyncRow<'issue'>;
  properties: VisibleProperties;
  /** The issue's project's name. */
  project: string;
  assignee: SyncRow<'user'> | undefined;
};

/**
 * A phone row's second line: what the columns of a wider row say, in their order and only where the row has a value, so
 * a phone loses none of it. To read only: the pickers are in the row's menu and on the issue. Kept to one line.
 */
export function PhoneRowMeta({ issue, properties, project, assignee }: Props) {
  return (
    <span className="flex w-full min-w-0 items-center gap-8 overflow-hidden pl-24 text-small whitespace-nowrap text-text-tertiary">
      {properties.assignee && assignee && (
        <span className="flex shrink-0 items-center gap-4">
          <Avatar name={personLabel(assignee)} userId={assignee.id} size={14} aria-hidden />
          <span className="max-w-120 truncate">{personLabel(assignee)}</span>
        </span>
      )}
      {properties.project && <span className="max-w-140 shrink-0 truncate">{project}</span>}
      {properties.due_date && <DueDateDetail dueDate={issue.due_date} status={issue.status} />}
      {properties.estimate && <EstimateDetail projectId={issue.project_id} estimate={issue.estimate} />}
      {properties.cycle && <CycleDetail cycleId={issue.cycle_id} className="shrink-0" />}
      {properties.labels && <Labels issueId={issue.id} />}
      {properties.created && <span className="shrink-0">Created {listDate(issue.created_at)}</span>}
      {properties.updated && <span className="shrink-0">Updated {listDate(issue.updated_at)}</span>}
    </span>
  );
}

/** The labels as dots and names, in the little room that is left. */
function Labels({ issueId }: { issueId: string }) {
  const labels = useIssueLabels(issueId);
  return labels.map((label) => (
    <span key={label.id} className="flex min-w-0 items-center gap-4">
      <LabelDot color={label.color} className="size-6" />
      <span className="truncate">{label.name}</span>
    </span>
  ));
}
