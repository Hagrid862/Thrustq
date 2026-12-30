'use client';

import type { SyncRow } from '@thrustq/shared';
import { useRow, useTeamOfPerson } from '../store';
import { type SavedViewTarget, shareableTeamId } from './model';

/** A team a view can be shared with. */
export type ShareTeam = {
  id: string;
  name: string;
  /** The view is of a private project: only those of the team who can see it get the view. */
  privateProject: boolean;
};

type Of = Pick<SyncRow<'saved_view'>, 'scope' | 'project_id' | 'team_id'>;

/**
 * The team a view of this can be shared with: its own, or its project's. `null` for My issues, and for a team the person
 * would not find the view under (not theirs, and they don't own the workspace).
 */
export function useShareTeam(of: Of, userId: string): ShareTeam | null {
  const project = useRow('project', of.project_id);
  const team = useTeamOfPerson(shareableTeamId(of, project?.team_id ?? null) ?? '', userId);
  if (!team) return null;
  return { id: team.id, name: team.name, privateProject: project?.access === 'private' };
}

/** The same for a view that isn't saved yet. */
export function useShareTeamOfTarget(target: SavedViewTarget, userId: string): ShareTeam | null {
  return useShareTeam(
    {
      scope: target.scope,
      project_id: target.scope === 'project' ? target.projectId : null,
      team_id: target.scope === 'team' ? target.teamId : null,
    },
    userId,
  );
}

/** Who will see a shared view, for the dialog and the form. */
export function sharedAudience(team: Pick<ShareTeam, 'name' | 'privateProject'>): string {
  return team.privateProject ? `People in ${team.name} who can see this private project` : `Everyone in ${team.name}`;
}
