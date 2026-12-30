'use client';

import { useIssueArchived, useIssueEditing } from '../lib/issue/use-archived';
import { useNotReady } from '../lib/sync/use-not-ready';
import { EditableTitle } from './editable-title';

type Props = { issueId: string; title: string };

/** The issue title, edited in place (`EditableTitle`). A save is `issue.set_title`. */
export function IssueTitle({ issueId, title }: Props) {
  const { canEdit, mutate } = useIssueEditing(issueId);
  const notReady = useNotReady(useIssueArchived(issueId), 'Title');
  return (
    <EditableTitle
      title={title}
      placeholder="Issue title"
      canEdit={canEdit}
      notReady={notReady}
      save={(next) => void mutate('issue.set_title', { issue_id: issueId, title: next })}
    />
  );
}
