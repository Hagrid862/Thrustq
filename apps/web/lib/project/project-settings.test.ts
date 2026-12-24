import { describe, expect, it, vi } from 'vitest';
import type { MutationOutcome } from '../sync';
import {
  accessImpactText,
  addableToProject,
  addProjectMember,
  archiveProject,
  nameList,
  projectFailureText,
  removalImpactText,
  removeProjectMember,
  renameProject,
  renameProjectMessage,
  setProjectAccess,
} from './project-settings';

const PROJECT = '0190a000-0000-7000-8000-0000000000c1';
const BEN = '0190a000-0000-7000-8000-0000000000a2';
const applied: MutationOutcome = { status: 'applied', result: {} };
const rejected = (code: string) => ({ status: 'rejected', code, message: code }) as unknown as MutationOutcome;

function engineAnswering(outcome: MutationOutcome | Error) {
  const mutate = vi.fn(async () => {
    if (outcome instanceof Error) throw outcome;
    return { mutationId: 'm1', settled: Promise.resolve(outcome) };
  });
  return { engine: { mutate }, mutate };
}

describe('renameProject', () => {
  it('sends project.rename with the trimmed name and says what the server decided', async () => {
    const { engine, mutate } = engineAnswering(applied);
    expect(await renameProject(engine, PROJECT, '  Website ')).toEqual({ kind: 'renamed', name: 'Website' });
    expect(mutate).toHaveBeenCalledExactlyOnceWith('project.rename', { project_id: PROJECT, name: 'Website' });
  });

  it('checks the name before sending anything', async () => {
    const { engine, mutate } = engineAnswering(applied);
    expect(await renameProject(engine, PROJECT, '   ')).toEqual({ kind: 'invalid-name', reason: 'empty' });
    expect(await renameProject(engine, PROJECT, 'x'.repeat(101))).toEqual({ kind: 'invalid-name', reason: 'too-long' });
    expect(mutate).not.toHaveBeenCalled();
  });

  it.each([
    [rejected('forbidden'), { kind: 'not-owner' }],
    [rejected('validation_failed'), { kind: 'invalid-name', reason: 'unusable' }],
    [rejected('not_found'), { kind: 'failed' }],
    [{ status: 'dropped' } as MutationOutcome, { kind: 'failed' }],
    [{ status: 'elsewhere' } as MutationOutcome, { kind: 'elsewhere' }],
  ])('maps %j to %j', async (outcome, expected) => {
    const { engine } = engineAnswering(outcome);
    expect(await renameProject(engine, PROJECT, 'Website')).toEqual(expected);
  });

  it('never throws when the queue cannot be written', async () => {
    const { engine } = engineAnswering(new Error('quota'));
    expect(await renameProject(engine, PROJECT, 'Website')).toEqual({ kind: 'failed' });
  });

  it('words each refusal without blame', () => {
    expect(renameProjectMessage({ kind: 'invalid-name', reason: 'empty' })).toBe('Enter a name for the project.');
    expect(renameProjectMessage({ kind: 'not-owner' })).toBe('Only owners and admins can rename a project.');
    expect(renameProjectMessage({ kind: 'failed' })).toBe("Couldn't rename the project. Try again.");
    expect(renameProjectMessage({ kind: 'renamed', name: 'x' })).toBeUndefined();
  });
});

describe('the mutations', () => {
  it('sends project.set_access with the people who stay, once each, only when going private', async () => {
    const { engine, mutate } = engineAnswering(applied);
    await setProjectAccess(engine, PROJECT, { access: 'private', memberIds: [BEN, BEN] });
    await setProjectAccess(engine, PROJECT, { access: 'public' });
    expect(mutate).toHaveBeenNthCalledWith(1, 'project.set_access', {
      project_id: PROJECT,
      access: 'private',
      member_ids: [BEN],
    });
    expect(mutate).toHaveBeenNthCalledWith(2, 'project.set_access', { project_id: PROJECT, access: 'public' });
  });

  it('sends project_member.add and project_member.remove and returns the outcome', async () => {
    const { engine, mutate } = engineAnswering(rejected('membership_invalid'));
    expect(await addProjectMember(engine, PROJECT, BEN)).toMatchObject({ status: 'rejected' });
    expect(await removeProjectMember(engine, PROJECT, BEN)).toMatchObject({ status: 'rejected' });
    expect(mutate).toHaveBeenNthCalledWith(1, 'project_member.add', { project_id: PROJECT, user_id: BEN });
    expect(mutate).toHaveBeenNthCalledWith(2, 'project_member.remove', { project_id: PROJECT, user_id: BEN });
  });

  it('turns a failure to queue into a dropped outcome instead of throwing', async () => {
    const { engine } = engineAnswering(new Error('quota'));
    expect(await setProjectAccess(engine, PROJECT, { access: 'public' })).toEqual({ status: 'dropped' });
    expect(await addProjectMember(engine, PROJECT, BEN)).toEqual({ status: 'dropped' });
    expect(await removeProjectMember(engine, PROJECT, BEN)).toEqual({ status: 'dropped' });
  });
});

