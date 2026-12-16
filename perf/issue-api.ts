// Measures the issue endpoints (#405, the filters v2 of #428 and the date, creator and cycle fields of #433, docs/guides/api.md#how-fast-it-is) over HTTP against a running API, as a member
// who is NOT an owner: an owner skips the project-visibility filtering that costs the most. The database is filled by
// `pnpm --filter @thrustq/api seed --issues 10000`.
//
//   cd perf && pnpm install --ignore-workspace
//   DATABASE_URL=… API_URL=http://127.0.0.1:3399 node issue-api.ts
//
// Environment: DATABASE_URL (to make a read token for a seeded member by writing its row; point it only at a local
// database), API_URL (default http://127.0.0.1:3399), SAMPLES (requests per scenario, default 200), WARMUP (default 20),
// MEMBER (the seeded address to read as, default ben@seed.example.test). Not part of `pnpm check`: it needs a stack.
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';

const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3399';
const databaseUrl = process.env.DATABASE_URL;
const samples = Number(process.env.SAMPLES ?? 200);
const warmup = Number(process.env.WARMUP ?? 20);
const member = process.env.MEMBER ?? 'ben@seed.example.test';
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
const secret = `tq_pat_${randomBytes(32).toString('base64url')}`;
const { rows: people } = await pool.query<{ id: string }>('select id from "user" where email = $1', [member]);
const userId = people[0]?.id;
if (!userId) throw new Error(`${member} is not in the database: run the seed first`);
await pool.query(
  `insert into api_token (user_id, name, token_hash, scope, expires_at)
   values ($1, 'perf', $2, 'read', now() + interval '1 day')`,
  [userId, createHash('sha256').update(secret, 'utf8').digest()],
);
const { rows: spaces } = await pool.query<{ workspace_id: string }>(
  'select workspace_id from workspace_member where user_id = $1 and removed_at is null',
  [userId],
);
const workspaceId = spaces[0]?.workspace_id;
const { rows: sampleIssue } = await pool.query<{ id: string; key: string }>(
  `select i.id, p.prefix || '-' || i.number as key
   from issue i join project p on p.id = i.project_id
   where p.workspace_id = $1 and exists (select 1 from comment c where c.issue_id = i.id)
   order by i.id limit 1`,
  [workspaceId],
);
const { rows: someLabels } = await pool.query<{ id: string }>(
  'select id from label where workspace_id = $1 order by name limit 3',
  [workspaceId],
);
const { rows: someProjects } = await pool.query<{ id: string }>(
  'select id from project where workspace_id = $1 order by prefix limit 3',
  [workspaceId],
);
await pool.end();

const headers = { Authorization: `Bearer ${secret}` };

async function time(path: string): Promise<number> {
  const started = performance.now();
  const response = await fetch(`${apiUrl}${path}`, { headers });
  await response.arrayBuffer();
  if (response.status !== 200) throw new Error(`${path}: ${response.status}`);
  return performance.now() - started;
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN;
}

const base = `/api/workspaces/${workspaceId}`;

