import { NAME_MAX_LENGTH } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { id, rows } from '../local-db/testing';
import type { Person } from '../store';
import type { MutationOutcome, SyncEngine } from '../sync/engine';
import { addablePeople, renameTeam, renameTeamMessage, teamFailureText, teamRemovalImpactText } from './team-settings';

const TEAM = id('b1');

function engineAnswering(outcome: MutationOutcome | Error) {
  const mutate = vi.fn(async () => {
    if (outcome instanceof Error) throw outcome;
    return { mutationId: 'm1', settled: Promise.resolve(outcome) };
  });
  return { engine: { mutate } as unknown as Pick<SyncEngine, 'mutate'>, mutate };
}

const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

describe('renameTeam', () => {
  it('sends the trimmed name as team.rename and reports it renamed once applied', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    expect(await renameTeam(engine, TEAM, '  Platform ')).toEqual({ kind: 'renamed', name: 'Platform' });
    expect(mutate).toHaveBeenCalledWith('team.rename', { team_id: TEAM, name: 'Platform' });
  });

  it('sends nothing for a name that is not one', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    expect(await renameTeam(engine, TEAM, ' ')).toEqual({ kind: 'invalid-name', reason: 'empty' });
    expect(await renameTeam(engine, TEAM, 'a'.repeat(NAME_MAX_LENGTH + 1))).toEqual({
      kind: 'invalid-name',
      reason: 'too-long',
    });
    expect(mutate).not.toHaveBeenCalled();
  });

  it('tells a person who is no longer an owner, and takes a name the server refuses as unusable', async () => {
    expect(await renameTeam(engineAnswering(rejected('forbidden')).engine, TEAM, 'Web')).toEqual({ kind: 'not-owner' });
    expect(await renameTeam(engineAnswering(rejected('validation_failed')).engine, TEAM, 'Web')).toEqual({
      kind: 'invalid-name',
      reason: 'unusable',
    });
  });

  it('leaves the result to the other tab that sent it', async () => {
    expect(await renameTeam(engineAnswering({ status: 'elsewhere' }).engine, TEAM, 'Web')).toEqual({
      kind: 'elsewhere',
    });
  });

  it('fails for any other refusal, a dropped mutation or a queue that could not be written', async () => {
    expect(await renameTeam(engineAnswering(rejected('not_found')).engine, TEAM, 'Web')).toEqual({ kind: 'failed' });
    expect(await renameTeam(engineAnswering({ status: 'dropped' }).engine, TEAM, 'Web')).toEqual({ kind: 'failed' });
    expect(await renameTeam(engineAnswering(new Error('storage')).engine, TEAM, 'Web')).toEqual({ kind: 'failed' });
  });
});

describe('renameTeamMessage', () => {
  it('says what to do for each outcome that keeps the person on the form', () => {
    expect(renameTeamMessage({ kind: 'invalid-name', reason: 'empty' })).toBe('Enter a name for the team.');
    expect(renameTeamMessage({ kind: 'invalid-name', reason: 'too-long' })).toBe(
      `Use ${NAME_MAX_LENGTH} characters or fewer.`,
    );
    expect(renameTeamMessage({ kind: 'invalid-name', reason: 'unusable' })).toBe(
      "This name can't be used. Enter a different one.",
    );
    expect(renameTeamMessage({ kind: 'not-owner' })).toBe('Only owners and admins can rename a team.');
    expect(renameTeamMessage({ kind: 'failed' })).toBe("Couldn't rename the team. Try again.");
    expect(renameTeamMessage({ kind: 'renamed', name: 'Web' })).toBeUndefined();
    expect(renameTeamMessage({ kind: 'elsewhere' })).toBeUndefined();
  });
});

describe('addablePeople', () => {
  const person = (userId: string, former = false): Person => ({
    user: rows.user(userId, userId),
    membership: rows.workspaceMember(id(`f${userId}`), userId),
    former,
  });

  it('leaves out the team’s members and former members of the workspace', () => {
    const a = id('a1');
    const b = id('a2');
    const c = id('a3');
    const d = id('a4');
    const result = addablePeople([person(a), person(b), person(c), person(d, true)], new Set([b]));
    expect(result.map((p) => p.user.id)).toEqual([a, c]);
  });
});

describe('teamRemovalImpactText', () => {
  it('names the projects and the issues', () => {
    expect(teamRemovalImpactText('Ana', { lostProjects: 3, unassignedIssues: 12 })).toBe(
      'Ana will lose access to 3 projects of this team. 12 issues assigned to Ana will be unassigned.',
    );
  });

  it('uses the singular', () => {
    expect(teamRemovalImpactText('Ana', { lostProjects: 1, unassignedIssues: 1 })).toBe(
      'Ana will lose access to 1 project of this team. 1 issue assigned to Ana will be unassigned.',
    );
  });

  it('leaves out a part with nothing to say', () => {
    expect(teamRemovalImpactText('Ana', { lostProjects: 2, unassignedIssues: 0 })).toBe(
      'Ana will lose access to 2 projects of this team.',
    );
    expect(teamRemovalImpactText('Ana', { lostProjects: 0, unassignedIssues: 4 })).toBe(
      'Ana will no longer be a member of this team. 4 issues assigned to Ana will be unassigned.',
    );
  });

  it('says what removing does when nothing is lost (an owner sees every team)', () => {
    expect(teamRemovalImpactText('Ana', { lostProjects: 0, unassignedIssues: 0 })).toBe(
      'Ana will no longer be a member of this team. They keep access to everything they can already see.',
    );
  });
});

describe('teamFailureText', () => {
  it('says nothing for an applied change or one another tab sent', () => {
    expect(teamFailureText({ status: 'applied', result: {} }, 'Ana', 'add')).toBeNull();
    expect(teamFailureText({ status: 'elsewhere' }, 'Ana', 'remove')).toBeNull();
  });

  it('explains the refusals it knows', () => {
    expect(teamFailureText(rejected('membership_invalid'), 'Ana', 'add')).toBe('Ana is no longer in the workspace.');
    expect(teamFailureText(rejected('not_found'), 'Ana', 'remove')).toBe(
      'This team no longer exists, or you can no longer see it.',
    );
    expect(teamFailureText(rejected('forbidden'), 'Ana', 'add')).toBe(
      'Only owners and admins can change team members.',
    );
  });

  it('asks to try again for anything else', () => {
    expect(teamFailureText({ status: 'dropped' }, 'Ana', 'add')).toBe('Couldn’t add Ana to the team. Try again.');
    expect(teamFailureText(rejected('internal'), 'Ana', 'remove')).toBe('Couldn’t remove Ana. Try again.');
  });
});
