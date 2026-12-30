/**
 * The page a person was on before they went to the settings, for "Back to app". Kept for the tab, per workspace, so a
 * reload on a settings page keeps it. Without one (a settings address opened directly) it is My issues.
 */
import { routes } from '../routes';

const keyOf = (workspace: string) => `thrustq-app-page:${workspace}`;

/** A page of the settings: the person's, the workspace's and a team's under `/settings`, and a project's own. */
export function isSettingsPath(pathname: string | null, workspace: string): boolean {
  if (!pathname) return false;
  const home = routes.settings(workspace);
  if (pathname === home || pathname.startsWith(`${home}/`)) return true;
  const [, , area, prefix, page, ...more] = pathname.split('/');
  return area === 'project' && Boolean(prefix) && page === 'settings' && more.length === 0;
}

export function rememberAppPage(workspace: string, href: string) {
  try {
    sessionStorage.setItem(keyOf(workspace), href);
  } catch {
    // Storage is off: Back leads to My issues.
  }
}

export function lastAppPage(workspace: string): string {
  try {
    const href = sessionStorage.getItem(keyOf(workspace));
    // Only ever a page of this workspace.
    if (href?.startsWith(`${routes.workspace(workspace)}/`)) return href;
  } catch {
    // As above.
  }
  return routes.myIssues(workspace);
}
