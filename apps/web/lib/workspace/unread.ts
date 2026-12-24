import { api } from '../api/client';

/** Unread Inbox items by workspace id (#716). Empty offline, and whenever the server can't tell. */
export async function readUnread(): Promise<ReadonlyMap<string, number>> {
  try {
    const { workspaces } = await api('get', '/api/notifications/unread');
    return new Map(workspaces.map((row) => [row.workspace_id, row.unread]));
  } catch {
    return new Map();
  }
}
