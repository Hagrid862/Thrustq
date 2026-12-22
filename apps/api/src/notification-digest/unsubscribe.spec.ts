import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { apiErrorSchema, type NotificationType, notificationUnsubscribeResultSchema } from '@thrustq/shared';
import { and, eq, like, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CLOCK } from '../common/clock.js';
import { CONFIG, loadConfig } from '../config/config.js';
import { change, notificationPreference, rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createIssue,
  createNotification,
  createNotificationPreference,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { sentEmails } from '../test/mail.js';
import { NotificationDigest } from './notification-digest.js';
import { UNSUBSCRIBE_LIMIT } from './unsubscribe.service.js';
import { deriveUnsubscribeKey, signUnsubscribeToken } from './unsubscribe-token.js';

// The one-click unsubscribe (#445, P11, RFC 8058), through the real route: what a mail provider sends, what the page
// sends, what a forged token gets, and that only the email switch of the right person changes.

const appUrl = 'https://app.thrustq.test';
const secret = 'test-only-sign-in-code-secret-0123456789';
const key = deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: secret });
const PATH = '/api/notifications/unsubscribe';
const noon = new Date('2026-12-15T12:00:00.000Z');

describe.runIf(hasTestDatabase)('one-click unsubscribe', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: database.url,
      PUBLIC_APP_URL: appUrl,
      SIGN_IN_CODE_SECRET: secret,
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .overrideProvider(CLOCK)
      .useValue({ now: () => noon })
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });
  afterAll(() => app?.close());

  async function world() {
    const workspace = await createWorkspace(database.db);
    const team = await createTeam(database.db, { workspaceId: workspace.id });
    const project = await createProject(database.db, { teamId: team.id });
    const person = await createUser(database.db);
    await createWorkspaceMember(database.db, { workspaceId: workspace.id, userId: person.id });
    await createTeamMember(database.db, { teamId: team.id, userId: person.id });
    return { workspace, team, project, person };
  }

  const token = (userId: string, workspaceId: string | 'all', type: NotificationType | 'all') =>
    signUnsubscribeToken(key, { userId, workspaceId, type });

  /** The email switch the person has for the type now: the row's, or null for no row. */
  async function emailSwitch(userId: string, workspaceId: string, type: NotificationType) {
    const [row] = await database.db
      .select()
      .from(notificationPreference)
      .where(
        and(
          eq(notificationPreference.userId, userId),
          eq(notificationPreference.workspaceId, workspaceId),
          eq(notificationPreference.type, type),
        ),
      );
    return row ? { email: row.email, inApp: row.inApp } : null;
  }

  /** What a mail provider sends: a form POST to the header's URL, no cookie, no Origin, no JSON. */
  const oneClick = (value: string) =>
    request(app.getHttpServer())
      .post(`${PATH}?token=${encodeURIComponent(value)}`)
      .type('form')
      .send('List-Unsubscribe=One-Click');

  it('turns the email switch off for the one-click POST of a mail provider (no cookie, no Origin)', async () => {
    const w = await world();

    const response = await oneClick(token(w.person.id, w.workspace.id, 'assigned'));

    expect(response.status).toBe(200);
    expect(notificationUnsubscribeResultSchema.parse(response.body)).toEqual({ status: 'unsubscribed' });
    expect(response.headers['cache-control']).toBe('no-store');
    // The in-app switch is the default (on) and stays.
    expect(await emailSwitch(w.person.id, w.workspace.id, 'assigned')).toEqual({ email: false, inApp: true });
  });

  it('works with the token in a JSON body, as the page sends it', async () => {
    const w = await world();
    const response = await request(app.getHttpServer())
      .post(PATH)
      .send({ token: token(w.person.id, w.workspace.id, 'mentioned') });
    expect(response.status).toBe(200);
    expect(await emailSwitch(w.person.id, w.workspace.id, 'mentioned')).toEqual({ email: false, inApp: true });
  });

  it('works with a mail provider POST that sends no body at all', async () => {
    const w = await world();
    const response = await request(app.getHttpServer()).post(
      `${PATH}?token=${token(w.person.id, w.workspace.id, 'assigned')}`,
    );
    expect(response.status).toBe(200);
    expect(await emailSwitch(w.person.id, w.workspace.id, 'assigned')).toMatchObject({ email: false });
  });

  it('works from the web page (its own origin), and a page of another origin cannot post it', async () => {
    const w = await world();
    const value = token(w.person.id, w.workspace.id, 'assigned');
    const foreign = await request(app.getHttpServer())
      .post(PATH)
      .set('Origin', 'https://evil.example')
      .send({ token: value });
    expect(foreign.status).toBe(403);
    expect(await emailSwitch(w.person.id, w.workspace.id, 'assigned')).toBeNull();

    const own = await request(app.getHttpServer()).post(PATH).set('Origin', appUrl).send({ token: value });
    expect(own.status).toBe(200);
    expect(await emailSwitch(w.person.id, w.workspace.id, 'assigned')).toMatchObject({ email: false });
  });

  it('ignores a session cookie and an API token: the link is the only authority', async () => {
    const w = await world();
    const other = await world();
    const response = await request(app.getHttpServer())
      .post(`${PATH}?token=${token(w.person.id, w.workspace.id, 'assigned')}`)
      .set('Authorization', 'Bearer thrustq_not-a-real-token')
      .set('Cookie', 'thrustq_session=whatever');
    expect(response.status).toBe(200);
    expect(await emailSwitch(w.person.id, w.workspace.id, 'assigned')).toMatchObject({ email: false });
    expect(await emailSwitch(other.person.id, other.workspace.id, 'assigned')).toBeNull();
  });

  it('changes nothing on a GET, which a mail scanner may send', async () => {
    const w = await world();
    const value = token(w.person.id, w.workspace.id, 'assigned');
    for (const path of [`${PATH}?token=${value}`, `/unsubscribe?token=${value}`]) {
      const response = await request(app.getHttpServer()).get(path);
      expect(response.status).toBe(404);
    }
    expect(await emailSwitch(w.person.id, w.workspace.id, 'assigned')).toBeNull();
  });

  it('turns off one type and leaves the others, the in-app switch and other workspaces', async () => {
    const w = await world();
    const other = await world();
    await createWorkspaceMember(database.db, { workspaceId: other.workspace.id, userId: w.person.id });
    await createNotificationPreference(database.db, {
      userId: w.person.id,
      workspaceId: w.workspace.id,
      type: 'commented',
      inApp: false,
      email: true,
    });
    await createNotificationPreference(database.db, {
      userId: w.person.id,
      workspaceId: other.workspace.id,
      type: 'commented',
      email: true,
    });

    await oneClick(token(w.person.id, w.workspace.id, 'commented')).expect(200);

    expect(await emailSwitch(w.person.id, w.workspace.id, 'commented')).toEqual({ email: false, inApp: false });
    expect(await emailSwitch(w.person.id, other.workspace.id, 'commented')).toEqual({ email: true, inApp: true });
    expect(await emailSwitch(w.person.id, w.workspace.id, 'mentioned')).toBeNull();
  });

  it('turns off every type in every workspace of the person for the link of the header, and no one else', async () => {
    const w = await world();
    const other = await world();
    await createWorkspaceMember(database.db, { workspaceId: other.workspace.id, userId: w.person.id });
    const bystander = await createUser(database.db);
    await createWorkspaceMember(database.db, { workspaceId: w.workspace.id, userId: bystander.id });
    await createNotificationPreference(database.db, {
      userId: bystander.id,
      workspaceId: w.workspace.id,
      type: 'assigned',
      email: true,
    });
    await createNotificationPreference(database.db, {
      userId: w.person.id,
      workspaceId: other.workspace.id,
      type: 'commented',
      email: true,
      inApp: false,
    });

    await oneClick(token(w.person.id, 'all', 'all')).expect(200);

    for (const workspaceId of [w.workspace.id, other.workspace.id]) {
      for (const type of ['assigned', 'mentioned'] as const) {
        expect(await emailSwitch(w.person.id, workspaceId, type)).toEqual({ email: false, inApp: true });
      }
    }
    // Types that were already off by default get no row, and one that had a row keeps its in-app switch.
    expect(await emailSwitch(w.person.id, w.workspace.id, 'status_changed')).toBeNull();
    expect(await emailSwitch(w.person.id, other.workspace.id, 'commented')).toEqual({ email: false, inApp: false });
    expect(await emailSwitch(bystander.id, w.workspace.id, 'assigned')).toEqual({ email: true, inApp: true });
  });

  it('records the change, so devices and the preferences page see it, and none when nothing changed', async () => {
    const w = await world();
    const count = async () =>
      (await database.db.select().from(change).where(eq(change.workspaceId, w.workspace.id))).filter(
        (row) => row.entity === 'notification_preference',
      );
    expect(await count()).toHaveLength(0);

    await oneClick(token(w.person.id, w.workspace.id, 'assigned')).expect(200);
    const afterFirst = await count();
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0]?.op).toBe('upsert');

    // Again: already off, so nothing is written and nothing recorded.
    await oneClick(token(w.person.id, w.workspace.id, 'assigned')).expect(200);
    await oneClick(token(w.person.id, w.workspace.id, 'commented')).expect(200);
    expect(await count()).toHaveLength(1);
  });

  it('stops the digest', async () => {
    const w = await world();
    const issue = await createIssue(database.db, { projectId: w.project.id });
    await createNotification(database.db, {
      userId: w.person.id,
      issueId: issue.id,
      type: 'assigned',
      createdAt: new Date(noon.getTime() - 20 * 60_000),
    });
    await oneClick(token(w.person.id, w.workspace.id, 'assigned')).expect(200);

    await app.get(NotificationDigest).run(noon);

    expect(sentEmails(app).filter((message) => message.to === w.person.email)).toHaveLength(0);
  });

  it('answers 200 for a workspace the person has left, and writes nothing', async () => {
    const w = await world();
    const stranger = await world();
    // A genuine link for a workspace this person is not in: possible after they left.
    await oneClick(token(w.person.id, stranger.workspace.id, 'assigned')).expect(200);
    expect(await emailSwitch(w.person.id, stranger.workspace.id, 'assigned')).toBeNull();
  });

  describe('a token that is not genuine', () => {
    it('is 404, changes nothing and gives nothing away', async () => {
      const w = await world();
      const victim = await world();
      const own = token(w.person.id, w.workspace.id, 'assigned');
      const [version, , workspace, type, mac] = own.split('.') as [string, string, string, string, string];
      const forged = [
        [version, victim.person.id, workspace, type, mac].join('.'),
        [version, w.person.id, victim.workspace.id, type, mac].join('.'),
        [version, w.person.id, 'all', type, mac].join('.'),
        [version, w.person.id, workspace, 'mentioned', mac].join('.'),
        [version, w.person.id, workspace, 'all', mac].join('.'),
        // Signed with another key.
        signUnsubscribeToken(deriveUnsubscribeKey({ SIGN_IN_CODE_SECRET: 'another-secret-0123456789abcdefghij' }), {
          userId: victim.person.id,
          workspaceId: 'all',
          type: 'all',
        }),
        // A well-formed token for a person who does not exist.
        `v1.${randomUUID()}.all.all.${'A'.repeat(43)}`,
      ];
      for (const value of forged) {
        const response = await oneClick(value);
        expect(response.status).toBe(404);
        expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      }
      expect(await emailSwitch(victim.person.id, victim.workspace.id, 'assigned')).toBeNull();
      expect(await emailSwitch(w.person.id, w.workspace.id, 'mentioned')).toBeNull();
    });

    it.each([
      ['no token at all', '', 'bad_request'],
      ['a token cut short', 'v1.abc', 'validation_failed'],
      ['text that is not a token', 'hello', 'validation_failed'],
    ])('is a 400 for %s', async (_name, value, code) => {
      const response = await request(app.getHttpServer()).post(value ? `${PATH}?token=${value}` : PATH);
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).code).toBe(code);
    });
  });

  it('limits how often one address may try, generously enough for a mail provider', async () => {
    const forged = `v1.${randomUUID()}.all.all.${'A'.repeat(43)}`;
    const attempt = () => request(app.getHttpServer()).post(`${PATH}?token=${forged}`);
    expect(UNSUBSCRIBE_LIMIT.limit).toBeGreaterThanOrEqual(300);

    expect((await attempt()).status).toBe(404);
    const [counter] = await database.db
      .select({ key: rateLimitCounter.key })
      .from(rateLimitCounter)
      .where(like(rateLimitCounter.key, `${UNSUBSCRIBE_LIMIT.name}:%`));
    if (!counter) throw new Error('The request was not counted');

    // The windows are fixed and follow the database's clock, so sending the whole limit can straddle two of them and
    // reach it in neither. The count is written instead, for the running window and the next: whichever the request
    // after it lands in, it finds that many hits there.
    const window = sql`make_interval(secs => ${UNSUBSCRIBE_LIMIT.windowSeconds})`;
    const alreadyUsed = (count: number) =>
      database.db.execute(sql`
        insert into ${rateLimitCounter} (key, window_start, count)
        select ${counter.key}, date_bin(${window}, now(), timestamptz '2000-01-01 00:00:00+00') + n * ${window}, ${count}
        from generate_series(0, 1) as n
        on conflict (key, window_start) do update set count = excluded.count`);

    await alreadyUsed(UNSUBSCRIBE_LIMIT.limit - 1);
    expect((await attempt()).status).toBe(404);

    await alreadyUsed(UNSUBSCRIBE_LIMIT.limit);
    const limited = await attempt();
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});
