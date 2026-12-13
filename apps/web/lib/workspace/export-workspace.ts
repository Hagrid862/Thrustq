/** Where the owner's export of the workspace is downloaded from (`GET /api/workspaces/{workspaceId}/export`, #133). */
export function exportUrl(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/export`;
}

/**
 * Starts the download: a click on a link to the endpoint, which answers an attachment. The browser saves the stream
 * to disk as it arrives, so a large workspace is never held in memory here, which `fetch` and a blob would do. The
 * session cookie goes with the request. A refusal (the person stopped being an owner, no connection) is the browser's
 * failed download; the button is not offered to anyone else, and is off while offline.
 */
export function startExport(workspaceId: string, doc: Document = document): void {
  const link = doc.createElement('a');
  link.href = exportUrl(workspaceId);
  link.download = '';
  link.rel = 'noopener';
  link.hidden = true;
  doc.body.append(link);
  link.click();
  link.remove();
}
