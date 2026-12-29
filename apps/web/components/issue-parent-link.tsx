'use client';

import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { issueKey } from '../lib/issue/issue-key';
import { routes } from '../lib/routes';
import { useIssue, useRow } from '../lib/store';
import { Appear } from './appear';
import { IssueStatusIcon } from './issue-status-icon';

/**
 * The parent link of a sub-issue (F9): "Sub-issue of", the parent's status, ID and title, above the title. The whole
 * line is one link that opens the parent. Nothing for an issue with no parent, or whose parent the copy doesn't hold
 * (the permission rule: a parent the person can't see is never named).
 */
export function IssueParentLink({
  issue,
  workspace,
}: {
  issue: Pick<SyncRow<'issue'>, 'parent_id'>;
  workspace: string;
}) {
  const parent = useIssue(issue.parent_id);
  const project = useRow('project', parent?.project_id);
  const key = parent && project ? issueKey(project.prefix, parent) : '';
  return (
    <Appear>
      {parent && project && (
        <div className="motion-fold">
          <p className="flex min-w-0 items-center pt-4 text-small text-text-tertiary">
            <Link
              href={routes.issue(workspace, hasIssueNumber(parent) ? key : parent.id)}
              className="flex min-w-0 items-center gap-2 rounded-control px-2 py-1 outline-none -outline-offset-2 motion-state hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent-focus"
            >
              <span className="shrink-0">Sub-issue of</span>
              <IssueStatusIcon issue={parent} />
              <span className="shrink-0 whitespace-nowrap tabular-nums">{key}</span>
              <span className="min-w-0 truncate text-text-secondary">{parent.title}</span>
            </Link>
          </p>
        </div>
      )}
    </Appear>
  );
}
