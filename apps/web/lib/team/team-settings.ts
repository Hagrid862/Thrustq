/**
 * The team settings page's rules that need no React (F4, F15, #180): renaming the team, who can be added, what the
 * remove dialog says and what a refused change tells the person. The people come from the synced rows; the impact of a
 * removal from the API.
 */
import { NAME_MAX_LENGTH, nameSchema, type TeamMemberRemovalImpact } from '@thrustq/shared';
import type { Person } from '../store';
import type { MutationOutcome, SyncEngine } from '../sync';
import { nameProblem, type RenameOutcome } from '../workspace/rename-workspace';

/** `renameTeam`'s answers are the workspace rename's: a name that is not one, a refusal, another tab, a failure. */
export type RenameTeamOutcome = RenameOutcome;

/**
 * Renames the team with the online `team.rename` mutation (owners only) and waits for the server's answer: an online
 * mutation has no optimistic effect, so the page shows what the server decided. The name is checked first with the
 * shared `nameSchema`. The Triage project's prefix stays (D21). Never throws.
 */
export async function renameTeam(
  engine: Pick<SyncEngine, 'mutate'>,
  teamId: string,
  input: string,
): Promise<RenameTeamOutcome> {
  const problem = nameProblem(input);
  if (problem) return { kind: 'invalid-name', reason: problem };
  const name = nameSchema.parse(input);
  try {
    const { settled } = await engine.mutate('team.rename', { team_id: teamId, name });
    const outcome = await settled;
    switch (outcome.status) {
      case 'applied':
        return { kind: 'renamed', name };
      case 'elsewhere':
        return { kind: 'elsewhere' };
      case 'rejected':
        if (outcome.code === 'forbidden') return { kind: 'not-owner' };
        if (outcome.code === 'validation_failed') return { kind: 'invalid-name', reason: 'unusable' };
        return { kind: 'failed' };
      default:
        return { kind: 'failed' };
    }
  } catch {
    return { kind: 'failed' };
  }
}

/** The message under the name field or the button for an outcome that keeps the person on the form. */
export function renameTeamMessage(outcome: RenameTeamOutcome): string | undefined {
  switch (outcome.kind) {
    case 'invalid-name':
      if (outcome.reason === 'empty') return 'Enter a name for the team.';
      if (outcome.reason === 'too-long') return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
      return "This name can't be used. Enter a different one.";
    case 'not-owner':
      return 'Only owners and admins can rename a team.';
    case 'failed':
      return "Couldn't rename the team. Try again.";
    default:
      return undefined;
  }
}

/**
 * The workspace's current members who are not in the team yet, by name (the Add member picker). `people` is the
 * workspace's current members; `memberIds` the user IDs of the team's members.
 */
export function addablePeople(people: readonly Person[], memberIds: ReadonlySet<string>): Person[] {
  return people.filter((person) => !person.former && !memberIds.has(person.user.id));
}

const plural = (count: number, one: string, other: string) => `${count} ${count === 1 ? one : other}`;

/**
 * The body of the remove dialog (F15, step 1): "Ana will lose access to 3 projects. 12 issues assigned to Ana will be
 * unassigned." A part with nothing to say is left out. Someone who loses nothing (an owner sees every team) is told
 * so, in place of an empty sentence.
 */
export function teamRemovalImpactText(name: string, impact: TeamMemberRemovalImpact): string {
  if (impact.lostProjects === 0 && impact.unassignedIssues === 0) {
    return `${name} will no longer be a member of this team. They keep access to everything they can already see.`;
  }
  const lost =
    impact.lostProjects > 0
      ? `${name} will lose access to ${plural(impact.lostProjects, 'project', 'projects')} of this team.`
      : `${name} will no longer be a member of this team.`;
  const issues =
    impact.unassignedIssues > 0
      ? ` ${plural(impact.unassignedIssues, 'issue', 'issues')} assigned to ${name} will be unassigned.`
      : '';
  return lost + issues;
}

type Action = 'add' | 'remove';

/**
 * What to tell the person when the server didn't apply their change. `null` for an applied one, and for one another
 * tab sent: its tab showed the notice. Text per rejection code, no blame, no exclamation mark (glossary).
 */
export function teamFailureText(outcome: MutationOutcome, name: string, action: Action): string | null {
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status === 'rejected') {
    switch (outcome.code) {
      case 'membership_invalid':
        return `${name} is no longer in the workspace.`;
      case 'not_found':
        return 'This team no longer exists, or you can no longer see it.';
      case 'forbidden':
        return 'Only owners and admins can change team members.';
      default:
        break;
    }
  }
  return action === 'add' ? `Couldn’t add ${name} to the team. Try again.` : `Couldn’t remove ${name}. Try again.`;
}
