'use client';

import { IconArchive, IconTrash } from '@tabler/icons-react';
import { useState } from 'react';
import { skippedText } from '../lib/issue/archived';
import { bulkAnnouncement, issuesText } from '../lib/issue/bulk';
import { archiveRequests, deleteRequests, stayingSubIssues } from '../lib/issue/lifecycle';
import { useEditableIssueIds } from '../lib/issue/use-archived';
import { useBulkChange } from '../lib/issue/use-bulk-change';
import { Query, useStore } from '../lib/store';
import { toast } from '../lib/toast';
import { useIssues } from './bulk-pickers';
import { Button } from './button';
import { DeleteIssueDialog } from './delete-issue-dialog';

/**
 * Archive and Delete on the bulk bar (#776): the same two commands the command menu has for the marked issues, with the
 * same rules. Issues of an archived project are left out, and said so; a delete asks first.
 */
export function BulkBarActions({ issueIds }: { issueIds: readonly string[] }) {
  const editable = useEditableIssueIds(issueIds);
  const issues = useIssues(editable);
  const store = useStore();
  const { canEdit, run } = useBulkChange();
  const [deleting, setDeleting] = useState<{ subIssues: number } | null>(null);
  if (!canEdit || issues.length === 0) return null;

  const send = async (requests: ReturnType<typeof deleteRequests>, change: string) => {
    const skipped = issueIds.length - editable.length;
    if ((await run(requests, bulkAnnouncement(change, requests.length))) && skipped > 0) toast(skippedText(skipped));
  };
  const toArchive = archiveRequests(issues);
  return (
    <>
      {toArchive.length > 0 && (
        <Button icon={IconArchive} onClick={() => void send(toArchive, 'Archived')}>
          Archive
        </Button>
      )}
      <Button
        // No fill: on the bar's level-3 surface the secondary fill takes `danger/text` under 4.5:1 in dark.
        variant="danger-text"
        icon={IconTrash}
        onClick={() => setDeleting({ subIssues: stayingSubIssues(new Query(store), issues).length })}
      >
        Delete
      </Button>
      {deleting && (
        <DeleteIssueDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          title={`Delete ${issuesText(issues.length)}?`}
          count={issues.length}
          subIssues={deleting.subIssues}
          onConfirm={() => void send(deleteRequests(issues), 'Deleted')}
        />
      )}
    </>
  );
}
