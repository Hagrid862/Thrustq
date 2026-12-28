// The SQL of a rollback to the release of migration 0025 (scripts/rollback-0025, docs/guides/release.md, Rollback), run
// against today's schema. What the previous API would do meanwhile is written here as SQL: it is not in the tree.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import {
  createComment,
  createIssue,
  createMilestone,
  createProject,
  createTeam,
  createUser,
  createWorkspace,
  createWorkspaceMember,
} from '../test/factories.js';

const script = (name: string) =>
  readFile(fileURLToPath(new URL(`../../../../scripts/rollback-0025/${name}.sql`, import.meta.url)), 'utf8');

/** Every table a script writes, read whole. */
const TABLES = [
  'activity_event',
  'activity_event_ref',
  'api_token',
  'group_collapse',
  'invitation',
  'issue',
  'notification',
  'notification_preference',
  'reaction',
  'team',
  'workspace_member',
];

describe.runIf(hasTestDatabase)('the rollback scripts', { timeout: 30_000 }, () => {
  const database = setupTestDatabase();
  let pool: ReturnType<typeof database.openPool>;

  const query = async <T extends Record<string, unknown>>(text: string, values?: unknown[]) =>
    (await pool.query<T>(text, values)).rows;

  /** One script on a connection of its own, as `psql -f` runs it. */
  const run = async (name: 'api' | 'back' | 'forward') => {
    const client = await pool.connect();
    try {
      await client.query(await script(name));
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  };

  const snapshot = async () => {
    const tables: Record<string, unknown> = {};
    for (const table of TABLES) {
      const rows = await query(`select to_jsonb(t) as row from ${table} t order by t.id`);
      tables[table] = rows.map(({ row }) => row);
    }
    return tables;
  };

  beforeEach(async () => {
    pool ??= database.openPool(2);
    await pool.query('drop schema if exists kept_0025 cascade');
  });

  /** A workspace with a row of each kind the scripts put aside. */
  const seed = async () => {
    const db = database.db;
    const workspace = await createWorkspace(db);
    const workspaceId = workspace.id;
    const owner = (await createWorkspaceMember(db, { workspaceId, role: 'owner' })).userId;
    const team = await createTeam(db, { workspaceId });
    const project = await createProject(db, { teamId: team.id });
    const other = await createProject(db, { teamId: team.id });
    const issue = async (title: string) => createIssue(db, { projectId: project.id, creatorId: owner, title });
    const triage = await issue('Triage');
    const duplicate = await issue('Duplicate');
    const planned = await issue('Planned');
    const moved = await issue('Moved');
    const trashed = await issue('Trashed');
    const comment = await createComment(db, { issueId: planned.id, authorId: owner });
    const deleted = await createComment(db, { issueId: planned.id, authorId: owner });
    const milestone = await createMilestone(db, { projectId: project.id });

    await query(
      `update issue set status = 'triage', snoozed_until = now() + interval '10 days', snoozed_by = $2 where id = $1`,
      [triage.id, owner],
    );
    await query(`update issue set status = 'duplicate' where id = $1`, [duplicate.id]);
    await query(`update issue set milestone_id = $1 where id = any($2)`, [milestone.id, [planned.id, moved.id]]);
    for (const commentId of [comment.id, deleted.id, null]) {
      await query(`insert into reaction (issue_id, comment_id, user_id, emoji) values ($1, $2, $3, '👍')`, [
        planned.id,
        commentId,
        owner,
      ]);
    }
    await query(`update team set cycle_length_weeks = 8 where id = $1`, [team.id]);
    for (const issueId of [planned.id, trashed.id]) {
      const [event] = await query<{ id: string }>(
        `insert into activity_event (issue_id, actor_id, kind, data) values ($1, $2, 'deleted', '{}') returning id`,
        [issueId, owner],
      );
      await query(
        `insert into activity_event_ref (activity_event_id, side, project_id, number) values ($1, 'from', $2, 1)`,
        [event?.id, project.id],
      );
      await query(
        `insert into notification (workspace_id, user_id, issue_id, type, actor_id)
         values ($1, $2, $3, 'reacted', $2)`,
        [workspaceId, owner, issueId],
      );
    }
    await query(
      `insert into notification_preference (workspace_id, user_id, type, in_app, email)
       values ($1, $2, 'reacted', false, false)`,
      [workspaceId, owner],
    );
    await query(
      `insert into group_collapse (workspace_id, user_id, status, collapsed) values ($1, $2, 'triage', true)`,
      [workspaceId, owner],
    );

    const member = async (role: string, removed = false) => {
      const row = await createWorkspaceMember(db, { workspaceId });
      await query(`update workspace_member set role = $2, removed_at = case when $3 then now() end where id = $1`, [
        row.id,
        role,
        removed,
      ]);
      return row;
    };
    const admin = await member('admin');
    const formerAdmin = await member('admin', true);
    const leftAdmin = await member('admin');

    const token = async (userId: string, tokenWorkspace: string | null) => {
      const [row] = await query<{ id: string }>(
        `insert into api_token (user_id, workspace_id, name, token_hash, scope, expires_at)
         values ($1, $2, 'token', sha256(gen_random_uuid()::text::bytea), 'read_write', now() + interval '5 days')
         returning id`,
        [userId, tokenWorkspace],
      );
      return row?.id as string;
    };
    const elsewhere = await createWorkspaceMember(db, { role: 'owner' });
    const two = (await createWorkspaceMember(db, { workspaceId })).userId;
    await createWorkspaceMember(db, { workspaceId: elsewhere.workspaceId, userId: two });
    const one = (await createWorkspaceMember(db, { workspaceId })).userId;
    const tokens = {
      own: await token(one, workspaceId),
      ofTwo: await token(two, elsewhere.workspaceId),
      /** Names no workspace and its owner is in none: it reaches none, and must stay so. */
      ofNobody: await token((await createUser(db)).id, null),
    };

    const invitation = async (kind: 'email' | 'link', role: string, excluded: string[] = []) => {
      const [row] = await query<{ id: string }>(
        `insert into invitation (workspace_id, kind, email, role, token_hash, invited_by_id, expires_at, excluded_user_ids)
         values ($1, $2, $3, $4, sha256(gen_random_uuid()::text::bytea), $5, now() + interval '5 days', $6)
         returning id`,
        [workspaceId, kind, kind === 'email' ? `${role}-${workspaceId}@example.test` : null, role, owner, excluded],
      );
      return row?.id as string;
    };
    const invitations = {
      guest: await invitation('email', 'guest'),
      member: await invitation('email', 'member'),
      link: await invitation('link', 'member'),
      linkButNotFor: await invitation('link', 'member', [formerAdmin.userId]),
    };

    return {
      workspaceId,
      owner,
      project,
      other,
      issues: { triage, duplicate, planned, moved, trashed },
      comment,
      deleted,
      milestone,
      admin,
      formerAdmin,
      leftAdmin,
      two,
      one,
      tokens,
      invitations,
    };
  };

  const revoked = async (table: 'api_token' | 'invitation', id: string) =>
    (await query(`select revoked_at is not null as revoked from ${table} where id = $1`, [id]))[0]?.revoked;
  const count = async (table: string, where = 'true') =>
    Number((await query(`select count(*) from ${table} where ${where}`))[0]?.count);
  const counter = async (workspaceId: string) => {
    const [row] = await query<{ last_seq: string; expired_seq: string }>(
      'select last_seq, expired_seq from workspace_counter where workspace_id = $1',
      [workspaceId],
    );
    return { last: Number(row?.last_seq), expired: Number(row?.expired_seq) };
  };

  it('put aside what the previous release can’t take, and give all of it back', async () => {
    const data = await seed();
    const before = await snapshot();

    await run('api');
    await run('api');
    expect(await revoked('api_token', data.tokens.ofTwo)).toBe(true);
    expect(await revoked('api_token', data.tokens.own)).toBe(false);
    expect(await revoked('api_token', data.tokens.ofNobody)).toBe(false);
    expect(await revoked('invitation', data.invitations.guest)).toBe(true);
    expect(await revoked('invitation', data.invitations.linkButNotFor)).toBe(true);
    expect(await revoked('invitation', data.invitations.member)).toBe(false);
    expect(await revoked('invitation', data.invitations.link)).toBe(false);
    expect(await count('reaction')).toBe(0);
    expect(await count('issue', 'milestone_id is not null')).toBe(0);

    await run('back');
    expect(await count('issue', `status in ('triage', 'duplicate')`)).toBe(0);
    expect(await count('workspace_member', `role not in ('owner', 'member')`)).toBe(0);
    expect(await count('team', 'cycle_length_weeks > 4')).toBe(0);

    const atRollback = await counter(data.workspaceId);
    await run('forward');
    // Every device downloads again, one that was up to date with the rolled back state too.
    expect((await counter(data.workspaceId)).expired).toBeGreaterThan(atRollback.last);
    const after = await snapshot();
    // The one thing that stays: a link that was not for everyone is made again by hand.
    expect(await revoked('invitation', data.invitations.linkButNotFor)).toBe(true);
    await query('update invitation set revoked_at = null where id = $1', [data.invitations.linkButNotFor]);
    expect({ ...after, invitation: (await snapshot()).invitation }).toEqual(before);
    expect(await query(`select 1 from pg_namespace where nspname = 'kept_0025'`)).toEqual([]);

    await run('forward');
    expect(await query('select workspace_id from api_token where id = $1', [data.tokens.ofNobody])).toEqual([
      { workspace_id: null },
    ]);
  });

  it('keep what the previous API did meanwhile', async () => {
    const data = await seed();
    await run('api');
    await run('back');

    // It removes and invites back as a plain member, and removes another; each write sets `updated_at`.
    const write = (id: string, set: string) =>
      query(`update workspace_member set ${set}, updated_at = clock_timestamp() where id = $1`, [id]);
    await write(data.formerAdmin.id, `role = 'member', removed_at = null`);
    await write(data.leftAdmin.id, 'removed_at = now()');
    await write(data.leftAdmin.id, `role = 'member', removed_at = null`);
    // It deletes a comment, moves an issue, and makes a token, which names no workspace.
    await query('delete from comment_search where comment_id = $1', [data.deleted.id]);
    await query('delete from activity_event where comment_id = $1', [data.deleted.id]);
    await query('delete from comment where id = $1', [data.deleted.id]);
    await query('update issue set project_id = $2, number = 100 where id = $1', [data.issues.moved.id, data.other.id]);
    const [made] = await query<{ id: string }>(
      `insert into api_token (user_id, name, token_hash, scope, expires_at, created_at)
       values ($1, 'made meanwhile', sha256('meanwhile'::bytea), 'read', now() + interval '5 days', clock_timestamp())
       returning id`,
      [data.one],
    );

    await run('forward');

    const role = async (id: string) => (await query('select role from workspace_member where id = $1', [id]))[0]?.role;
    expect(await role(data.admin.id)).toBe('admin');
    expect(await role(data.formerAdmin.id)).toBe('member');
    expect(await role(data.leftAdmin.id)).toBe('member');
    expect(await count('reaction', `issue_id = '${data.issues.planned.id}'`)).toBe(2);
    expect(await query('select milestone_id from issue where id = $1', [data.issues.planned.id])).toEqual([
      { milestone_id: data.milestone.id },
    ]);
    expect(await query('select milestone_id from issue where id = $1', [data.issues.moved.id])).toEqual([
      { milestone_id: null },
    ]);
    expect(await query('select workspace_id from api_token where id = $1', [made?.id])).toEqual([
      { workspace_id: data.workspaceId },
    ]);
  });

  it('give back what still has something to hang on, after the new API was live in between', async () => {
    const data = await seed();
    await run('api');
    // The new API, before the second run: the guest looks uninvited, so is invited again.
    const [again] = await query<{ id: string }>(
      `insert into invitation (workspace_id, kind, email, role, token_hash, invited_by_id, expires_at)
       select workspace_id, kind, email, role, sha256('again'::bytea), invited_by_id, expires_at
       from invitation where id = $1 returning id`,
      [data.invitations.guest],
    );
    await run('api');
    await run('back');
    // The new API again, before `forward.sql`: an issue is purged from the trash.
    await query('delete from issue_alias where issue_id = $1', [data.issues.trashed.id]);
    await query('delete from activity_event where issue_id = $1', [data.issues.trashed.id]);
    await query('delete from issue where id = $1', [data.issues.trashed.id]);

    await run('forward');

    expect(await revoked('invitation', again?.id as string)).toBe(false);
    expect(await revoked('invitation', data.invitations.guest)).toBe(true);
    expect(await count('activity_event', `issue_id = '${data.issues.planned.id}' and kind = 'deleted'`)).toBe(1);
    expect(await count('notification', `issue_id = '${data.issues.planned.id}'`)).toBe(1);
    expect(await count('activity_event', `issue_id = '${data.issues.trashed.id}'`)).toBe(0);
    expect(await count('notification', `issue_id = '${data.issues.trashed.id}'`)).toBe(0);
    expect(await query(`select 1 from pg_namespace where nspname = 'kept_0025'`)).toEqual([]);
  });

  it('refuse to start with guests, or out of order', async () => {
    const data = await seed();
    await expect(run('back')).rejects.toThrow('Run api.sql first');
    await query(`update workspace_member set role = 'guest' where id = $1`, [data.admin.id]);
    await expect(run('api')).rejects.toThrow('There are guests');
    expect(await revoked('api_token', data.tokens.ofTwo)).toBe(false);
  });
});
