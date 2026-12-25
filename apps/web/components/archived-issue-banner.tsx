'use client';

import { IconArchive } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useIssueEditing } from '../lib/issue/use-archived';
import { listDate } from '../lib/list/format-date';
import { Button } from './button';
import { Icon } from './icon';

/** Says on an archived issue's own page that it is in no list (#697), with the way back. */
export function ArchivedIssueBanner({ issue }: { issue: SyncRow<'issue'> }) {
  const { canEdit, mutate } = useIssueEditing(issue.id);
  if (!issue.archived_at) return null;
  return (
    <div className="flex flex-wrap items-center gap-8 rounded-12 border border-transparent bg-surface-raised py-8 pr-8 pl-12 text-body text-text-secondary shadow-card">
      <Icon as={IconArchive} size={16} />
      <p className="flex-1">Archived {listDate(issue.archived_at)}. It is in no list or board.</p>
      <Button
        variant="secondary"
        size="small"
        aria-disabled={canEdit ? undefined : true}
        onClick={() => {
          if (canEdit) void mutate('issue.unarchive', { issue_id: issue.id }, 'Issue unarchived');
        }}
      >
        Unarchive
      </Button>
    </div>
  );
}
