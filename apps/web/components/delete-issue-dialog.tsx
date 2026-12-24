'use client';

import { deleteWarning } from '../lib/issue/lifecycle';
import { ConfirmDialog } from './confirm-dialog';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Delete WEB-42?" or "Delete 3 issues?". */
  title: string;
  count: number;
  /** The sub-issues that stay behind. */
  subIssues: number;
  onConfirm: () => void;
};

/** The question before issues go to the trash (#697). */
export function DeleteIssueDialog({ open, onOpenChange, title, count, subIssues, onConfirm }: Props) {
  if (!open) return null;
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      tone="danger"
      title={title}
      confirmLabel={count === 1 ? 'Delete issue' : 'Delete issues'}
      onConfirm={onConfirm}
    >
      {deleteWarning(count, subIssues)}
    </ConfirmDialog>
  );
}
