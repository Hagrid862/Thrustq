'use client';

import { useRef, useState } from 'react';
import { issueKey } from '../lib/issue/issue-key';
import { useIssueEditing } from '../lib/issue/use-archived';
import { listDate } from '../lib/list/format-date';
import { useListMotion } from '../lib/list/use-list-motion';
import { routes } from '../lib/routes';
import { useArchivedIssueIds, useIssue, useRow, useStoreStatus } from '../lib/store';
import { Appear } from './appear';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { KeptIssueRow } from './kept-issue-row';
import { KeptIssuesHeader } from './kept-issues-header';
import { stateArrival } from './list-heading';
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
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, ready ? ids.slice(0, shown) : null);
  return (
    <>
      <KeptIssuesHeader workspace={workspace} page="archive" />
      <ShellContent width="page">
        {!ready ? (
          <SkeletonList />
        ) : ids.length === 0 ? (
          <EmptyState kind="archive" className={stateArrival} />
        ) : (
          <>
            <ul ref={list} aria-label="Archived issues" className="relative flex flex-col">
              {ids.slice(0, shown).map((id) => (
                <ArchivedRow key={id} issueId={id} workspace={workspace} />
              ))}
            </ul>
            <Appear>
              {ids.length > shown && (
                <div className="motion-fold">
                  <div className="flex justify-center py-2">
                    <Button variant="secondary" onClick={() => setShown(shown + PAGE)}>
                      Show more
                    </Button>
                  </div>
                </div>
              )}
            </Appear>
          </>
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
      motionKey={issueId}
      issueKey={key}
      title={issue.title}
      issue={issue}
      note={`Archived ${listDate(issue.archived_at)}`}
      href={routes.issue(workspace, key)}
      action={
        <Button
          variant="secondary"
          size="small"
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
