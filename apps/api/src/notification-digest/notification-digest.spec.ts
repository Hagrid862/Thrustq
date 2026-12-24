import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NotificationType } from '@thrustq/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { notification, pageNotification, workspaceMember } from '../database/schema.js';
import { MailService } from '../mail/mail.service.js';
import { MailDeliveryError } from '../mail/mail-transport.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createDocument,
  createDocumentComment,
  createInitiative,
  createIssue,
  createNotification,
  createNotificationPreference,
  createPageNotification,
  createProject,
  createProjectMember,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { sentEmails } from '../test/mail.js';
import { DIGEST_MAX_ITEMS, NotificationDigest } from './notification-digest.js';
import { deriveUnsubscribeKey, verifyUnsubscribeToken } from './unsubscribe-token.js';

// The email digest (#445, P11) with a clock the test sets: batching, the 15-minute wait and pause, a read before the
// email, the switches, visibility, a failed send and two runs at once.

const appUrl = 'https://app.thrustq.test';
const secret = 'test-only-sign-in-code-secret-0123456789';
const key = deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: secret });
const MINUTE = 60_000;
/** "Now" of most tests. The clock is a plain variable, so a test moves it by assigning. */
const noon = new Date('2026-12-15T12:00:00.000Z');
const before = (asOf: Date, minutes: number) => new Date(asOf.getTime() - minutes * MINUTE);

