import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createInvitation,
  createProject,
  createTeam,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';
import { CHECK, expectViolation, FOREIGN_KEY, UNIQUE } from '../test/violations.js';
import { invitation, signInRequest } from './schema.js';

describe.runIf(hasTestDatabase)('schema: invitation', () => {
  const database = setupTestDatabase();

  it('keeps an email invitation without a token until the worker makes it', async () => {
    const row = await createInvitation(database.db);
    expect(row).toMatchObject({ kind: 'email', tokenHash: null, acceptedAt: null, revokedAt: null });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeGreaterThan(6.9 * 86_400_000);
  });

  it.each([
    ['an email invitation without an address', { kind: 'email', email: null } as const, 'invitation_email_check'],
    ['a link with an address', { kind: 'link', email: 'a@example.test' } as const, 'invitation_email_check'],
    ['a link without a token', { kind: 'link', email: null, tokenHash: null } as const, 'invitation_link_token_check'],
    ['an unknown kind', { kind: 'code' as never }, undefined],
  ])('refuses %s', async (_, overrides, constraint: string | undefined) => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const { userId: invitedById } = await createWorkspaceMember(database.db, { workspaceId, role: 'owner' });
    await expectViolation(
      database.db.insert(invitation).values({
        email: 'x@example.test',
        tokenHash: randomBytes(32),
        expiresAt: sql`now()`,
        ...overrides,
        workspaceId,
        invitedById,
      }),
      CHECK,
      constraint,
    );
  });

  it('refuses a project without its team, and a team or project of another workspace', async () => {
    const { id: workspaceId } = await createWorkspace(database.db);
    const team = await createTeam(database.db, { workspaceId });
    const project = await createProject(database.db, { teamId: team.id });
    await expectViolation(
      createInvitation(database.db, { workspaceId, projectId: project.id }),
      CHECK,
      'invitation_project_team_check',
    );
    await expectViolation(
      createInvitation(database.db, { workspaceId, teamId: (await createTeam(database.db)).id }),
      FOREIGN_KEY,
      'invitation_team_fk',
    );
    await expectViolation(
      createInvitation(database.db, { workspaceId, teamId: team.id, projectId: (await createProject(database.db)).id }),
      FOREIGN_KEY,
      'invitation_project_fk',
    );
    expect(await createInvitation(database.db, { workspaceId, teamId: team.id, projectId: project.id })).toBeTruthy();
  });

  describe('one open email invitation per address and scope', () => {
    it('refuses a second one for the same address and scope, the workspace scope too (nulls are equal)', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      const team = await createTeam(database.db, { workspaceId });
      const email = 'twice@example.test';
      for (const scope of [{}, { teamId: team.id }]) {
        await createInvitation(database.db, { workspaceId, email, ...scope });
        await expectViolation(
          createInvitation(database.db, { workspaceId, email, ...scope }),
          UNIQUE,
          'invitation_open_email_unique',
        );
      }
    });

    it('allows another scope, another address, another workspace, and links without an address', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      const team = await createTeam(database.db, { workspaceId });
      const email = 'many@example.test';
      await createInvitation(database.db, { workspaceId, email });
      await createInvitation(database.db, { workspaceId, email, teamId: team.id });
      await createInvitation(database.db, { workspaceId, email: 'other@example.test' });
      await createInvitation(database.db, { email });
      await createInvitation(database.db, { workspaceId, kind: 'link' });
      await createInvitation(database.db, { workspaceId, kind: 'link' });
    });

    it('frees the place when the invitation is revoked or accepted', async () => {
      const { id: workspaceId } = await createWorkspace(database.db);
      const email = 'again@example.test';
      const first = await createInvitation(database.db, { workspaceId, email, revokedAt: sql`now()` as never });
      const second = await createInvitation(database.db, { workspaceId, email, acceptedAt: sql`now()` as never });
      expect(await createInvitation(database.db, { workspaceId, email })).toBeTruthy();
      expect(first.id).not.toBe(second.id);
    });
  });

  it('keeps a token hash once', async () => {
    const tokenHash = randomBytes(32);
    await createInvitation(database.db, { kind: 'link', tokenHash });
    await expectViolation(
      createInvitation(database.db, { kind: 'link', tokenHash }),
      UNIQUE,
      'invitation_token_hash_unique',
    );
  });

  it('is kept by the sign-in request it let in, until the invitation is deleted', async () => {
    const link = await createInvitation(database.db, { kind: 'link' });
    const [request] = await database.db
      .insert(signInRequest)
      .values({
        email: 'via-link@example.test',
        tokenHash: randomBytes(32),
        codeHmac: randomBytes(32),
        expiresAt: sql`now() + interval '15 minutes'` as never,
        invitationId: link.id,
      })
      .returning();
    expect(request?.invitationId).toBe(link.id);
    await database.db.delete(invitation).where(sql`${invitation.id} = ${link.id}`);
    const [after] = await database.db.select().from(signInRequest).where(sql`${signInRequest.id} = ${request?.id}`);
    expect(after?.invitationId).toBeNull();
  });

  it('refuses a person who invited to be deleted while the invitation exists', async () => {
    const { id: invitedById } = await createUser(database.db);
    await createInvitation(database.db, { invitedById });
    await expectViolation(
      database.db.execute(sql`delete from "user" where id = ${invitedById}`),
      '23001',
      'invitation_invited_by_id_user_id_fk',
    );
  });
});
