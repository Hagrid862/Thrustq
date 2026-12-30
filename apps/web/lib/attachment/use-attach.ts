'use client';

import { useCallback } from 'react';
import { safeReportError } from '../report-error';
import { toast } from '../toast';
import type { AttachmentTarget } from './upload';

/** Sends a file and gives the Markdown for it, or `null` when it failed and the person was told. */
export type AttachFile = (file: File) => Promise<string | null>;

/** What the editor adds files with (#701). `undefined` without a target: the editor then takes no files. */
export function useAttach(target: {
  issueId?: string;
  documentId?: string;
  workspaceId?: string;
}): AttachFile | undefined {
  const { issueId, documentId, workspaceId } = target;
  const attach = useCallback(
    async (file: File) => {
      try {
        const { uploadAttachment } = await import('./upload');
        const where: AttachmentTarget = issueId
          ? { issueId }
          : documentId
            ? { documentId }
            : { workspaceId: workspaceId as string };
        const outcome = await uploadAttachment(where, file);
        if (outcome.kind === 'done') return outcome.markdown;
        toast(outcome.message, { kind: 'rollback' });
      } catch (error) {
        // The code itself didn't load.
        safeReportError(error);
        toast('Couldn’t attach the file. Check your connection and try again.', { kind: 'rollback' });
      }
      return null;
    },
    [issueId, documentId, workspaceId],
  );
  return issueId || documentId || workspaceId ? attach : undefined;
}
