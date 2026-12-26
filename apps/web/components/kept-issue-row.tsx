'use client';

import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { usePhone } from '../lib/use-phone';
import { IssueStatusIcon } from './issue-status-icon';
import { PriorityIcon } from './priority-icon';

type Props = {
  /** `WEB-42`. */
  issueKey: string;
  title: string;
  issue: Pick<SyncRow<'issue'>, 'priority' | 'project_id' | 'status' | 'status_id'>;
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
 * A row of the Archive and of the Trash (#697), with the anatomy of an issue list's row: priority, ID, status, title, a
 * note and one action. Where rows can be marked, the box is in the left gutter, as on an issue list. With a mouse the action
 * shows on the row under the pointer or with the focus, and on a marked row. A phone row is the title over the ID and
 * the note, with the action beside them.
 */
export function KeptIssueRow({ issueKey, title, issue, note, href, action, select }: Props) {
  const phone = usePhone();
  const glyphs = (
    <>
      <span className="flex w-16 shrink-0 justify-center">
        <PriorityIcon priority={issue.priority} />
      </span>
      <span className="flex w-14 shrink-0 justify-center">
        <IssueStatusIcon issue={issue} />
      </span>
    </>
  );
  const id = 'min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums';
  const name = href ? (
    // Stretched over the row, so a click anywhere but the action opens the issue.
    <Link href={href} className="outline-none after:absolute after:inset-0">
      {title}
    </Link>
  ) : (
    title
  );
  return (
    // The keyboard focus of the row's link rings the whole row: the title's own box would cut it.
    <li className="group relative flex h-row shrink-0 items-center gap-12 rounded-8 px-16 hover:bg-surface-hover has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-accent-focus has-[a:focus-visible]:outline-solid has-checked:bg-surface-marked max-md:h-56 md:pl-32">
      {select && <span className="relative z-10 flex shrink-0 md:absolute md:left-8">{select}</span>}
      {phone ? (
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex min-w-0 items-center gap-8">
            {glyphs}
            <span className="min-w-0 truncate text-body text-text-primary">{name}</span>
          </span>
          {/* The ID and the note start under the title. */}
          <span className="flex min-w-0 items-center gap-8">
            <span aria-hidden className="w-16 shrink-0" />
            <span aria-hidden className="w-14 shrink-0" />
            <span className={id}>{issueKey}</span>
            <span className="min-w-0 truncate text-small text-text-tertiary">{note}</span>
          </span>
        </span>
      ) : (
        <>
          <span className="flex w-16 shrink-0 justify-center">
            <PriorityIcon priority={issue.priority} />
          </span>
          <span className={id}>{issueKey}</span>
          <span className="flex w-14 shrink-0 justify-center">
            <IssueStatusIcon issue={issue} />
          </span>
          <span className="min-w-0 flex-1 truncate text-body text-text-primary">{name}</span>
          <span className="shrink-0 truncate text-small text-text-tertiary">{note}</span>
        </>
      )}
      {/* On a phone the action stands on every row, so it has no box of its own there. */}
      <span className="relative flex w-80 shrink-0 justify-end max-md:w-auto max-md:[&_button]:bg-transparent max-md:[&_button]:shadow-none md:pointer-fine:opacity-0 md:pointer-fine:group-focus-within:opacity-100 md:pointer-fine:group-hover:opacity-100 md:pointer-fine:group-has-checked:opacity-100">
        {action}
      </span>
    </li>
  );
}
