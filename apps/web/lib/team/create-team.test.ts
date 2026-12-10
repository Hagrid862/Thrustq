import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome } from '../sync/engine';
import {
  createTeam,
  nameMessage,
  prefixMessage,
  prefixTakenMessage,
  proposePrefix,
  suggestPrefix,
} from './create-team';

const free = () => undefined;

function engineAnswering(outcome: MutationOutcome | Error) {
  const mutate = vi.fn(async () => {
    if (outcome instanceof Error) throw outcome;
    return { mutationId: 'm', settled: Promise.resolve(outcome) };
  });
  return { engine: { mutate } as never, mutate };
}

describe('proposePrefix', () => {
  it('takes the first three letters of the name, in capitals', () => {
    expect(proposePrefix('Web')).toBe('WEB');
    expect(proposePrefix('Web Platform')).toBe('WEB');
    expect(proposePrefix('mobile apps')).toBe('MOB');
  });

  it('ignores accents, digits and punctuation', () => {
    expect(proposePrefix('Éclair 42')).toBe('ECL');
    expect(proposePrefix('R&D')).toBe('RD');
  });

  it('proposes nothing while the name has fewer than two letters', () => {
    expect(proposePrefix('')).toBe('');
    expect(proposePrefix('A')).toBe('');
    expect(proposePrefix('12 !')).toBe('');
  });
});

describe('suggestPrefix', () => {
  it('prefers a longer start of the name, then a shorter one', () => {
    expect(suggestPrefix('Web Platform', (prefix) => (prefix === 'WEBP' ? 'x' : undefined))).toBe('WEBPL');
    expect(suggestPrefix('Web Platform', free)).toBe('WEBP');
    expect(suggestPrefix('Web', (prefix) => (prefix.length > 2 ? 'x' : undefined))).toBe('WE');
  });

  it('falls back to initials and the first two letters with a later letter', () => {
    const taken = new Set(['WEBP', 'WEBPL', 'WE']);
    expect(suggestPrefix('Web Platform', (prefix) => (taken.has(prefix) ? 'x' : undefined))).toBe('WP');
    taken.add('WP');
    expect(suggestPrefix('Web Platform', (prefix) => (taken.has(prefix) ? 'x' : undefined))).toBe('WEB');
  });

  it('only gives letters, 2 to 5 of them, and nothing when every try is used', () => {
    expect(suggestPrefix('Web Platform', free)).toMatch(/^[A-Z]{2,5}$/);
    expect(suggestPrefix('Web', () => 'used')).toBeUndefined();
    expect(suggestPrefix('1', free)).toBeUndefined();
  });
});

describe('messages', () => {
  it('names who holds a taken prefix', () => {
    expect(prefixTakenMessage('WEB', 'Web Platform')).toBe('WEB is already used by Web Platform.');
  });

  it('asks for a name, within the limit', () => {
    expect(nameMessage('Web')).toBeUndefined();
    expect(nameMessage('   ')).toBe('Enter a name.');
    expect(nameMessage('x'.repeat(81))).toBe('Use 80 characters or fewer.');
  });

  it('asks for 2 to 5 letters', () => {
    expect(prefixMessage('WEB')).toBeUndefined();
    expect(prefixMessage('W')).toBe('Use 2–5 letters, A to Z.');
    expect(prefixMessage('WEBSITE')).toBe('Use 2–5 letters, A to Z.');
    expect(prefixMessage('W3B')).toBe('Use 2–5 letters, A to Z.');
    expect(prefixMessage('web')).toBe('Use 2–5 letters, A to Z.');
  });
});

describe('createTeam', () => {
  it('sends the online team.create mutation with the team and its Triage project, and no members', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    const outcome = await createTeam({ name: ' Web Platform ', prefix: 'web' }, { engine, holder: free });
    expect(outcome).toEqual({ kind: 'created', prefix: 'WEB' });
    expect(mutate).toHaveBeenCalledWith('team.create', {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'Web Platform',
      default_project: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), prefix: 'WEB' },
      member_ids: [],
    });
    const args = (mutate.mock.calls[0] as unknown as [string, { id: string; default_project: { id: string } }])[1];
    expect(args.id).not.toBe(args.default_project.id);
  });

  it('refuses an empty or too long name and a bad prefix without sending anything', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    const options = { engine, holder: free };
    expect(await createTeam({ name: ' ', prefix: 'WEB' }, options)).toEqual({ kind: 'invalid-name', reason: 'empty' });
    expect(await createTeam({ name: 'x'.repeat(81), prefix: 'WEB' }, options)).toEqual({
      kind: 'invalid-name',
      reason: 'too-long',
    });
    expect(await createTeam({ name: 'Web', prefix: 'W' }, options)).toEqual({ kind: 'invalid-prefix' });
    expect(mutate).not.toHaveBeenCalled();
  });

  it('finds a taken prefix in the local copy before sending, naming who has it', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    const holder = (prefix: string) => (prefix === 'WEB' ? 'Web Platform' : undefined);
    expect(await createTeam({ name: 'Web', prefix: 'WEB' }, { engine, holder })).toEqual({
      kind: 'prefix-taken',
      message: 'WEB is already used by Web Platform.',
    });
    expect(mutate).not.toHaveBeenCalled();
  });

  it('shows the server taking the prefix first (another owner, another tab) with its sentence', async () => {
    const { engine } = engineAnswering({
      status: 'rejected',
      code: 'prefix_taken',
      message: 'WEB is already used by Web Platform',
    });
    expect(await createTeam({ name: 'Web', prefix: 'WEB' }, { engine, holder: free })).toEqual({
      kind: 'prefix-taken',
      message: 'WEB is already used by Web Platform.',
    });
  });

  it('reports every other refusal, drop, lost entry and failure for the dialog to word', async () => {
    const options = (outcome: MutationOutcome | Error) => ({ engine: engineAnswering(outcome).engine, holder: free });
    const input = { name: 'Web', prefix: 'WEB' };
    expect(await createTeam(input, options({ status: 'rejected', code: 'forbidden', message: 'Only owners' }))).toEqual(
      { kind: 'refused' },
    );
    expect(await createTeam(input, options({ status: 'dropped' }))).toEqual({ kind: 'failed' });
    expect(await createTeam(input, options({ status: 'elsewhere' }))).toEqual({ kind: 'elsewhere' });
    expect(await createTeam(input, options(new Error('queue write failed')))).toEqual({ kind: 'failed' });
  });
});
