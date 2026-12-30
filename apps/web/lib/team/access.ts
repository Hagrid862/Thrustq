/**
 * Joining and leaving a team, and who a team is open to and sits under (#715). The rules are the server's
 * (docs/architecture/permissions.md); these mutations are online only. Plain TypeScript with no React.
 */
import type { TeamAccess } from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';

export type TeamAccessChange =
  | { name: 'team.join' }
  | { name: 'team.leave' }
  | { name: 'team.set_access'; access: TeamAccess }
  | { name: 'team.set_parent'; parentId: string | null };

/** What to say when the server didn't apply the change; `null` for an applied one and for one another tab sent. */
export function teamAccessFailureText(outcome: MutationOutcome, failed: string): string | null {
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status !== 'rejected') return failed;
  switch (outcome.code) {
    // The server's sentence says which rule ("Make its sub-teams private first").
    case 'invalid_team':
    case 'membership_invalid':
      return `${outcome.message}.`;
    case 'not_found':
      return 'This team no longer exists, or you can no longer see it.';
    case 'forbidden':
      return 'You can’t change this team.';
    default:
      return failed;
  }
}

/** Sends the change and waits for the server's answer: `null` when it was applied, else what to say. Never throws. */
export async function changeTeamAccess(
  engine: Pick<SyncEngine, 'mutate'>,
  teamId: string,
  change: TeamAccessChange,
): Promise<string | null> {
  const failed = 'Couldn’t change the team. Try again.';
  try {
    const { settled } = await (change.name === 'team.set_access'
      ? engine.mutate(change.name, { team_id: teamId, access: change.access })
      : change.name === 'team.set_parent'
        ? engine.mutate(change.name, { team_id: teamId, parent_id: change.parentId })
        : engine.mutate(change.name, { team_id: teamId }));
    return teamAccessFailureText(await settled, failed);
  } catch {
    return failed;
  }
}

export const TEAM_ACCESS_HINT: Readonly<Record<TeamAccess, string>> = {
  private: 'Only its members and workspace owners see it.',
  public: 'Everyone in the workspace except guests sees it and can join.',
};

/** What leaving takes away, for the confirmation. */
export function leaveTeamText(name: string, access: TeamAccess, hasSubTeams: boolean, owner: boolean): string {
  const lost = owner
    ? `You stop being a member of ${name}. As an owner you still see it.`
    : access === 'public'
      ? `${name} stays open to you. You lose access to its private projects, and issues you can no longer see are unassigned from you.`
      : `You lose access to ${name} and its projects, and its issues are unassigned from you.`;
  return hasSubTeams ? `${lost} You also leave its sub-teams.` : lost;
}
