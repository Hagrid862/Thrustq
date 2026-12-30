'use client';

import { IconArrowUpRight, IconX } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { type ComponentPropsWithRef, useEffect } from 'react';
import { announce } from '../lib/announce';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { routes } from '../lib/routes';
import { useEscape } from '../lib/shortcuts/hooks';
import { useIssue, useQuery, useRow } from '../lib/store';
import { buttonClass } from './button';
import { IconButton } from './icon-button';
import { IssueSummary } from './issue-summary';
import { overlaySurface } from './overlay';

type Props = { issueId: string; workspace: string; onClose: () => void } & Pick<
  ComponentPropsWithRef<'section'>,
  'ref' | 'inert'
>;

const counted = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

/**
 * Peek (`Space` on the selected row of a list, #699): the issue in a panel over the right of the list, without leaving
 * it. It is not a dialog: focus stays on the row, so `J` / `K` move on and the panel follows, and `S P A L I` act on
 * the row as before. `Space` or `Esc` closes it. It only reads; the changes are made on the row or the issue page.
 */
export function IssuePeek({ issueId, workspace, onClose, ...presence }: Props) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const counts = useQuery(`peek-counts:${issueId}`, (query) => ({
    comments: query.ids('commentsByIssue', issueId).length,
    subIssues: query.ids('issuesByParent', issueId).length,
  }));
  useEscape(onClose);

  const key = issue && project ? issueKey(project.prefix, issue) : null;
  const title = issue?.title;
  // Focus stays on the row, so the panel says what it shows.
  useEffect(() => {
    if (key && title !== undefined) announce(`Peek: ${key}, ${title}`);
  }, [key, title]);

  if (!issue || !project || !key) return null;
  return (
    <section
      // How far it has come or gone (`Appear`).
      {...presence}
      data-peek=""
      aria-label={`Peek: ${key}`}
      className={cx(
        overlaySurface,
        'fixed top-20 right-4 bottom-4 z-sticky flex w-120 max-w-[calc(100vw-32px)] motion-from-right flex-col overflow-hidden',
      )}
    >
      <div className="flex shrink-0 items-center gap-2 p-2 pl-5">
        <p className="flex-1 truncate text-small text-text-tertiary">
          {key} in {project.name}
        </p>
        <Link
          href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
          className={cx(buttonClass('secondary', 'small'), 'shrink-0')}
        >
          Open issue
          <IconArrowUpRight aria-hidden size={14} />
        </Link>
        <IconButton icon={IconX} label="Close peek" size="small" onClick={onClose} />
      </div>
      {/* A scrolling box of plain text needs the keyboard too. */}
      <div
        // biome-ignore lint/a11y/noNoninteractiveTabindex: see above.
        tabIndex={0}
        data-scroll-keys=""
        className="min-h-0 flex-1 overflow-y-auto rounded-lg px-5 pt-1 pb-3 -outline-offset-2"
      >
        <IssueSummary issue={issue} />
      </div>
      {/* 16 px corners, 8 px inside the panel's 24. */}
      <p className="m-2 shrink-0 rounded-lg bg-surface-group-header px-3 py-2 text-small text-text-secondary">
        {counted(counts.comments, 'comment')}
        {counts.subIssues > 0 && `, ${counted(counts.subIssues, 'sub-issue')}`}
      </p>
    </section>
  );
}
