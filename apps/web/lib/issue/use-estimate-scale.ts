'use client';

import type { EstimateScale } from '@thrustq/shared';
import { useQuery, useRow } from '../store';

/** The estimate scale of the team that owns a project; `none` while estimates are off or the rows aren't there. */
export function useEstimateScale(projectId: string | null | undefined): EstimateScale {
  const project = useRow('project', projectId);
  const team = useRow('team', project?.team_id);
  return team?.estimate_scale ?? 'none';
}

/** The one scale the teams of all these projects use, else `none`: several issues take a value only then. */
export function useSharedEstimateScale(projectIds: readonly string[]): EstimateScale {
  return useQuery(`shared-estimate-scale:${projectIds.join(',')}`, (query) => {
    const [first, ...others] = projectIds.map((id) => {
      const teamId = query.row('project', id)?.team_id;
      return (teamId ? query.row('team', teamId)?.estimate_scale : undefined) ?? 'none';
    });
    return first !== undefined && others.every((scale) => scale === first) ? first : 'none';
  });
}

/** Whether the team of any of these issues estimates. */
export function useAnyEstimates(issueIds: readonly string[]): boolean {
  return useQuery(`any-estimates:${issueIds.join(',')}`, (query) =>
    issueIds.some((id) => {
      const project = query.row('project', query.row('issue', id)?.project_id ?? '');
      const scale = project ? query.row('team', project.team_id)?.estimate_scale : undefined;
      return scale !== undefined && scale !== 'none';
    }),
  );
}

/** Whether any team the person sees uses estimates. */
export function useEstimatesInUse(): boolean {
  return useQuery('estimates-in-use', (query) => {
    for (const team of query.rows('team')) if (team.estimate_scale !== 'none') return true;
    return false;
  });
}
