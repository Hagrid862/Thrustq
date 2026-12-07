// Runs the shared JSON cases against one engine: node src/run.ts own|powersync
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { apply, pool, removeFromProject, seed } from './backend.ts';
import type { Client } from './client.ts';
import { ownClient } from './own/client.ts';
import { startServer } from './own/server.ts';

const engine = process.argv[2] ?? 'own';
const base = 'http://127.0.0.1:3999';
const make = engine === 'own' ? async (u: string) => ownClient(u, base) : async (u: string) => (await import('./powersync/client.ts')).powersyncClient(u, base);

type Expect = { user: string; issues?: Record<string, string>; lacks?: string; pending?: number };
type Step =
  | { sync: string }
  | { offline: string }
  | { online: string }
  | { resend: string }
  | { setStatus: { user: string; issue: string; status: string } }
  | { move: { by: string; issue: string; to: string } }
  | { remove: { user: string; project: string } }
  | { expect: Expect }
  | { server: { activity: number; status?: Record<string, string> } };

// Retries because PowerSync delivers on its own schedule. The own protocol passes at once.
async function check(client: Client, e: Expect) {
  const started = Date.now();
  for (;;) {
    await client.sync();
    const s = await client.snapshot();
    try {
      if (e.issues) assert.deepEqual(s.issues, e.issues);
      if (e.pending !== undefined) assert.equal(s.pending, e.pending);
      if (e.lacks) assert.ok(!s.everything.includes(e.lacks), `LEAK: ${e.user} holds "${e.lacks}": ${s.everything}`);
      return;
    } catch (error) {
      if (Date.now() - started > 15_000) throw error;
      await sleep(200);
    }
  }
}

const server = await startServer(3999);
let failed = 0;
const dir = new URL('../cases/', import.meta.url);
for (const file of readdirSync(dir).sort()) {
  const { name, steps } = JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as { name: string; steps: Step[] };
  await seed();
  const clients = new Map<string, Client>();
  const client = async (u: string) => clients.get(u) ?? clients.set(u, await make(u)).get(u)!;
  const started = Date.now();
  try {
    for (const [i, step] of steps.entries()) {
      try {
        if ('sync' in step) await (await client(step.sync)).sync();
        else if ('offline' in step) await (await client(step.offline)).setOnline(false);
        else if ('online' in step) {
          await (await client(step.online)).setOnline(true);
          await (await client(step.online)).sync();
        } else if ('resend' in step) await (await client(step.resend)).resend();
        else if ('setStatus' in step) await (await client(step.setStatus.user)).setStatus(step.setStatus.issue, step.setStatus.status);
        else if ('move' in step)
          assert.equal(await apply(step.move.by, 'admin', { id: `move-${file}-${i}`, name: 'issue.move', args: { issueId: step.move.issue, toProject: step.move.to } }), 'applied');
        else if ('remove' in step) await removeFromProject(step.remove.user, step.remove.project);
        else if ('expect' in step) await check(await client(step.expect.user), step.expect);
        else {
          const rows = (await pool.query(`select count(*)::int as n from activity where kind = 'status'`)).rows;
          assert.equal(rows[0].n, step.server.activity, 'status entries in Activity');
          for (const [id, status] of Object.entries(step.server.status ?? {}))
            assert.equal((await pool.query('select status from issue where id = $1', [id])).rows[0].status, status);
        }
      } catch (error) {
        throw new Error(`step ${i} ${JSON.stringify(step)}\n${(error as Error).message}`);
      }
    }
    console.log(`PASS ${engine} ${file} ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${engine} ${file} ${name}\n${(error as Error).message}`);
  }
  for (const c of clients.values()) await c.close();
}
server.close();
await pool.end();
process.exit(failed ? 1 : 0);
