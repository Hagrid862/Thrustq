import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { apiErrorSchema, currentPictureSchema, PICTURE_MAX_BYTES } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { SessionService } from '../auth/session.service.js';
import { change, picture, user, workspace } from '../database/schema.js';
import { startApp } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser, createWorkspace, createWorkspaceMember } from '../test/factories.js';
import { pngBytes, webpBytes } from '../test/pictures.js';
import { setCounts } from '../test/rate-limit.js';
import { PICTURE_UPLOAD_LIMIT } from './picture.service.js';

// Avatars and workspace logos (#700). Who may see which picture as every kind of person is in the leak suite
// (`leak-suite/rest-paths.spec.ts`).

describe.runIf(hasTestDatabase)('pictures', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database.url);
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());
  const put = (path: string, userId: string, body: Buffer | string, type = 'image/png') =>
    http().put(path).set(TEST_USER_HEADER, userId).set('Content-Type', type).send(body);
  const get = (path: string, userId: string) => http().get(path).set(TEST_USER_HEADER, userId);
  const remove = (path: string, userId: string) => http().delete(path).set(TEST_USER_HEADER, userId);
  const uploaded = async (path: string, userId: string, body = pngBytes(), type = 'image/png') => {
    const response = await put(path, userId, body, type).expect(200);
    const { pictureId } = currentPictureSchema.parse(response.body);
    if (!pictureId) throw new Error('No picture');
    return pictureId;
  };
  const stored = async (pictureId: string) =>
    (await database.db.select({ id: picture.id }).from(picture).where(eq(picture.id, pictureId))).length;
  const changesOf = (entity: 'user' | 'workspace', entityId: string) =>
    database.db
      .select({ seq: change.seq })
      .from(change)
      .where(and(eq(change.entity, entity), eq(change.entityId, entityId)));

  const setup = async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createUser(database.db)).id;
    const member = (await createUser(database.db)).id;
    await createWorkspaceMember(database.db, { workspaceId, userId: owner, role: 'owner' });
    await createWorkspaceMember(database.db, { workspaceId, userId: member, role: 'member' });
    return { workspaceId, owner, member };
  };
  const avatarOf = async (userId: string) =>
    (await database.db.select({ id: user.avatarId }).from(user).where(eq(user.id, userId)))[0]?.id;
  const logoOf = async (workspaceId: string) =>
    (await database.db.select({ id: workspace.logoId }).from(workspace).where(eq(workspace.id, workspaceId)))[0]?.id;

  it('stores a person’s avatar, serves its bytes as they are, and tells the clients', async () => {
    const { member } = await setup();
    const bytes = webpBytes('VP8X');
    const id = await uploaded('/api/me/avatar', member, bytes, 'image/webp');
    expect(await avatarOf(member)).toBe(id);
    expect(await changesOf('user', member)).toHaveLength(1);

    const response = await get(`/api/pictures/${id}`, member).expect(200);
    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.headers['cache-control']).toBe('private, max-age=604800, immutable');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(Buffer.from(response.body).equals(bytes)).toBe(true);
  });

  it('says what the file is by its bytes, not by what the request calls it', async () => {
    const { member } = await setup();
    const id = await uploaded('/api/me/avatar', member, pngBytes(), 'image/jpeg');
    expect((await get(`/api/pictures/${id}`, member).expect(200)).headers['content-type']).toBe('image/png');
  });

  it('keeps one picture per person: a new one replaces the old, and removing leaves none', async () => {
    const { member } = await setup();
    const first = await uploaded('/api/me/avatar', member);
    const second = await uploaded('/api/me/avatar', member, pngBytes(128, 128));
    expect(second).not.toBe(first);
    expect([await stored(first), await stored(second)]).toEqual([0, 1]);
    await get(`/api/pictures/${first}`, member).expect(404);

    await remove('/api/me/avatar', member).expect(200);
    expect(await avatarOf(member)).toBeNull();
    expect(await stored(second)).toBe(0);
    expect(await changesOf('user', member)).toHaveLength(3);
    // Nothing to remove writes nothing.
    await remove('/api/me/avatar', member).expect(200);
    expect(await changesOf('user', member)).toHaveLength(3);
  });

  it.each([
    ['SVG, whatever the request calls it', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/png'],
    ['a type that is not one of the three', pngBytes(), 'image/svg+xml'],
    ['a JSON body', '{"data":"x"}', 'application/json'],
    ['a picture with too many pixels', pngBytes(5000, 5000), 'image/png'],
  ])('refuses %s and stores nothing', async (_, body, type) => {
    const { member } = await setup();
    const response = await put('/api/me/avatar', member, body, type).expect(400);
    expect(apiErrorSchema.parse(response.body).code).toBe('validation_failed');
    expect(await avatarOf(member)).toBeNull();
  });

  it('refuses a body over the limit, and takes one of exactly the limit', async () => {
    const { member } = await setup();
    const sized = (bytes: number) => Buffer.concat([pngBytes(), Buffer.alloc(bytes - pngBytes().length)]);
    await put('/api/me/avatar', member, sized(PICTURE_MAX_BYTES + 1)).expect(400);
    await put('/api/me/avatar', member, sized(PICTURE_MAX_BYTES)).expect(200);
  });

  it('lets an owner set and remove the logo; a member is refused and a stranger finds no workspace', async () => {
    const { workspaceId, owner, member } = await setup();
    const stranger = (await createUser(database.db)).id;
    const path = `/api/workspaces/${workspaceId}/logo`;

    await put(path, member, pngBytes()).expect(403);
    await put(path, stranger, pngBytes()).expect(404);
    // The permission is checked before the file: a member learns nothing about what would be accepted.
    await put(path, member, 'nonsense').expect(403);
    expect(await logoOf(workspaceId)).toBeNull();

    const id = await uploaded(path, owner);
    expect(await logoOf(workspaceId)).toBe(id);
    expect(await changesOf('workspace', workspaceId)).toHaveLength(1);
    await get(`/api/pictures/${id}`, member).expect(200);
    await get(`/api/pictures/${id}`, stranger).expect(404);

    await remove(path, member).expect(403);
    await remove(path, stranger).expect(404);
    await remove(path, owner).expect(200);
    expect(await logoOf(workspaceId)).toBeNull();
    expect(await stored(id)).toBe(0);
  });

  it('limits the uploads of one person, and nobody else’s', async () => {
    const { owner, member } = await setup();
    await uploaded('/api/me/avatar', member);
    await setCounts(database.db, PICTURE_UPLOAD_LIMIT, PICTURE_UPLOAD_LIMIT.limit);
    const refused = await put('/api/me/avatar', member, pngBytes()).expect(429);
    expect(apiErrorSchema.parse(refused.body).code).toBe('rate_limited');
    await uploaded('/api/me/avatar', owner);
    // Going back to the initials is not an upload.
    await remove('/api/me/avatar', member).expect(200);
  });

  it('refuses an upload that comes with the session cookie from another origin', async () => {
    const { member } = await setup();
    const created = await database.db.transaction((tx) => app.get(SessionService).create(tx, member, 'Test'));
    const send = (origin: string) =>
      http()
        .put('/api/me/avatar')
        .set('Cookie', `__Host-thrustq_session=${created.token}`)
        .set('Origin', origin)
        .set('Content-Type', 'image/png')
        .send(pngBytes());
    await send('https://elsewhere.example').expect(403);
    await send('https://app.thrustq.test').expect(200);
  });
});