// Filters v2 (#428). The ids come from the seeded workspace, so the filters narrow real data.
const condition = (value: Record<string, unknown>) => value;
const filterOf = (match: string, conditions: Record<string, unknown>[]) => ({ version: 2, match, conditions });
const filterParam = (filter: object) => `filter=${encodeURIComponent(JSON.stringify(filter))}`;
const notDone = filterOf('all', [condition({ field: 'status', op: 'is_none_of', values: ['done', 'canceled'] })]);
const noLabelOrLabel = filterOf('any', [
  condition({ field: 'label', op: 'is_empty' }),
  condition({ field: 'label', op: 'is_any_of', values: someLabels.slice(0, 1).map((row) => row.id) }),
]);
const anyOfThree = filterOf('any', [
  condition({ field: 'priority', op: 'is_any_of', values: ['urgent'] }),
  condition({ field: 'assignee', op: 'is_any_of', values: [null, userId] }),
  condition({ field: 'label', op: 'is_not_empty' }),
]);
const allOfFour = filterOf('all', [
  condition({ field: 'status', op: 'is_none_of', values: ['done', 'canceled'] }),
  condition({ field: 'project', op: 'is_none_of', values: someProjects.slice(0, 1).map((row) => row.id) }),
  condition({ field: 'label', op: 'is_none_of', values: someLabels.slice(0, 2).map((row) => row.id) }),
  condition({ field: 'assignee', op: 'is_not_empty' }),
]);
// The date, creator and cycle conditions of #433: a date window, a cycle, and four of them under `any`.
const latestCycle = (await (async () => {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  const { rows } = await pool.query<{ id: string }>(
    'select c.id from cycle c join team t on t.id = c.team_id where t.workspace_id = $1 order by c.starts_on desc limit 1',
    [workspaceId],
  );
  await pool.end();
  return rows[0]?.id;
})()) as string | undefined;
const overdueNotDone = filterOf('all', [
  condition({ field: 'due_date', op: 'is_any_of', values: ['overdue'] }),
  condition({ field: 'status', op: 'is_none_of', values: ['done', 'canceled'] }),
]);
const createdByMeRecently = filterOf('all', [
  condition({ field: 'created', op: 'is_any_of', values: ['last_30d'] }),
  condition({ field: 'creator', op: 'is_any_of', values: [userId] }),
]);
const inCurrentCycle = filterOf('all', [
  condition({ field: 'cycle', op: 'is_any_of', values: ['current', 'upcoming'] }),
]);
const fiveNew = filterOf('any', [
  condition({ field: 'due_date', op: 'is_any_of', values: ['overdue', 'due_this_week'] }),
  condition({ field: 'updated', op: 'is_none_of', values: ['last_7d'] }),
  condition({ field: 'creator', op: 'is_none_of', values: [userId] }),
  condition({ field: 'cycle', op: 'is_none_of', values: latestCycle ? ['current', latestCycle] : ['current'] }),
  condition({ field: 'created', op: 'is_any_of', values: ['last_24h'] }),
]);
const scenarios: [string, (round: number) => string][] = [
  ['list, first page (50)', () => `${base}/issues`],
  ['list, 100 per page', () => `${base}/issues?limit=100`],
  ['list, status + priority filter', () => `${base}/issues?status=todo,in_progress&priority=urgent,high&limit=50`],
  ['list, filter v2: status none of done and canceled', () => `${base}/issues?${filterParam(notDone)}&limit=50`],
  ['list, filter v2: no label or a label', () => `${base}/issues?${filterParam(noLabelOrLabel)}&limit=50`],
  ['list, filter v2: any of three conditions', () => `${base}/issues?${filterParam(anyOfThree)}&limit=50`],
  [
    'list, filter v2: all of four conditions, sorted by priority',
    () => `${base}/issues?${filterParam(allOfFour)}&sort=priority&limit=50`,
  ],
  [
    'list, filter v2: overdue and not Done (time_zone)',
    () => `${base}/issues?${filterParam(overdueNotDone)}&time_zone=Europe%2FWarsaw&limit=50`,
  ],
  [
    'list, filter v2: created in 30 days by the creator',
    () => `${base}/issues?${filterParam(createdByMeRecently)}&limit=50`,
  ],
  ['list, filter v2: in a running or upcoming cycle', () => `${base}/issues?${filterParam(inCurrentCycle)}&limit=50`],
  [
    'list, filter v2: any of five of the new fields',
    () => `${base}/issues?${filterParam(fiveNew)}&time_zone=Europe%2FWarsaw&limit=50`,
  ],
  ['list, sort by priority', () => `${base}/issues?sort=priority&limit=50`],
  ['list, text query', () => `${base}/issues?q=${['fix', 'login', 'sync', 'board'][0]}&limit=50`],
  ['list, deep page (cursor of page 20)', () => `${base}/issues?limit=100&cursor=__CURSOR__`],
  ['search, a word of a title', (n) => `${base}/search?q=${['login', 'sync', 'board', 'export', 'search'][n % 5]}`],
  ['search, a key', (n) => `${base}/search?q=${['web', 'api', 'app'][n % 3]}-${100 + (n % 50)}`],
  ['search, a word of a text', (n) => `${base}/search?q=${['please', 'thanks', 'maybe', 'later'][n % 4]}`],
  ['one issue by key (comments and Activity)', () => `/api/issues/${sampleIssue[0]?.key}`],
  ['teams, projects, members, labels', (n) => `${base}/${['teams', 'projects', 'members', 'labels'][n % 4]}`],
];

// A cursor for the deep page: 19 pages in.
let cursor = '';
for (let page = 0; page < 19; page++) {
  const response = await fetch(`${apiUrl}${base}/issues?limit=100${cursor ? `&cursor=${cursor}` : ''}`, { headers });
  cursor = ((await response.json()) as { next_cursor: string | null }).next_cursor ?? cursor;
}

const rows: string[] = [];
let worst = 0;
for (const [name, path] of scenarios) {
  const url = (n: number) => path(n).replace('__CURSOR__', cursor);
  for (let n = 0; n < warmup; n++) await time(url(n));
  const times: number[] = [];
  for (let n = 0; n < samples; n++) times.push(await time(url(n)));
  times.sort((a, b) => a - b);
  const p95 = percentile(times, 95);
  worst = Math.max(worst, p95);
  rows.push(
    `| ${name} | ${times.length} | ${percentile(times, 50).toFixed(1)} | ${p95.toFixed(1)} | ${(times.at(-1) ?? 0).toFixed(1)} |`,
  );
}
console.log('| Scenario | n | p50 ms | p95 ms | max ms |\n| --- | ---: | ---: | ---: | ---: |');
console.log(rows.join('\n'));
console.log(`\nworst p95: ${worst.toFixed(1)} ms (budget 300 ms)`);
