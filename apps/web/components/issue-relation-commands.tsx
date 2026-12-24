'use client';

import { IconArrowMerge, IconBan, IconLink } from '@tabler/icons-react';
import { useMemo } from 'react';
import type { Command, CommandStep } from '../lib/command-menu/commands';
import { addRelationArgs, type RelationAction, relationActions, relationAddedText } from '../lib/issue/relations';
import { ISSUE_JUMP_LIMIT, searchIssues } from '../lib/issue/search';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { Query, useIssue, useIssueRelations, useRow, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { IssueStatusIcon } from './issue-status-icon';

/** Opens the step of one relation action: pick the other issue by searching, in the command menu (P15). */
export type RelationSteps = (action: RelationAction) => CommandStep;

const relationPrompt: Record<RelationAction, string> = {
  blocked_by: 'that blocks it',
  blocking: 'it blocks',
  related: 'it relates to',
  duplicate_of: 'it duplicates',
};

/** The icon of each action, in `⌘K` and in the issue menu. */
export const relationIcons = {
  blocked_by: IconBan,
  blocking: IconBan,
  related: IconLink,
  duplicate_of: IconArrowMerge,
} as const;

/**
 * The step that adds a relation to the open issue (F12, P15): "Mark as blocked by…", "Mark as blocking…", "Relate to…"
 * and "Mark as duplicate of…". Each one searches the local copy with the command menu's own issue search
 * (`searchIssues`), so only issues the person can see are listed; the issue itself and the issues of an archived project
 * (the server refuses both) are left out. Picking one sends `issue_relation.add`; "Mark as duplicate of…" then sends
 * `issue.set_status` Canceled too (P15), as two mutations, so both queue offline and the second goes only when the
 * first was accepted for sending.
 *
 * `null` while the person can't relate this issue: sync stopped or no copy yet, no issue, or its project archived.
 */
export function useRelationSteps(issueId: string | null): RelationSteps | null {
  const store = useStore();
  const userId = useSyncIdentity()?.userId ?? null;
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const relations = useIssueRelations(issueId ?? '', userId);
  const { canEdit, mutate } = useIssueMutation();
  const archived = project?.archived_at != null;
  const ready = canEdit && issue !== undefined && project !== undefined && !archived && userId !== null;

  return useMemo<RelationSteps | null>(() => {
    if (!ready || !issue || !userId) return null;
    return (action) => {
      const { side, step } = relationActions.find(
        (entry) => entry.action === action,
      ) as (typeof relationActions)[number];
      const search = (text: string): Command[] =>
        searchIssues(new Query(store), userId, text, { limit: ISSUE_JUMP_LIMIT + 1 })
          .filter((hit) => hit.issue.id !== issue.id && hit.project.archived_at === null)
          .slice(0, ISSUE_JUMP_LIMIT)
          .map(({ issue: other, key, movedFrom }) => {
            // The server would answer with a no-op: say so, don't announce a change that did nothing. A duplicate that
            // has another status yet still has that to change.
            const present =
              relations.some((entry) => entry.side === side && entry.issue.id === other.id) &&
              (action !== 'duplicate_of' || issue.status === 'duplicate');
            return {
              id: `issue-relation:${action}:${other.id}`,
              title: other.title,
              reference: movedFrom ?? key,
              description: present ? 'Current' : movedFrom ? `moved to ${key}` : undefined,
              group: 'issues' as const,
              leading: <IssueStatusIcon issue={other} />,
              run: (menu) => {
                menu.close();
                if (present) return;
                if (action === 'duplicate_of') {
                  // The relation and the Duplicate status in one mutation (#708).
                  void mutate(
                    'issue.mark_duplicate',
                    { issue_id: issue.id, duplicate_of_id: other.id },
                    relationAddedText(action, key),
                  );
                } else {
                  void mutate(
                    'issue_relation.add',
                    addRelationArgs(action, issue.id, other.id),
                    relationAddedText(action, key),
                  );
                }
              },
            };
          });
      return { title: step, placeholder: `Find the issue ${relationPrompt[action]}…`, commands: [], search };
    };
  }, [ready, issue, userId, store, relations, mutate]);
}

/** The four commands of `⌘K` for the open issue; each opens its step. `displayId` is `WEB-42`, shown before the title. */
export function relationCommands({ displayId, steps }: { displayId: string; steps: RelationSteps }): Command[] {
  return relationActions.map(({ action, title }) => ({
    id: `issue-actions:relation:${action}`,
    title,
    group: 'issue' as const,
    icon: relationIcons[action],
    reference: displayId,
    // Enter on it opens a step: only its own words find it, never a word of an issue's title (`mark`, `relate`).
    titleStartOnly: true,
    opensStep: true,
    run: () => steps(action),
  }));
}
