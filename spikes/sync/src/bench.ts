// First sync and small catch-up with 5,000 issues, for both engines. node src/bench.ts
import { apply, pool, seed } from './backend.ts';
import { startServer } from './own/server.ts';
import { ownClient } from './own/client.ts';
import { powersyncClient } from './powersync/client.ts';
import type { Client } from './client.ts';

const N = 5000;
const base = 'http://127.0.0.1:3999';
const server = await startServer(3999);
await seed();
await pool.query(`insert into issue select 'b-' || g, 'PUB', 'Issue number ' || g, 'todo' from generate_series(1, $1::int) g`, [N]);
await pool.query(`insert into change select 100 + g, 'issue', 'b-' || g, 'PUB' from generate_series(1, $1::int) g`, [N]);
await pool.query('update counter set seq = 100 + $1::int', [N]);
await new Promise((r) => setTimeout(r, 3000)); // let PowerSync replicate

const until = async (client: Client, done: (issues: Record<string, string>) => boolean) => {
  const started = performance.now();
  for (;;) {
    await client.sync();
    if (done((await client.snapshot()).issues)) return Math.round(performance.now() - started);
    await new Promise((r) => setTimeout(r, 20));
  }
};
for (const [name, make] of [['own', async () => ownClient('ben', base)], ['powersync', () => powersyncClient('ben', base)]] as const) {
  await pool.query(`update issue set status = 'todo'`);
  const client = await make();
  const first = await until(client, (i) => Object.keys(i).length === N + 1);
  for (let g = 1; g <= 10; g++) await apply('owner', `bench-${name}`, { id: `bench-${name}-${g}`, name: 'issue.set_status', args: { issueId: `b-${g}`, status: 'done' } });
  const catchUp = await until(client, (i) => Array.from({ length: 10 }, (_, g) => i[`b-${g + 1}`]).every((s) => s === 'done'));
  console.log(`${name}: first sync of ${N} issues ${first} ms, 10 changes ${catchUp} ms`);
  await client.close();
}
server.close();
await pool.end();
process.exit(0);
