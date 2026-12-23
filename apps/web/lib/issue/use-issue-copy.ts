'use client';

import { hasIssueNumber } from '@thrustq/shared';
import { useCallback, useMemo } from 'react';
import { Query, useIssue, useRow, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { toast } from '../toast';
import { copyWithToast, issueLink, issueMarkdown } from './copy';
import { issueKey } from './issue-key';
import { buildIssuePrompt } from './prompt';

export type IssueCopy = {
  /** The ID people read (`WEB-42`), or `null` until the server has numbered the issue: then there is nothing to copy. */
  id: string | null;
  copyId: () => void;
  copyLink: () => void;
  copyMarkdown: () => void;
  copyPrompt: () => void;
};

/**
 * Copy issue ID, Copy link, Copy as Markdown (#699) and Copy prompt for one issue (F18, #127), for the issue menu, the header button and the
 * command menu. They read the local copy, so they work offline and with sync stopped. `null` while the copy doesn't
 * hold the issue or its project. The prompt is built when asked, from the store as it is then.
 */
export function useIssueCopy(issueId: string | null, workspace: string): IssueCopy | null {
  const store = useStore();
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const userId = useSyncIdentity()?.userId;
  const key = issue && project ? issueKey(project.prefix, issue) : null;
  const numbered = issue ? hasIssueNumber(issue) : false;
  const id = issue?.id;

  const link = useCallback(
    () => (key && id ? issueLink(workspace, numbered ? key : id) : ''),
    [workspace, key, id, numbered],
  );

  return useMemo(() => {
    if (!id || !key) return null;
    return {
      id: numbered ? key : null,
      copyId: () => void copyWithToast(key, 'Issue ID copied'),
      copyLink: () => void copyWithToast(link(), 'Link copied'),
      copyMarkdown: () => {
        // Read from the store now: the description may have changed since this object was made.
        const current = new Query(store).row('issue', id);
        if (current) void copyWithToast(issueMarkdown(key, current.title, current.description), 'Markdown copied');
      },
      copyPrompt: () => {
        // The prompt holds the comments: without them it would be silently short.
        if (store.partial) {
          toast('The issue is still loading. Try again in a moment.', { kind: 'rollback' });
          return;
        }
        // Without a person there is no permission rule to apply, so nothing is built.
        const prompt = userId ? buildIssuePrompt(new Query(store), { issueId: id, userId, link: link() }) : null;
        if (prompt === null) toast('Couldn’t build the prompt for this issue.', { kind: 'rollback' });
        else void copyWithToast(prompt, 'Prompt copied');
      },
    };
  }, [id, key, numbered, link, store, userId]);
}
