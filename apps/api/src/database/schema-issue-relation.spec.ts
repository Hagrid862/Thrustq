import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createIssueRelation, createProject, createUser, createWorkspace } from '../test/factories.js';
import { CHECK, expectViolation, UNIQUE } from '../test/violations.js';
import { issueRelation } from './schema.js';

describe.runIf(hasTestDatabase)('schema: issue_relation', () => {
  const database = setupTestDatabase();

  /** Two issues of one workspace, the first with the smaller id. */
  async function pair() {
    const { id: workspaceId } = await createWorkspace(database.db);
    const { id: projectId } = await createProject(database.db, { workspaceId });
    const a = await createIssue(database.db, { projectId });
    const b = await createIssue(database.db, { projectId });
    const [low, high] = a.id < b.id ? [a, b] : [b, a];
    const { id: createdBy } = await createUser(database.db);
    return { workspaceId, low, high, createdBy };
  }

  it('stores one row per pair and type, and the other direction of blocks is another row', async () => {
    const { workspaceId, low, high, createdBy } = await pair();
    const row = { workspaceId, createdBy, type: 'blocks' as const };
    await database.db.insert(issueRelation).values({ ...row, issueId: low.id, relatedIssueId: high.id });
    await expectViolation(
      database.db.insert(issueRelation).values({ ...row, issueId: low.id, relatedIssueId: high.id }),
      UNIQUE,
      'issue_relation_issue_id_related_issue_id_type_unique',
    );
    // The same pair with another type, and the other direction: separate rows.
    await expect(
      database.db
        .insert(issueRelation)
        .values({ ...row, type: 'duplicate_of', issueId: low.id, relatedIssueId: high.id }),
    ).resolves.toBeDefined();
    await expect(
      database.db.insert(issueRelation).values({ ...row, issueId: high.id, relatedIssueId: low.id }),
    ).resolves.toBeDefined();
  });

  it('refuses an issue related to itself', async () => {
    const { workspaceId, low, createdBy } = await pair();
    await expectViolation(
      database.db
        .insert(issueRelation)
        .values({ workspaceId, createdBy, type: 'blocks', issueId: low.id, relatedIssueId: low.id }),
      CHECK,
      'issue_relation_distinct_check',
    );
  });

  it('keeps `related` in id order, so one row is both sides', async () => {
    const { workspaceId, low, high, createdBy } = await pair();
    await expectViolation(
      database.db
        .insert(issueRelation)
        .values({ workspaceId, createdBy, type: 'related', issueId: high.id, relatedIssueId: low.id }),
      CHECK,
      'issue_relation_related_order_check',
    );
    await expect(
      database.db
        .insert(issueRelation)
        .values({ workspaceId, createdBy, type: 'related', issueId: low.id, relatedIssueId: high.id }),
    ).resolves.toBeDefined();
  });

  it('refuses a type that is not blocks, related or duplicate_of', async () => {
    const { workspaceId, low, high, createdBy } = await pair();
    await expectViolation(
      database.db.insert(issueRelation).values({
        workspaceId,
        createdBy,
        type: 'parent' as 'blocks',
        issueId: low.id,
        relatedIssueId: high.id,
      }),
      CHECK,
      'issue_relation_type_check',
    );
  });

  it('is made by the factory between two new issues of one workspace', async () => {
    const row = await createIssueRelation(database.db);
    expect(row.issueId).not.toBe(row.relatedIssueId);
  });
});
