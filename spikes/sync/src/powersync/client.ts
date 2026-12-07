// PowerSync, client side: the SDK holds the store and the queue; we translate uploads.
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { column, PowerSyncDatabase, Schema, Table, type PowerSyncBackendConnector } from '@powersync/node';
import type { Client, Snapshot } from '../client.ts';
import type { Mutation } from '../backend.ts';
import { token } from './token.ts';

const schema = new Schema({
  project: new Table({ team_id: column.text, visibility: column.text }),
  issue: new Table({ project_id: column.text, title: column.text, status: column.text }),
  activity: new Table({ issue_id: column.text, project_id: column.text, actor_id: column.text, kind: column.text, detail: column.text }),
  activity_ref: new Table({ project_id: column.text, other_project_id: column.text }),
});

export async function powersyncClient(userId: string, base: string): Promise<Client> {
  const clientId = randomUUID();
  let lastSent: Mutation[] = [];
  const db = new PowerSyncDatabase({
    schema,
    database: { dbFilename: `${userId}-${clientId}.db`, dbLocation: mkdtempSync(join(tmpdir(), 'ps-')), implementation: { type: 'node:sqlite' } },
  });

  const push = async (mutations: Mutation[]) => {
    const res = await fetch(`${base}/push`, { method: 'POST', headers: { 'x-user': userId }, body: JSON.stringify({ clientId, mutations }) });
    if (!res.ok) throw new Error(await res.text());
  };

  const connector: PowerSyncBackendConnector = {
    fetchCredentials: async () => ({ endpoint: 'http://127.0.0.1:8089', token: token(userId) }),
    async uploadData(database) {
      const txn = await database.getNextCrudTransaction();
      if (!txn) return;
      // The queue holds row patches, so they are mapped back to named mutations.
      const mutations: Mutation[] = txn.crud
        .filter((op) => op.table === 'issue' && op.opData?.status !== undefined)
        .map((op) => ({ id: `${clientId}:${op.clientId}`, name: 'issue.set_status', args: { issueId: op.id, status: String(op.opData!.status) } }));
      await push(mutations);
      lastSent = mutations;
      await txn.complete();
    },
  };

  const connect = async () => {
    await db.connect(connector, { crudUploadThrottleMs: 100 });
  };
  await connect();

  return {
    async setOnline(value) {
      await (value ? connect() : db.disconnect());
    },
    async setStatus(issueId, status) {
      await db.execute('UPDATE issue SET status = ? WHERE id = ?', [status, issueId]);
    },
    // The SDK syncs by itself. The runner waits for the expected state instead.
    async sync() {},
    async resend() {
      await push(lastSent);
    },
    async snapshot(): Promise<Snapshot> {
      const tables = ['project', 'issue', 'activity', 'activity_ref', 'ps_crud', 'ps_oplog', 'ps_untyped'];
      const rows = await Promise.all(tables.map((t) => db.getAll(`SELECT * FROM ${t}`)));
      const issues = rows[1] as { id: string; status: string }[];
      return {
        issues: Object.fromEntries(issues.map((i) => [i.id, i.status])),
        everything: JSON.stringify(rows),
        pending: rows[4].length,
      };
    },
    async close() {
      await db.disconnectAndClear();
      await db.close();
    },
  };
}
