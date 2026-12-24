'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { IssueStatusIcon } from './issue-status-icon';

type Props = {
  /** `WEB-42`. */
  issueKey: string;
  title: string;
  issue: Pick<SyncRow<'issue'>, 'project_id' | 'status' | 'status_id'>;
  /** When and by whom it was put away. */
  note: string;
  /** The issue's address. A deleted issue has none. */
  href?: string;
  /** The one thing to do with it: unarchive, restore. */
  action: ReactNode;
  /** A box that marks the row, where rows can be acted on together. */
  select?: ReactNode;
};

/** A row of the Archive and of the Trash (#697): status, ID, title, a note and one action. */
export function KeptIssueRow({ issueKey, title, issue, note, href, action, select }: Props) {
  return (
    <li className="relative flex min-h-row items-center gap-12 rounded-6 px-16 hover:bg-surface-hover max-md:flex-wrap max-md:py-8">
      {select && <span className="relative flex shrink-0">{select}</span>}
      <IssueStatusIcon issue={issue} />
      <span className="w-72 shrink-0 text-small text-text-tertiary">{issueKey}</span>
      <span className="min-w-0 flex-1 truncate text-body text-text-primary">
        {href ? (
          // Stretched over the row, so a click anywhere but the action opens the issue.
          <Link href={href} className="after:absolute after:inset-0">
            {title}
          </Link>
        ) : (
          title
        )}
      </span>
      <span className="shrink-0 text-small text-text-tertiary max-md:basis-full max-md:pl-28">{note}</span>
      <span className="relative shrink-0">{action}</span>
    </li>
  );
}
