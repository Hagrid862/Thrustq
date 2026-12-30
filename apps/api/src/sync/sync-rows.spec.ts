import { type SyncEntity, syncRowSchemas } from '@thrustq/shared';
import { type SQL, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { transaction } from '../database/database.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createIssue, createIssueAlias, createTeam, createUser, createWorkspace } from '../test/factories.js';
import { CLIENT_KEYS, ROWS_PER_BATCH, readUpsertsBatched, readWireRowsIn, syncTableOf } from './sync-rows.js';

// The rows of a snapshot read through a cursor (#617), written as JSON by the database (#610), are the rows `select`
// gives.
describe.runIf(hasTestDatabase)('reading upsert changes a batch at a time', () => {
  const database = setupTestDatabase();

  async function read(entity: SyncEntity, where: SQL = sql`true`) {
    const table = syncTableOf(entity);
    return transaction(database.db, async (tx) => {
      const sizes: number[] = [];
      const batched: unknown[] = [];
      const from = (columns: SQL) => sql`from (select ${columns}, id from ${table} where ${where}) as scope`;
      for await (const changes of readUpsertsBatched(tx, entity, from)) {
        sizes.push(changes.length);
        // A change is one line of an answer a change a line.
        expect(changes.filter((json) => json.includes('\n'))).toEqual([]);
        batched.push(...changes.map((json) => JSON.parse(json)));
      }
      const rows = await readWireRowsIn(tx, entity, sql`select id from ${table} where ${where}`);
      return { sizes, batched, whole: rows.map((row) => ({ entity, id: row.id, op: 'upsert', row })) };
    });
  }

  it('gives the same rows in the same order, over several batches', async () => {
    const workspaceId = (await createWorkspace(database.db)).id;
    const team = await createTeam(database.db, { workspaceId });
    const actor = await createUser(database.db);
    // Timestamps with microseconds, a `date`, nulls, `jsonb` with nesting, and text that JSON has to escape.
    const text = 'Line one\r\nLine "two"\t\\ – ż 🎉 \u0001 \u2028 end';
    const issue = await createIssue(database.db, {
      projectId: team.defaultProjectId,
      dueDate: '2026-12-31',
      description: text,
    });
    const other = await createIssue(database.db, { projectId: team.defaultProjectId });
    await createIssueAlias(database.db, { issueId: issue.id, projectId: team.defaultProjectId, number: 900 });
    const at = sql`timestamptz '2026-12-01 10:00:00.999999+02'`;
    const count = ROWS_PER_BATCH + 1;
    await database.db.execute(sql`
      insert into label (id, workspace_id, name, color) values (uuidv7(), ${workspaceId}, 'bug', 'red')`);
    await database.db.execute(sql`
      insert into issue_label (issue_id, label_id, created_at) select ${issue.id}, id, ${at} from label`);
    await database.db.execute(sql`
      insert into issue_relation (workspace_id, issue_id, related_issue_id, type, created_by, created_at)
      values (${workspaceId}, ${issue.id}, ${other.id}, 'blocks', ${actor.id}, ${at})`);
    await database.db.execute(sql`
      insert into comment (issue_id, author_id, body, edited_at, created_at)
      values (${issue.id}, ${actor.id}, ${text}, null, ${at}), (${issue.id}, ${actor.id}, 'edited', ${at}, ${at})`);
    await database.db.execute(sql`
      insert into activity_event (id, issue_id, actor_id, kind, data, created_at)
      select uuidv7(), ${issue.id}, ${actor.id}, 'status_changed',
        jsonb_build_object('from', 'todo', 'to', n, 'nested', jsonb_build_array(null, true, 1.5, ${text}::text)),
        timestamptz '2026-12-01 10:00:00.123456+02' + n * interval '1 second'
      from generate_series(1, ${count}) as n`);
    await database.db.execute(sql`
      insert into activity_event_ref (activity_event_id, side, project_id, number)
      select id, 'to', ${team.defaultProjectId}, 1 from activity_event limit 2`);

    const entities: SyncEntity[] = [
      'issue',
      'issue_alias',
      'issue_label',
      'issue_relation',
      'comment',
      'activity_event_ref',
      'activity_event',
    ];
    for (const entity of entities) {
      const { sizes, batched, whole } = await read(entity);
      expect(whole.length).toBeGreaterThan(0);
      expect(batched).toEqual(whole);
      // The keys in the order of the row's schema, as `select` had them.
      expect(Object.keys((batched[0] as { row: object }).row)).toEqual(
        Object.keys(syncRowSchemas[entity].shape).filter((key) => !CLIENT_KEYS[entity]?.includes(key)),
      );
      // A full batch, and the rest.
      if (entity === 'activity_event') expect(sizes).toEqual([ROWS_PER_BATCH, whole.length - ROWS_PER_BATCH]);
    }
  });

  it('gives nothing for no rows', async () => {
    const { sizes, whole } = await read('activity_event', sql`false`);
    expect(sizes).toEqual([]);
    expect(whole).toEqual([]);
  });
});
