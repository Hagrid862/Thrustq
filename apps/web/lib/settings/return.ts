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

let focusAsked = false;

/**
 * Choosing Settings in the workspace menu takes the menu's button off the page with the app's sidebar, so focus would
 * fall to the document. The menu asks here, and the settings sidebar takes focus when it arrives.
 */
export function askSettingsFocus() {
  focusAsked = true;
}

export function settingsFocusAsked(): boolean {
  return focusAsked;
}

export function forgetSettingsFocus() {
  focusAsked = false;
}

/** For tests. */
export function forgetAppPages() {
  pages.clear();
  focusAsked = false;
}
