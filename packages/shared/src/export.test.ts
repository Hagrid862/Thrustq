import { describe, expect, it } from 'vitest';
import { WORKSPACE_EXPORT_FORMAT, WORKSPACE_EXPORT_VERSION, workspaceExportSchema } from './export.js';

const ID = '01939000-0000-7000-8000-0000000000e1';
const AT = '2026-12-13T09:30:00.000Z';

describe('workspaceExportSchema', () => {
  it('still reads a version 1 file made before relations: no relations, and no other issue in an Activity entry', () => {
    const file = {
      format: WORKSPACE_EXPORT_FORMAT,
      version: WORKSPACE_EXPORT_VERSION,
      exportedAt: AT,
      workspace: { id: ID, name: 'Acme', slug: 'acme', createdAt: AT },
      members: [],
      teams: [],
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
    expect(parsed.issues[0]?.activity[0]?.relatedIssue).toBeNull();
  });
});
