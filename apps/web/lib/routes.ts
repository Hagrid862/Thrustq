/**
 * The addresses of the signed-in app (#169). Every link is built here, so a route moves in one place. The
 * table is in `apps/web/README.md`; `routes.test.ts` checks that each pattern has its page in `app/`.
 *
 * Everything sits under the workspace slug, so links stay client-neutral and stable (ADR 0001, rule 7):
 * `/{workspace}/issue/WEB-42` opens the same issue on the web and, later, in the apps.
 */

/** `workspace.slug` (data model): lower case, digits and hyphens, 1 to 40 characters, fixed at creation. */
const slugPattern = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * First path segments the web app uses for itself. A workspace with one of these slugs could not be reached,
 * so creating a workspace must refuse them (the slug rule of #85 has to include this list).
 */
export const reservedSlugs: readonly string[] = ['api', 'dev', 'sign-in', '_next'];

export function isWorkspaceSlug(value: string): boolean {
  return slugPattern.test(value) && !reservedSlugs.includes(value);
}

/** `WEB-42`: a project prefix (2 to 5 capitals, D15) and the issue number. */
const issueKeyPattern = /^[A-Z]{2,5}-[1-9][0-9]*$/;
/** The issue's UUID, the address that never changes (data model, "Issue by URL"). */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** An issue address names it by its ID (`WEB-42`) or by its UUID. Anything else is Not found. */
export function isIssueRef(value: string): boolean {
  return issueKeyPattern.test(value) || uuidPattern.test(value);
}

/** A team address names it by its UUID: teams have no slug. */
export function isTeamId(value: string): boolean {
  return uuidPattern.test(value);
}

/** A project prefix as it appears in addresses: the same capitals as in the issue ID. */
export function isProjectPrefix(value: string): boolean {
  return /^[A-Z]{2,5}$/.test(value);
}

const segment = encodeURIComponent;

/** Builders for every page of the shell. Arguments are raw values; each is encoded once, here. */
export const routes = {
  /** The workspace root. It sends the person on to My issues, the start page. */
  workspace: (workspace: string) => `/${segment(workspace)}`,
  myIssues: (workspace: string) => `/${segment(workspace)}/my-issues`,
  team: (workspace: string, teamId: string) => `/${segment(workspace)}/team/${segment(teamId)}`,
  teamSettings: (workspace: string, teamId: string) => `/${segment(workspace)}/team/${segment(teamId)}/settings`,
  project: (workspace: string, prefix: string) => `/${segment(workspace)}/project/${segment(prefix)}`,
  projectSettings: (workspace: string, prefix: string) => `/${segment(workspace)}/project/${segment(prefix)}/settings`,
  issue: (workspace: string, issue: string) => `/${segment(workspace)}/issue/${segment(issue)}`,
  /** Workspace settings: the name (#224). Members is its own page beside it (#95). */
  settings: (workspace: string) => `/${segment(workspace)}/settings`,
  members: (workspace: string) => `/${segment(workspace)}/settings/members`,
} as const;

export type RouteName = keyof typeof routes;

/**
 * The route table: each builder's path pattern under `app/(app)/`, as Next names the folders. The README
 * shows the same table; the test keeps both honest.
 */
export const routePatterns: Record<RouteName, string> = {
  workspace: '/[workspace]',
  myIssues: '/[workspace]/my-issues',
  team: '/[workspace]/team/[teamId]',
  teamSettings: '/[workspace]/team/[teamId]/settings',
  project: '/[workspace]/project/[prefix]',
  projectSettings: '/[workspace]/project/[prefix]/settings',
  issue: '/[workspace]/issue/[issue]',
  settings: '/[workspace]/settings',
  members: '/[workspace]/settings/members',
};
