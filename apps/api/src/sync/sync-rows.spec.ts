import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { transaction } from '../database/database.js';
import { activityEvent } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createIssueAlias, createTeam, createUser, createWorkspace } from '../test/factories.js';
import { ROWS_PER_BATCH, readWireRowsBatched, readWireRowsIn } from './sync-rows.js';

// The rows of a snapshot read through a cursor (#617) are the rows `select` gives.
describe.runIf(hasTestDatabase)('reading wire rows a batch at a time', () => {
  const database = setupTestDatabase();

  async function read(entity: 'issue' | 'issue_alias' | 'activity_event', ids: ReturnType<typeof sql>) {
    return transaction(database.db, async (tx) => {
      const sizes: number[] = [];
      const batched: unknown[] = [];
      for await (const rows of readWireRowsBatched(tx, entity, ids)) {
        sizes.push(rows.length);
        batched.push(...rows);
      }
      return { sizes, batched, whole: await readWireRowsIn(tx, entity, ids) };
    });
  }

  it('gives the same rows in the same order, over several batches', async () => {
    const workspaceId = (await createWorkspace(database.db)).id;
    const team = await createTeam(database.db, { workspaceId });
    const actor = await createUser(database.db);
    // Timestamps with microseconds, a `date`, nulls and `jsonb` with nesting: what the driver gives as text or objects.
    const issue = await createIssue(database.db, {
      projectId: team.defaultProjectId,
      dueDate: '2026-12-31',
      description: 'Line one\nLine "two" – ż',
    });
    await createIssue(database.db, { projectId: team.defaultProjectId });
    await createIssueAlias(database.db, { issueId: issue.id, projectId: team.defaultProjectId, number: 900 });
    const count = ROWS_PER_BATCH + 1;
    await database.db.execute(sql`
      insert into ${activityEvent} (id, issue_id, actor_id, kind, data, created_at)
      select uuidv7(), ${issue.id}, ${actor.id}, 'status_changed',
        jsonb_build_object('from', 'todo', 'to', n, 'nested', jsonb_build_array(null, true)),
        timestamptz '2026-12-01 10:00:00.123456+02' + n * interval '1 second'
      from generate_series(1, ${count}) as n`);

    for (const entity of ['issue', 'issue_alias'] as const) {
      const { batched, whole } = await read(entity, sql`select id from ${sql.identifier(entity)}`);
      expect(batched).toEqual(whole);
      expect(whole.length).toBeGreaterThan(0);
    }
    const events = await read('activity_event', sql`select id from ${activityEvent}`);
    // A full batch, and the rest.
    expect(events.sizes).toEqual([ROWS_PER_BATCH, events.whole.length - ROWS_PER_BATCH]);
    expect(events.whole.length).toBeGreaterThan(ROWS_PER_BATCH);
    expect(events.batched).toEqual(events.whole);
  });

  it('gives nothing for no rows', async () => {
    const { sizes, whole } = await read('activity_event', sql`select null::uuid`);
    expect(sizes).toEqual([]);
    expect(whole).toEqual([]);
  });
});
