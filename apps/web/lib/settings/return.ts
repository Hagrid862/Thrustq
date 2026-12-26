/**
 * The page a person was on before they went to Settings, for "Back to app". Kept in memory, per workspace: after a
 * reload on a settings page there is none, and Back leads to My issues. Only the browser writes it (from an effect),
 * so the server's copy stays empty.
 */
import { routes } from '../routes';

const pages = new Map<string, string>();

export function rememberAppPage(workspace: string, href: string) {
  pages.set(workspace, href);
}

export function lastAppPage(workspace: string): string {
  return pages.get(workspace) ?? routes.myIssues(workspace);
}

/** For tests. */
export function forgetAppPages() {
  pages.clear();
}
