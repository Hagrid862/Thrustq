/**
 * The project settings page's rules that need no React (F5, F15, F20, #182): renaming, changing the access, the
 * members of a private project, archiving it (F20), and what each confirm dialog says. The people come from the synced rows; the impact of
 * going private from `POST /api/projects/{id}/access-impact`; the impact of removing a member is counted here, see
 * `removalImpactText`.
 */
import { NAME_MAX_LENGTH, nameSchema, type ProjectAccessImpact } from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';
import { nameProblem, type RenameOutcome } from '../workspace/rename-workspace';

type Engine = Pick<SyncEngine, 'mutate'>;

/** `renameProject`'s answers are the workspace rename's: a name that is not one, a refusal, another tab, a failure. */
export type RenameProjectOutcome = RenameOutcome;

/**
 * Renames the project with the online `project.rename` mutation (owners only) and waits for the server's answer: an
 * online mutation has no optimistic effect, so the page shows what the server decided. The prefix stays (D15). Checks
 * the name with the shared `nameSchema` first. Never throws.
 */
export async function renameProject(engine: Engine, projectId: string, input: string): Promise<RenameProjectOutcome> {
  const problem = nameProblem(input);
  if (problem) return { kind: 'invalid-name', reason: problem };
  const name = nameSchema.parse(input);
  try {
    const { settled } = await engine.mutate('project.rename', { project_id: projectId, name });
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
export function renameProjectMessage(outcome: RenameProjectOutcome): string | undefined {
  switch (outcome.kind) {
    case 'invalid-name':
      if (outcome.reason === 'empty') return 'Enter a name for the project.';
      if (outcome.reason === 'too-long') return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
      return "This name can't be used. Enter a different one.";
    case 'not-owner':
      return 'Only owners and admins can rename a project.';
    case 'failed':
      return "Couldn't rename the project. Try again.";
    default:
      return undefined;
  }
}

/** Sends `project.set_access`. `memberIds` (who stays) count only when going private. Never throws. */
export async function setProjectAccess(
  engine: Engine,
  projectId: string,
  request: { access: 'public' } | { access: 'private'; memberIds: readonly string[] },
): Promise<MutationOutcome> {
  try {
    const handle = await engine.mutate(
      'project.set_access',
      request.access === 'private'
        ? { project_id: projectId, access: 'private', member_ids: [...new Set(request.memberIds)] }
        : { project_id: projectId, access: 'public' },
    );
    return await handle.settled;
  } catch {
    return { status: 'dropped' };
  }
}

/** Sends `project.archive` (online, owners only). Never throws. */
export async function archiveProject(engine: Engine, projectId: string): Promise<MutationOutcome> {
  try {
    const handle = await engine.mutate('project.archive', { project_id: projectId });
    return await handle.settled;
  } catch {
    return { status: 'dropped' };
  }
}

/** Sends `project_member.add`. Never throws. */
export async function addProjectMember(engine: Engine, projectId: string, userId: string): Promise<MutationOutcome> {
  try {
    const handle = await engine.mutate('project_member.add', { project_id: projectId, user_id: userId });
    return await handle.settled;
  } catch {
    return { status: 'dropped' };
  }
}

/** Sends `project_member.remove`. Never throws. */
export async function removeProjectMember(engine: Engine, projectId: string, userId: string): Promise<MutationOutcome> {
  try {
    const handle = await engine.mutate('project_member.remove', { project_id: projectId, user_id: userId });
    return await handle.settled;
  } catch {
    return { status: 'dropped' };
  }
}

/** The team's people who are not yet listed in the project, by the order given: the Add member picker. */
export function addableToProject<User extends { id: string }>(
  teamUsers: readonly User[],
  memberIds: ReadonlySet<string>,
): User[] {
  return teamUsers.filter((user) => !memberIds.has(user.id));
}

const plural = (count: number, one: string, other: string) => `${count} ${count === 1 ? one : other}`;

/** "Ana", "Ana and Ben", "Ana, Ben and Cal", "Ana, Ben and 3 others": who the sentence is about. */
export function nameList(names: readonly string[]): string {
  if (names.length <= 3) {
    return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`;
}

/**
 * The body of the make private dialog (F5): "Ana and Ben will lose access to Web. 12 issues assigned to them will be
 * unassigned." from the numbers `POST /api/projects/{id}/access-impact` answered. `names` are the people in
 * `lostAccessUserIds`, in the same order. When nobody loses access, it says so.
 */
export function accessImpactText(projectName: string, names: readonly string[], impact: ProjectAccessImpact): string {
  const lost =
    names.length > 0
      ? `${nameList(names)} will lose access to ${projectName}.`
      : `Nobody loses access to ${projectName}. Only the people you picked and the owners will see it.`;
  const issues =
    impact.unassignedIssues > 0
      ? ` ${plural(impact.unassignedIssues, 'issue', 'issues')} assigned to ${
          names.length === 1 ? names[0] : 'them'
        } will be unassigned.`
      : '';
  return lost + issues;
}

/**
 * The body of the remove dialog for a member of a private project (F15, step 1): "Ana will lose access to Web. 3 issues
 * assigned to Ana will be unassigned." `assignedIssues` is the number
 * `GET /api/projects/{id}/members/{userId}/removal-impact` answered, which counts every issue; with no connection it is
 * the count in the local copy, which may miss issues (#182). D9 unassigns exactly the issues assigned to someone who
 * can no longer see the project. An owner keeps seeing every project, so removing one from the list changes nothing for
 * them.
 */
export function removalImpactText(
  name: string,
  projectName: string,
  person: { owner: boolean; assignedIssues: number },
): string {
  if (person.owner) {
    return `${name} is an owner and keeps access to ${projectName}. They will no longer be listed as a member, and none of their issues are unassigned.`;
  }
  const issues =
    person.assignedIssues > 0
      ? ` ${plural(person.assignedIssues, 'issue', 'issues')} assigned to ${name} will be unassigned.`
      : '';
  return `${name} will lose access to ${projectName}.${issues}`;
}

type Action = 'access' | 'add' | 'remove' | 'archive';

/**
 * What to tell the person when the server didn't apply their change. `null` for an applied one, and for one another
 * tab sent: its tab showed the notice. Text per rejection code, no blame, no exclamation mark (glossary).
 */
export function projectFailureText(outcome: MutationOutcome, name: string, action: Action): string | null {
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status === 'rejected') {
    switch (outcome.code) {
      case 'not_found':
        return 'This project no longer exists, or you can no longer see it.';
      case 'forbidden':
        return 'Only owners and admins can change a project.';
      case 'triage_project':
        return action === 'archive' ? 'The Triage project can’t be archived.' : 'The Triage project is always public.';
      case 'membership_invalid':
        if (action === 'access') return 'Someone you picked is no longer in the team. Check the list and try again.';
        if (action === 'add') return `${name} is no longer in the team, or the project is public now.`;
        return 'This project is public now. It has no member list.';
      default:
        break;
    }
  }
  switch (action) {
    case 'access':
      return `Couldn’t change who can see ${name}. Try again.`;
    case 'add':
      return `Couldn’t add ${name} to the project. Try again.`;
    case 'remove':
      return `Couldn’t remove ${name}. Try again.`;
    case 'archive':
      return `Couldn’t archive ${name}. Try again.`;
  }
}