describe.runIf(hasTestDatabase)('the notification email digest', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let digest: NotificationDigest;
  let mail: MailService;
  const clock = { current: noon };
  let ada: string;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: appUrl,
      SIGN_IN_CODE_SECRET: secret,
    });
    const fixed: Clock = { now: () => clock.current };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue(fixed)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
    digest = app.get(NotificationDigest);
    ada = (await createUser(database.db, { name: 'Ada' })).id;
    mail = app.get(MailService);
  });

  afterAll(() => app?.close());
  beforeEach(() => {
    clock.current = noon;
    vi.restoreAllMocks();
  });

  /** A workspace with a team, a public project and a person who can see it. */
  async function world() {
    const workspace = await createWorkspace(database.db);
    const team = await createTeam(database.db, { workspaceId: workspace.id });
    const project = await createProject(database.db, { teamId: team.id });
    const person = await createUser(database.db);
    await createWorkspaceMember(database.db, { workspaceId: workspace.id, userId: person.id });
    await createTeamMember(database.db, { teamId: team.id, userId: person.id });
    return { workspace, team, project, person };
  }
  type World = Awaited<ReturnType<typeof world>>;

  /** An unread, un-emailed notification for `person`, `minutes` old at `asOf`, about a new issue of the project. */
  async function notify(
    w: Pick<World, 'project' | 'person'>,
    options: { minutes?: number; type?: NotificationType; title?: string; readAt?: Date | null } = {},
  ) {
    const issue = await createIssue(database.db, {
      projectId: w.project.id,
      title: options.title ?? 'Fix the login page',
    });
    return createNotification(database.db, {
      userId: w.person.id,
      issueId: issue.id,
      type: options.type ?? 'assigned',
      actorId: ada,
      createdAt: before(noon, options.minutes ?? 20),
      readAt: options.readAt ?? null,
    });
  }

  const emailsTo = (person: { email: string }) => sentEmails(app).filter((message) => message.to === person.email);
  const rowOf = async (id: string) =>
    (
      await database.db.select().from(notification).where(eq(notification.id, id))
    )[0] as typeof notification.$inferSelect;

  it('emails an initiative update with its link, once, where the person asked for those emails (#810)', async () => {
    const w = await world();
    const goal = await createInitiative(database.db, {
      workspaceId: w.workspace.id,
      creatorId: w.person.id,
      name: 'Ship it',
    });
    await createNotificationPreference(database.db, {
      userId: w.person.id,
      workspaceId: w.workspace.id,
      type: 'initiative_updated',
      email: true,
    });
    const row = await createPageNotification(database.db, {
      userId: w.person.id,
      workspaceId: w.workspace.id,
      initiativeId: goal.id,
      actorId: ada,
      createdAt: before(noon, 20),
    });

    expect(await digest.run(noon)).toEqual({ emailed: 1, notifications: 1, failed: 0 });
    const [email] = emailsTo(w.person);
    expect(email?.text).toContain('Ship it');
    expect(email?.text).toContain(`${appUrl}/${w.workspace.slug}/initiative/${goal.id}`);
    const [marked] = await database.db.select().from(pageNotification).where(eq(pageNotification.id, row.id));
    expect(marked?.emailedAt?.toISOString()).toBe(noon.toISOString());
    await digest.run(new Date(noon.getTime() + 60 * MINUTE));
    expect(emailsTo(w.person)).toHaveLength(1);
  });

  it('links a comment on a document to that comment', async () => {
    const w = await world();
    const page = await createDocument(database.db, { workspaceId: w.workspace.id, creatorId: w.person.id });
    const comment = await createDocumentComment(database.db, { documentId: page.id, authorId: ada });
    await createPageNotification(database.db, {
      userId: w.person.id,
      workspaceId: w.workspace.id,
      type: 'mentioned',
      documentId: page.id,
      commentId: comment.id,
      actorId: ada,
      createdAt: before(noon, 20),
    });
    await createNotificationPreference(database.db, {
      userId: w.person.id,
      workspaceId: w.workspace.id,
      type: 'mentioned',
      email: true,
    });

    expect(await digest.run(noon)).toEqual({ emailed: 1, notifications: 1, failed: 0 });
    expect(emailsTo(w.person)[0]?.text).toContain(
      `${appUrl}/${w.workspace.slug}/documents/${page.id}#comment-${comment.id}`,
    );
  });

  it('emails a notification that is still unread after 15 minutes, once, and marks it', async () => {
    const w = await world();
    const row = await notify(w, { minutes: 20, title: 'Fix the login page' });

    const result = await digest.run(noon);

    expect(result).toEqual({ emailed: 1, notifications: 1, failed: 0 });
    const [email] = emailsTo(w.person);
    expect(emailsTo(w.person)).toHaveLength(1);
    expect(email?.subject).toMatch(/^Ada assigned you: Q[A-Z]{4}-\d+ Fix the login page$/);
    expect(email?.text).toContain('Fix the login page');
    expect(email?.text).toContain(`${appUrl}/${w.workspace.slug}/issue/`);
    expect((await rowOf(row.id)).emailedAt?.toISOString()).toBe(noon.toISOString());
    // Run again: it is marked, so nothing more.
    await digest.run(noon);
    await digest.run(new Date(noon.getTime() + 60 * MINUTE));
    expect(emailsTo(w.person)).toHaveLength(1);
  });

  it('waits until a notification is 15 minutes old', async () => {
    const w = await world();
    const row = await notify(w, { minutes: 14 });

    await digest.run(noon);
    expect(emailsTo(w.person)).toHaveLength(0);
    expect((await rowOf(row.id)).emailedAt).toBeNull();

    // A minute later it is 15 minutes old: exactly 15 is enough.
    await digest.run(new Date(noon.getTime() + MINUTE));
    expect(emailsTo(w.person)).toHaveLength(1);
  });

  it('sends nothing for a notification that was read before the email', async () => {
    const w = await world();
    const row = await notify(w, { minutes: 30, readAt: before(noon, 20) });

    const result = await digest.run(noon);

    expect(result.emailed).toBe(0);
    expect(emailsTo(w.person)).toHaveLength(0);
    expect((await rowOf(row.id)).emailedAt).toBeNull();
  });

  it('sends nothing when the person has no unread notification left', async () => {
    const w = await world();
    expect(await digest.run(noon)).toEqual({ emailed: 0, notifications: 0, failed: 0 });
    expect(emailsTo(w.person)).toHaveLength(0);
  });

  it('puts every ready notification of a person in one email', async () => {
    const w = await world();
    await notify(w, { minutes: 40, title: 'First issue' });
    await notify(w, { minutes: 30, title: 'Second issue', type: 'mentioned' });
    await notify(w, { minutes: 20, title: 'Third issue' });

    expect(await digest.run(noon)).toEqual({ emailed: 1, notifications: 3, failed: 0 });

    const [email] = emailsTo(w.person);
    expect(emailsTo(w.person)).toHaveLength(1);
    expect(email?.subject).toBe('3 new notifications on Thrustq');
    for (const title of ['First issue', 'Second issue', 'Third issue']) expect(email?.text).toContain(title);
  });

  it('sends at most one email per person in 15 minutes', async () => {
    const w = await world();
    await notify(w, { minutes: 20, title: 'Old news' });
    await digest.run(noon);
    // Five minutes old at the first run, so not ready; it is 15 minutes old at 12:10, but the pause runs to 12:15.
    const later = await notify(w, { minutes: 5, title: 'New news' });

    await digest.run(new Date(noon.getTime() + 10 * MINUTE));
    expect(emailsTo(w.person)).toHaveLength(1);
    expect((await rowOf(later.id)).emailedAt).toBeNull();

    await digest.run(new Date(noon.getTime() + 14 * MINUTE + 59_000));
    expect(emailsTo(w.person)).toHaveLength(1);

    await digest.run(new Date(noon.getTime() + 15 * MINUTE));
    expect(emailsTo(w.person)).toHaveLength(2);
    expect(emailsTo(w.person)[1]?.text).toContain('New news');
    expect(emailsTo(w.person)[1]?.text).not.toContain('Old news');
  });

  it('reads the clock when no moment is given', async () => {
    const w = await world();
    await notify(w, { minutes: 20 });
    clock.current = noon;
    await digest.run();
    expect(emailsTo(w.person)).toHaveLength(1);
  });

  describe('the email switch of the type', () => {
    it.each([
      ['assigned', 1],
      ['mentioned', 1],
      ['commented', 0],
      ['status_changed', 0],
    ] as const)('uses the default of P11 for %s: %i email', async (type, emails) => {
      const w = await world();
      await notify(w, { type });
      await digest.run(noon);
      expect(emailsTo(w.person)).toHaveLength(emails);
    });

    it('sends a type the person turned email on for', async () => {
      const w = await world();
      await createNotificationPreference(database.db, {
        userId: w.person.id,
        workspaceId: w.workspace.id,
        type: 'commented',
        email: true,
      });
      await notify(w, { type: 'commented' });
      await digest.run(noon);
      expect(emailsTo(w.person)).toHaveLength(1);
    });

    it('does not send a type that has email off now, even though the row was made while it was on', async () => {
      const w = await world();
      const row = await notify(w, { type: 'assigned' });
      await createNotificationPreference(database.db, {
        userId: w.person.id,
        workspaceId: w.workspace.id,
        type: 'assigned',
        inApp: true,
        email: false,
      });

      await digest.run(noon);

      expect(emailsTo(w.person)).toHaveLength(0);
      expect((await rowOf(row.id)).emailedAt).toBeNull();
    });

    it('sends the other types of the same person, and leaves the one that is off', async () => {
      const w = await world();
      await createNotificationPreference(database.db, {
        userId: w.person.id,
        workspaceId: w.workspace.id,
        type: 'assigned',
        email: false,
      });
      await notify(w, { type: 'assigned', title: 'Switched off' });
      await notify(w, { type: 'mentioned', title: 'Mentioned in this one' });

      await digest.run(noon);

      const [email] = emailsTo(w.person);
      expect(email?.text).toContain('Mentioned in this one');
      expect(email?.text).not.toContain('Switched off');
    });

    it('sends a row made for the digest alone (in-app off, email on)', async () => {
      const w = await world();
      await createNotificationPreference(database.db, {
        userId: w.person.id,
        workspaceId: w.workspace.id,
        type: 'assigned',
        inApp: false,
        email: true,
      });
      await notify(w, { type: 'assigned' });
      await digest.run(noon);
      expect(emailsTo(w.person)).toHaveLength(1);
    });

    it('reads the switch of the notification’s own workspace', async () => {
      const w = await world();
      const other = await world();
      // The person is in both workspaces; only the first has email off for `assigned`.
      await createWorkspaceMember(database.db, { workspaceId: other.workspace.id, userId: w.person.id });
      await createTeamMember(database.db, { teamId: other.team.id, userId: w.person.id });
      await createNotificationPreference(database.db, {
        userId: w.person.id,
        workspaceId: w.workspace.id,
        type: 'assigned',
        email: false,
      });
      await notify(w, { title: 'In the first workspace' });
      await notify({ project: other.project, person: w.person }, { title: 'In the second workspace' });

      await digest.run(noon);

      const [email] = emailsTo(w.person);
      expect(email?.text).toContain('In the second workspace');
      expect(email?.text).not.toContain('In the first workspace');
    });
  });

  describe('visibility', () => {
    it('never includes an issue the person can no longer see, and does not mark it', async () => {
      const w = await world();
      const hidden = await createProject(database.db, { teamId: w.team.id, access: 'private' });
      const visible = await notify(w, { title: 'Still visible' });
      const gone = await notify({ project: hidden, person: w.person }, { title: 'Secret roadmap' });

      await digest.run(noon);

      const [email] = emailsTo(w.person);
      expect(email?.text).toContain('Still visible');
      expect(email?.text).not.toContain('Secret roadmap');
      expect(email?.html).not.toContain('Secret roadmap');
      expect((await rowOf(visible.id)).emailedAt).not.toBeNull();
      expect((await rowOf(gone.id)).emailedAt).toBeNull();
    });

    it('sends nothing when every issue is hidden', async () => {
      const w = await world();
      const hidden = await createProject(database.db, { teamId: w.team.id, access: 'private' });
      await notify({ project: hidden, person: w.person }, { title: 'Secret roadmap' });
      await digest.run(noon);
      expect(emailsTo(w.person)).toHaveLength(0);
    });

    it('includes it again if the person can see it again', async () => {
      const w = await world();
      const hidden = await createProject(database.db, { teamId: w.team.id, access: 'private' });
      await notify({ project: hidden, person: w.person }, { title: 'Back in view' });
      await digest.run(noon);
      expect(emailsTo(w.person)).toHaveLength(0);
      await createProjectMember(database.db, { projectId: hidden.id, userId: w.person.id });
      await digest.run(noon);
      expect(emailsTo(w.person)[0]?.text).toContain('Back in view');
    });

    it('sends nothing to a person who left the workspace', async () => {
      const w = await world();
      await notify(w);
      await database.db
        .update(workspaceMember)
        .set({ removedAt: noon })
        .where(and(eq(workspaceMember.userId, w.person.id), eq(workspaceMember.workspaceId, w.workspace.id)));
      await digest.run(noon);
      expect(emailsTo(w.person)).toHaveLength(0);
    });
  });

  it('never emails a notification older than a day (the guard against a backlog)', async () => {
    const w = await world();
    const stale = await notify(w, { minutes: 25 * 60, title: 'Last week' });
    await digest.run(noon);
    expect(emailsTo(w.person)).toHaveLength(0);
    expect((await rowOf(stale.id)).emailedAt).toBeNull();
  });

  it('groups the notifications of several workspaces in one email, with unsubscribe links of each', async () => {
    const first = await world();
    const second = await world();
    await createWorkspaceMember(database.db, { workspaceId: second.workspace.id, userId: first.person.id });
    await createTeamMember(database.db, { teamId: second.team.id, userId: first.person.id });
    await notify(first, { title: 'In the first', type: 'assigned' });
    await notify({ project: second.project, person: first.person }, { title: 'In the second', type: 'mentioned' });

    await digest.run(noon);

    expect(emailsTo(first.person)).toHaveLength(1);
    const email = emailsTo(first.person)[0];
    expect(email?.text).toContain(first.workspace.name);
    expect(email?.text).toContain(second.workspace.name);
    expect(email?.text).toContain(`${appUrl}/${first.workspace.slug}/inbox`);
    expect(email?.text).toContain(`${appUrl}/${second.workspace.slug}/inbox`);

    const tokens = [...(email?.text.matchAll(/\/unsubscribe#token=(\S+)/g) ?? [])].map((match) => match[1] ?? '');
    const scopes = tokens.map((token) => verifyUnsubscribeToken(key, token));
    expect(scopes).toContainEqual({ userId: first.person.id, workspaceId: first.workspace.id, type: 'assigned' });
    expect(scopes).toContainEqual({ userId: first.person.id, workspaceId: second.workspace.id, type: 'mentioned' });
    expect(scopes).toContainEqual({ userId: first.person.id, workspaceId: 'all', type: 'all' });
    // Nothing in it is for another person.
    for (const scope of scopes) expect(scope?.userId).toBe(first.person.id);
  });

  it('sends the one-click headers, with a URL that names the person only', async () => {
    const w = await world();
    await notify(w);
    await digest.run(noon);
    const [email] = emailsTo(w.person);
    const header = email?.headers?.['List-Unsubscribe'] ?? '';
    expect(email?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(header).toMatch(new RegExp(`^<${appUrl}/api/notifications/unsubscribe\\?token=[\\w.-]+>$`));
    const token = new URL(header.slice(1, -1)).searchParams.get('token') ?? '';
    expect(verifyUnsubscribeToken(key, token)).toEqual({ userId: w.person.id, workspaceId: 'all', type: 'all' });
  });

  it('puts no comment text in the email, and escapes a title', async () => {
    const w = await world();
    await notify(w, { title: '<script>alert(1)</script> & more', type: 'commented' });
    await createNotificationPreference(database.db, {
      userId: w.person.id,
      workspaceId: w.workspace.id,
      type: 'commented',
      email: true,
    });
    await digest.run(noon);
    const [email] = emailsTo(w.person);
    expect(email?.html).not.toContain('<script>');
    expect(email?.html).toContain('&lt;script&gt;');
  });

  describe('a failed send', () => {
    it('puts the notifications back and sends them at the next run', async () => {
      const w = await world();
      const row = await notify(w);
      vi.spyOn(mail, 'sendNotificationDigest').mockRejectedValueOnce(
        new MailDeliveryError('Resend could not be reached'),
      );

      await expect(digest.run(noon)).rejects.toThrow('1 notification digests were not sent');

      expect(emailsTo(w.person)).toHaveLength(0);
      expect((await rowOf(row.id)).emailedAt).toBeNull();
      // The pause does not start for an email that was not sent: the next run (5 minutes later) is the retry.
      await digest.run(new Date(noon.getTime() + 5 * MINUTE));
      expect(emailsTo(w.person)).toHaveLength(1);
      expect((await rowOf(row.id)).emailedAt?.toISOString()).toBe(new Date(noon.getTime() + 5 * MINUTE).toISOString());
    });

    it('does not stop the others', async () => {
      const failing = await world();
      const fine = await world();
      await notify(failing, { minutes: 40 });
      await notify(fine, { minutes: 20 });
      const send = mail.sendNotificationDigest.bind(mail);
      vi.spyOn(mail, 'sendNotificationDigest').mockImplementation(async (message) => {
        if (message.to === failing.person.email) throw new MailDeliveryError('Resend refused the email: HTTP 500');
        return send(message);
      });

      await expect(digest.run(noon)).rejects.toThrow('1 notification digests were not sent');

      expect(emailsTo(fine.person)).toHaveLength(1);
      expect(emailsTo(failing.person)).toHaveLength(0);
    });

    it('does not log what the email said', async () => {
      const w = await world();
      await notify(w, { title: 'A private title' });
      const logged: unknown[] = [];
      const { Logger } = await import('@nestjs/common');
      vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => void logged.push(message));
      vi.spyOn(mail, 'sendNotificationDigest').mockRejectedValueOnce(
        new MailDeliveryError('Resend could not be reached'),
      );

      await expect(digest.run(noon)).rejects.toThrow();

      const text = JSON.stringify(logged);
      expect(text).toContain('notification_digest_not_sent');
      expect(text).not.toContain('A private title');
      expect(text).not.toContain(w.person.email);
      expect(text).not.toContain('token');
    });
  });

  it('sends once when two runs start together', async () => {
    const w = await world();
    await notify(w);
    await Promise.allSettled([digest.run(noon), digest.run(noon), digest.run(noon)]);
    expect(emailsTo(w.person)).toHaveLength(1);
  });

  it(`puts at most ${DIGEST_MAX_ITEMS} notifications in an email and leaves the rest for the next one`, async () => {
    const w = await world();
    const ids: string[] = [];
    for (let i = 0; i < DIGEST_MAX_ITEMS + 5; i++)
      ids.push((await notify(w, { minutes: 100 - i, title: `Issue number ${i}` })).id);

    await digest.run(noon);
    expect(emailsTo(w.person)).toHaveLength(1);
    expect(emailsTo(w.person)[0]?.subject).toBe(`${DIGEST_MAX_ITEMS} new notifications on Thrustq`);
    const left = await database.db
      .select({ id: notification.id })
      .from(notification)
      .where(isNull(notification.emailedAt));
    expect(left.filter((row) => ids.includes(row.id))).toHaveLength(5);

    await digest.run(new Date(noon.getTime() + 15 * MINUTE));
    expect(emailsTo(w.person)).toHaveLength(2);
    expect(emailsTo(w.person)[1]?.subject).toBe('5 new notifications on Thrustq');
  });

  it('never selects a notification of another person', async () => {
    const a = await world();
    const b = await world();
    await notify(a, { title: 'For A' });
    await notify(b, { title: 'For B' });
    await digest.run(noon);
    expect(emailsTo(a.person)[0]?.text).not.toContain('For B');
    expect(emailsTo(b.person)[0]?.text).not.toContain('For A');
  });

  // #500: without the index, each candidate person costs a read of all their notifications, every five minutes.
  it("looks up a person's last email through the index, not through all their notifications", async () => {
    const w = await world();
    const { id } = await notify(w, { minutes: 20 });
    // A long history of one person: in-app only, never read, never emailed, plus a few old emails.
    await database.db.execute(sql`
      insert into notification (workspace_id, user_id, issue_id, type, actor_id, created_at, emailed_at)
      select workspace_id, user_id, issue_id, 'commented', actor_id, created_at - g * interval '1 minute',
        case when g % 100 = 0 then created_at - g * interval '1 minute' end
      from notification cross join generate_series(1, 20000) as g
      where id = ${id}::uuid`);
    await database.db.execute(sql`analyze notification`);

    const { rows } = await database.db.execute(sql`explain (format json) ${digest.candidates(noon)}`);

    expect(JSON.stringify(rows)).toContain('notification_user_id_emailed_at_idx');
  });
});
