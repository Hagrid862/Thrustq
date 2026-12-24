import { NAME_MAX_LENGTH } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome, SyncEngine } from '../sync/engine';
import { nameProblem, type RenameOutcome, renameMessage, renameWorkspace } from './rename-workspace';

function engineAnswering(outcome: MutationOutcome | Error) {
  const mutate = vi.fn(async () => {
    if (outcome instanceof Error) throw outcome;
    return { mutationId: 'm1', settled: Promise.resolve(outcome) };
  });
  return { engine: { mutate } as unknown as Pick<SyncEngine, 'mutate'>, mutate };
}

const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

describe('nameProblem', () => {
  it('accepts a name and one with surrounding space', () => {
    expect(nameProblem('Acme')).toBeUndefined();
    expect(nameProblem('  Acme  ')).toBeUndefined();
    expect(nameProblem('a'.repeat(NAME_MAX_LENGTH))).toBeUndefined();
  });

  it('names what is wrong', () => {
    expect(nameProblem('')).toBe('empty');
    expect(nameProblem('   ')).toBe('empty');
    expect(nameProblem('a'.repeat(NAME_MAX_LENGTH + 1))).toBe('too-long');
    expect(nameProblem('Acme\u0000')).toBe('unusable');
  });
});

describe('renameWorkspace', () => {
  it('sends the trimmed name as the workspace.rename mutation and reports it renamed once applied', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    expect(await renameWorkspace(engine, '  Acme Labs ')).toEqual({ kind: 'renamed', name: 'Acme Labs' });
    expect(mutate).toHaveBeenCalledWith('workspace.rename', { name: 'Acme Labs' });
  });

  it('sends nothing for a name that is not one', async () => {
    const { engine, mutate } = engineAnswering({ status: 'applied', result: {} });
    expect(await renameWorkspace(engine, '  ')).toEqual({ kind: 'invalid-name', reason: 'empty' });
    expect(await renameWorkspace(engine, 'a'.repeat(81))).toEqual({ kind: 'invalid-name', reason: 'too-long' });
    expect(mutate).not.toHaveBeenCalled();
  });

  it('tells a person who is no longer an owner', async () => {
    const { engine } = engineAnswering(rejected('forbidden'));
    expect(await renameWorkspace(engine, 'Acme')).toEqual({ kind: 'not-owner' });
  });

  it('takes a name the server refuses as unusable', async () => {
    const { engine } = engineAnswering(rejected('validation_failed'));
    expect(await renameWorkspace(engine, 'Acme')).toEqual({ kind: 'invalid-name', reason: 'unusable' });
  });

  it('fails on any other refusal, a dropped mutation and a queue that could not be written', async () => {
    expect(await renameWorkspace(engineAnswering(rejected('not_found')).engine, 'Acme')).toEqual({ kind: 'failed' });
    expect(await renameWorkspace(engineAnswering({ status: 'dropped' }).engine, 'Acme')).toEqual({ kind: 'failed' });
    expect(await renameWorkspace(engineAnswering(new Error('storage full')).engine, 'Acme')).toEqual({
      kind: 'failed',
    });
  });

  it('leaves the answer to the other tab that sent it', async () => {
    const { engine } = engineAnswering({ status: 'elsewhere' });
    expect(await renameWorkspace(engine, 'Acme')).toEqual({ kind: 'elsewhere' });
  });
});

describe('renameMessage', () => {
  const message = (outcome: RenameOutcome) => renameMessage(outcome);

  it('says what to do for each outcome that keeps the person on the form', () => {
    expect(message({ kind: 'invalid-name', reason: 'empty' })).toBe('Enter a name for your workspace.');
    expect(message({ kind: 'invalid-name', reason: 'too-long' })).toBe('Use 80 characters or fewer.');
    expect(message({ kind: 'invalid-name', reason: 'unusable' })).toBe(
      "This name can't be used. Enter a different one.",
    );
    expect(message({ kind: 'not-owner' })).toBe('Only owners and admins can rename the workspace.');
    expect(message({ kind: 'failed' })).toBe("Couldn't rename the workspace. Try again.");
  });

  it('has nothing to say when it worked', () => {
    expect(message({ kind: 'renamed', name: 'Acme' })).toBeUndefined();
    expect(message({ kind: 'elsewhere' })).toBeUndefined();
  });
});
