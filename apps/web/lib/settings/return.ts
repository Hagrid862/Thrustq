/**
 * The page a person was on before they went to the settings, for "Back to app". Kept for the tab, per person and
 * workspace, so a reload on a settings page keeps it; sign-out and a check of the session that names someone else clear
 * it (`clearAppPages`). Without one (a settings address opened directly) it is My issues.
 */
import { routes } from '../routes';

const PREFIX = 'thrustq-app-page:';

const keyOf = (userId: string, workspace: string) => `${PREFIX}${userId}:${workspace}`;

/** A page of the settings: the person's, the workspace's and a team's under `/settings`, and a project's own. */
export function isSettingsPath(pathname: string | null, workspace: string): boolean {
  if (!pathname) return false;
  const home = routes.settings(workspace);
  if (pathname === home || pathname.startsWith(`${home}/`)) return true;
  const [, , area, prefix, page, ...more] = pathname.split('/');
  return area === 'project' && Boolean(prefix) && page === 'settings' && more.length === 0;
}

export function rememberAppPage(userId: string, workspace: string, href: string) {
  try {
    window.sessionStorage.setItem(keyOf(userId, workspace), href);
  } catch {
    // Storage is off: Back leads to My issues.
  }
}

export function lastAppPage(userId: string | null | undefined, workspace: string): string {
  try {
    const href = userId ? window.sessionStorage.getItem(keyOf(userId, workspace)) : null;
    // Only ever a page of this workspace.
    if (href?.startsWith(`${routes.workspace(workspace)}/`)) return href;
  } catch {
    // As above.
  }
  return routes.myIssues(workspace);
}

/** Forgets every kept page (sign-out), or every one but those of the person `keep` names (someone else signed in). */
export function clearAppPages(keep?: string): void {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX) && !(keep && key.startsWith(keyOf(keep, '')))) window.sessionStorage.removeItem(key);
    }
  } catch {
    // Blocked: nothing was kept either.
  }
}
