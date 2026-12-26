'use client';

import { useState } from 'react';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { useIssueEditing } from '../lib/issue/use-archived';
import { listDate } from '../lib/list/format-date';
import { routes } from '../lib/routes';
import { useArchivedIssueIds, useIssue, useRow, useStoreStatus } from '../lib/store';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { KeptIssueRow } from './kept-issue-row';
import { KeptIssuesHeader } from './kept-issues-header';
import { listHeadClass } from './list-head';
import { ShellContent } from './shell-content';
import { SkeletonList } from './skeleton-list';

/** How many more rows "Show more" adds: auto-archive can leave a long list. */
const PAGE = 100;

/**
 * The archived issues of every project the person sees (#697), the last archived first, from the local copy, so it works
 * offline. An archived issue is in no list or board; it is here, in search, and at its own address.
 */
export function ArchiveView({ workspace }: { workspace: string }) {
  const ready = useStoreStatus() === 'ready';
  const ids = useArchivedIssueIds();
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <KeptIssuesHeader workspace={workspace} page="archive" />
      <ShellContent>
        {!ready ? (
          <SkeletonList />
        ) : ids.length === 0 ? (
          <EmptyState kind="archive" />
        ) : (
          <div className="flex flex-col gap-2">
            {/* Seen only: every row says these words itself. */}
            <div aria-hidden className={cx(listHeadClass, 'flex items-center rounded-8 px-16 md:pl-32')}>
              Archived issues
            </div>
            <ul aria-label="Archived issues" className="flex flex-col">
              {ids.slice(0, shown).map((id) => (
                <ArchivedRow key={id} issueId={id} workspace={workspace} />
              ))}
            </ul>
            {ids.length > shown && (
              <Button
                variant="secondary"
                className="self-center max-md:h-36 max-md:px-12"
                onClick={() => setShown(shown + PAGE)}
              >
                Show more
              </Button>
            )}
          </div>
        )}
      </ShellContent>
    </>
  );
}

function ArchivedRow({ issueId, workspace }: { issueId: string; workspace: string }) {
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const { canEdit, mutate } = useIssueEditing(issueId);
  if (!issue?.archived_at || !project) return null;
  const key = issueKey(project.prefix, issue);
  return (
    <KeptIssueRow
      issueKey={key}
      title={issue.title}
      issue={issue}
      note={`Archived ${listDate(issue.archived_at)}`}
      href={routes.issue(workspace, key)}
      action={
        <Button
          variant="secondary"
          size="small"
          className="max-md:h-36 max-md:px-12"
          aria-label={`Unarchive ${key}`}
          aria-disabled={canEdit ? undefined : true}
          onClick={() => {
            if (canEdit) void mutate('issue.unarchive', { issue_id: issueId }, `${key} unarchived`);
          }}
        >
          Unarchive
        </Button>
      }
    />
  );
}
