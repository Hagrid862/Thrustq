// Measures bulk edit (#453, docs/guides/performance.md#bulk-edit) in a real browser: 50 issues of the seed's biggest
// project are marked with Shift+J and changed in one step each (status, assignee, labels), the time from the Enter
// of the pick to the DOM and the next paint. The same stack as measure.ts needs (production build, seeded database):
//
//   cd perf && pnpm install --ignore-workspace && DATABASE_URL=... APP_URL=http://localhost:3319 node bulk-measure.ts
//
// Environment: PROFILE (`desktop`, or `slow`: the CPU 4 times slower), RUNS (samples per step, default 6), MARKED
// (default 50), PREFIX (the project, default APP), APP_URL, DATABASE_URL (to sign in as the seeded owner by creating
// a session row, so point it only at a local database). Every run changes the data: seed again with `--reset`.
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { chromium, type Page } from 'playwright-core';

const appUrl = process.env.APP_URL ?? 'http://localhost:3319';
const profile = process.env.PROFILE ?? 'desktop';
const runs = Number(process.env.RUNS ?? 6);
const marked = Number(process.env.MARKED ?? 50);
const prefix = process.env.PREFIX ?? 'APP';
const url = process.env.DATABASE_URL as string;

async function signIn(context: import('playwright-core').BrowserContext) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const token = randomBytes(32).toString('base64url');
  const { rows } = await client.query('select id from "user" where email = $1', ['ada@seed.example.test']);
  await client.query(
    "insert into session (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')",
    [rows[0].id, createHash('sha256').update(token).digest()],
  );
  await client.end();
  await context.addCookies([{ name: 'thrustq_session', value: token, url: appUrl }]);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await signIn(context);
const page = await context.newPage();
page.setDefaultTimeout(60_000);
if (profile === 'slow') {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
}
const pushes: { mutations: number; ms: number }[] = [];
page.on('request', (request) => {
  if (!request.url().includes('/api/sync/push') || request.method() !== 'POST') return;
  const body = JSON.parse(request.postData() ?? '{}');
  const started = Date.now();
  request.response().then(() => pushes.push({ mutations: body.mutations?.length ?? 0, ms: Date.now() - started }));
});
await page.goto(`${appUrl}/seed/project/${prefix}`);
await page.waitForSelector('[data-issue-id]');
await page.waitForFunction(() => !document.querySelector('[data-skeleton]'));
await page.waitForTimeout(1500);

await page.keyboard.press('j');
await page.keyboard.down('Shift');
for (let n = 1; n < marked; n++) await page.keyboard.press('J');
await page.keyboard.up('Shift');
await page.locator('[data-bulk-bar]').getByText(`${marked} selected`).waitFor();
console.log(`profile ${profile}: ${marked} selected, ${await page.locator('[data-issue-id]').count()} rows drawn`);

type Timed = { dom: number; paint: number };

async function step(
  key: string,
  listbox: RegExp,
  typed: string,
  done: { kind: 'label' | 'status' | 'assignee'; text: string; absent?: boolean },
): Promise<Timed> {
  await page.keyboard.press(key);
  await page.getByRole('dialog', { name: listbox }).waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox');
  await page.keyboard.type(typed);
  await page.waitForTimeout(150);
  await page.evaluate(
    ({ done }) => {
      (window as unknown as { __t: Promise<Timed> }).__t = new Promise((resolve) => {
        let t0 = 0;
        const check = () => {
          const rows = [...document.querySelectorAll<HTMLElement>('[data-marked]')];
          if (rows.length === 0) return false;
          return rows.every((row) => {
            if (done.kind === 'label') {
              const has = (
                row.querySelector('button[aria-label^="Labels:"]')?.getAttribute('aria-label') ?? ''
              ).includes(done.text);
              return done.absent ? !has : has;
            }
            return (row.getAttribute('aria-label') ?? '').includes(done.text);
          });
        };
        const onKey = (event: KeyboardEvent) => {
          if (event.key !== 'Enter') return;
          window.removeEventListener('keydown', onKey, true);
          t0 = performance.now();
          const observer = new MutationObserver(() => {
            if (!check()) return;
            observer.disconnect();
            const dom = performance.now() - t0;
            requestAnimationFrame(() => {
              const channel = new MessageChannel();
              channel.port1.onmessage = () => resolve({ dom, paint: performance.now() - t0 });
              channel.port2.postMessage(0);
            });
          });
          observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        };
        window.addEventListener('keydown', onKey, true);
      });
    },
    { done },
  );
  await page.keyboard.press('Enter');
  const timed = await Promise.race([
    page.evaluate(() => (window as unknown as { __t: Promise<Timed> }).__t),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`no change shown for ${done.kind} ${done.text}`)), 8000),
    ),
  ]);
  return timed;
}

const results: Record<string, Timed[]> = { status: [], assignee: [], labels: [] };
const statuses: [string, string][] = [
  ['progress', 'In Progress'],
  ['review', 'In Review'],
];
const people: [string, string][] = [
  ['ben', 'Ben Okafor'],
  ['ada', 'Ada Lovelace'],
];
for (let run = 0; run < runs; run++) {
  const [typedStatus, status] = statuses[run % 2] as [string, string];
  results.status?.push(await step('s', /Change status of/, typedStatus, { kind: 'status', text: status }));
  await page.waitForTimeout(400);
  const [typedPerson, person] = people[run % 2] as [string, string];
  results.assignee?.push(
    await step('a', /Assign .* to/, typedPerson, { kind: 'assignee', text: `assigned to ${person}` }),
  );
  await page.waitForTimeout(400);
  // The label goes on every issue that lacks it, and comes off all of them the second time.
  const on = run % 2 === 0;
  results.labels?.push(
    await step('l', /Add labels to/, 'accessib', { kind: 'label', text: 'accessibility', absent: !on }),
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
}
await page.waitForTimeout(1500);

const q = (values: number[], p: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor((p / 100) * values.length))] as number;
for (const [name, timed] of Object.entries(results)) {
  const dom = timed.map((t) => t.dom);
  const paint = timed.map((t) => t.paint);
  console.log(
    `${name}: n=${timed.length} DOM p50 ${q(dom, 50).toFixed(1)} p95/max ${q(dom, 95).toFixed(1)} ms; next paint p50 ${q(paint, 50).toFixed(1)} p95/max ${q(paint, 95).toFixed(1)} ms`,
  );
}
const bulkPushes = pushes.filter((p) => p.mutations >= marked);
console.log(
  `pushes of >= ${marked} mutations: ${bulkPushes.length}, request time p50 ${q(
    bulkPushes.map((p) => p.ms),
    50,
  )} ms, max ${Math.max(...bulkPushes.map((p) => p.ms))} ms; all pushes: ${pushes.map((p) => p.mutations).join(',')}`,
);
await browser.close();
