/**
 * The favorites of a person as the app lists them (#699): in their order, each with the words and address of its
 * target. A favorite whose target is not in the local copy, that the person can't see, or that is an archived project
 * (F20: it leaves the navigation) is left out: the row holds only the kind and id of what they chose (sync-protocol.md, decision 67).
 */
import {
  compareFavorites,
  cycleLabel,
  type FavoriteKind,
  hasIssueNumber,
  type IssueStatus,
  type LabelColor,
  type SyncRow,
} from '@thrustq/shared';
import { selectDocument } from '../document/documents';
import { issueKey } from '../issue/issue-key';
import { routes } from '../routes';
import { selectIssueStatusRow } from '../status/team-statuses';
import {
  canSeeProject,
  type Query,
  selectSavedViews,
  selectTeamViews,
  selectVisibleTeams,
  selectWorkspaceRole,
} from '../store/query';

export type FavoriteEntry = {
  kind: FavoriteKind;
  targetId: string;
  label: string;
  /** What tells it apart from another with the same words: an issue's ID, a cycle's or a shared view's team. */
  detail: string | null;
  href: string;
  /** An issue's status, for its icon. */
  status: IssueStatus | null;
  /** The team's name and color for that status (#714), where this device has them. */
  statusName?: string;
  statusColor?: LabelColor | null;
  /** A team's Triage project has the inbox icon. */
  triage: boolean;
  /** A project's or a document's own icon and color. */
  look?: Pick<SyncRow<'project'>, 'icon' | 'color'>;
};

export function selectFavorites(query: Query, userId: string, workspace: string): FavoriteEntry[] {
  const rows = query
    .rows('favorite')
    .filter((row) => row.user_id === userId)
    .sort(compareFavorites);
  if (rows.length === 0) return [];
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const teams = selectVisibleTeams(query, userId);
  const visibleProject = (projectId: string) => {
    const project = query.row('project', projectId);
    return project && canSeeProject(query, project, userId, role) ? project : undefined;
  };
  const views = rows.some((row) => row.kind === 'view')
    ? new Map<string, { name: string; team: string | null }>([
        ...selectSavedViews(query, userId).map(({ id, name }) => [id, { name, team: null }] as const),
        ...selectTeamViews(query, userId).map(
          ({ view, team }) => [view.id, { name: view.name, team: team.name }] as const,
        ),
      ])
    : null;

  return rows.flatMap(({ kind, target_id: targetId }): FavoriteEntry[] => {
    const entry = { kind, targetId, detail: null, status: null, triage: false };
    if (kind === 'issue') {
      const issue = query.row('issue', targetId);
      const project = issue && visibleProject(issue.project_id);
      if (!issue || !project) return [];
      const key = issueKey(project.prefix, issue);
      const href = routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id);
      const row = selectIssueStatusRow(query, issue);
      const team = row && { statusName: row.name, statusColor: row.color };
      return [{ ...entry, ...team, label: issue.title, detail: key, status: issue.status, href }];
    }
    if (kind === 'project') {
      const project = visibleProject(targetId);
      if (!project || project.archived_at !== null) return [];
      const triage = teams.some((team) => team.default_project_id === project.id);
      const look = { icon: project.icon, color: project.color };
      return [{ ...entry, label: project.name, triage, look, href: routes.project(workspace, project.prefix) }];
    }
    if (kind === 'view') {
      const view = views?.get(targetId);
      if (!view) return [];
      return [{ ...entry, label: view.name, detail: view.team, href: routes.view(workspace, targetId) }];
    }
    if (kind === 'document') {
      const document = selectDocument(query, userId, targetId);
      if (!document) return [];
      const look = { icon: document.icon, color: document.color };
      return [{ ...entry, label: document.title, look, href: routes.document(workspace, targetId) }];
    }
    if (kind === 'initiative') {
      const initiative = role === 'guest' ? undefined : query.row('initiative', targetId);
      if (!initiative) return [];
      const look = { icon: initiative.icon, color: initiative.color };
      return [{ ...entry, label: initiative.name, look, href: routes.initiative(workspace, targetId) }];
    }
    const cycle = query.row('cycle', targetId);
    const team = cycle && teams.find((candidate) => candidate.id === cycle.team_id);
    if (!cycle || !team) return [];
    const href = routes.cycle(workspace, team.id, cycle.number);
    return [{ ...entry, label: cycleLabel(cycle), detail: team.name, href }];
  });
}
