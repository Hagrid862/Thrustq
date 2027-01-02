import { randomBytes, randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  apiToken,
  change,
  clientMutationResult,
  invitation,
  notification,
  session,
  signInRequest,
  webhook,
  webhookDelivery,
} from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createInvitation, createIssue, createNotification, createUser, createWorkspace } from '../test/factories.js';
import { CLEANUP_TARGETS, cleanUp, deleteExpiredNotifications, deleteInBatches } from './cleanup.js';

// Times relative to the database clock, which is what the cleanup compares with.
const ago = (interval: string) => sql`now() - ${interval}::interval`;
const ahead = (interval: string) => sql`now() + ${interval}::interval`;

describe.runIf(hasTestDatabase)('the cleanup', () => {
  const database = setupTestDatabase();
  let userId: string;

  beforeEach(async () => {
    // Each test starts from no rows of the cleaned tables (the file shares one database).
    await database.db.delete(signInRequest);
    await database.db.delete(session);
    await database.db.delete(apiToken);
    await database.db.delete(clientMutationResult);
    await database.db.delete(invitation);
    await database.db.delete(webhookDelivery);
    userId = (await createUser(database.db)).id;
  });

  const addSignInRequest = (label: string, expiresAt: ReturnType<typeof ago>, consumed = false) =>
    database.db.insert(signInRequest).values({
      email: `${label}@example.test`,
      tokenHash: randomBytes(32),
      codeHmac: randomBytes(32),
      expiresAt: expiresAt as never,
      consumedAt: consumed ? (sql`now()` as never) : null,
    });
  const addSession = (label: string, expiresAt: ReturnType<typeof ago>, revoked = false) =>
    database.db.insert(session).values({
      userId,
      tokenHash: randomBytes(32),
      expiresAt: expiresAt as never,
      revokedAt: revoked ? (sql`now()` as never) : null,
      userAgent: label,
    });
  const addApiToken = (
    name: string,
    overrides: { expiresAt?: ReturnType<typeof ago>; revokedAt?: ReturnType<typeof ago> },
  ) =>
    database.db.insert(apiToken).values({
      userId,
      name,
      tokenHash: randomBytes(32),
      scope: 'read',
      // Made long ago, so that it expired after it was made (a check of the table).
      createdAt: ago('60 days') as never,
      expiresAt: (overrides.expiresAt ?? ahead('10 days')) as never,
      revokedAt: (overrides.revokedAt ?? null) as never,
    });
  const addMutationResult = (name: string, createdAt: ReturnType<typeof ago>) =>
    database.db.insert(clientMutationResult).values({
      clientId: randomUUID(),
      mutationId: randomUUID(),
      userId,
      name,
      outcome: 'applied',
      result: {},
      createdAt: createdAt as never,
    });

  /** `label` is kept in the email, so a test can tell the rows apart. */
  const addInvitation = async (label: string, overrides: Parameters<typeof createInvitation>[1]) => {
    const { id: workspaceId } = await createWorkspace(database.db);
    return createInvitation(database.db, { workspaceId, email: `${label}@example.test`, ...overrides });
  };

  let webhookId: string;
  /** An entry of a delivery log. `error` is kept as the label, so a test can tell the entries apart. */
  const addDelivery = async (label: string, createdAt: ReturnType<typeof ago>, waiting = false) => {
    if (!webhookId) {
      const { id: workspaceId } = await createWorkspace(database.db);
      const [made] = await database.db
        .insert(webhook)
        .values({
          workspaceId,
          createdBy: userId,
          url: 'https://hooks.example.test/',
          events: ['issue.created'],
          secretEncrypted: randomBytes(32),
        })
        .returning();
      webhookId = made?.id ?? '';
    }
    await database.db.insert(webhookDelivery).values({
      webhookId,
      eventId: randomUUID(),
      eventType: 'issue.created',
      attempt: 1,
      error: label,
      nextAttemptAt: waiting ? (sql`now()` as never) : null,
      createdAt: createdAt as never,
    });
  };

  const remaining = async () => ({
    webhookDeliveries: (await database.db.select({ label: webhookDelivery.error }).from(webhookDelivery))
      .map((row) => row.label)
      .sort(),
    invitations: (await database.db.select({ email: invitation.email }).from(invitation))
      .map((row) => row.email)
      .sort(),
    signInRequests: (await database.db.select({ email: signInRequest.email }).from(signInRequest))
      .map((row) => row.email)
      .sort(),
    sessions: (await database.db.select({ label: session.userAgent }).from(session)).map((row) => row.label).sort(),
    apiTokens: (await database.db.select({ name: apiToken.name }).from(apiToken)).map((row) => row.name).sort(),
    mutationResults: (await database.db.select({ name: clientMutationResult.name }).from(clientMutationResult))
      .map((row) => row.name)
      .sort(),
  });

  async function seed() {
    await addSignInRequest('expired', ago('1 minute'));
    await addSignInRequest('expired-used', ago('1 hour'), true);
    await addSignInRequest('live', ahead('10 minutes'));
    await addSignInRequest('live-used', ahead('10 minutes'), true);
    await addSession('expired', ago('1 second'));
    await addSession('expired-revoked', ago('1 day'), true);
    await addSession('live', ahead('29 days'));
    // data-model.md: a revoked session is deleted after its expiry, not when it is revoked.
    await addSession('live-revoked', ahead('29 days'), true);
    // An API token stays 30 days after it expired or was revoked.
    await addApiToken('expired-long-ago', { expiresAt: ago('31 days') });
    await addApiToken('revoked-long-ago', { revokedAt: ago('31 days') });
    await addApiToken('expired-recently', { expiresAt: ago('1 day') });
    await addApiToken('revoked-recently', { revokedAt: ago('1 day') });
    await addApiToken('live', {});
    await addInvitation('expired', { expiresAt: ago('1 minute') as never });
    await addInvitation('expired-revoked', { expiresAt: ago('1 day') as never, revokedAt: sql`now()` as never });
    await addInvitation('expired-accepted', { expiresAt: ago('1 day') as never, acceptedAt: sql`now()` as never });
    await addInvitation('live', { expiresAt: ahead('3 days') as never });
    await addInvitation('live-revoked', { expiresAt: ahead('3 days') as never, revokedAt: sql`now()` as never });
    await addMutationResult('old', ago('31 days'));
    await addMutationResult('recent', ago('29 days'));
    // #527: a delivery log entry goes 30 days after it was made, whatever became of it.
    await addDelivery('old', ago('31 days'));
    await addDelivery('old-waiting', ago('31 days'), true);
    await addDelivery('recent', ago('29 days'));
  }

  it('removes only expired rows: past sign-in requests, sessions and unaccepted invitations, mutation results and webhook deliveries over 30 days old', async () => {
    await seed();
    expect(await cleanUp(database.db)).toEqual({
      signInRequests: 2,
      invitations: 2,
      sessions: 2,
      apiTokens: 2,
      mutationResults: 1,
      webhookDeliveries: 2,
      notifications: 0,
      dueNotices: 0,
      workspaces: 0,
      unclaimedAttachments: 0,
      unlinkedAttachments: 0,
      attachmentFiles: 0,
      expiredImports: 0,
    });
    expect(await remaining()).toEqual({
      webhookDeliveries: ['recent'],
      // An accepted invitation stays, as the record of who joined, even past its expiry.
      invitations: ['expired-accepted@example.test', 'live-revoked@example.test', 'live@example.test'],
      signInRequests: ['live-used@example.test', 'live@example.test'],
      sessions: ['live', 'live-revoked'],
      apiTokens: ['expired-recently', 'live', 'revoked-recently'],
      mutationResults: ['recent'],
    });
  });

  it('is idempotent: running it again, or twice at once, removes nothing more', async () => {
    await seed();
    const [first, second] = await Promise.all([cleanUp(database.db), cleanUp(database.db)]);
    // Together they removed each expired row once.
    expect({
      signInRequests: first.signInRequests + second.signInRequests,
      invitations: first.invitations + second.invitations,
      sessions: first.sessions + second.sessions,
      apiTokens: first.apiTokens + second.apiTokens,
      mutationResults: first.mutationResults + second.mutationResults,
      webhookDeliveries: first.webhookDeliveries + second.webhookDeliveries,
    }).toEqual({
      signInRequests: 2,
      invitations: 2,
      sessions: 2,
      apiTokens: 2,
      mutationResults: 1,
      webhookDeliveries: 2,
    });
    const after = await remaining();

    expect(await cleanUp(database.db)).toEqual({
      signInRequests: 0,
      invitations: 0,
      sessions: 0,
      apiTokens: 0,
      mutationResults: 0,
      webhookDeliveries: 0,
      notifications: 0,
      dueNotices: 0,
      workspaces: 0,
      unclaimedAttachments: 0,
      unlinkedAttachments: 0,
      attachmentFiles: 0,
      expiredImports: 0,
    });
    expect(await remaining()).toEqual(after);
  });

  it('removes a session older than 90 days even when it was used today and has not expired', async () => {
    const make = (label: string, created: string) =>
      database.db.insert(session).values({
        userId,
        tokenHash: randomBytes(32),
        expiresAt: ahead('30 days') as never,
        createdAt: ago(created) as never,
        userAgent: label,
      });
    await make('old', '91 days');
    await make('young', '89 days');
    expect((await cleanUp(database.db)).sessions).toBe(1);
    expect((await remaining()).sessions).toEqual(['young']);
  });

  it('deletes in bounded batches and stops after the last batch of a run', async () => {
    for (let i = 0; i < 5; i++) await addSession(`expired-${i}`, ago('1 hour'));
    const { table, expired } = CLEANUP_TARGETS.sessions;

    expect(await deleteInBatches(database.db, table, expired, { batchSize: 2, maxBatches: 1 })).toBe(2);
    expect((await remaining()).sessions).toHaveLength(3);
    // The next run takes the rest, two at a time.
    expect(await deleteInBatches(database.db, table, expired, { batchSize: 2 })).toBe(3);
    expect((await remaining()).sessions).toEqual([]);
  });

  it('stops between batches when its run is aborted', async () => {
    for (let i = 0; i < 3; i++) await addSession(`expired-${i}`, ago('1 hour'));
    const { table, expired } = CLEANUP_TARGETS.sessions;
    const aborted = AbortSignal.abort();
    expect(await deleteInBatches(database.db, table, expired, { batchSize: 1, signal: aborted })).toBe(0);
    expect((await remaining()).sessions).toHaveLength(3);
  });

  it('skips a row another transaction holds instead of waiting for it, and takes it on the next run', async () => {
    await addSession('held', ago('1 hour'));
    await addSession('free', ago('1 hour'));
    const pool = database.openPool(1);
    const holder = await pool.connect();
    try {
      await holder.query('begin');
      await holder.query(`select 1 from session where user_agent = 'held' for update`);
      // Would hang (and time the test out) if the cleanup waited for the lock.
      expect((await cleanUp(database.db)).sessions).toBe(1);
      expect((await remaining()).sessions).toEqual(['held']);
    } finally {
      await holder.query('rollback');
      holder.release();
    }
    expect((await cleanUp(database.db)).sessions).toBe(1);
    expect((await remaining()).sessions).toEqual([]);
  });
  describe('notifications (P10)', () => {
    const addNotification = async (
      issueId: string,
      recipient: string,
      createdAt: ReturnType<typeof ago>,
      read = false,
    ) =>
      createNotification(database.db, {
        issueId,
        userId: recipient,
        createdAt: createdAt as never,
        readAt: read ? (sql`now()` as never) : null,
      });
    const changesOf = (entityId: string) =>
      database.db.select().from(change).where(eq(change.entityId, entityId)).orderBy(asc(change.seq));

    it('deletes the ones older than 90 days, read or not, writes a delete change for each, and keeps the others', async () => {
      const { id: issueId } = await createIssue(database.db);
      const old = await addNotification(issueId, userId, ago('91 days'));
      const oldRead = await addNotification(issueId, userId, ago('120 days'), true);
      const recent = await addNotification(issueId, userId, ago('89 days'));
      const fresh = await addNotification(issueId, userId, ago('1 minute'));

      expect((await cleanUp(database.db)).notifications).toBe(2);

      const left = (await database.db.select({ id: notification.id }).from(notification)).map((row) => row.id);
      expect(left).toEqual(expect.arrayContaining([recent.id, fresh.id]));
      expect(left).not.toEqual(expect.arrayContaining([old.id]));
      expect(left).not.toEqual(expect.arrayContaining([oldRead.id]));
      for (const gone of [old, oldRead]) {
        // One delete, in the person's user scope and the issue's project: only their devices are told.
        expect(
          (await changesOf(gone.id)).map(({ op, userId: scopeUser, projectId }) => ({ op, scopeUser, projectId })),
        ).toEqual([{ op: 'delete', scopeUser: userId, projectId: expect.any(String) }]);
      }
      expect(await changesOf(recent.id)).toEqual([]);
      // Idempotent.
      expect((await cleanUp(database.db)).notifications).toBe(0);
    });

    it('goes on in bounded batches, each its own transaction, and stops when aborted', async () => {
      const { id: issueId } = await createIssue(database.db);
      for (let i = 0; i < 5; i++) await addNotification(issueId, userId, ago('100 days'));
      const count = () =>
        database.db
          .select({ id: notification.id })
          .from(notification)
          .where(and(eq(notification.issueId, issueId)))
          .then((rows) => rows.length);

      expect(await deleteExpiredNotifications(database.db, { batchSize: 2, maxBatches: 1 })).toBe(2);
      expect(await count()).toBe(3);
      expect(await deleteExpiredNotifications(database.db, { batchSize: 2, signal: AbortSignal.abort() })).toBe(0);
      expect(await count()).toBe(3);
      expect(await deleteExpiredNotifications(database.db, { batchSize: 2 })).toBe(3);
      expect(await count()).toBe(0);
    });

    it('skips a notification another transaction holds instead of waiting for it, and takes it on the next run', async () => {
      const { id: issueId } = await createIssue(database.db);
      const held = await addNotification(issueId, userId, ago('100 days'));
      const free = await addNotification(issueId, userId, ago('100 days'));
      const pool = database.openPool(1);
      const holder = await pool.connect();
      try {
        await holder.query('begin');
        await holder.query('select 1 from notification where id = $1 for update', [held.id]);
        expect((await cleanUp(database.db)).notifications).toBe(1);
        expect(
          await database.db.select({ id: notification.id }).from(notification).where(eq(notification.id, held.id)),
        ).toHaveLength(1);
        expect(
          await database.db.select({ id: notification.id }).from(notification).where(eq(notification.id, free.id)),
        ).toHaveLength(0);
      } finally {
        await holder.query('rollback');
        holder.release();
      }
      expect((await cleanUp(database.db)).notifications).toBe(1);
    });
  });
});
