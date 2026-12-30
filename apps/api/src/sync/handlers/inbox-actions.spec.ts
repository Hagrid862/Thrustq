import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type MutationEnvelope, type MutationResultEntry, pushResponseSchema } from '@thrustq/shared';
import { asc, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../../actor/actor-resolver.js';
import { configureApp } from '../../app.js';
import { AppModule } from '../../app.module.js';
import { CONFIG, loadConfig } from '../../config/config.js';
import { change, issueReminder, notification } from '../../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../../test/database.js';
import { createNotification, createNotificationPreference } from '../../test/factories.js';
import { createLeakFixture, type LeakFixture } from '../../test/leak.js';

// Snooze, delete and reminders (#704) through the push endpoint: `notification.snooze`, `.delete`, `.delete_all`,
// `issue.set_reminder`, and what "mark all as read" does with a snoozed one. Who may name whose rows is in the leak
// suite (`owner-actions.spec.ts`).

let counter = 0;
const uuid7 = () => `0193f700-0704-7000-8000-${(++counter).toString(16).padStart(12, '0')}`;
const later = '2099-01-01T09:00:00.000Z';

describe.runIf(hasTestDatabase)('inbox action mutations', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let fixture: LeakFixture;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    fixture = await createLeakFixture(database.db);
  });

  afterAll(() => app?.close());

  const ana = () => fixture.viewers.teamMember.actor.userId;
  const owner = () => fixture.viewers.owner.actor.userId;
  const openIssue = () => fixture.public.issue.id;
  const secretIssue = () => fixture.private.issue.id;

  const run = async (userId: string, name: string, args: Record<string, unknown>): Promise<MutationResultEntry> => {
    const envelope: MutationEnvelope = { mutation_id: uuid7(), name, args };
    const response = await request(app.getHttpServer())
      .post('/api/sync/push')
      .set(TEST_USER_HEADER, userId)
      .send({ protocol_version: 1, workspace_id: fixture.workspace.id, client_id: uuid7(), mutations: [envelope] })
      .expect(200);
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results' || !parsed.results[0]) throw new Error('expected a result');
    return parsed.results[0];
  };
  const note = (over: { issueId?: string; readAt?: Date; type?: 'commented' | 'assigned'; createdAt?: Date } = {}) =>
    createNotification(database.db, {
      userId: ana(),
      actorId: owner(),
      type: 'commented',
      ...over,
      issueId: over.issueId ?? openIssue(),
    });
  const noteOf = async (id: string) =>
    (await database.db.select().from(notification).where(eq(notification.id, id)))[0];
  const opsOf = async (id: string) =>
    (await database.db.select().from(change).where(eq(change.entityId, id)).orderBy(asc(change.seq))).map((row) => ({
      entity: row.entity,
      op: row.op,
      userId: row.userId,
      projectId: row.projectId,
    }));
  const clear = () => database.db.delete(notification);
  const mine = (op: 'upsert' | 'delete', entity = 'notification') => ({
    entity,
    op,
    userId: ana(),
    projectId: fixture.public.project.id,
  });

  it('snoozes: unread again, hidden until then, and the same value writes nothing', async () => {
    const row = await note({ readAt: new Date() });
    expect(await run(ana(), 'notification.snooze', { notification_id: row.id, until: later })).toMatchObject({
      status: 'applied',
    });
    expect(await noteOf(row.id)).toMatchObject({ snoozedUntil: new Date(later), readAt: null });
    await run(ana(), 'notification.snooze', { notification_id: row.id, until: later });
    expect(await opsOf(row.id)).toEqual([mine('upsert')]);

    await run(ana(), 'notification.snooze', { notification_id: row.id, until: null });
    expect(await noteOf(row.id)).toMatchObject({ snoozedUntil: null, readAt: null });
  });

  it('leaves a snoozed one out of "mark all as read" and of "delete all"', async () => {
    await clear();
    const snoozed = await note();
    const shown = await note();
    await run(ana(), 'notification.snooze', { notification_id: snoozed.id, until: later });
    await run(ana(), 'notification.mark_all_read', {});
    expect((await noteOf(snoozed.id))?.readAt).toBeNull();
    expect((await noteOf(shown.id))?.readAt).not.toBeNull();

    await run(ana(), 'notification.delete_all', { read_only: false, before: later });
    expect(await noteOf(shown.id)).toBeUndefined();
    expect(await noteOf(snoozed.id)).toBeDefined();
  });

  it('keeps a queued "delete all" and "mark all as read" off one that was still snoozed when they were made', async () => {
    await clear();
    // The snooze is over by now, but not at the time in the mutation ids of this file.
    const woken = await note();
    await database.db
      .update(notification)
      .set({ snoozedUntil: new Date(Date.now() - 1000) })
      .where(eq(notification.id, woken.id));
    await run(ana(), 'notification.mark_all_read', {});
    await run(ana(), 'notification.delete_all', { read_only: false, before: later });
    expect(await noteOf(woken.id)).toMatchObject({ readAt: null });
  });

  it('archives: read and no longer snoozed, once, and taken back it stays read', async () => {
    await clear();
    const row = await note();
    await run(ana(), 'notification.snooze', { notification_id: row.id, until: later });
    await run(ana(), 'notification.set_archived', { notification_id: row.id, archived: true });
    const archived = await noteOf(row.id);
    expect(archived).toMatchObject({ snoozedUntil: null });
    expect(archived?.archivedAt).not.toBeNull();
    expect(archived?.readAt).not.toBeNull();
    await run(ana(), 'notification.set_archived', { notification_id: row.id, archived: true });
    expect(await opsOf(row.id)).toEqual([mine('upsert'), mine('upsert')]);

    await run(ana(), 'notification.set_archived', { notification_id: row.id, archived: false });
    expect(await noteOf(row.id)).toMatchObject({ archivedAt: null, readAt: archived?.readAt });
  });

  it('brings an archived one back when it is marked unread or snoozed', async () => {
    await clear();
    const unread = await note();
    const snoozed = await note();
    for (const { id } of [unread, snoozed]) {
      await run(ana(), 'notification.set_archived', { notification_id: id, archived: true });
    }
    await run(ana(), 'notification.mark_unread', { notification_id: unread.id });
    await run(ana(), 'notification.snooze', { notification_id: snoozed.id, until: later });
    expect(await noteOf(unread.id)).toMatchObject({ archivedAt: null, readAt: null });
    expect(await noteOf(snoozed.id)).toMatchObject({ archivedAt: null, snoozedUntil: new Date(later) });
  });

  it('archives the read ones only when asked, and "delete all" leaves the archive alone', async () => {
    await clear();
    const read = await note({ readAt: new Date('2026-12-01T10:00:00.000Z') });
    const unread = await note();
    await run(ana(), 'notification.archive_all', { read_only: true, before: later });
    expect((await noteOf(read.id))?.archivedAt).not.toBeNull();
    expect(await noteOf(unread.id)).toMatchObject({ archivedAt: null, readAt: null });

    await run(ana(), 'notification.delete_all', { read_only: false, before: later });
    expect(await noteOf(unread.id)).toBeUndefined();
    // Still there, and still read since when it was read.
    expect(await noteOf(read.id)).toMatchObject({ readAt: new Date('2026-12-01T10:00:00.000Z') });
  });

  it('archives nothing of an issue the person can no longer see', async () => {
    await clear();
    // A row left from before the person lost the private project.
    const hidden = await note({ issueId: secretIssue(), type: 'assigned' });
    const answer = await run(ana(), 'notification.set_archived', { notification_id: hidden.id, archived: true });
    await run(ana(), 'notification.archive_all', { read_only: false, before: later });
    expect(await noteOf(hidden.id)).toMatchObject({ archivedAt: null, readAt: null });
    expect(answer).toMatchObject({ status: 'rejected' });
  });

  it('deletes one, with a delete change for its person, and once only', async () => {
    const row = await note();
    await run(ana(), 'notification.delete', { notification_id: row.id });
    expect(await noteOf(row.id)).toBeUndefined();
    expect(await opsOf(row.id)).toEqual([mine('delete')]);
    expect(await run(ana(), 'notification.delete', { notification_id: row.id })).toMatchObject({ status: 'applied' });
    expect(await opsOf(row.id)).toEqual([mine('delete')]);
  });

  it('delete all: not newer than `before`, only read ones when asked, and not a hidden type or issue', async () => {
    await clear();
    await createNotificationPreference(database.db, {
      userId: ana(),
      workspaceId: fixture.workspace.id,
      type: 'assigned',
      inApp: false,
      email: true,
    });
    const old = new Date('2026-01-01T00:00:00.000Z');
    const read = await note({ readAt: old, createdAt: old });
    const unread = await note({ createdAt: old });
    const newer = await note({ createdAt: new Date('2026-02-01T00:00:00.000Z'), readAt: old });
    const emailOnly = await note({ type: 'assigned', createdAt: old, readAt: old });
    const hidden = await note({ issueId: secretIssue(), createdAt: old, readAt: old });
    const before = '2026-01-15T00:00:00.000Z';

    await run(ana(), 'notification.delete_all', { read_only: true, before });
    expect(await noteOf(read.id)).toBeUndefined();
    for (const kept of [unread, newer, emailOnly, hidden]) expect(await noteOf(kept.id)).toBeDefined();

    await run(ana(), 'notification.delete_all', { read_only: false, before });
    expect(await noteOf(unread.id)).toBeUndefined();
    for (const kept of [newer, emailOnly, hidden]) expect(await noteOf(kept.id)).toBeDefined();
  });

  it('refuses a snooze or a delete about an issue the person cannot see', async () => {
    const hidden = await note({ issueId: secretIssue() });
    for (const [name, args] of [
      ['notification.snooze', { notification_id: hidden.id, until: later }],
      ['notification.delete', { notification_id: hidden.id }],
    ] as const) {
      expect(await run(ana(), name, args)).toMatchObject({ status: 'rejected', code: 'not_found' });
    }
    expect(await noteOf(hidden.id)).toMatchObject({ snoozedUntil: null });
  });

  it('keeps one reminder per person and issue, and removes it with `null`', async () => {
    const reminders = () => database.db.select().from(issueReminder).where(eq(issueReminder.issueId, openIssue()));
    await run(ana(), 'issue.set_reminder', { issue_id: openIssue(), remind_at: later });
    const [first] = await reminders();
    await run(ana(), 'issue.set_reminder', { issue_id: openIssue(), remind_at: later });
    await run(ana(), 'issue.set_reminder', { issue_id: openIssue(), remind_at: '2099-02-01T09:00:00.000Z' });
    expect(await reminders()).toMatchObject([{ id: first?.id, remindAt: new Date('2099-02-01T09:00:00.000Z') }]);

    await run(ana(), 'issue.set_reminder', { issue_id: openIssue(), remind_at: null });
    await run(ana(), 'issue.set_reminder', { issue_id: openIssue(), remind_at: null });
    expect(await reminders()).toEqual([]);
    expect((await opsOf(first?.id ?? '')).map((entry) => entry.op)).toEqual(['upsert', 'upsert', 'delete']);
    expect(await run(ana(), 'issue.set_reminder', { issue_id: secretIssue(), remind_at: later })).toMatchObject({
      status: 'rejected',
      code: 'not_found',
    });
  });
});
