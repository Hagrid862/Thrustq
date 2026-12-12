import { projectCreate } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome } from '../sync/engine';
import { createProject } from './create-project';

const free = () => undefined;
const TEAM = '01939000-0000-7000-8000-0000000000b1';
const BEN = '01939000-0000-7000-8000-0000000000a1';
const CAL = '01939000-0000-7000-8000-0000000000a2';

function engineAnswering(outcome: MutationOutcome | Error) {
  const mutate = vi.fn(async (_name: string, _args: unknown) => {
    if (outcome instanceof Error) throw outcome;
    return { mutationId: 'm', settled: Promise.resolve(outcome) };
  });
  return { engine: { mutate } as never, mutate };
}

const applied: MutationOutcome = { status: 'applied', result: {} };
const input = { teamId: TEAM, name: 'Website', prefix: 'site', access: 'public', memberIds: [] } as const;

describe('createProject', () => {
  it('sends project.create for a public project: the team, the name trimmed, the prefix in capitals, no members', async () => {
    const { engine, mutate } = engineAnswering(applied);
    const outcome = await createProject({ ...input, name: ' Website ', memberIds: [BEN] }, { engine, holder: free });
    expect(outcome).toEqual({ kind: 'created', prefix: 'SITE' });
    expect(mutate).toHaveBeenCalledWith('project.create', {
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      team_id: TEAM,
      name: 'Website',
      prefix: 'SITE',
      access: 'public',
    });
  });

  it('sends the chosen members of a private project once each, and none for "owner alone"', async () => {
    const { engine, mutate } = engineAnswering(applied);
    await createProject({ ...input, access: 'private', memberIds: [BEN, CAL, BEN] }, { engine, holder: free });
    await createProject({ ...input, access: 'private', memberIds: [] }, { engine, holder: free });
    const [first, second] = mutate.mock.calls.map((call) => call[1]);
    expect(first).toMatchObject({ access: 'private', member_ids: [BEN, CAL] });
    expect(second).toMatchObject({ access: 'private', member_ids: [] });
  });

  it('sends arguments the shared schema accepts', async () => {
    const { engine, mutate } = engineAnswering(applied);
    await createProject({ ...input, access: 'private', memberIds: [BEN] }, { engine, holder: free });
    await createProject(input, { engine, holder: free });
    for (const [, args] of mutate.mock.calls) expect(projectCreate.args.safeParse(args).success).toBe(true);
  });

  it('refuses an empty or too long name and a bad prefix without sending anything', async () => {
    const { engine, mutate } = engineAnswering(applied);
    const options = { engine, holder: free };
    expect(await createProject({ ...input, name: ' ' }, options)).toEqual({ kind: 'invalid-name', reason: 'empty' });
    expect(await createProject({ ...input, name: 'x'.repeat(81) }, options)).toEqual({
      kind: 'invalid-name',
      reason: 'too-long',
    });
    expect(await createProject({ ...input, prefix: 'W' }, options)).toEqual({ kind: 'invalid-prefix' });
    expect(await createProject({ ...input, prefix: 'WEB2' }, options)).toEqual({ kind: 'invalid-prefix' });
    expect(mutate).not.toHaveBeenCalled();
  });

  it('finds a taken prefix in the local copy before sending, naming who has it', async () => {
    const { engine, mutate } = engineAnswering(applied);
    const holder = (prefix: string) => (prefix === 'SITE' ? 'Website' : undefined);
    expect(await createProject(input, { engine, holder })).toEqual({
      kind: 'prefix-taken',
      message: 'SITE is already used by Website.',
    });
    expect(mutate).not.toHaveBeenCalled();
  });

  it('shows the server taking the prefix first with its sentence', async () => {
    const { engine } = engineAnswering({
      status: 'rejected',
      code: 'prefix_taken',
      message: 'SITE is already used by Web',
    });
    expect(await createProject(input, { engine, holder: free })).toEqual({
      kind: 'prefix-taken',
      message: 'SITE is already used by Web.',
    });
  });

  it('tells a member list the team no longer fits apart from other refusals', async () => {
    const options = (outcome: MutationOutcome | Error) => ({ engine: engineAnswering(outcome).engine, holder: free });
    expect(
      await createProject(
        input,
        options({ status: 'rejected', code: 'membership_invalid', message: 'Only members of the team' }),
      ),
    ).toEqual({ kind: 'members-changed' });
    expect(
      await createProject(input, options({ status: 'rejected', code: 'forbidden', message: 'Only owners' })),
    ).toEqual({ kind: 'refused' });
    expect(await createProject(input, options({ status: 'dropped' }))).toEqual({ kind: 'failed' });
    expect(await createProject(input, options({ status: 'elsewhere' }))).toEqual({ kind: 'elsewhere' });
    expect(await createProject(input, options(new Error('queue write failed')))).toEqual({ kind: 'failed' });
  });
});
