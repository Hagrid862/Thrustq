import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome } from '../sync';
import { changeTeamAccess, leaveTeamText, teamAccessFailureText } from './access';

const rejected = (code: string, message = 'Make its sub-teams private first') =>
  ({ status: 'rejected', code, message }) as unknown as MutationOutcome;

const engine = (outcome: MutationOutcome) => ({
  mutate: vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(outcome) })),
});

describe('changeTeamAccess', () => {
  it('sends each change with its own arguments', async () => {
    const fake = engine({ status: 'applied', result: {} });
    await changeTeamAccess(fake, 't1', { name: 'team.join' });
    await changeTeamAccess(fake, 't1', { name: 'team.leave' });
    await changeTeamAccess(fake, 't1', { name: 'team.set_access', access: 'public' });
    await changeTeamAccess(fake, 't1', { name: 'team.set_parent', parentId: null });
    expect(fake.mutate.mock.calls).toEqual([
      ['team.join', { team_id: 't1' }],
      ['team.leave', { team_id: 't1' }],
      ['team.set_access', { team_id: 't1', access: 'public' }],
      ['team.set_parent', { team_id: 't1', parent_id: null }],
    ]);
  });

  it('gives the server’s sentence for a rule of sub-teams, and never throws', async () => {
    expect(await changeTeamAccess(engine(rejected('invalid_team')), 't1', { name: 'team.join' })).toBe(
      'Make its sub-teams private first.',
    );
    const broken = { mutate: vi.fn(async () => Promise.reject(new Error('queue'))) };
    expect(await changeTeamAccess(broken, 't1', { name: 'team.join' })).toBe('Couldn’t change the team. Try again.');
  });

  it('says nothing for a change that was applied or sent by another tab', () => {
    expect(teamAccessFailureText({ status: 'elsewhere' } as MutationOutcome, 'x')).toBeNull();
    expect(teamAccessFailureText(rejected('forbidden'), 'x')).toBe('You can’t change this team.');
  });
});

describe('leaveTeamText', () => {
  it('says what goes for a private team, a public one, an owner and a parent team', () => {
    expect(leaveTeamText('Web', 'private', false, false)).toContain('You lose access to Web');
    expect(leaveTeamText('Web', 'public', false, false)).toContain('Web stays open to you');
    expect(leaveTeamText('Web', 'private', false, true)).toContain('As an owner you still see it.');
    expect(leaveTeamText('Web', 'private', true, false)).toContain('You also leave its sub-teams.');
  });
});
