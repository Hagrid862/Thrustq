'use client';

import { IconCornerLeftUp, IconSubtask, IconUnlink } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import type { Command, CommandStep } from '../lib/command-menu/commands';
import { ISSUE_JUMP_LIMIT, type IssueHit, searchIssues } from '../lib/issue/search';
import {
  canBeSubIssueOf,
  isAddableSubIssue,
  parentRemovedText,
  parentSetText,
  setParentArgs,
  subIssueAddedText,
} from '../lib/issue/sub-issues';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { Query, useIssue, useRow, useStore, useSubIssueIds } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { IssueStatusIcon } from './issue-status-icon';

/** What the person can do to the open issue's place in the one-level tree (#451); each part is `null` when it doesn't apply. */
export type ParentSteps = {
  /** The step of "Add existing issue…": pick an issue that becomes a sub-issue of this one. */
  addExisting: (() => CommandStep) | null;
  /** The step of "Set parent…": pick the issue that becomes this one's parent. */
  setParent: (() => CommandStep) | null;
  /** "Remove parent": this issue is top-level again. */
  removeParent: (() => void) | null;
};

/** The icons of the two commands, in `⌘K` and in the issue menu. */
export const parentIcons = { setParent: IconCornerLeftUp, removeParent: IconUnlink, addExisting: IconSubtask } as const;

/** No cap: the rule narrows the hits a lot (one project, top level, no children), so the cap goes after it. */
const ALL_HITS = Number.MAX_SAFE_INTEGER;

/**
 * The steps that change an issue's parent (#451, F9), all on the local copy and queued offline like every change:
 *
 * - "Add existing issue…" (the sub-issues block): searches the issues that can become a sub-issue of the open one
 *   (`isAddableSubIssue`: same project, no sub-issues of their own, not a sub-issue already) and sends `issue.set_parent`
 *   for the picked one. `null` for a sub-issue, which can have none (one level).
 * - "Set parent…": searches the issues that can be this one's parent (`canBeSubIssueOf`) and sends `issue.set_parent`
 *   for the open one. `null` while it has sub-issues, which the server would refuse (`invalid_parent`).
 * - "Remove parent": `null` unless the issue has a parent.
 *
 * Both searches use the command menu's own issue search, so only issues the person can see are listed. The rule is
 * checked before the request, so `invalid_parent` only comes back from a race with someone else's change; then the
 * usual rollback notice tells the person ("it can’t be a sub-issue there"). Nothing here when the person can't change
 * things (sync stopped, no copy yet) or the project is archived (the server refuses a change there).
 */
export function useParentSteps(issueId: string | null): ParentSteps | null {
  const store = useStore();
  const userId = useSyncIdentity()?.userId ?? null;
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const subIssues = useSubIssueIds(issueId ?? '');
  const { canEdit, mutate } = useIssueMutation();
  const hasSubIssues = subIssues.length > 0;
  const archived = project?.archived_at != null;
  const ready = canEdit && issue !== undefined && project !== undefined && !archived && userId !== null;

  return useMemo<ParentSteps | null>(() => {
    if (!ready || !issue || !userId) return null;

    /** The search of a step: the hits `accept` lets through, best first, at most the menu's limit. */
    const search =
      (accept: (query: Query, other: SyncRow<'issue'>) => boolean, toCommand: (hit: IssueHit) => Command) =>
      (text: string): Command[] => {
        const query = new Query(store);
        return searchIssues(query, userId, text, { limit: ALL_HITS })
          .filter((hit) => hit.project.archived_at === null && accept(query, hit.issue))
          .slice(0, ISSUE_JUMP_LIMIT)
          .map(toCommand);
      };
    const row = (id: string, hit: IssueHit) => ({
      id,
      title: hit.issue.title,
      reference: hit.movedFrom ?? hit.key,
      description: hit.movedFrom ? `moved to ${hit.key}` : undefined,
      group: 'issues' as const,
      leading: <IssueStatusIcon issue={hit.issue} />,
    });

    const addExisting =
      issue.parent_id === null
        ? () => ({
            title: 'Sub-issue',
            placeholder: 'Find the issue to add…',
            commands: [],
            search: search(
              (query, other) => isAddableSubIssue(other, issue, query.ids('issuesByParent', other.id).length > 0),
              (hit) => ({
                ...row(`issue-sub-issue:add:${hit.issue.id}`, hit),
                run: (menu) => {
                  menu.close();
                  void mutate('issue.set_parent', setParentArgs(hit.issue.id, issue.id), subIssueAddedText(hit.key));
                },
              }),
            ),
          })
        : null;

    const setParent = !hasSubIssues
      ? () => ({
          title: 'Parent',
          placeholder: 'Find the parent issue…',
          commands: [],
          search: search(
            (_query, other) => canBeSubIssueOf(issue, other, false),
            (hit) => {
              const current = hit.issue.id === issue.parent_id;
              return {
                ...row(`issue-parent:set:${hit.issue.id}`, hit),
                // The server would answer with a no-op: say so, don't announce a change that did nothing.
                description: current ? 'Current' : hit.movedFrom ? `moved to ${hit.key}` : undefined,
                run: (menu) => {
                  menu.close();
                  if (current) return;
                  void mutate('issue.set_parent', setParentArgs(issue.id, hit.issue.id), parentSetText(hit.key));
                },
              };
            },
          ),
        })
      : null;

    const removeParent =
      issue.parent_id !== null
        ? () => void mutate('issue.set_parent', setParentArgs(issue.id, null), parentRemovedText)
        : null;

    return { addExisting, setParent, removeParent };
  }, [ready, issue, userId, store, hasSubIssues, mutate]);
}

/**
 * "Set parent…" and "Remove parent" of `⌘K` for the open issue. Both change data on `Enter`, so only the start of their
 * titles finds them: `set` and `remove` are words an issue's title can hold.
 */
export function parentCommands({ displayId, steps }: { displayId: string; steps: ParentSteps }): Command[] {
  const result: Command[] = [];
  const { setParent, removeParent } = steps;
  if (setParent) {
    result.push({
      id: 'issue-actions:set-parent',
      title: 'Set parent…',
      group: 'issue',
      icon: parentIcons.setParent,
      reference: displayId,
      titleStartOnly: true,
      opensStep: true,
      run: () => setParent(),
    });
  }
  if (removeParent) {
    result.push({
      id: 'issue-actions:remove-parent',
      title: 'Remove parent',
      group: 'issue',
      icon: parentIcons.removeParent,
      reference: displayId,
      titleStartOnly: true,
      run: (menu) => {
        menu.close();
        removeParent();
      },
    });
  }
  return result;
}
