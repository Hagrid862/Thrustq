import 'reflect-metadata';
import { ISSUE_TRASH_DAYS } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  activityEvent,
  change,
  comment,
  favorite,
  issue,
  issueAlias,
  issueGitLink,
  notification,
  project,
  reaction,
  team,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createFavorite,
  createIssue,
  createIssueLabel,
  createIssueRelation,
  createNotification,
  createProject,
  createTeam,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { runIssueLifecycle } from './issue-lifecycle.js';

// The scheduled part of the issue lifecycle (#697). Rows are made now; the job is run with a "now" months later.

const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY);

describe.runIf(hasTestDatabase)('the issue lifecycle job', () => {
  const database = setupTestDatabase();

  beforeEach(async () => {
    // The job looks at every team and the whole trash: each test starts with nothing turned on and nothing deleted.
    await database.db.update(team).set({ autoCloseMonths: null, autoArchiveMonths: null });
    await database.db.update(issue).set({ deletedAt: null, deletedBy: null });
  });

  async function world(settings: { close?: 1 | 3; archive?: 1 | 3 } = {}) {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createWorkspaceMember(database.db, { workspaceId, role: 'owner' })).userId;
    const { id: teamId } = await createTeam(database.db, {
      workspaceId,
      autoCloseMonths: settings.close ?? null,
      autoArchiveMonths: settings.archive ?? null,
      lifecycleSettingsBy: owner,
    });
    const { id: projectId } = await createProject(database.db, { workspaceId, teamId });
    const make = (overrides: Parameters<typeof createIssue>[1] = {}) =>
      createIssue(database.db, { projectId, creatorId: owner, ...overrides });
    return { workspaceId, owner, teamId, projectId, make };
  }

  const row = async (id: string) => (await database.db.select().from(issue).where(eq(issue.id, id)))[0];
  const events = (id: string) => database.db.select().from(activityEvent).where(eq(activityEvent.issueId, id));

  it('touches nothing for a team that turned nothing on', async () => {
    const w = await world();
    const open = await w.make({ status: 'todo' });
    const done = await w.make({ status: 'done' });
    expect(await runIssueLifecycle(database.db, later(400))).toEqual({ closed: 0, archived: 0, purged: 0 });
    expect((await row(open.id))?.status).toBe('todo');
    expect((await row(done.id))?.archivedAt).toBeNull();
  });

  it('closes the open issues nobody touched for the months, as the owner, with the reason in the history', async () => {
    const w = await world({ close: 1 });
    const stale = await w.make({ status: 'in_progress' });
    const fresh = await w.make({ status: 'todo' });
    const now = later(70);
    await database.db
      .update(issue)
      .set({ updatedAt: new Date(now.getTime() - DAY) })
      .where(eq(issue.id, fresh.id));

    expect(await runIssueLifecycle(database.db, now)).toEqual({ closed: 1, archived: 0, purged: 0 });
    expect((await row(stale.id))?.status).toBe('canceled');
    expect((await row(fresh.id))?.status).toBe('todo');
    const entry = (await events(stale.id)).find((event) => event.kind === 'status_changed');
    expect(entry).toMatchObject({ actorId: w.owner, data: { from: 'in_progress', to: 'canceled', reason: 'auto' } });
    expect(await database.db.select().from(notification).where(eq(notification.issueId, stale.id))).toEqual([]);
    expect(await runIssueLifecycle(database.db, now)).toEqual({ closed: 0, archived: 0, purged: 0 });
  });

  it('archives old closed issues, but not one with an open sub-issue, in batches', async () => {
    const w = await world({ archive: 1 });
    const done = await w.make({ status: 'done' });
    const canceled = await w.make({ status: 'canceled' });
    const parent = await w.make({ status: 'done' });
    const child = await w.make({ status: 'todo', parentId: parent.id });

    expect(await runIssueLifecycle(database.db, later(70), { batchSize: 1 })).toMatchObject({ archived: 2 });
    expect((await row(done.id))?.archivedAt).not.toBeNull();
    expect((await row(canceled.id))?.archivedAt).not.toBeNull();
    expect((await row(parent.id))?.archivedAt).toBeNull();
    expect((await row(child.id))?.archivedAt).toBeNull();
    expect((await events(done.id)).map((event) => event.kind)).toContain('archived');
  });

  it('leaves the issues of an archived project alone', async () => {
    const w = await world({ close: 1 });
    const open = await w.make({ status: 'todo' });
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, w.projectId));
    expect(await runIssueLifecycle(database.db, later(70))).toMatchObject({ closed: 0 });
    expect((await row(open.id))?.status).toBe('todo');
  });

  it(`removes a deleted issue and everything under it after ${ISSUE_TRASH_DAYS} days, and not before`, async () => {
    const w = await world();
    const gone = await w.make();
    const kept = await w.make();
    const { id: commentId } = await createComment(database.db, { issueId: gone.id, authorId: w.owner });
    // One on the comment and one on the description: both hold rows the purge removes.
    await database.db.insert(reaction).values([
      { issueId: gone.id, commentId, userId: w.owner, emoji: '👍' },
      { issueId: gone.id, userId: w.owner, emoji: '🎉' },
    ]);
    await createIssueLabel(database.db, { issueId: gone.id });
    await createIssueRelation(database.db, { issueId: gone.id, relatedIssueId: kept.id, createdBy: w.owner });
    await createNotification(database.db, { issueId: gone.id, userId: w.owner });
    const { id: favoriteId } = await createFavorite(database.db, {
      workspaceId: w.workspaceId,
      userId: w.owner,
      targetId: gone.id,
    });
    await database.db.update(issue).set({ detachedParentId: gone.id }).where(eq(issue.id, kept.id));
    await database.db.update(issue).set({ deletedAt: new Date(), deletedBy: w.owner }).where(eq(issue.id, gone.id));

    expect(await runIssueLifecycle(database.db, later(ISSUE_TRASH_DAYS - 1))).toMatchObject({ purged: 0 });
    expect(await row(gone.id)).toBeDefined();

    expect(await runIssueLifecycle(database.db, later(ISSUE_TRASH_DAYS + 1))).toMatchObject({ purged: 1 });
    expect(await row(gone.id)).toBeUndefined();
    expect(await events(gone.id)).toEqual([]);
    expect(await database.db.select().from(comment).where(eq(comment.issueId, gone.id))).toEqual([]);
    expect(await database.db.select().from(reaction).where(eq(reaction.issueId, gone.id))).toEqual([]);
    expect(await database.db.select().from(issueAlias).where(eq(issueAlias.issueId, gone.id))).toEqual([]);
    expect((await row(kept.id))?.detachedParentId).toBeNull();
    // The person's copy still had the favorite, so it is told.
    expect(await database.db.select().from(favorite).where(eq(favorite.id, favoriteId))).toEqual([]);
    expect(await database.db.select().from(change).where(eq(change.entityId, favoriteId))).toMatchObject([
      { entity: 'favorite', op: 'delete', userId: w.owner },
    ]);
    // Its number is not given out again.
    expect((await w.make()).number).toBeGreaterThan(kept.number);
  });

  it('closes no parent of an open sub-issue, and no issue with a pull request or a recent commit', async () => {
    const w = await world({ close: 1 });
    const parent = await w.make({ status: 'todo' });
    const child = await w.make({ status: 'todo', parentId: parent.id });
    const reviewed = await w.make({ status: 'in_progress' });
    const pushed = await w.make({ status: 'in_progress' });
    const now = later(70);
    await database.db
      .update(issue)
      .set({ updatedAt: new Date(now.getTime() - DAY) })
      .where(eq(issue.id, child.id));
    const link = {
      workspaceId: w.workspaceId,
      relation: 'contributes' as const,
      repository: 'acme/app',
      title: 'A change',
      url: 'https://github.com/acme/app',
    };
    await database.db.insert(issueGitLink).values([
      { ...link, issueId: reviewed.id, kind: 'pull_request', number: 1, state: 'open' },
      {
        ...link,
        issueId: pushed.id,
        kind: 'commit',
        sha: 'a'.repeat(40),
        state: 'pushed',
        updatedAt: new Date(now.getTime() - DAY),
      },
    ]);

    expect(await runIssueLifecycle(database.db, now)).toMatchObject({ closed: 0 });
    for (const { id } of [parent, reviewed, pushed]) expect((await row(id))?.status).not.toBe('canceled');
  });

  it('keeps the trash of an archived project, where nothing can be restored', async () => {
    const w = await world();
    const gone = await w.make({ deletedAt: new Date(), deletedBy: w.owner });
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, w.projectId));
    expect(await runIssueLifecycle(database.db, later(ISSUE_TRASH_DAYS + 1))).toMatchObject({ purged: 0 });
    expect(await row(gone.id)).toBeDefined();

    await database.db.update(project).set({ archivedAt: null }).where(eq(project.id, w.projectId));
    expect(await runIssueLifecycle(database.db, later(ISSUE_TRASH_DAYS + 1))).toMatchObject({ purged: 1 });
  });

  it('purges the rest when one issue cannot be removed', async () => {
    const w = await world();
    const made = [];
    for (let i = 0; i < 3; i++) made.push(await w.make({ deletedAt: new Date(), deletedBy: w.owner }));
    // The first of the batch in id order, held by a foreign key the purge doesn't know.
    const [stuck, ...others] = made.map((each) => each.id).sort();
    await database.db.execute(sql`create table purge_blocker (issue_id uuid references issue (id))`);
    try {
      await database.db.execute(sql`insert into purge_blocker values (${stuck})`);
      const errors: string[] = [];
      const run = runIssueLifecycle(database.db, later(ISSUE_TRASH_DAYS + 1), {
        batchSize: 2,
        logger: { error: (message: string) => void errors.push(message) },
      });
      await expect(run).rejects.toThrow('Issue lifecycle failed 1 times');
      expect(errors[0]).toContain(`purge of issue ${stuck}`);
      expect(await row(stuck ?? '')).toBeDefined();
      for (const id of others) expect(await row(id)).toBeUndefined();
    } finally {
      await database.db.execute(sql`drop table purge_blocker`);
    }
  });
});
