/**
 * The addresses of the signed-in app (#169). Every link is built here, so a route moves in one place. The
 * table is in `apps/web/README.md`; `routes.test.ts` checks that each pattern has its page in `app/`.
 *
 * Everything sits under the workspace slug, so links stay client-neutral and stable (ADR 0001, rule 7):
 * `/{workspace}/issue/WEB-42` opens the same issue on the web and, later, in the apps.
 */

import { PROJECT_PREFIX_PATTERN, RESERVED_WORKSPACE_SLUGS, WORKSPACE_SLUG_PATTERN } from '@thrustq/shared';

/**
 * `workspace.slug` (data model) and the slugs the app uses for itself, both from `@thrustq/shared`, so creating
 * a workspace (`workspaceSlugSchema`) and reading the address can't drift apart.
 */
export function isWorkspaceSlug(value: string): boolean {
  return WORKSPACE_SLUG_PATTERN.test(value) && !RESERVED_WORKSPACE_SLUGS.includes(value);
}

/** `WEB-42`: a project prefix (2 to 5 capitals, D15) and the issue number. */
const issueKeyPattern = new RegExp(`^${PROJECT_PREFIX_PATTERN.source.slice(1, -1)}-[1-9][0-9]*$`);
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

/** A cycle's address names it by its number in the team (P1): a positive whole number, never written with a leading zero. */
export function isCycleNumber(value: string): boolean {
  return /^[1-9][0-9]{0,8}$/.test(value);
}

/** An initiative's address names it by its UUID: initiatives have no slug. */
export function isInitiativeId(value: string): boolean {
  return uuidPattern.test(value);
}

/** A saved view's address names it by its UUID too (F19). */
export function isSavedViewId(value: string): boolean {
  return uuidPattern.test(value);
}

/** A document's address names it by its UUID (#710). */
export function isDocumentId(value: string): boolean {
  return uuidPattern.test(value);
}

/** A project prefix as it appears in addresses: the same capitals as in the issue ID. */
export function isProjectPrefix(value: string): boolean {
  return PROJECT_PREFIX_PATTERN.test(value);
}

const segment = encodeURIComponent;

/** Another workspace for someone who has one (#716): the start page with its form, so outside the table below. */
export const createWorkspacePath = '/?new-workspace';

/** Builders for every page of the shell. Arguments are raw values; each is encoded once, here. */
export const routes = {
  /** The workspace root. It sends the person on to My issues, the start page. */
  workspace: (workspace: string) => `/${segment(workspace)}`,
  /** The person's notifications (P7 to P11, #436). */
  inbox: (workspace: string) => `/${segment(workspace)}/inbox`,
  myIssues: (workspace: string) => `/${segment(workspace)}/my-issues`,
  /** The archived issues, and the deleted ones that can still be restored (#697). */
  archive: (workspace: string) => `/${segment(workspace)}/archive`,
  trash: (workspace: string) => `/${segment(workspace)}/trash`,
  /** The workspace's labels and label groups (#697): every member has the page. */
  labels: (workspace: string) => `/${segment(workspace)}/settings/labels`,
  /** Issue templates and recurring issues (#703): every member has the page. */
  templates: (workspace: string) => `/${segment(workspace)}/settings/templates`,
  /** Charts over the issues (#711), and with `?view=dashboard` the ones a person kept: every member has the page. */
  insights: (workspace: string) => `/${segment(workspace)}/insights`,
  /** The documents of the workspace, its teams and projects (#710). `?team=` narrows it to one team. */
  documents: (workspace: string) => `/${segment(workspace)}/documents`,
  document: (workspace: string, documentId: string) => `/${segment(workspace)}/documents/${segment(documentId)}`,
  /** Every team the person can see, to join and leave (#715): every member has the page. */
  teams: (workspace: string) => `/${segment(workspace)}/settings/teams`,
  team: (workspace: string, teamId: string) => `/${segment(workspace)}/team/${segment(teamId)}`,
  teamSettings: (workspace: string, teamId: string) => `/${segment(workspace)}/settings/teams/${segment(teamId)}`,
  /** A team's triage queue (#708). */
  triage: (workspace: string, teamId: string) => `/${segment(workspace)}/team/${segment(teamId)}/triage`,
  /** A team's cycle by its number (P1, #427): its issues, list or board, with dates and progress. */
  cycle: (workspace: string, teamId: string, number: number) =>
    `/${segment(workspace)}/team/${segment(teamId)}/cycle/${segment(String(number))}`,
  /** A team's cycles, past, current and upcoming (#427). */
  cycles: (workspace: string, teamId: string) => `/${segment(workspace)}/team/${segment(teamId)}/cycles`,
  project: (workspace: string, prefix: string) => `/${segment(workspace)}/project/${segment(prefix)}`,
  projectSettings: (workspace: string, prefix: string) => `/${segment(workspace)}/project/${segment(prefix)}/settings`,
  /** A project's description, properties, milestones and updates (#696). */
  projectOverview: (workspace: string, prefix: string) => `/${segment(workspace)}/project/${segment(prefix)}/overview`,
  /** Every project the person can see, with sorting and filtering (#696). */
  projects: (workspace: string) => `/${segment(workspace)}/projects`,
  /** The workspace's initiatives (#709): every member has the page. */
  initiatives: (workspace: string) => `/${segment(workspace)}/initiatives`,
  /** An initiative: its properties, projects, timeline and updates (#709). */
  initiative: (workspace: string, initiativeId: string) => `/${segment(workspace)}/initiative/${segment(initiativeId)}`,
  /** The projects and milestones on a time axis, grouped by initiative (#709). */
  timeline: (workspace: string) => `/${segment(workspace)}/timeline`,
  /** Search issues and projects, with filters and recent searches (#706). `?q=` carries the words. */
  search: (workspace: string) => `/${segment(workspace)}/search`,
  issue: (workspace: string, issue: string) => `/${segment(workspace)}/issue/${segment(issue)}`,
  /** A saved view (F19, #129): personal, so the address only opens for the person who made it. */
  view: (workspace: string, viewId: string) => `/${segment(workspace)}/views/${segment(viewId)}`,
  /** Workspace settings: the name (#224) and, for every member, leaving it. Members is its own page beside it (#95). */
  settings: (workspace: string) => `/${segment(workspace)}/settings`,
  members: (workspace: string) => `/${segment(workspace)}/settings/members`,
  /** The person's own display name (#585): every member has the page. */
  profile: (workspace: string) => `/${segment(workspace)}/settings/profile`,
  /** The theme, kept in this browser: every member has the page. */
  appearance: (workspace: string) => `/${segment(workspace)}/settings/appearance`,
  /** Every shortcut, and the switch for the single-key ones: every member has the page. */
  keyboard: (workspace: string) => `/${segment(workspace)}/settings/keyboard`,
  /** Where the person is signed in (#700): their own sessions, so every member has the page. */
  sessions: (workspace: string) => `/${segment(workspace)}/settings/sessions`,
  /** The person's own API tokens (#404): not the workspace's, so every member has the page. */
  tokens: (workspace: string) => `/${segment(workspace)}/settings/tokens`,
  /** The workspace's webhooks, their delivery log, test events and redeliveries (#446): owners only. */
  webhooks: (workspace: string) => `/${segment(workspace)}/settings/webhooks`,
  /** The GitHub integration and the branch name format (#693): owners only. */
  github: (workspace: string) => `/${segment(workspace)}/settings/github`,
  /** Import of issues from GitHub and Linear (#57): owners only. */
  importIssues: (workspace: string) => `/${segment(workspace)}/settings/import`,
  /** The person's own notification switches for the workspace (#442): every member has the page. */
  notifications: (workspace: string) => `/${segment(workspace)}/settings/notifications`,
} as const;

