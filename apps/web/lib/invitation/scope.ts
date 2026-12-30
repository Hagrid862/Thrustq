'use client';

import { usePathname } from 'next/navigation';
import { useMemo } from 'react';
import { isProjectPrefix, isTeamId } from '../routes';
import { useQuery, useRow } from '../store';
import type { InviteScope } from './invite';

/** What the address says about the page: a team's or a project's own page or settings, else neither. */
export type PageTarget = { kind: 'workspace' } | { kind: 'team'; teamId: string } | { kind: 'project'; prefix: string };

/**
 * The team or project the address names (routes.ts): `/{workspace}/team/{id}`, `/{workspace}/settings/teams/{id}`,
 * and `/{workspace}/project/{prefix}[/settings]`. Every other page, an issue's included, belongs to the workspace (F2
 * step 1: "a team or a project on its pages and settings, otherwise the workspace").
 */
export function pageTarget(pathname: string | null): PageTarget {
  const [, , area, value, rest, ...more] = (pathname ?? '').split('/');
  if (area === 'settings' && value === 'teams' && rest !== undefined && more.length === 0 && isTeamId(rest))
    return { kind: 'team', teamId: rest };
  if (!value || more.length > 0 || (rest !== undefined && rest !== 'settings')) return { kind: 'workspace' };
  if (area === 'team' && isTeamId(value)) return { kind: 'team', teamId: value };
  if (area === 'project' && isProjectPrefix(value.toUpperCase()))
    return { kind: 'project', prefix: value.toUpperCase() };
  return { kind: 'workspace' };
}

/**
 * Where the Invite dialog sends people, from the page being shown. A team or project that isn't in the local copy
 * (a mistyped address) falls back to the workspace, as the page itself shows Not found.
 */
export function useInviteScope(): InviteScope {
  const target = pageTarget(usePathname());
  const prefix = target.kind === 'project' ? target.prefix : null;
  const project = useQuery(`project-by-prefix:${prefix}`, (query) => {
    const id = prefix ? query.lookup('projectByPrefix', prefix) : undefined;
    return id ? query.row('project', id) : undefined;
  });
  const team = useRow('team', target.kind === 'team' ? target.teamId : (project?.team_id ?? null));

  return useMemo<InviteScope>(() => {
    if (target.kind === 'project' && project && team) {
      // A team's Triage project is named "Triage", which says nothing outside the team.
      const projectName = team.default_project_id === project.id ? `${team.name} Triage` : project.name;
      return { kind: 'project', projectId: project.id, projectName, teamId: team.id, teamName: team.name };
    }
    if (target.kind === 'team' && team) return { kind: 'team', teamId: team.id, teamName: team.name };
    return { kind: 'workspace' };
  }, [target.kind, project, team]);
}
