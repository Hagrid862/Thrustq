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

/**
 * A row of the Archive and of the Trash (#697): status, ID, title, a note and one action. With a mouse the action shows
 * on the row under the pointer or with the focus, and on a marked row. A phone row is the title over the ID and the
 * note, with the action beside them.
 */
export function KeptIssueRow({ issueKey, title, issue, note, href, action, select }: Props) {
  return (
    // The keyboard focus of the row's link rings the whole row: the title's own box would cut it.
    <li className="group relative flex min-h-row items-center gap-12 rounded-8 px-16 hover:bg-surface-hover has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-accent-focus has-[a:focus-visible]:outline-solid max-md:min-h-56 max-md:py-8">
      {select && <span className="relative flex shrink-0">{select}</span>}
      <IssueStatusIcon issue={issue} />
      <span className="flex min-w-0 flex-1 items-center gap-12 max-md:flex-wrap max-md:items-baseline max-md:gap-x-8 max-md:gap-y-2">
        <span className="w-72 shrink-0 text-small text-text-tertiary max-md:order-2 max-md:w-auto">{issueKey}</span>
        <span className="min-w-0 flex-1 truncate text-body text-text-primary max-md:order-1 max-md:basis-full">
          {href ? (
            // Stretched over the row, so a click anywhere but the action opens the issue.
            <Link href={href} className="outline-none after:absolute after:inset-0">
              {title}
            </Link>
          ) : (
            title
          )}
        </span>
        <span className="shrink-0 text-small text-text-tertiary max-md:order-3 max-md:min-w-0 max-md:flex-1">
          {note}
        </span>
      </span>
      <span className="relative shrink-0 md:pointer-fine:opacity-0 md:pointer-fine:group-focus-within:opacity-100 md:pointer-fine:group-hover:opacity-100 md:pointer-fine:group-has-checked:opacity-100">
        {action}
      </span>
    </li>
  );
}