/** Marks the project page a person lands on right after creating the workspace (F1 step 7). */
export const firstRunParam = 'first-run';

/** The Triage project's list in its first-run empty state, with the Create issue and Create project hints. */
export function firstRunPath(workspace: string, triagePrefix: string): string {
  return `${routes.project(workspace, triagePrefix)}?${firstRunParam}`;
}

export type RouteName = keyof typeof routes;

/**
 * The route table: each builder's path pattern under `app/(app)/`, as Next names the folders. The README
 * shows the same table; the test keeps both honest.
 */
export const routePatterns: Record<RouteName, string> = {
  workspace: '/[workspace]',
  inbox: '/[workspace]/inbox',
  myIssues: '/[workspace]/my-issues',
  archive: '/[workspace]/archive',
  trash: '/[workspace]/trash',
  labels: '/[workspace]/settings/labels',
  templates: '/[workspace]/settings/templates',
  insights: '/[workspace]/insights',
  documents: '/[workspace]/documents',
  document: '/[workspace]/documents/[documentId]',
  teams: '/[workspace]/settings/teams',
  team: '/[workspace]/team/[teamId]',
  teamSettings: '/[workspace]/settings/teams/[teamId]',
  triage: '/[workspace]/team/[teamId]/triage',
  cycle: '/[workspace]/team/[teamId]/cycle/[number]',
  cycles: '/[workspace]/team/[teamId]/cycles',
  project: '/[workspace]/project/[prefix]',
  projectSettings: '/[workspace]/project/[prefix]/settings',
  projectOverview: '/[workspace]/project/[prefix]/overview',
  projects: '/[workspace]/projects',
  initiatives: '/[workspace]/initiatives',
  initiative: '/[workspace]/initiative/[initiativeId]',
  timeline: '/[workspace]/timeline',
  search: '/[workspace]/search',
  issue: '/[workspace]/issue/[issue]',
  view: '/[workspace]/views/[viewId]',
  settings: '/[workspace]/settings',
  members: '/[workspace]/settings/members',
  profile: '/[workspace]/settings/profile',
  appearance: '/[workspace]/settings/appearance',
  keyboard: '/[workspace]/settings/keyboard',
  sessions: '/[workspace]/settings/sessions',
  tokens: '/[workspace]/settings/tokens',
  webhooks: '/[workspace]/settings/webhooks',
  github: '/[workspace]/settings/github',
  importIssues: '/[workspace]/settings/import',
  notifications: '/[workspace]/settings/notifications',
};
