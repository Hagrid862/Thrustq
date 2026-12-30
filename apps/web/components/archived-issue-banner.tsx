'use client';

import { IconArchive } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useIssueEditing } from '../lib/issue/use-archived';
import { listDate } from '../lib/list/format-date';
import { Appear } from './appear';
import { Button } from './button';
import { Icon } from './icon';

/** Says on an archived issue's own page that it is in no list (#697), with the way back. */
export function ArchivedIssueBanner({ issue }: { issue: SyncRow<'issue'> }) {
  const { canEdit, mutate } = useIssueEditing(issue.id);
  return (
    <Appear>
      {issue.archived_at !== null && (
        <div className="motion-fold motion-fold-bleed">
          <div className="pt-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-group-header py-2 pr-2 pl-3 text-body text-text-secondary forced-colors:border">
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
          </div>
        </div>
      )}
    </Appear>
  );
}
