import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ATTACHMENT_MAX_BYTES, apiErrorSchema, attachmentSchema, workspaceFilePageSchema } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { attachment, attachmentBlob, attachmentTrash, document, issue, project } from '../database/schema.js';
import { cleanUp } from '../jobs/cleanup.js';
import { push, startApp, uuid7 } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createDocument,
  createIssue,
  createProject,
  createTeam,
  createTeamMember,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { jpegBytes, pngBytes } from '../test/pictures.js';
import { setCounts } from '../test/rate-limit.js';
import { purgeDueWorkspaces } from '../workspace/workspace-purge.js';
import { ATTACHMENT_UPLOAD_LIMIT, UNCLAIMED_MAX_BYTES } from './attachment.service.js';
import { AttachmentStorage } from './attachment-storage.js';

// Attached files (#701). Who may add and read which file as every kind of person is in the leak suite
// (`leak-suite/rest-paths.spec.ts`).

describe.runIf(hasTestDatabase)('attachments', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp(database.url);
  });
  afterAll(() => app?.close());

  const http = () => request(app.getHttpServer());
  const add = (path: string, userId: string, body: Buffer | string, name = 'file.bin') =>
    http()
      .post(path)
      .set(TEST_USER_HEADER, userId)
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', encodeURIComponent(name))
      .send(body);
  const get = (id: string, userId: string) => http().get(`/api/attachments/${id}`).set(TEST_USER_HEADER, userId);
  const onIssue = (issueId: string) => `/api/issues/${issueId}/attachments`;
  const inWorkspace = (workspaceId: string) => `/api/workspaces/${workspaceId}/attachments`;
  const added = async (path: string, userId: string, body: Buffer | string = 'hello', name?: string) =>
    attachmentSchema.parse((await add(path, userId, body, name).expect(201)).body);
  const rows = (id: string) => database.db.select().from(attachment).where(eq(attachment.id, id));
  const blobs = async (id: string) =>
    (await database.db.select({ id: attachmentBlob.id }).from(attachmentBlob).where(eq(attachmentBlob.id, id))).length;
  const refusal = async (call: request.Test) =>
    apiErrorSchema.parse((await call.expect(400)).body).issues?.[0]?.message;

  const setup = async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const owner = (await createUser(database.db)).id;
    const member = (await createUser(database.db)).id;
    await createWorkspaceMember(database.db, { workspaceId, userId: owner, role: 'owner' });
    await createWorkspaceMember(database.db, { workspaceId, userId: member, role: 'member' });
    const team = await createTeam(database.db, { workspaceId });
    const open = await createProject(database.db, { teamId: team.id, workspaceId });
    const { id: issueId } = await createIssue(database.db, { projectId: team.defaultProjectId, creatorId: owner });
    return { workspaceId, owner, member, team, projectId: open.id, issueId };
  };

  it('stores an image on an issue and serves its bytes, to be shown, with a check on every request', async () => {
    const { owner, issueId } = await setup();
    const bytes = pngBytes();
    const file = await added(onIssue(issueId), owner, bytes, 'Zrzut ekranu (1).png');
    expect(file).toMatchObject({ name: 'Zrzut ekranu (1).png', contentType: 'image/png', size: bytes.length });
    expect(await rows(file.id)).toMatchObject([{ issueId, uploaderId: owner, storage: 'database' }]);
    expect(await database.db.select().from(attachmentTrash)).toEqual([]);

    const response = await get(file.id, owner).expect(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['content-disposition']).toMatch(/^inline; filename="Zrzut ekranu \(1\)\.png"/);
    expect(response.headers['cache-control']).toBe('private, no-cache');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
    expect(response.headers['content-security-policy']).toContain('sandbox');
    expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(Buffer.from(response.body).equals(bytes)).toBe(true);

    const again = await get(file.id, owner)
      .set('If-None-Match', response.headers.etag as string)
      .expect(304);
    expect(again.headers['cache-control']).toBe('private, no-cache');
  });

  it.each([
    ['an HTML page', '<!doctype html><script>alert(1)</script>', 'page.html'],
    ['an SVG', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'picture.svg'],
    ['text called an image', 'GIF? no', 'picture.png'],
    ['an image with too many pixels', pngBytes(20_000, 20_000), 'huge.png'],
  ])('only ever offers %s as a download', async (_what, body, name) => {
    const { owner, issueId } = await setup();
    const file = await added(onIssue(issueId), owner, body, name);
    expect(file.contentType).toBe('application/octet-stream');
    const response = await get(file.id, owner).expect(200);
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(response.headers['content-disposition']).toMatch(/^attachment; /);
  });

  it('keeps a name that can do no harm', async () => {
    const { owner, issueId } = await setup();
    const file = await added(onIssue(issueId), owner, 'x', '../../etc/\r\n"a\u202egpj.exe');
    expect(file.name).toBe('.. .. etc "a gpj.exe');
    const response = await get(file.id, owner).expect(200);
    expect(response.headers['content-disposition']).toBe(
      `attachment; filename=".. .. etc _a gpj.exe"; filename*=UTF-8''..%20..%20etc%20%22a%20gpj.exe`,
    );
    const long = await added(onIssue(issueId), owner, 'x', `${'ż'.repeat(300)}.pdf`);
    expect([...long.name]).toHaveLength(255);
    expect(long.name.endsWith('.pdf')).toBe(true);
  });

  it('refuses a file that is empty, too large or not sent as bytes, and keeps nothing of it', async () => {
    const { owner, issueId } = await setup();
    const before = await database.db.select({ count: sql<number>`count(*)::int` }).from(attachmentBlob);
    expect(await refusal(add(onIssue(issueId), owner, ''))).toBe('The file is empty');
    expect(await refusal(add(onIssue(issueId), owner, Buffer.alloc(ATTACHMENT_MAX_BYTES + 1)))).toBe(
      'A file can be 10 MB at most',
    );
    expect(await refusal(add(onIssue(issueId), owner, '{"a":1}').set('Content-Type', 'application/json'))).toBe(
      'Send the file as application/octet-stream',
    );
    expect(await database.db.select({ count: sql<number>`count(*)::int` }).from(attachmentBlob)).toEqual(before);
  });

  it('takes a file of exactly the limit', async () => {
    const { owner, issueId } = await setup();
    const file = await added(onIssue(issueId), owner, Buffer.alloc(ATTACHMENT_MAX_BYTES, 1));
    expect(file.size).toBe(ATTACHMENT_MAX_BYTES);
  });

  it('stops at the room of the workspace', async () => {
    const { workspaceId, owner, issueId } = await setup();
    // 1024 MB by default: fill all but three bytes with rows of no bytes.
    const room = 1024 * 1024 * 1024;
    await database.db.execute(sql`
      insert into attachment (id, workspace_id, issue_id, uploader_id, name, content_type, size, storage)
      select uuidv7(), ${workspaceId}, ${issueId}, ${owner}, 'filler', 'application/octet-stream',
        case when n <= 102 then ${ATTACHMENT_MAX_BYTES}::int else ${room - 102 * ATTACHMENT_MAX_BYTES - 3}::int end, 'database'
      from generate_series(1, 103) as n`);
    expect(await refusal(add(onIssue(issueId), owner, 'four'))).toBe('The workspace has no room for more files');
    // Nothing of the refused file is left.
    expect(await database.db.select().from(attachmentTrash)).toEqual([]);
    await added(onIssue(issueId), owner, 'two');
  });

  it('limits how many files one person sends in a while', async () => {
    const { owner, issueId } = await setup();
    await added(onIssue(issueId), owner);
    await setCounts(database.db, ATTACHMENT_UPLOAD_LIMIT, ATTACHMENT_UPLOAD_LIMIT.limit);
    const response = await add(onIssue(issueId), owner, 'x').expect(429);
    expect(response.headers['retry-after']).toBeDefined();
  });

  it('refuses a file for an archived project', async () => {
    const { owner, projectId } = await setup();
    const { id: issueId } = await createIssue(database.db, { projectId, creatorId: owner });
    const file = await added(onIssue(issueId), owner);
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId));
    await add(onIssue(issueId), owner, 'x').expect(409);
    // What is there stays readable.
    await get(file.id, owner).expect(200);
  });

  it('keeps the files of an archived project as they are', async () => {
    const { owner, projectId } = await setup();
    const { id: issueId } = await createIssue(database.db, { projectId, creatorId: owner });
    const file = await added(onIssue(issueId), owner);
    await database.db.update(project).set({ archivedAt: new Date() }).where(eq(project.id, projectId));
    await http().delete(`/api/attachments/${file.id}`).set(TEST_USER_HEADER, owner).expect(409);
    expect(await blobs(file.id)).toBe(1);
  });

  it('limits what one person keeps for issues not made yet', async () => {
    const { workspaceId, owner, member, issueId } = await setup();
    const waiting = Array.from({ length: UNCLAIMED_MAX_BYTES / ATTACHMENT_MAX_BYTES }, () => ({
      id: uuid7(),
      workspaceId,
      uploaderId: owner,
      name: 'waiting',
      contentType: 'application/octet-stream' as const,
      size: ATTACHMENT_MAX_BYTES,
      storage: 'database' as const,
    }));
    await database.db.insert(attachment).values(waiting);
    expect(await refusal(add(inWorkspace(workspaceId), owner, 'x'))).toMatch(/waiting for their issue/);
    await added(inWorkspace(workspaceId), member);
    await added(onIssue(issueId), owner);
  });

  it('hides the files of an issue in the trash, and gives them back with it', async () => {
    const { owner, issueId } = await setup();
    const file = await added(onIssue(issueId), owner);

    await database.db.update(issue).set({ deletedAt: new Date() }).where(eq(issue.id, issueId));
    await get(file.id, owner).expect(404);
    await add(onIssue(issueId), owner, 'x').expect(404);
    expect(await rows(file.id)).toHaveLength(1);

    await database.db.update(issue).set({ deletedAt: null }).where(eq(issue.id, issueId));
    await get(file.id, owner).expect(200);
  });

  it('lets the person who added a file, or an owner, delete it, and its bytes go with it', async () => {
    const { owner, member, team, issueId } = await setup();
    await createTeamMember(database.db, { teamId: team.id, userId: member });
    const theirs = await added(onIssue(issueId), owner);
    const mine = await added(onIssue(issueId), member);
    const remove = (id: string, userId: string) =>
      http().delete(`/api/attachments/${id}`).set(TEST_USER_HEADER, userId);

    await remove(theirs.id, member).expect(403);
    await remove(mine.id, member).expect(200);
    await remove(theirs.id, owner).expect(200);
    await get(theirs.id, owner).expect(404);
    expect(await blobs(mine.id)).toBe(0);
    expect(await blobs(theirs.id)).toBe(0);
  });

  it('keeps a file of an issue not made yet to its uploader, until their new issue links to it', async () => {
    const { workspaceId, owner, member, team, projectId } = await setup();
    await createTeamMember(database.db, { teamId: team.id, userId: member });
    const mine = await added(inWorkspace(workspaceId), member);
    const unlinked = await added(inWorkspace(workspaceId), member);
    const theirs = await added(inWorkspace(workspaceId), owner);
    await get(mine.id, member).expect(200);
    await get(mine.id, owner).expect(404);

    const id = uuid7();
    const description = [mine, theirs].map((file) => `[f](/api/attachments/${file.id})`).join(' ');
    const results = await push(app, member, workspaceId, [
      { name: 'issue.create', args: { id, project_id: projectId, title: 'With a file', description } },
    ]);
    expect(results).toMatchObject([{ status: 'applied' }]);

    expect(await rows(mine.id)).toMatchObject([{ issueId: id }]);
    await get(mine.id, owner).expect(200);
    // Linking someone else's file takes it from nobody, and a file no text names stays where it was.
    expect(await rows(theirs.id)).toMatchObject([{ issueId: null }]);
    await get(theirs.id, member).expect(404);
    expect(await rows(unlinked.id)).toMatchObject([{ issueId: null }]);
  });

  it('gives no access through a link: a file stays with its own issue', async () => {
    const { workspaceId, owner, member, issueId } = await setup();
    const file = await added(onIssue(issueId), owner);
    const own = await createProject(database.db, { workspaceId, teamId: (await setupTeamFor(workspaceId, member)).id });
    const results = await push(app, member, workspaceId, [
      {
        name: 'issue.create',
        args: { id: uuid7(), project_id: own.id, title: 'Steal', description: `![x](/api/attachments/${file.id})` },
      },
    ]);
    expect(results).toMatchObject([{ status: 'applied' }]);
    expect(await rows(file.id)).toMatchObject([{ issueId }]);
    await get(file.id, member).expect(404);
  });

  async function setupTeamFor(workspaceId: string, userId: string) {
    const team = await createTeam(database.db, { workspaceId });
    await createTeamMember(database.db, { teamId: team.id, userId });
    return team;
  }

  const drop = async (issueId: string) => {
    await database.db.execute(sql`delete from activity_event where issue_id = ${issueId}`);
    await database.db.execute(sql`delete from issue_alias where issue_id = ${issueId}`);
    await database.db.delete(issue).where(eq(issue.id, issueId));
  };
  const descriptionOf = async (issueId: string) =>
    (await database.db.select({ text: issue.description }).from(issue).where(eq(issue.id, issueId)))[0]?.text;

  it('stores a photo without what the camera wrote in it', async () => {
    const { owner, issueId } = await setup();
    const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 17]), Buffer.from('Exif\0\0GPS 50.06', 'latin1')]);
    const photo = jpegBytes();
    const file = await added(onIssue(issueId), owner, Buffer.concat([photo.subarray(0, 2), exif, photo.subarray(2)]));
    const response = await get(file.id, owner).buffer(true).expect(200);
    expect(Buffer.from(response.body).includes('GPS')).toBe(false);
    expect(file.size).toBe(Buffer.from(response.body).length);
  });

  it('gives a duplicate files of its own, which stay when the original goes and go with the last issue', async () => {
    const { workspaceId, owner, member, team, projectId } = await setup();
    await createTeamMember(database.db, { teamId: team.id, userId: member });
    const { id: original } = await createIssue(database.db, { projectId, creatorId: owner });
    const source = await added(onIssue(original), owner, 'shared bytes');
    const [copyId, secondId, copy, second] = [uuid7(), uuid7(), uuid7(), uuid7()];
    const duplicate = (issueId: string, id: string, sourceId: string) => ({
      name: 'issue.create',
      args: {
        id: issueId,
        project_id: projectId,
        title: 'Copy',
        description: `[file](/api/attachments/${id})`,
        attachment_copies: [{ id, source_id: sourceId }],
      },
    });
    const results = await push(app, member, workspaceId, [
      duplicate(copy, copyId, source.id),
      duplicate(second, secondId, copyId),
    ]);
    expect(results).toMatchObject([{ status: 'applied' }, { status: 'applied' }]);
    expect(await rows(copyId)).toMatchObject([{ issueId: copy, uploaderId: member, blobId: source.id }]);
    expect(await rows(secondId)).toMatchObject([{ issueId: second, blobId: source.id }]);

    await drop(original);
    expect(await blobs(source.id)).toBe(1);
    expect((await get(copyId, owner).expect(200)).body.toString()).toBe('shared bytes');
    await database.db.delete(attachment).where(eq(attachment.id, copyId));
    expect(await blobs(source.id)).toBe(1);
    await drop(second);
    expect(await blobs(source.id)).toBe(0);
  });

  it('releases shared bytes although a later copy took the deleted original’s id', async () => {
    const { workspaceId, owner, member, team, projectId, issueId } = await setup();
    await createTeamMember(database.db, { teamId: team.id, userId: member });
    const big = await added(onIssue(issueId), owner, 'the bytes to be released');
    const small = await added(onIssue(issueId), owner, 'x');
    const copyOf = (id: string, sourceId: string) =>
      push(app, member, workspaceId, [
        {
          name: 'issue.create',
          args: {
            id: uuid7(),
            project_id: projectId,
            title: 'Copy',
            description: `[file](/api/attachments/${id})`,
            attachment_copies: [{ id, source_id: sourceId }],
          },
        },
      ]);
    const first = uuid7();
    await copyOf(first, big.id);
    await database.db.delete(attachment).where(eq(attachment.id, big.id));
    await copyOf(big.id, small.id);
    expect(await rows(big.id)).toMatchObject([{ blobId: small.id }]);

    await database.db.delete(attachment).where(eq(attachment.id, first));
    expect(await blobs(big.id)).toBe(0);
    expect(await blobs(small.id)).toBe(1);
  });

  it('copies no file its sender can’t read: the link stays on the source and gives nothing', async () => {
    const { workspaceId, owner, member, issueId } = await setup();
    const secret = await added(onIssue(issueId), owner, 'secret');
    const own = await createProject(database.db, { workspaceId, teamId: (await setupTeamFor(workspaceId, member)).id });
    const [id, stolen] = [uuid7(), uuid7()];
    const results = await push(app, member, workspaceId, [
      {
        name: 'issue.create',
        args: {
          id,
          project_id: own.id,
          title: 'Copy',
          description: `[x](/api/attachments/${stolen})`,
          attachment_copies: [{ id: stolen, source_id: secret.id }],
        },
      },
    ]);
    expect(results).toMatchObject([{ status: 'applied' }]);
    expect(await rows(stolen)).toEqual([]);
    expect(await descriptionOf(id)).toBe(`[x](/api/attachments/${secret.id})`);
    await get(secret.id, member).expect(404);
  });

  it('treats a document’s files as an issue’s: copied by who sees it, removed when no text ever linked', async () => {
    const { workspaceId, owner, member, projectId } = await setup();
    const [shared, hidden] = [uuid7(), uuid7()];
    await push(app, owner, workspaceId, [
      { name: 'document.create', args: { id: shared, title: 'Shared' } },
      { name: 'document.create', args: { id: hidden, title: 'Hidden', project_id: projectId } },
    ]);
    const onDocument = (id: string) => `/api/documents/${id}/attachments`;
    const seen = await added(onDocument(shared), owner, 'seen');
    const secret = await added(onDocument(hidden), owner, 'secret');
    const forgotten = await added(onDocument(hidden), owner, 'forgotten');
    const own = await createProject(database.db, { workspaceId, teamId: (await setupTeamFor(workspaceId, member)).id });
    const [issueId, copy, stolen] = [uuid7(), uuid7(), uuid7()];
    const results = await push(app, member, workspaceId, [
      {
        name: 'issue.create',
        args: {
          id: issueId,
          project_id: own.id,
          title: 'Copy',
          description: `[a](/api/attachments/${copy}) [b](/api/attachments/${stolen})`,
          attachment_copies: [
            { id: copy, source_id: seen.id },
            { id: stolen, source_id: secret.id },
          ],
        },
      },
    ]);
    expect(results).toMatchObject([{ status: 'applied' }]);
    expect(await rows(copy)).toMatchObject([{ issueId, documentId: null, blobId: seen.id }]);
    expect(await rows(stolen)).toEqual([]);

    await database.db.execute(
      sql`update attachment set created_at = now() - interval '31 days' where document_id is not null`,
    );
    await database.db
      .update(document)
      .set({ content: `[a](/api/attachments/${seen.id})` })
      .where(eq(document.id, shared));
    expect((await cleanUp(database.db)).unlinkedAttachments).toBe(1);
    expect(await rows(forgotten.id)).toEqual([]);
    expect(await rows(seen.id)).toHaveLength(1);
    // The member's issue links it, although the member may not read it.
    expect(await rows(secret.id)).toHaveLength(1);
  });

  it('removes an upload no text ever linked after 30 days, and keeps one that was linked once', async () => {
    const { owner, issueId } = await setup();
    const forgotten = await added(onIssue(issueId), owner);
    const linked = await added(onIssue(issueId), owner);
    const set = (description: string) => database.db.update(issue).set({ description }).where(eq(issue.id, issueId));
    await set(`![a](/api/attachments/${linked.id})`);
    const recent = await added(onIssue(issueId), owner);
    await database.db.execute(
      sql`update attachment set created_at = now() - interval '31 days' where id in (${forgotten.id}, ${linked.id})`,
    );
    expect((await cleanUp(database.db)).unlinkedAttachments).toBe(1);
    expect(await rows(forgotten.id)).toEqual([]);
    expect(await blobs(forgotten.id)).toBe(0);
    expect((await rows(linked.id))[0]?.linkedAt).not.toBeNull();
    expect((await rows(recent.id))[0]?.linkedAt).toBeNull();

    await set('');
    await cleanUp(database.db);
    expect(await rows(linked.id)).toHaveLength(1);
  });

  it('lists a workspace’s files to an owner, page by page, with which ones no text links to', async () => {
    const { workspaceId, owner, member, issueId } = await setup();
    const used = await added(onIssue(issueId), owner, 'used', 'used.txt');
    const unused = await added(onIssue(issueId), owner, 'unused', 'unused.txt');
    await added(inWorkspace(workspaceId), member);
    await database.db
      .update(issue)
      .set({ description: `[f](/api/attachments/${used.id})` })
      .where(eq(issue.id, issueId));
    const list = (userId: string, query = '') =>
      http()
        .get(`${inWorkspace(workspaceId)}${query}`)
        .set(TEST_USER_HEADER, userId);

    await list(member).expect(403);
    const page = workspaceFilePageSchema.parse((await list(owner).expect(200)).body);
    expect(page.items.map((file) => [file.name, file.linked])).toEqual([
      ['unused.txt', false],
      ['used.txt', true],
    ]);
    expect(page.items[0]).toMatchObject({ id: unused.id, issue: { id: issueId }, uploader: { id: owner } });
    expect(page.used_bytes).toBe('used'.length + 'unused'.length + 'hello'.length);
    expect(page.next_cursor).toBeNull();
    await list(owner, '?cursor=nonsense').expect(400);
  });

  it('lists the files of the documents an owner sees beside the issues’, without the trashed ones', async () => {
    const { workspaceId, owner, team, projectId, issueId } = await setup();
    const documentOf = async (name: string, place: { teamId?: string; projectId?: string } = {}) => {
      const { id } = await createDocument(database.db, { workspaceId, creatorId: owner, title: name, ...place });
      return { id, file: await added(`/api/documents/${id}/attachments`, owner, name, `${name}.txt`) };
    };
    const onIssueFile = await added(onIssue(issueId), owner, 'x', 'issue.txt');
    const places = [
      await documentOf('of the workspace'),
      await documentOf('of a team', { teamId: team.id }),
      await documentOf('of a project', { projectId }),
    ];
    const trashed = await documentOf('in the trash');
    await database.db.update(document).set({ deletedAt: new Date() }).where(eq(document.id, trashed.id));

    const response = await http().get(inWorkspace(workspaceId)).set(TEST_USER_HEADER, owner).expect(200);
    const page = workspaceFilePageSchema.parse(response.body);
    expect(page.items.map((file) => [file.id, file.issue?.id ?? null, file.document])).toEqual([
      ...places.toReversed().map(({ id, file }) => [file.id, null, { id, title: file.name.slice(0, -4) }]),
      [onIssueFile.id, issueId, null],
    ]);
  });

  it('releases the bytes when the issue goes, and removes a file no issue took after a week', async () => {
    const { workspaceId, owner, projectId } = await setup();
    const { id: issueId } = await createIssue(database.db, { projectId, creatorId: owner });
    const onIt = await added(onIssue(issueId), owner);
    await database.db.execute(sql`delete from activity_event where issue_id = ${issueId}`);
    await database.db.execute(sql`delete from issue_alias where issue_id = ${issueId}`);
    await database.db.delete(issue).where(eq(issue.id, issueId));
    expect(await rows(onIt.id)).toEqual([]);
    expect(await blobs(onIt.id)).toBe(0);

    const old = await added(inWorkspace(workspaceId), owner);
    const recent = await added(inWorkspace(workspaceId), owner);
    await database.db.execute(sql`update attachment set created_at = now() - interval '8 days' where id = ${old.id}`);
    expect((await cleanUp(database.db)).unclaimedAttachments).toBe(1);
    expect(await blobs(old.id)).toBe(0);
    expect(await blobs(recent.id)).toBe(1);
  });

  it('removes the bytes of an upload that never finished, after a while', async () => {
    const storage = app.get(AttachmentStorage, { strict: false });
    const id = uuid7();
    await storage.store('database').put(id, Buffer.from('half'));
    await database.db.insert(attachmentTrash).values({ id, storage: 'database' });
    expect((await cleanUp(database.db, { storage })).attachmentFiles).toBe(0);
    await database.db.execute(sql`update attachment_trash set created_at = now() - interval '2 hours'`);
    expect((await cleanUp(database.db, { storage })).attachmentFiles).toBe(1);
    expect(await blobs(id)).toBe(0);
    expect(await database.db.select().from(attachmentTrash)).toEqual([]);
  });

  it('notes the bytes of a file in a bucket for the cleanup, and keeps the note while the bucket can’t be reached', async () => {
    const { workspaceId, owner, issueId } = await setup();
    const id = uuid7();
    await database.db.insert(attachment).values({
      id,
      workspaceId,
      issueId,
      uploaderId: owner,
      name: 'in the bucket',
      contentType: 'application/octet-stream',
      size: 1,
      storage: 's3',
    });
    await database.db.delete(attachment).where(eq(attachment.id, id));
    const storage = app.get(AttachmentStorage, { strict: false });
    expect((await cleanUp(database.db, { storage })).attachmentFiles).toBe(0);

    const deleted: string[] = [];
    const bucket = { find: () => ({}), store: () => ({ delete: async (key: string) => void deleted.push(key) }) };
    expect((await cleanUp(database.db, { storage: bucket as unknown as AttachmentStorage })).attachmentFiles).toBe(1);
    expect(deleted).toEqual([id]);
  });

  it('removes the other files when the bucket keeps refusing one', async () => {
    const [kept, gone] = [uuid7(), uuid7()];
    await database.db
      .insert(attachmentTrash)
      .values([kept, gone].map((id) => ({ id, storage: 's3' as const, createdAt: new Date(0) })));
    const bucket = {
      find: () => ({}),
      store: () => ({
        delete: async (key: string) => {
          if (key === kept) throw new Error('403');
        },
      }),
    };
    const storage = bucket as unknown as AttachmentStorage;
    expect((await cleanUp(database.db, { storage })).attachmentFiles).toBe(1);
    expect(await database.db.select({ id: attachmentTrash.id }).from(attachmentTrash)).toEqual([{ id: kept }]);
    await database.db.delete(attachmentTrash);
  });

  it('goes with its workspace, the files of no issue too', async () => {
    const { workspaceId, owner, issueId } = await setup();
    const onIt = await added(onIssue(issueId), owner);
    const loose = await added(inWorkspace(workspaceId), owner);
    await database.db.execute(
      sql`update workspace set delete_after = now() - interval '1 day' where id = ${workspaceId}`,
    );
    expect(await purgeDueWorkspaces(database.db)).toBe(1);
    expect((await blobs(onIt.id)) + (await blobs(loose.id))).toBe(0);
  });
});
