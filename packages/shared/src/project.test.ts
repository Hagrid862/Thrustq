import { describe, expect, it } from 'vitest';
import { projectAccessImpactRequestSchema, projectAccessImpactSchema } from './project.js';

const id = (n: string) => `0193f600-0000-7000-8000-${n.padStart(12, '0')}`;

describe('projectAccessImpactRequestSchema', () => {
  it('takes the arguments of project.set_access without the project', () => {
    const valid = (value: unknown) => projectAccessImpactRequestSchema.safeParse(value).success;
    expect(valid({ access: 'public' })).toBe(true);
    expect(valid({ access: 'private', member_ids: [] })).toBe(true);
    expect(valid({ access: 'private', member_ids: [id('1'), id('2')] })).toBe(true);
    // The list is required to go private, absent to go public, unique, and nothing else is accepted.
    expect(valid({ access: 'private' })).toBe(false);
    expect(valid({ access: 'public', member_ids: [] })).toBe(false);
    expect(valid({ access: 'private', member_ids: [id('1'), id('1')] })).toBe(false);
    expect(valid({ access: 'private', member_ids: ['someone'] })).toBe(false);
    expect(valid({ access: 'private', member_ids: [], project_id: id('3') })).toBe(false);
    expect(valid({ access: 'secret' })).toBe(false);
  });
});

describe('projectAccessImpactSchema', () => {
  it('is a list of people and a count of issues', () => {
    expect(projectAccessImpactSchema.parse({ lostAccessUserIds: [id('1')], unassignedIssues: 3 })).toEqual({
      lostAccessUserIds: [id('1')],
      unassignedIssues: 3,
    });
    expect(projectAccessImpactSchema.safeParse({ lostAccessUserIds: [], unassignedIssues: -1 }).success).toBe(false);
  });
});