describe('addableToProject', () => {
  it('offers the team people who are not listed yet, in the order given', () => {
    const team = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(addableToProject(team, new Set(['b']))).toEqual([{ id: 'a' }, { id: 'c' }]);
  });
});

describe('nameList', () => {
  it.each([
    [[], ''],
    [['Ana'], 'Ana'],
    [['Ana', 'Ben'], 'Ana and Ben'],
    [['Ana', 'Ben', 'Cal'], 'Ana, Ben and Cal'],
    [['Ana', 'Ben', 'Cal', 'Dee', 'Eve'], 'Ana, Ben and 3 others'],
  ])('%j reads "%s"', (names, text) => {
    expect(nameList(names)).toBe(text);
  });
});

describe('accessImpactText', () => {
  it('names who loses access and how many issues are unassigned', () => {
    expect(accessImpactText('Web', ['Ana', 'Ben'], { lostAccessUserIds: ['a', 'b'], unassignedIssues: 12 })).toBe(
      'Ana and Ben will lose access to Web. 12 issues assigned to them will be unassigned.',
    );
  });

  it('uses the name for one person and the singular for one issue', () => {
    expect(accessImpactText('Web', ['Ana'], { lostAccessUserIds: ['a'], unassignedIssues: 1 })).toBe(
      'Ana will lose access to Web. 1 issue assigned to Ana will be unassigned.',
    );
  });

  it('leaves the issues out when none is unassigned, and says when nobody loses access', () => {
    expect(accessImpactText('Web', ['Ana'], { lostAccessUserIds: ['a'], unassignedIssues: 0 })).toBe(
      'Ana will lose access to Web.',
    );
    expect(accessImpactText('Web', [], { lostAccessUserIds: [], unassignedIssues: 0 })).toBe(
      'Nobody loses access to Web. Only the people you picked and the owners will see it.',
    );
  });
});

describe('removalImpactText', () => {
  it('says the person loses the project and how many issues are unassigned', () => {
    expect(removalImpactText('Ben', 'Web', { owner: false, assignedIssues: 3 })).toBe(
      'Ben will lose access to Web. 3 issues assigned to Ben will be unassigned.',
    );
    expect(removalImpactText('Ben', 'Web', { owner: false, assignedIssues: 0 })).toBe('Ben will lose access to Web.');
  });

  it('tells that an owner keeps access', () => {
    expect(removalImpactText('Ana', 'Web', { owner: true, assignedIssues: 4 })).toContain('keeps access to Web');
  });
});

describe('projectFailureText', () => {
  it('is silent for an applied change and for one another tab sent', () => {
    expect(projectFailureText(applied, 'Web', 'access')).toBeNull();
    expect(projectFailureText({ status: 'elsewhere' }, 'Web', 'add')).toBeNull();
  });

  it('words each refusal by what the person did', () => {
    expect(projectFailureText(rejected('forbidden'), 'Web', 'access')).toBe(
      'Only owners and admins can change a project.',
    );
    expect(projectFailureText(rejected('not_found'), 'Web', 'remove')).toBe(
      'This project no longer exists, or you can no longer see it.',
    );
    expect(projectFailureText(rejected('triage_project'), 'Web', 'access')).toBe(
      'The Triage project is always public.',
    );
    expect(projectFailureText(rejected('membership_invalid'), 'Web', 'access')).toContain('no longer in the team');
    expect(projectFailureText(rejected('membership_invalid'), 'Ben', 'add')).toBe(
      'Ben is no longer in the team, or the project is public now.',
    );
    expect(projectFailureText(rejected('membership_invalid'), 'Ben', 'remove')).toContain('public now');
  });

  it('falls back to a plain line per action', () => {
    expect(projectFailureText({ status: 'dropped' }, 'Web', 'access')).toBe(
      'Couldn’t change who can see Web. Try again.',
    );
    expect(projectFailureText(rejected('internal'), 'Ben', 'add')).toBe('Couldn’t add Ben to the project. Try again.');
    expect(projectFailureText(rejected('internal'), 'Ben', 'remove')).toBe('Couldn’t remove Ben. Try again.');
    expect(projectFailureText({ status: 'dropped' }, 'Web', 'archive')).toBe('Couldn’t archive Web. Try again.');
  });

  it('says the Triage project can’t be archived, not that it is public', () => {
    expect(projectFailureText(rejected('triage_project'), 'Web', 'archive')).toBe(
      'The Triage project can’t be archived.',
    );
  });
});

describe('archiveProject', () => {
  it('sends project.archive and returns the server’s answer', async () => {
    const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(applied) }));
    expect(await archiveProject({ mutate } as never, PROJECT)).toEqual(applied);
    expect(mutate).toHaveBeenCalledExactlyOnceWith('project.archive', { project_id: PROJECT });
  });

  it('never throws: a failed send is dropped', async () => {
    const mutate = vi.fn(async () => {
      throw new Error('boom');
    });
    expect(await archiveProject({ mutate } as never, PROJECT)).toEqual({ status: 'dropped' });
  });
});
