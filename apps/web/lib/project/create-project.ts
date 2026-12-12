import { uuid7 } from '../local-db/uuid7';
import type { SyncEngine } from '../sync/engine';
import { nameMessage, type PrefixHolder, prefixMessage, prefixTakenMessage } from '../team/create-team';

// The name and prefix rules, the proposal ("Web" → `WEB`) and the free-prefix suggestion are the team dialog's, so the
// two dialogs can't disagree about what a prefix is: `proposePrefix` and `suggestPrefix` are used from there.

/** What `createProject` needs from the sync engine, so tests can pass a small fake. */
export type ProjectMutator = Pick<SyncEngine, 'mutate'>;

export type ProjectAccess = 'public' | 'private';

/** Every answer the dialog can get, as it shows it. */
export type CreateProjectOutcome =
  /** The server applied it: `prefix` is the new project, in the address. */
  | { kind: 'created'; prefix: string }
  | { kind: 'invalid-name'; reason: 'empty' | 'too-long' }
  | { kind: 'invalid-prefix' }
  /** D4: the prefix is used in the workspace. `message` names who has it. */
  | { kind: 'prefix-taken'; message: string }
  /** D2: someone picked is no longer in the team (the server checks the list against the team). */
  | { kind: 'members-changed' }
  /** The server refused for another reason (`forbidden`, `not_found`, ...). */
  | { kind: 'refused' }
  /** Given up or dropped by the engine (five internal errors, a purge). */
  | { kind: 'failed' }
  /**
   * Another tab pushed the mutation and its entry left the queue before this tab saw the result. Its effect, if it
   * was applied, arrives with the pull.
   */
  | { kind: 'elsewhere' };

/**
 * Creates the project with the online `project.create` mutation (sync-protocol.md, "Workspace, teams, projects,
 * members (owners only, online)"): it goes through the queue and the push like any mutation and has no optimistic
 * apply. Checks the name and prefix first, and the prefix against the local copy (`holder`), so the usual taken-prefix
 * error needs no round trip; the server decides in the end. Never throws.
 *
 * `memberIds` count only for a private project (a public project has no member list, D20). The creator is not added
 * on their own: an owner sees every project without a membership (D20), and `project.create` doesn't make the
 * creator a member unless listed. So "Owner alone" is a private project with nobody listed.
 */
export async function createProject(
  input: { teamId: string; name: string; prefix: string; access: ProjectAccess; memberIds: readonly string[] },
  options: { engine: ProjectMutator; holder: PrefixHolder },
): Promise<CreateProjectOutcome> {
  const problem = nameMessage(input.name);
  if (problem) return { kind: 'invalid-name', reason: input.name.trim() === '' ? 'empty' : 'too-long' };
  const prefix = input.prefix.trim().toUpperCase();
  if (prefixMessage(prefix)) return { kind: 'invalid-prefix' };
  const holderName = options.holder(prefix);
  if (holderName !== undefined) return { kind: 'prefix-taken', message: prefixTakenMessage(prefix, holderName) };

  const base = { id: uuid7(), team_id: input.teamId, name: input.name.trim(), prefix };
  try {
    const { settled } = await options.engine.mutate(
      'project.create',
      input.access === 'private'
        ? { ...base, access: 'private', member_ids: [...new Set(input.memberIds)] }
        : { ...base, access: 'public' },
    );
    const outcome = await settled;
    switch (outcome.status) {
      case 'applied':
        return { kind: 'created', prefix };
      case 'elsewhere':
        return { kind: 'elsewhere' };
      case 'dropped':
        return { kind: 'failed' };
      default:
        if (outcome.code === 'prefix_taken') return { kind: 'prefix-taken', message: `${outcome.message}.` };
        return outcome.code === 'membership_invalid' ? { kind: 'members-changed' } : { kind: 'refused' };
    }
  } catch {
    // The arguments were refused by the shared schema, or the queue could not be written.
    return { kind: 'failed' };
  }
}
