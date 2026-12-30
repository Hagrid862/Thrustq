import { describe, expect, it } from 'vitest';
import { WORKSPACE_EXPORT_FORMAT, WORKSPACE_EXPORT_VERSION, workspaceExportSchema } from './export.js';

const ID = '01939000-0000-7000-8000-0000000000e1';
const AT = '2026-12-13T09:30:00.000Z';

describe('workspaceExportSchema', () => {
  it('is at version 2, the one that carries cycles', () => {
    expect(WORKSPACE_EXPORT_VERSION).toBe(2);
  });

  it('still reads a version 1 file made before relations and cycles: none of them, no cycle on an issue or a team', () => {
    const file = {
      format: WORKSPACE_EXPORT_FORMAT,
      version: 1,
      exportedAt: AT,
      workspace: { id: ID, name: 'Acme', slug: 'acme', createdAt: AT },
      members: [],
      teams: [{ id: ID, name: 'Web', defaultProjectId: ID, memberIds: [], createdAt: AT }],
      projects: [],
      labels: [],
      issues: [
        {
          id: ID,
          identifier: 'WEB-1',
          projectId: ID,
          number: 1,
          previousIdentifiers: [],
          title: 'Old file',
          description: '',
          status: 'todo',
          priority: 'none',
          assigneeId: null,
          creatorId: ID,
          parentId: null,
          dueDate: null,
          labelIds: [],
          createdAt: AT,
          updatedAt: AT,
          comments: [],
          activity: [
            { id: ID, actorId: ID, kind: 'issue_created', data: {}, commentId: null, moved: null, createdAt: AT },
          ],
        },
      ],
    };
    const parsed = workspaceExportSchema.parse(file);
    expect(parsed.relations).toEqual([]);
    expect(parsed.cycles).toEqual([]);
    expect(parsed.issues[0]?.cycleId).toBeNull();
    expect(parsed.teams[0]).toMatchObject({ cyclesEnabled: false, cycleLengthWeeks: 2, cycleStartWeekday: 1 });
    expect(parsed.issues[0]?.activity[0]?.relatedIssue).toBeNull();
  });

  it('reads a version 2 file with cycles, and refuses an unknown version', () => {
    const file = {
      format: WORKSPACE_EXPORT_FORMAT,
      version: WORKSPACE_EXPORT_VERSION,
      exportedAt: AT,
      workspace: { id: ID, name: 'Acme', slug: 'acme', createdAt: AT },
      members: [],
      teams: [
        {
          id: ID,
          name: 'Web',
          defaultProjectId: ID,
          memberIds: [],
          cyclesEnabled: true,
          cycleLengthWeeks: 3,
          cycleStartWeekday: 4,
          createdAt: AT,
        },
      ],
      projects: [],
      labels: [],
      cycles: [
        { id: ID, teamId: ID, number: 5, name: null, startsOn: '2026-12-14', endsOn: '2026-12-27', createdAt: AT },
      ],
      issues: [],
      relations: [],
    };
    const parsed = workspaceExportSchema.parse(file);
    // A file made before a cycle had a description reads as one nobody wrote.
    expect(parsed.cycles).toEqual(file.cycles.map((row) => ({ ...row, description: '' })));
    expect(parsed.teams[0]).toMatchObject({ cyclesEnabled: true, cycleLengthWeeks: 3, cycleStartWeekday: 4 });
    expect(workspaceExportSchema.safeParse({ ...file, version: 3 }).success).toBe(false);
  });
});
