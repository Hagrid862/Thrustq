'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { IssueStatusIcon } from './issue-status-icon';
import { listRow } from './list-heading';

type Props = {
  /** The issue's id, for the list's motion (`useListMotion`). */
  motionKey: string;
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
export function KeptIssueRow({ motionKey, issueKey, title, issue, note, href, action, select }: Props) {
  return (
    <li
      data-motion-key={motionKey}
      className={cx(listRow, 'min-h-row pr-2 max-md:min-h-11 max-md:flex-wrap max-md:gap-y-1 max-md:py-2')}
    >
      {select && <span className="relative flex shrink-0">{select}</span>}
      <IssueStatusIcon issue={issue} />
      <span className="w-18 shrink-0 text-small text-text-tertiary tabular-nums max-md:w-auto">{issueKey}</span>
      <span className="min-w-0 flex-1 truncate text-body text-text-primary max-md:whitespace-normal max-md:wrap-anywhere">
        {href ? (
          // Stretched over the row, so a click anywhere but the action opens the issue.
          <Link
            href={href}
            className="outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent-focus focus-visible:after:outline-solid"
          >
            {title}
          </Link>
        ) : (
          title
        )}
      </span>
      {/* On a phone the note has a line of its own, under the title and the action. */}
      <span
        className={cx(
          'shrink-0 text-small text-text-tertiary max-md:order-1 max-md:basis-full',
          select ? 'max-md:pl-13.5' : 'max-md:pl-6.5',
        )}
      >
        {note}
      </span>
      <span className="relative shrink-0">{action}</span>
    </li>
  );
}
