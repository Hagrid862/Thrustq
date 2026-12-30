import {
  NAME_MAX_LENGTH,
  nameSchema,
  PROJECT_PREFIX_PATTERN,
  projectPrefixFromName,
  type TeamAccess,
} from '@thrustq/shared';
import { uuid7 } from '../local-db/uuid7';
import type { SyncEngine } from '../sync/engine';

/** What `createTeam` needs from the sync engine, so tests can pass a small fake. */
export type TeamMutator = Pick<SyncEngine, 'mutate'>;

/** Who holds a prefix: the name the dialog shows ("WEB is already used by Web Platform"). */
export type PrefixHolder = (prefix: string) => string | undefined;

/** Every answer the dialog can get, as it shows it. */
export type CreateTeamOutcome =
  /** The server applied it: `to` is the new team's Triage project, in the address. */
  | { kind: 'created'; prefix: string }
  | { kind: 'invalid-name'; reason: 'empty' | 'too-long' }
  | { kind: 'invalid-prefix' }
  /** D4: the prefix is used in the workspace. `message` names who has it. */
  | { kind: 'prefix-taken'; message: string }
  /** A rule of teams and sub-teams (#715). */
  | { kind: 'invalid-team'; message: string }
  /** The server refused for another reason (`forbidden`, `not_found`, ...). */
  | { kind: 'refused' }
  /** Given up or dropped by the engine (five internal errors, a purge). */
  | { kind: 'failed' }
  /**
   * Another tab pushed the mutation and its entry left the queue before this tab saw the result. Its effect, if it
   * was applied, arrives with the pull.
   */
  | { kind: 'elsewhere' };

/** The letters of a name the way a prefix is made from them: unaccented capitals, nothing else. */
function lettersOf(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
}

/**
 * The prefix proposed for a team name ("Web" → `WEB`), as the workspace's first one is (`projectPrefixFromName`).
 * Empty while the name has fewer than two letters: there is nothing to propose from.
 */
export function proposePrefix(name: string): string {
  return lettersOf(name).length >= 2 ? projectPrefixFromName(name) : '';
}

/**
 * A free prefix near the name, for the taken-prefix error ("Try WEBP"). Prefixes are letters only (2–5, D15), so no
 * numbers: longer and shorter starts of the name first, then the initials of its words, then the first two letters
 * with each later letter. `undefined` when every try is used.
 */
export function suggestPrefix(name: string, holder: PrefixHolder): string | undefined {
  const letters = lettersOf(name);
  const initials = lettersOf(
    name
      .trim()
      .split(/\s+/)
      .map((word) => lettersOf(word).slice(0, 1))
      .join(''),
  );
  const candidates = [
    letters.slice(0, 4),
    letters.slice(0, 5),
    letters.slice(0, 2),
    initials,
    ...[...letters.slice(2)].map((letter) => `${letters.slice(0, 2)}${letter}`),
    ...[...letters.slice(3)].map((letter) => `${letters.slice(0, 3)}${letter}`),
  ];
  return candidates.find((candidate) => PROJECT_PREFIX_PATTERN.test(candidate) && holder(candidate) === undefined);
}

/** The inline error of a taken prefix, naming who has it. */
export function prefixTakenMessage(prefix: string, holderName: string): string {
  return `${prefix} is already used by ${holderName}.`;
}

/** The message under the name field, or `undefined` when the name is fine. */
export function nameMessage(name: string): string | undefined {
  const parsed = nameSchema.safeParse(name);
  if (parsed.success) return undefined;
  return [...name.trim()].length > NAME_MAX_LENGTH ? `Use ${NAME_MAX_LENGTH} characters or fewer.` : 'Enter a name.';
}

/** The message under the prefix field, or `undefined` when the prefix is fine. */
export function prefixMessage(prefix: string): string | undefined {
  return PROJECT_PREFIX_PATTERN.test(prefix) ? undefined : 'Use 2–5 letters, A to Z.';
}

/**
 * Creates the team and its Triage project with the online `team.create` mutation (sync-protocol.md, "Workspace,
 * teams, projects, members (owners only, online)"): it goes through the queue and the push like any mutation, has no
 * optimistic apply, and the rows arrive with the pull after its result. Checks the name and prefix first, and the
 * prefix against the local copy (`holder`), so the usual taken-prefix error needs no round trip; the server decides
 * in the end (a team made meanwhile in another tab or by another owner). Never throws.
 *
 * `member_ids` is empty: the dialog does not add members (F4 step 2 is optional; members are added from team
 * settings, #95). `access` and `parentId` (#715) are sent only when they are not the defaults: private, no parent.
 */
export async function createTeam(
  input: { name: string; prefix: string; access?: TeamAccess; parentId?: string | null },
  options: { engine: TeamMutator; holder: PrefixHolder },
): Promise<CreateTeamOutcome> {
  const problem = nameMessage(input.name);
  if (problem) return { kind: 'invalid-name', reason: input.name.trim() === '' ? 'empty' : 'too-long' };
  const prefix = input.prefix.trim().toUpperCase();
  if (prefixMessage(prefix)) return { kind: 'invalid-prefix' };
  const holderName = options.holder(prefix);
  if (holderName !== undefined) return { kind: 'prefix-taken', message: prefixTakenMessage(prefix, holderName) };

  try {
    const { settled } = await options.engine.mutate('team.create', {
      id: uuid7(),
      name: input.name.trim(),
      default_project: { id: uuid7(), prefix },
      member_ids: [],
      ...(input.access === 'public' ? { access: input.access } : {}),
      ...(input.parentId ? { parent_id: input.parentId } : {}),
    });
    const outcome = await settled;
    switch (outcome.status) {
      case 'applied':
        return { kind: 'created', prefix };
      case 'elsewhere':
        return { kind: 'elsewhere' };
      case 'dropped':
        return { kind: 'failed' };
      default:
        // The server's message already names who has the prefix; it is English, for logs, but this one is the sentence.
        if (outcome.code === 'prefix_taken') return { kind: 'prefix-taken', message: `${outcome.message}.` };
        // The server's sentence says which rule of sub-teams it was (#715).
        if (outcome.code === 'invalid_team') return { kind: 'invalid-team', message: `${outcome.message}.` };
        return { kind: 'refused' };
    }
  } catch {
    // The arguments were refused by the shared schema, or the queue could not be written.
    return { kind: 'failed' };
  }
}
