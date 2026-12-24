'use client';

import type { SyncRow } from '@thrustq/shared';
import type { ComponentProps } from 'react';
import { useIssueStatus } from '../lib/status/use-statuses';
import { StatusIcon } from './status-icon';

type Props = Omit<ComponentProps<typeof StatusIcon>, 'status' | 'name' | 'color'> & {
  issue: Pick<SyncRow<'issue'>, 'project_id' | 'status' | 'status_id'>;
};

/** The status icon of one issue: the shape of the category, the name and color of the team's status (#714). */
export function IssueStatusIcon({ issue, ...rest }: Props) {
  const { row } = useIssueStatus(issue);
  return <StatusIcon status={issue.status} name={row?.name} color={row?.color} {...rest} />;
}
