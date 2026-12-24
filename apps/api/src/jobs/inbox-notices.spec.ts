import { and, asc, eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  change,
  dueNotice,
  issue,
  issueReminder,
  issueSubscription,
  notification,
  project,
  team,
  workspaceMember,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createIssueReminder,
  createIssueSubscription,
  createNotificationPreference,
} from '../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../test/leak.js';
import { deliverReminders, noticeDueDates, noticeSlas, noticeSnoozeEnds } from './inbox-notices.js';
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

  describe('snoozes in triage', () => {
    const snooze = (until: Date, by = ana(), id = fixture.public.issue.id) =>
      database.db.update(issue).set({ status: 'triage', snoozedUntil: until, snoozedBy: by }).where(eq(issue.id, id));

    it('tells whoever snoozed it, once, that it is back', async () => {
      await snooze(new Date(now.getTime() + 60_000));
      expect(await noticeSnoozeEnds(database.db, now)).toBe(0);
      await snooze(now);
      expect(await noticeSnoozeEnds(database.db, now)).toBe(1);
      expect(await notes()).toMatchObject([{ userId: ana(), type: 'reminder', data: { snooze: true } }]);
      expect(await noticeSnoozeEnds(database.db, now)).toBe(0);
    });

    it('tells nobody once the issue has left triage, or a person who can’t see it', async () => {
      await snooze(now);
      await database.db.update(issue).set({ status: 'backlog' }).where(eq(issue.id, fixture.public.issue.id));
      expect(await noticeSnoozeEnds(database.db, now)).toBe(0);
      await snooze(now, ana(), fixture.private.issue.id);
      await noticeSnoozeEnds(database.db, now);
      expect(await notes()).toEqual([]);
    });
  });

  describe('SLAs', () => {
    const hour = 3_600_000;
    /** An SLA of 8 hours on the public issue, ending `left` hours from now: at risk with 2 or fewer. */
    const running = (left: number) =>
      database.db
        .update(issue)
        .set({
          assigneeId: ana(),
          slaStartedAt: new Date(now.getTime() + (left - 8) * hour),
          slaBreachesAt: new Date(now.getTime() + left * hour),
          slaCompletedAt: null,
          slaRiskNoticedFor: null,
          slaBreachNoticedFor: null,
        })
        .where(eq(issue.id, fixture.public.issue.id));
    const states = async () => (await notes()).filter((row) => row.userId === ana()).map((row) => row.data.sla);

    it('tells the subscribers when it is at risk and again when it is breached, each once', async () => {
      await running(3);
      expect(await noticeSlas(database.db, now)).toBe(0);
      await running(2);
      expect(await noticeSlas(database.db, now)).toBe(1);
      expect(await noticeSlas(database.db, now)).toBe(0);
      expect(await states()).toEqual(['at_risk']);
      const later = new Date(now.getTime() + 2 * hour);
      expect(await noticeSlas(database.db, later)).toBe(1);
      expect(await noticeSlas(database.db, later)).toBe(0);
      expect((await states()).sort()).toEqual(['at_risk', 'breached']);
    });

    it('tells a person of the workspace outside a public team, unless they are a guest', async () => {
      const bob = fixture.viewers.nonMember.actor.userId;
      const theirs = and(eq(workspaceMember.workspaceId, fixture.workspace.id), eq(workspaceMember.userId, bob));
      await database.db.update(team).set({ access: 'public' }).where(eq(team.id, fixture.team.id));
      await createIssueSubscription(database.db, { issueId: fixture.public.issue.id, userId: bob });
      try {
        await database.db.update(workspaceMember).set({ role: 'guest' }).where(theirs);
        await running(1);
        await noticeSlas(database.db, now);
        expect(await told()).not.toContain(bob);

        await database.db.update(workspaceMember).set({ role: 'member' }).where(theirs);
        await running(-1);
        await noticeSlas(database.db, now);
        expect(await told()).toContain(bob);
      } finally {
        await database.db.update(workspaceMember).set({ role: 'member' }).where(theirs);
        await database.db.update(team).set({ access: 'private' }).where(eq(team.id, fixture.team.id));
      }
    });

    it('tells nothing of one that is done', async () => {
      await running(-1);
      await database.db
        .update(issue)
        .set({ status: 'done', slaCompletedAt: now })
        .where(eq(issue.id, fixture.public.issue.id));
      expect(await noticeSlas(database.db, now)).toBe(0);
      expect(await notes()).toEqual([]);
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
