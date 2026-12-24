'use client';

import { attachmentIdsIn } from '@thrustq/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { uuid7 } from '../local-db/uuid7';
import { routes } from '../routes';
import { Query, useQuery, useStore } from '../store';
import { useSyncIdentity } from '../sync/provider';
import { toast } from '../toast';
import { announceCreated } from './create-issue';
import { issueKey } from './issue-key';
import { duplicableSubIssues, duplicateArgs, duplicateMilestones } from './lifecycle';
import { useIssueArchived } from './use-archived';
import { useIssueMutation } from './use-issue-mutation';

/** What can be done with the life of one issue (#697), for the "⋯" menu, `⌘K` and the banner of an archived one. */
export type IssueLifecycle = {
  /** Whether the person can change the issue now (offline counts; never in an archived project). */
  canEdit: boolean;
  /** Whether the issue itself is archived. */
  archived: boolean;
  /** How many of its sub-issues a duplicate would copy. */
  subIssues: number;
  archive: () => void;
  unarchive: () => void;
  duplicate: (withSubIssues: boolean) => void;
  /** Deletes it. Ask first: the caller shows the confirmation. */
  remove: () => void;
};

export function useIssueLifecycle(issueId: string, workspace: string): IssueLifecycle {
  const store = useStore();
  const router = useRouter();
  const inArchivedProject = useIssueArchived(issueId);
  const { canEdit, mutate } = useIssueMutation();
  const workspaceId = useSyncIdentity()?.workspaceId;
  const { archived, subIssues } = useQuery(`issue-lifecycle:${issueId}`, (query) => ({
    archived: !!query.row('issue', issueId)?.archived_at,
    subIssues: duplicableSubIssues(query, issueId).length,
  }));

  /** `WEB-42` as it reads now. */
  const keyOf = useCallback(() => {
    const query = new Query(store);
    const issue = query.row('issue', issueId);
    const project = issue && query.row('project', issue.project_id);
    return { issue, project, key: issue && project ? issueKey(project.prefix, issue) : 'The issue' };
  }, [store, issueId]);

  const unarchive = useCallback(
    () => void mutate('issue.unarchive', { issue_id: issueId }, 'Issue unarchived'),
    [mutate, issueId],
  );

  const archive = useCallback(async () => {
    const { key } = keyOf();
    const handle = await mutate('issue.archive', { issue_id: issueId });
    if (handle) toast(`${key} archived.`, { action: { label: 'Undo', onClick: unarchive } });
  }, [mutate, issueId, keyOf, unarchive]);

  const remove = useCallback(async () => {
    const { key, project } = keyOf();
    // The page of a deleted issue has nothing to show: it goes to the issue's project first.
    // Read when it is needed: the menu does not have to follow every address.
    if (project && window.location.pathname.startsWith(`${routes.workspace(workspace)}/issue/`)) {
      router.replace(routes.project(workspace, project.prefix));
    }
    const handle = await mutate('issue.delete', { issue_id: issueId });
    if (handle) {
      toast(`${key} moved to the trash.`, {
        action: { label: 'Open trash', onClick: () => router.push(routes.trash(workspace)) },
      });
    }
  }, [mutate, issueId, keyOf, router, workspace]);

  const duplicate = useCallback(
    async (withSubIssues: boolean) => {
      const all = duplicateArgs(new Query(store), issueId, { withSubIssues, newId: uuid7 });
      const { project } = keyOf();
      if (!all || !project) return;
      let copies = all;
      // The copy gets files of its own, so it keeps them when the original goes (#701).
      if (workspaceId && all.some((args) => attachmentIdsIn(args.description ?? '').length > 0)) {
        try {
          const { copyAttachments } = await import('../attachment/copy');
          const made = await copyAttachments(all, workspaceId);
          copies = made.copies;
          if (!made.complete) toast('Some files weren’t copied. The duplicate links to the original’s.');
        } catch {
          // The code itself didn't load: the duplicate is still made.
          toast('The files weren’t copied. The duplicate links to the original’s.');
        }
      }
      const [first, ...rest] = copies;
      if (!first) return;
      const handle = await mutate('issue.create', first);
      if (!handle) return;
      for (const args of rest) await mutate('issue.create', args);
      for (const args of duplicateMilestones(new Query(store), issueId, all)) await mutate('issue.set_milestone', args);
      void announceCreated(handle, {
        prefix: project.prefix,
        open: (key) => router.push(routes.issue(workspace, key ?? first.id)),
      });
    },
    [store, issueId, keyOf, mutate, router, workspace, workspaceId],
  );

  const editable = canEdit && !inArchivedProject;
  // One object until something in it changes: the command menu's list is built from it.
  return useMemo(
    () => ({
      canEdit: editable,
      archived,
      subIssues,
      archive: () => void archive(),
      unarchive,
      duplicate: (withSubIssues: boolean) => void duplicate(withSubIssues),
      remove: () => void remove(),
    }),
    [editable, archived, subIssues, archive, unarchive, duplicate, remove],
  );
}
