import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { githubIntegration, githubPullRequest, gitSettings, picture, user, workspace } from '../database/schema.js';
import { cleanUp } from '../jobs/cleanup.js';
import { createWorld, startApp, type World } from '../leak-suite/world.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createWorkspace } from '../test/factories.js';
import { pngBytes } from '../test/pictures.js';
import { PURGED_TABLES, purgeDueWorkspaces } from './workspace-purge.js';

// Removing a workspace after its grace period (#700), against the leak suite's world: two workspaces with something of
// every kind in the first.

describe.runIf(hasTestDatabase)('purging a deleted workspace', () => {
  const database = setupTestDatabase();
  let app: INestApplication;
  let world: World;

  beforeAll(async () => {
    app = await startApp(database.url);
    world = await createWorld(database.db, app);
    const [logo] = await database.db
      .insert(picture)
      .values({ contentType: 'image/png', data: pngBytes() })
      .returning({ id: picture.id });
    await database.db.update(workspace).set({ logoId: logo?.id }).where(eq(workspace.id, world.workspaceId));
    // What the GitHub integration (#693) keeps of a workspace and its teams, beyond the links the world has.
    await database.db
      .insert(githubIntegration)
      .values({ workspaceId: world.workspaceId, secretEncrypted: Buffer.from('s'), createdBy: world.people.owner })
      .onConflictDoNothing();
    await database.db
      .insert(gitSettings)
      .values({ workspaceId: world.workspaceId, branchFormat: '{key}' })
      .onConflictDoNothing();
    await database.db
      .insert(githubPullRequest)
      .values({ workspaceId: world.workspaceId, repository: 'acme/purged', number: 1 })
      .onConflictDoNothing();
    await database.db.execute(sql`
      insert into team_git_automation (team_id, rules)
      select id, '{}' from team where workspace_id = ${world.workspaceId} on conflict do nothing`);
  });
  afterAll(() => app?.close());

  const schedule = (workspaceId: string, at: Date) =>
    database.db.update(workspace).set({ deleteAfter: at }).where(eq(workspace.id, workspaceId));
  const count = async (table: string) => {
    const { rows } = await database.db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from "${table}"`));
    return rows[0]?.n ?? 0;
  };
  const counts = async () =>
    Object.fromEntries(await Promise.all(PURGED_TABLES.map(async (table) => [table, await count(table)] as const)));

  it('names every table that holds a workspace’s data, or one that goes with a named row', async () => {
    const { rows } = await database.db.execute<{ child: string; parent: string; cascades: boolean }>(sql`
      select child.relname as child, parent.relname as parent, c.confdeltype = 'c' as cascades
      from pg_constraint c
      join pg_class child on child.oid = c.conrelid
      join pg_class parent on parent.oid = c.confrelid
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace`);
    // Everything that points at the workspace, at what points at that, and so on.
    const reached = new Set(['workspace']);
    for (let grew = true; grew; ) {
      grew = false;
      for (const { child, parent } of rows) {
        if (reached.has(parent) && !reached.has(child)) {
          reached.add(child);
          grew = true;
        }
      }
    }
    const listed = new Set<string>(PURGED_TABLES);
    const missed = [...reached].filter(
      (table) =>
        !listed.has(table) &&
        !rows.some(({ child, parent, cascades }) => child === table && cascades && listed.has(parent)) &&
        // Set to null when the invitation goes; a sign-in request holds nothing of a workspace.
        table !== 'sign_in_request',
    );
    expect(missed).toEqual([]);
  });

  it('leaves a workspace alone until its date', async () => {
    const before = await counts();
    await schedule(world.workspaceId, new Date(Date.now() + 60_000));
    expect(await purgeDueWorkspaces(database.db)).toBe(0);
    expect(await counts()).toEqual(before);
  });

  it('removes everything of a workspace whose date has passed, and nothing of another', async () => {
    const before = await counts();
    const users = await count('user');
    for (const table of ['issue', 'comment', 'activity_event', 'team', 'project', 'label', 'change']) {
      expect(before[table], `the world has rows of ${table}`).toBeGreaterThan(0);
    }
    // These go by `ON DELETE CASCADE` or are new with the comments, projects and GitHub work.
    const later = [
      'reaction',
      'milestone',
      'project_update',
      'initiative',
      'initiative_project',
      'initiative_update',
      'github_integration',
      'github_pull_request',
      'issue_git_link',
      'git_settings',
      'team_git_automation',
      'favorite',
      'issue_template',
    ];
    for (const table of later) expect(await count(table), `rows of ${table} before`).toBeGreaterThan(0);
    await schedule(world.workspaceId, new Date(Date.now() - 1000));
    // As the scheduled job runs it.
    expect((await cleanUp(database.db)).workspaces).toBe(1);

    const left = await database.db.select({ id: workspace.id }).from(workspace);
    expect(left).toEqual([{ id: world.otherWorkspaceId }]);
    // Every table with a workspace of its own holds only the other one's rows now.
    const { rows: scoped } = await database.db.execute<{ table: string }>(sql`
      select table_name as table from information_schema.columns
      where table_schema = 'public' and column_name = 'workspace_id' and table_name <> 'visible_project'
        and table_name <> 'visible_team'`);
    for (const { table } of scoped) {
      const { rows } = await database.db.execute<{ n: number }>(
        sql.raw(`select count(*)::int as n from "${table}" where workspace_id = '${world.workspaceId}'`),
      );
      if (table !== 'client_mutation_result') expect(rows[0]?.n, table).toBe(0);
    }
    // The other workspace still has its team, project and issues, and everyone keeps their account.
    const after = await counts();
    for (const table of ['team', 'project', 'issue', 'workspace_member', 'workspace_counter']) {
      expect(after[table], table).toBeGreaterThan(0);
    }
    expect(await count('user')).toBe(users);
    // No `workspace_id` to look for, and only the purged workspace had rules.
    expect(await count('team_git_automation')).toBe(0);
    expect(await database.db.select().from(picture)).toEqual([]);
    expect(await database.db.select({ id: user.id }).from(user).where(eq(user.id, world.people.owner))).toHaveLength(1);

    expect(await purgeDueWorkspaces(database.db)).toBe(0);
  });

  it('goes on to the next workspace when one cannot be removed, and then fails the run', async () => {
    const { id: stuck } = await createWorkspace(database.db);
    const { id: fine } = await createWorkspace(database.db);
    await schedule(stuck, new Date(Date.now() - 1000));
    await schedule(fine, new Date(Date.now() - 1000));
    await database.db.execute(
      sql.raw(`create function refuse_delete() returns trigger language plpgsql as
        $$ begin if old.id = '${stuck}' then raise exception 'stuck'; end if; return old; end $$`),
    );
    await database.db.execute(
      sql`create trigger refuse_delete before delete on workspace for each row execute function refuse_delete()`,
    );

    await expect(purgeDueWorkspaces(database.db)).rejects.toThrow('Removing failed for 1 of 2 workspaces');

    const left = await database.db.select({ id: workspace.id }).from(workspace);
    expect(left.map((row) => row.id)).toContain(stuck);
    expect(left.map((row) => row.id)).not.toContain(fine);
    await database.db.execute(sql`drop trigger refuse_delete on workspace`);
    await database.db.execute(sql`drop function refuse_delete`);
    expect(await purgeDueWorkspaces(database.db)).toBe(1);
  });
});
