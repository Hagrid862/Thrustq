import { describe, expect, it } from 'vitest';
import { failureText, removalImpactText, soleOwnerId } from './members';
import type { Person } from './store';

const person = (id: string, role: 'owner' | 'member', removed = false): Person =>
  ({
    user: { id, email: `${id}@example.com`, name: id },
    membership: { role, removed_at: removed ? '2026-12-07T09:00:00.000Z' : null },
    former: removed,
  }) as Person;

describe('soleOwnerId', () => {
  it('names the only current owner', () => {
    expect(soleOwnerId([person('ana', 'owner'), person('ben', 'member')])).toBe('ana');
  });

  it('is null with two owners, and does not count a former owner', () => {
    expect(soleOwnerId([person('ana', 'owner'), person('ben', 'owner')])).toBeNull();
    expect(soleOwnerId([person('ana', 'owner'), person('dee', 'owner', true)])).toBe('ana');
  });

  it('is null when no owner is in the copy yet', () => {
    expect(soleOwnerId([person('ben', 'member')])).toBeNull();
    expect(soleOwnerId([])).toBeNull();
  });
});

describe('removalImpactText', () => {
  it('says the private projects and the issues, as the flow does', () => {
    expect(removalImpactText('Ana', { lostProjects: 5, lostPrivateProjects: 3, unassignedIssues: 12 })).toBe(
      'Ana will lose access to 3 private projects. 12 issues assigned to Ana will be unassigned.',
    );
  });

  it('uses the singular', () => {
    expect(removalImpactText('Ana', { lostProjects: 1, lostPrivateProjects: 1, unassignedIssues: 1 })).toBe(
      'Ana will lose access to 1 private project. 1 issue assigned to Ana will be unassigned.',
    );
  });

  it('leaves out what is zero', () => {
    expect(removalImpactText('Ben', { lostProjects: 2, lostPrivateProjects: 0, unassignedIssues: 0 })).toBe(
      'Ben will lose access to this workspace.',
    );
  });
});

describe('failureText', () => {
  const rejected = (code: string) => ({ status: 'rejected', code, message: '' }) as never;

  it('is null for what was applied, or sent by another tab', () => {
    expect(failureText({ status: 'applied', result: {} }, 'Ana', 'role')).toBeNull();
    expect(failureText({ status: 'elsewhere' }, 'Ana', 'remove')).toBeNull();
  });

  it('tells each refusal', () => {
    expect(failureText(rejected('last_owner'), 'Ana', 'remove')).toBe('A workspace needs at least one owner.');
    expect(failureText(rejected('membership_invalid'), 'Ana', 'role')).toBe('Ana is no longer in the workspace.');
    expect(failureText(rejected('forbidden'), 'Ana', 'role')).toBe('Only owners can change members.');
  });

  it('falls back to the action', () => {
    expect(failureText({ status: 'dropped' }, 'Ana', 'role')).toBe('Couldn’t change the role of Ana. Try again.');
    expect(failureText(rejected('validation_failed'), 'Ana', 'remove')).toBe('Couldn’t remove Ana. Try again.');
  });
});
