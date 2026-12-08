/**
 * Whether the browser's "back" would stay among the pages under `path` (one workspace). False on a page
 * opened directly from a link or an email, where "back" would leave the app.
 */
export function previousPageIsUnder(path: string): boolean {
  // The Navigation API, in every current browser; without it, treat the page as opened directly.
  const { navigation } = window as {
    navigation?: { currentEntry: { index: number } | null; entries: () => { url: string | null }[] };
  };
  const index = navigation?.currentEntry?.index ?? 0;
  const url = index > 0 ? navigation?.entries()[index - 1]?.url : null;
  if (!url) return false;
  const { pathname } = new URL(url);
  return pathname === path || pathname.startsWith(`${path}/`);
}
