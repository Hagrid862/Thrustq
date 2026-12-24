/**
 * The members page's rules that need no React (F15, D10): who the last owner is, what the remove dialog says and what
 * a refused change tells the person. The people come from the synced rows; the impact from the API.
 */
import { fold, type WorkspaceMemberRemovalImpact } from '@thrustq/shared';
import type { Person } from './store';
import type { MutationOutcome } from './sync';

export type WorkspaceRole = Person['membership']['role'];

export const roleLabel: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest',
};

/** Shown where a role change or a removal would leave the workspace without an owner (D10). */
export const LAST_OWNER_TEXT = 'A workspace needs at least one owner';

/** The user ID of the only current owner, read from the synced rows; `null` with two or more (or none in the copy). */
export function soleOwnerId(people: readonly Person[]): string | null {
  const owners = people.filter((person) => !person.former && person.membership.role === 'owner');
  return owners.length === 1 ? (owners[0]?.user.id ?? null) : null;
}

/**
 * The people whose name or email has `query` in it, whatever the case or the accents (`fold`, as the issue search
 * reads text). No query keeps everyone. The order stays.
 */
export function matchingPeople<T extends Pick<Person, 'user'>>(people: readonly T[], query: string): readonly T[] {
  const wanted = fold(query.trim());
  if (!wanted) return people;
  return people.filter(({ user }) => fold(user.name ?? '').includes(wanted) || fold(user.email).includes(wanted));
}

const plural = (count: number, one: string, other: string) => `${count} ${count === 1 ? one : other}`;

/**
 * The body of the remove dialog (F15, step 1): "Ana will lose access to 3 private projects. 12 issues assigned to Ana
 * will be unassigned." A part with nothing to say is left out; with nothing to lose in projects the first sentence
 * says what removing does.
 */
export function removalImpactText(name: string, impact: WorkspaceMemberRemovalImpact): string {
  const lost =
    impact.lostPrivateProjects > 0
      ? `${name} will lose access to ${plural(impact.lostPrivateProjects, 'private project', 'private projects')}.`
      : `${name} will lose access to this workspace.`;
  const issues =
    impact.unassignedIssues > 0
      ? ` ${plural(impact.unassignedIssues, 'issue', 'issues')} assigned to ${name} will be unassigned.`
      : '';
  return lost + issues;
}

type Action = 'role' | 'remove';

/**
 * What to tell the person when the server didn't apply their change. `null` for an applied one, and for one another
 * tab sent: its tab showed the notice. Text per rejection code, no blame, no exclamation mark (glossary).
 */
export function failureText(outcome: MutationOutcome, name: string, action: Action): string | null {
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status === 'rejected') {
    switch (outcome.code) {
      case 'last_owner':
        return `${LAST_OWNER_TEXT}.`;
      case 'membership_invalid':
      case 'not_found':
        return `${name} is no longer in the workspace.`;
      case 'forbidden':
        return 'Only owners and admins can change members.';
      default:
        break;
    }
  }
  return action === 'role' ? `Couldn’t change the role of ${name}. Try again.` : `Couldn’t remove ${name}. Try again.`;
}
