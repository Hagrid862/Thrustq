/** Not `/api/…`, which has addresses of the same shape. */
const workspace = ':workspace((?!api/)[^/]+)';

/** Pages that moved into Settings: their old addresses, in bookmarks and messages, lead to the new ones. */
export const movedPages = [
  { source: `/${workspace}/labels`, destination: '/:workspace/settings/labels' },
  { source: `/${workspace}/templates`, destination: '/:workspace/settings/templates' },
  { source: `/${workspace}/teams`, destination: '/:workspace/settings/teams' },
  { source: `/${workspace}/team/:teamId/settings`, destination: '/:workspace/settings/teams/:teamId' },
];
