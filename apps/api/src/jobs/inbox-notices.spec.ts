import { asc, eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  change,
  dueNotice,
  issue,
  issueReminder,
  issueSubscription,
  notification,
  project,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createIssueReminder,
  createIssueSubscription,
  createNotificationPreference,
} from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';
import { deliverReminders, noticeDueDates } from './inbox-notices.js';
import { runIssueLifecycle } from './issue-lifecycle.js';

const now = new Date('2026-06-10T12:00:00.000Z');
const today = '2026-06-10';

describe.runIf(hasTestDatabase)('inbox notices', () => {
  const database = setupTestDatabase();
  let fixture: LeakFixture;

  beforeAll(async () => {
    fixture = await createLeakFixture(database.db);
  });

  beforeEach(async () => {
    await database.db.delete(notification);
    await database.db.delete(issueReminder);
    await database.db.delete(dueNotice);
    await database.db.delete(issueSubscription);
    await database.db.update(issue).set({ dueDate: null, assigneeId: null, status: 'todo' });
  });

  const ana = () => fixture.viewers.teamMember.actor.userId;
  const owner = () => fixture.viewers.owner.actor.userId;
  const notes = () => database.db.select().from(notification).orderBy(asc(notification.userId));
  const told = async () => (await notes()).map((row) => row.userId).sort();

  describe('reminders', () => {
    it('turns a due one into a notification to its person alone, once, and removes it with a change', async () => {
      const reminder = await createIssueReminder(database.db, {
        issueId: fixture.public.issue.id,
        userId: ana(),
        remindAt: now,
      });
      const waiting = await createIssueReminder(database.db, {
        issueId: fixture.public.issue.id,
        userId: owner(),
        remindAt: new Date('2026-06-11T00:00:00.000Z'),
      });
      expect(await deliverReminders(database.db, now)).toBe(1);
      expect(await notes()).toMatchObject([{ userId: ana(), actorId: ana(), type: 'reminder', readAt: null }]);
      expect(await database.db.select({ id: issueReminder.id }).from(issueReminder)).toEqual([{ id: waiting.id }]);
      const ops = await database.db.select().from(change).where(eq(change.entityId, reminder.id));
      expect(ops.map((row) => [row.entity, row.op, row.userId])).toContainEqual(['issue_reminder', 'delete', ana()]);
      expect(await deliverReminders(database.db, now)).toBe(0);
      expect(await notes()).toHaveLength(1);
    });

    it('drops the reminder of a person who no longer sees the issue, and tells them nothing', async () => {
      await createIssueReminder(database.db, { issueId: fixture.private.issue.id, userId: ana(), remindAt: now });
      expect(await deliverReminders(database.db, now)).toBe(1);
      expect(await notes()).toEqual([]);
      expect(await database.db.select().from(issueReminder)).toEqual([]);
    });
  });

  describe('the trash', () => {
    const trash = (deletedAt: Date | null) =>
      database.db.update(issue).set({ deletedAt }).where(eq(issue.id, fixture.public.issue.id));

    it('keeps a reminder of an issue in the trash waiting, and delivers it once the issue is restored', async () => {
      await createIssueReminder(database.db, { issueId: fixture.public.issue.id, userId: ana(), remindAt: now });
      await trash(now);
      expect(await deliverReminders(database.db, now)).toBe(0);
      expect(await notes()).toEqual([]);
      await trash(null);
      expect(await deliverReminders(database.db, now)).toBe(1);
      expect(await told()).toEqual([ana()]);
    });

    it('is emptied of an issue with its reminders and due date records', async () => {
      const other = await createIssue(database.db, { projectId: fixture.public.project.id });
      await createIssueReminder(database.db, { issueId: other.id, userId: ana(), remindAt: now });
      await database.db.insert(dueNotice).values({ userId: ana(), issueId: other.id, dueDate: today, kind: 'soon' });
      await database.db
        .update(issue)
        .set({ deletedAt: new Date('2026-01-01T00:00:00.000Z') })
        .where(eq(issue.id, other.id));
      expect((await runIssueLifecycle(database.db, now)).purged).toBe(1);
      expect(await database.db.select().from(issueReminder)).toEqual([]);
      expect(await database.db.select().from(dueNotice)).toEqual([]);
    });
  });

  describe('due dates', () => {
    const due = (dueDate: string, over: Partial<typeof issue.$inferInsert> = {}) =>
      database.db
        .update(issue)
        .set({ dueDate, assigneeId: ana(), ...over })
        .where(eq(issue.id, fixture.public.issue.id));

    it('tells the subscribers once, soon and then overdue, and again for a new date', async () => {
      await due('2026-06-11');
      await noticeDueDates(database.db, today);
      expect(await told()).toContain(ana());
      expect((await notes())[0]).toMatchObject({ type: 'due_soon', data: { due_date: '2026-06-11', overdue: false } });
      const first = (await notes()).length;
      await noticeDueDates(database.db, today);
      expect(await notes()).toHaveLength(first);

      // Deleting the notification does not bring it back.
      await database.db.delete(notification);
      await noticeDueDates(database.db, today);
      expect(await notes()).toEqual([]);

      await noticeDueDates(database.db, '2026-06-12');
      expect((await notes())[0]).toMatchObject({ data: { overdue: true } });
      await database.db.delete(notification);
      await due('2026-06-13');
      await noticeDueDates(database.db, '2026-06-12');
      expect((await notes())[0]).toMatchObject({ data: { due_date: '2026-06-13' } });
    });

    it('says nothing for a date far off or long past, a finished issue or an archived project', async () => {
      for (const date of ['2026-06-12', '2026-06-06']) {
        await due(date);
        await noticeDueDates(database.db, today);
      }
      await due(today, { status: 'done' });
      await noticeDueDates(database.db, today);
      await due(today, { status: 'todo' });
      await database.db.update(project).set({ archivedAt: now }).where(eq(project.id, fixture.public.project.id));
      await noticeDueDates(database.db, today);
      await database.db.update(project).set({ archivedAt: null }).where(eq(project.id, fixture.public.project.id));
      expect(await notes()).toEqual([]);
    });

    it('says nothing for an archived issue or one in the trash', async () => {
      await due(today, { archivedAt: now });
      await noticeDueDates(database.db, today);
      await due(today, { archivedAt: null, deletedAt: now });
      await noticeDueDates(database.db, today);
      await due(today, { deletedAt: null });
      expect(await notes()).toEqual([]);
    });

    it('leaves out a person who unsubscribed, and one with both switches off', async () => {
      await due(today);
      await createIssueSubscription(database.db, {
        issueId: fixture.public.issue.id,
        userId: ana(),
        subscribed: false,
      });
      await createIssueSubscription(database.db, { issueId: fixture.public.issue.id, userId: owner() });
      await createNotificationPreference(database.db, {
        userId: owner(),
        workspaceId: fixture.workspace.id,
        type: 'due_soon',
        inApp: false,
        email: false,
      });
      await noticeDueDates(database.db, today);
      expect(await told()).not.toContain(ana());
      expect(await told()).not.toContain(owner());
    });
  });
});
