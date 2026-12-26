'use client';

import { isTypingIssueKey, type SyncRow } from '@thrustq/shared';
import { useCallback } from 'react';
import { useAttach } from '../lib/attachment/use-attach';
import { useIssueArchived, useIssueEditing } from '../lib/issue/use-archived';
import { useNotReady } from '../lib/sync/use-not-ready';
import { useIssueMentionPeople } from '../lib/use-mention-people';
import { IssueDescriptionConflict } from './issue-description-conflict';
import { DescriptionReactions } from './reactions';
import { SavedMarkdown } from './saved-markdown';

type Props = { issue: Pick<SyncRow<'issue'>, 'id' | 'description' | 'description_version'> };

const WORDS = { name: 'Description', placeholder: 'Add a description…', edit: 'Edit description' };

/** The description of an issue (`SavedMarkdown`). A save is `issue.set_description`. */
export function IssueDescription({ issue }: Props) {
  const { canEdit, mutate } = useIssueEditing(issue.id);
  const notReady = useNotReady(useIssueArchived(issue.id));
  const mentionPeople = useIssueMentionPeople(issue.id);
  const attach = useAttach({ issueId: issue.id });
  const save = useCallback(
    (description: string, base: number, over: string) =>
      mutate('issue.set_description', { issue_id: issue.id, description, base_version: base }, undefined, { over }),
    [issue.id, mutate],
  );
  return (
    <SavedMarkdown
      // A field of its own for each issue: what was typed in one never goes to another.
      key={issue.id}
      id={issue.id}
      value={issue.description}
      version={issue.description_version}
      canEdit={canEdit}
      notReady={notReady}
      save={save}
      // An ID still being typed isn't one yet: saved now, `WEB-1` on the way to `WEB-12` would relate `WEB-1` too (#776).
      unfinished={isTypingIssueKey}
      conflict={(draft) => (
        <IssueDescriptionConflict
          issueId={issue.id}
          current={issue.description}
          currentVersion={issue.description_version}
          draft={draft}
          canEdit={canEdit}
        />
      )}
      attach={attach}
      toolbar={<DescriptionReactions issueId={issue.id} />}
      mentionPeople={mentionPeople}
      words={WORDS}
    />
  );
}
