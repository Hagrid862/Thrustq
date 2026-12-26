'use client';

import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { usePhone } from '../lib/use-phone';
import { Button } from './button';
import { IssueStatusIcon } from './issue-status-icon';
import { PriorityIcon } from './priority-icon';
import { RowMenu } from './row-menu';

export type KeptAction = {
  /** "Restore". */
  label: string;
  icon: TablerIcon;
  /** It can't be done now: the button stays focusable and says why in its tooltip. */
  disabled?: boolean;
  reason?: string;
  run: () => void;
};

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
  action: KeptAction;
  /** A box that marks the row, where rows can be acted on together. */
  select?: ReactNode;
};

/**
 * A row of the Archive and of the Trash (#697), with the anatomy of an issue list's row: priority, ID, status, title, a
 * note and one action. Where rows can be marked, the box is in the left gutter, as on an issue list. With a mouse the box
 * and the action show on the row under the pointer or with the focus, and on a marked row. A phone row is the title over
 * the ID and the note, with the action in a "…" menu, so that it takes no room from the title.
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
      {select && (
        // As an issue list's box: with a mouse it shows on the row pointed at or focused, and on every row once one is
        // marked. A touch screen has no hover, so it always shows there.
        <span className="relative z-10 flex shrink-0 md:absolute md:left-8 md:pointer-fine:opacity-0 md:pointer-fine:group-focus-within:opacity-100 md:pointer-fine:group-hover:opacity-100 md:pointer-fine:[ul:has(:checked)_&]:opacity-100">
          {select}
        </span>
      )}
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
            <span className={id} translate="no">
              {issueKey}
            </span>
            <span className="min-w-0 truncate text-small text-text-tertiary">{note}</span>
          </span>
        </span>
      ) : (
        <>
          <span className="flex w-16 shrink-0 justify-center">
            <PriorityIcon priority={issue.priority} />
          </span>
          <span className={id} translate="no">
            {issueKey}
          </span>
          <span className="flex w-14 shrink-0 justify-center">
            <IssueStatusIcon issue={issue} />
          </span>
          <span className="min-w-0 flex-1 truncate text-body text-text-primary">{name}</span>
          {/* Bounded, so that a long name in the note leaves the title its room. */}
          <span className="max-w-2/5 shrink-0 truncate text-small text-text-tertiary">{note}</span>
        </>
      )}
      {phone ? (
        <span className="relative z-10 flex shrink-0">
          <RowMenu
            label={`Actions for ${issueKey}`}
            items={[
              {
                id: 'action',
                label: action.label,
                icon: action.icon,
                disabled: action.disabled,
                disabledReason: action.reason,
                onSelect: action.run,
              },
            ]}
          />
        </span>
      ) : (
        <span className="relative flex w-80 shrink-0 justify-end pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100 pointer-fine:group-has-checked:opacity-100">
          <Button
            variant="secondary"
            size="small"
            aria-label={`${action.label} ${issueKey}`}
            aria-disabled={action.disabled || undefined}
            title={action.disabled ? action.reason : undefined}
            onClick={() => {
              if (!action.disabled) action.run();
            }}
          >
            {action.label}
          </Button>
        </span>
      )}
    </li>
  );
}
