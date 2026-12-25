// Sending one file to the API (#701). Loaded when a file is first added (`use-attach.ts`): no page needs it before.

import { ATTACHMENT_MAX_BYTES, ATTACHMENT_NAME_HEADER, type Attachment, attachmentMarkdown } from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { safeReportError } from '../report-error';

/** Where the file goes: on an issue or a document, or, for an issue that isn't made yet, in the workspace. */
export type AttachmentTarget = { issueId: string } | { documentId: string } | { workspaceId: string };

export type UploadOutcome = { kind: 'done'; markdown: string } | { kind: 'failed'; message: string };

const MEGABYTES = ATTACHMENT_MAX_BYTES / 1024 / 1024;

function reason(error: unknown, subject: 'issue' | 'document'): string {
  if (!(error instanceof ApiRequestError)) {
    safeReportError(error);
    return 'Try again.';
  }
  switch (error.code) {
    case 'validation_failed':
      return `${error.issues[0]?.message ?? 'The server refused it'}.`;
    case 'network_error':
      return 'Connect to the internet and try again.';
    case 'not_found':
      // Made offline and not sent yet, or no longer the person's to see.
      return `The ${subject} isn’t on the server yet, or you can no longer see it.`;
    case 'conflict':
      return 'The project is archived.';
    case 'rate_limited':
    case 'service_unavailable':
      return 'Too many files at once. Try again in a moment.';
    default:
      safeReportError(error);
      return 'Try again.';
  }
}

/** Sends the file's bytes and name. Throws what the API client throws. */
export function sendAttachment(target: AttachmentTarget, file: File): Promise<Attachment> {
  const options = {
    file,
    headers: {
      'content-type': 'application/octet-stream',
      // A name that isn't well-formed Unicode can't be encoded: the file then gets a plain one.
      [ATTACHMENT_NAME_HEADER]: encodeURIComponent(file.name.toWellFormed()),
    },
  };
  if ('issueId' in target) return api('post', '/api/issues/{issueId}/attachments', { ...options, path: target });
  if ('documentId' in target) {
    return api('post', '/api/documents/{documentId}/attachments', { ...options, path: target });
  }
  return api('post', '/api/workspaces/{workspaceId}/attachments', { ...options, path: target });
}

/** Sends the file and gives the Markdown that puts it into a text. Never throws. */
export async function uploadAttachment(target: AttachmentTarget, file: File): Promise<UploadOutcome> {
  const failed = (why: string): UploadOutcome => ({
    kind: 'failed',
    message: `Couldn’t attach “${file.name}”. ${why}`,
  });
  if (file.size === 0) return failed('The file is empty.');
  if (file.size > ATTACHMENT_MAX_BYTES) return failed(`A file can be ${MEGABYTES} MB at most.`);
  try {
    const added = await sendAttachment(target, file);
    return { kind: 'done', markdown: attachmentMarkdown(added) };
  } catch (error) {
    return failed(reason(error, 'documentId' in target ? 'document' : 'issue'));
  }
}
