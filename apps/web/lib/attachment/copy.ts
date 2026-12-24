// A duplicate gets files of its own (#701). A file belongs to one issue, so a copy that only linked to the original's
// would lose them with it. Loaded when an issue with files is duplicated.

import { attachmentIdsIn, attachmentPath } from '@thrustq/shared';
import { sendAttachment } from './upload';

const TIMEOUT_MS = 30_000;

/** The name the file is served under. */
function nameOf(response: Response): string {
  const encoded = /filename\*=UTF-8''([^;]+)/.exec(response.headers.get('content-disposition') ?? '')?.[1];
  try {
    return decodeURIComponent(encoded ?? 'file');
  } catch {
    return 'file';
  }
}

async function copyFile(id: string, workspaceId: string): Promise<string> {
  const response = await fetch(attachmentPath(id), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The file answered ${response.status}`);
  const file = new File([await response.blob()], nameOf(response));
  return (await sendAttachment({ workspaceId }, file)).id;
}

/**
 * Each description with the files it links to uploaded again, for `issue.create` to claim. A file that can't be copied
 * (offline, no room, not the person's to see) keeps its link to the original's, and `complete` is `false`.
 */
export async function copyAttachments<T extends { description?: string | undefined }>(
  copies: readonly T[],
  workspaceId: string,
): Promise<{ copies: T[]; complete: boolean }> {
  let complete = true;
  const made: T[] = [];
  for (const copy of copies) {
    let { description } = copy;
    for (const id of attachmentIdsIn(description ?? '')) {
      try {
        const added = await copyFile(id, workspaceId);
        description = description?.replace(new RegExp(attachmentPath(id), 'gi'), attachmentPath(added));
      } catch {
        complete = false;
      }
    }
    made.push(description === copy.description ? copy : { ...copy, description });
  }
  return { copies: made, complete };
}
