'use client';

import { useQuery } from '../store';
import { projectLabel, sharedProjectNames } from './labels';

/** `projectLabel` over every project of the local copy. */
export function useProjectLabel(): (project: { name: string; team_id: string }) => string {
  const shared = useQuery('shared-project-names', (query) => sharedProjectNames(query.rows('project')));
  const teams = useQuery('project-team-names', (query) =>
    Object.fromEntries(query.rows('team').map((team) => [team.id, team.name])),
  );
  return (project) => projectLabel(project, shared, teams[project.team_id]);
}
