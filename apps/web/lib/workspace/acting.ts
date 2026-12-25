import { api } from '../api/client';
import { readIdentityHint, workspacesOf } from '../sync/identity-hint';

/**
 * The request options that say which workspace an online-only settings request is about (#716): the one whose address
 * is on screen. Spread them into the `api` call. Nothing on a page of no workspace: the API then takes the person's
 * only workspace, and refuses (400) rather than pick one of several.
 */
export async function inWorkspace(): Promise<{ query?: { workspace_id: string } }> {
  const slug = typeof window === 'undefined' ? '' : window.location.pathname.split('/')[1];
  if (!slug) return {};
  const id =
    readIdentityHint(slug)?.workspaceId ??
    // A page opened before anything was remembered here.
    workspacesOf(await api('get', '/api/auth/me')).find((workspace) => workspace.slug === slug)?.id;
  return id ? { query: { workspace_id: id } } : {};
}
