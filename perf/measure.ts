// Measures the performance success criteria of the MVP (#220, docs/guides/performance.md) in a real browser, against
// the production build and a database seeded by `pnpm --filter @thrustq/api seed` (1,000 issues).
//
//   cd perf && pnpm install --ignore-workspace && node measure.ts
//
// Environment: DATABASE_URL (to sign in as the seeded owner by creating a session row, so no email is needed),
// APP_URL (default http://localhost:3319: the origin of the web app, which must equal the API's PUBLIC_APP_URL),
// RUNS (a multiplier for the number of samples, default 1), ONLY (a comma-separated list of scenarios to run:
// first-sync, optimistic, quick-create, search, navigation, list-scroll, board-scroll, filter, inbox, cycle-relations),
// PROFILES (default `desktop,slow`).
//
// What each number is, how to read it and how the stack is started: docs/guides/performance.md. This is not part of
// `pnpm check`: it needs a running stack and takes minutes, and its times depend on the machine.
import { createHash, randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import pg from 'pg';
import { type Browser, type BrowserContext, type CDPSession, chromium, type Page } from 'playwright-core';

const appUrl = process.env.APP_URL ?? 'http://localhost:3319';
const databaseUrl = process.env.DATABASE_URL;
const multiplier = Number(process.env.RUNS ?? 1);
const only = new Set((process.env.ONLY ?? '').split(',').filter(Boolean));
const workspace = 'seed';
const owner = 'ada@seed.example.test';

interface Profile {
  readonly name: string;
  /** CPU slowdown factor of the page (1 = none). */
  readonly cpu: number;
  /** Network of the page: bytes per second down and up, and the round trip in ms. Null: the loopback as it is. */
  readonly network: { readonly down: number; readonly up: number; readonly rtt: number } | null;
  readonly description: string;
}

const profiles: Record<string, Profile> = {
  desktop: { name: 'desktop', cpu: 1, network: null, description: 'this machine, loopback network' },
  slow: {
    name: 'slow',
    cpu: 4,
    // 10 Mbit/s down, 5 Mbit/s up, 50 ms round trip: a decent mobile or hotel connection.
    network: { down: (10 * 1024 * 1024) / 8, up: (5 * 1024 * 1024) / 8, rtt: 50 },
    description: 'CPU 4 times slower, 10 Mbit/s down, 50 ms round trip',
  },
};

// ---------------------------------------------------------------------------------------------------------- numbers

export interface Stats {
  readonly n: number;
  readonly min: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
}

export function stats(values: readonly number[]): Stats {
  if (values.length === 0)
    return { n: 0, min: Number.NaN, p50: Number.NaN, p95: Number.NaN, max: Number.NaN, mean: Number.NaN };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] as number;
  return {
    n: sorted.length,
    min: sorted[0] as number,
    p50: at(50),
    p95: at(95),
    max: sorted.at(-1) as number,
    mean: sorted.reduce((sum, v) => sum + v, 0) / sorted.length,
  };
}

const fmt = (value: number, digits = 0) => (Number.isFinite(value) ? value.toFixed(digits) : '-');
const row = (label: string, s: Stats, unit = 'ms', digits = 0) =>
  `| ${label} | ${s.n} | ${fmt(s.min, digits)} | ${fmt(s.p50, digits)} | ${fmt(s.p95, digits)} | ${fmt(s.max, digits)} ${unit} |`;

// -------------------------------------------------------------------------------------------------------- the stack

async function signIn(context: BrowserContext): Promise<void> {
  if (!databaseUrl) throw new Error('DATABASE_URL is not set (it is used to create a session for the seeded owner)');
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const token = randomBytes(32).toString('base64url');
    const { rows } = await client.query<{ id: string }>('select id from "user" where email = $1', [owner]);
    if (!rows[0]) throw new Error(`${owner} is not in the database: run the seed first`);
    await client.query(
      "insert into session (user_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')",
      [rows[0].id, createHash('sha256').update(token).digest()],
    );
    const url = new URL(appUrl);
    // Over http the cookie is `thrustq_session`; over https `__Host-thrustq_session` (docs/guides/setup.md, Sessions).
    const name = url.protocol === 'https:' ? '__Host-thrustq_session' : 'thrustq_session';
    await context.addCookies([{ name, value: token, url: appUrl }]);
  } finally {
    await client.end();
  }
}

async function throttle(page: Page, profile: Profile): Promise<void> {
  const session: CDPSession = await page.context().newCDPSession(page);
  if (profile.cpu !== 1) await session.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
  if (profile.network) {
    await session.send('Network.enable');
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: profile.network.rtt,
      downloadThroughput: profile.network.down,
      uploadThroughput: profile.network.up,
    });
  }
}

async function newPage(browser: Browser, profile: Profile, options: { signedIn?: boolean } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (options.signedIn !== false) await signIn(context);
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await throttle(page, profile);
  return { context, page, errors };
}

const projectUrl = (prefix: string) => `${appUrl}/${workspace}/project/${prefix}`;

/** Opens a project in a context that has already synced (the local copy is filled). */
async function openProject(page: Page, prefix: string): Promise<void> {
  await page.goto(projectUrl(prefix));
  await page.waitForSelector('[data-issue-id]');
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'));
}

// ------------------------------------------------------------------------------------------ timing a key to a change

/** What a keypress must cause to count as done: an element that appears, or one that disappears. */
interface Done {
  readonly appears?: string;
  readonly gone?: string;
  /** The text of the first element of this selector differs from what it was when the wait began. */
  readonly textChanges?: string;
  /** The text of the first leaf element whose text matches this regular expression (its source) changes. */
  readonly leafTextChanges?: string;
  /** More leaf elements than at the start have text that matches this regular expression (its source). */
  readonly textAppears?: string;
  /** What the list shows differs from what it showed at the start: its rows in the window and its group headers. */
  readonly listChanges?: boolean;
}

interface Timed {
  /** From the keydown reaching the page to the DOM change. */
  readonly dom: number;
  /** From the keydown to the first frame painted after the DOM change. */
  readonly paint: number;
}

/**
 * Presses `key` (one keyboard action) and answers how long the page took to show `done`. The clock starts at the
 * `keydown` event in the page (capture phase) and stops at the first frame after the change (a `requestAnimationFrame`
 * followed by a message, the usual "next paint"). Null when nothing changed within `timeout` ms.
 */
async function timeKey(
  page: Page,
  press: () => Promise<void>,
  done: Done,
  timeout = 3000,
  event: 'keydown' | 'click' = 'keydown',
): Promise<Timed | null> {
  // Two steps: the listeners must be in the page before the key is sent (an evaluate and a key travel by different
  // paths, and the key can arrive first), then the answer is awaited.
  await page.evaluate(
    ({ done, timeout, event }) => {
      (window as unknown as { __timing: Promise<{ dom: number; paint: number } | null> }).__timing = new Promise(
        (resolve) => {
          let started: number | null = null;
          const baseline = done.textChanges ? (document.querySelector(done.textChanges)?.textContent ?? null) : null;
          const pattern = done.leafTextChanges ? new RegExp(done.leafTextChanges) : null;
          const appearsPattern = done.textAppears ? new RegExp(done.textAppears) : null;
          const countAppears = () =>
            [...document.querySelectorAll('span, div, p')].filter(
              (element) => element.children.length === 0 && appearsPattern?.test(element.textContent ?? ''),
            ).length;
          const appearsBaseline = appearsPattern ? countAppears() : 0;
          // The rows in the window and the group headers ("Todo 80 issues"): both change when the filters do.
          const listSignature = () =>
            [...document.querySelectorAll('[data-issue-id]')]
              .map((row) => row.getAttribute('data-issue-id'))
              .join(',') +
            '|' +
            [...document.querySelectorAll('[aria-label]')]
              .map((element) => element.getAttribute('aria-label') ?? '')
              .filter((label) => /\d+ issues?$/.test(label))
              .join(',');
          const listBaseline = done.listChanges ? listSignature() : '';
          const leaf = pattern
            ? ([...document.querySelectorAll('span')].find(
                (element) => element.children.length === 0 && pattern.test(element.textContent ?? ''),
              ) ?? null)
            : null;
          const leafBaseline = leaf?.textContent ?? null;
          const isDone = () => {
            if (done.listChanges) return listSignature() !== listBaseline;
            if (appearsPattern) return countAppears() > appearsBaseline;
            if (pattern) return leaf !== null && leaf.textContent !== leafBaseline;
            if (done.appears || done.gone) {
              return (
                (done.appears ? document.querySelector(done.appears) !== null : false) ||
                (done.gone ? document.querySelector(done.gone) === null : false)
              );
            }
            if (done.textChanges) return (document.querySelector(done.textChanges)?.textContent ?? null) !== baseline;
            return false;
          };
          const finish = (dom: number) => {
            observer.disconnect();
            clearTimeout(timer);
            requestAnimationFrame(() => {
              const channel = new MessageChannel();
              channel.port1.onmessage = () => resolve({ dom, paint: performance.now() - (started as number) });
              channel.port2.postMessage(0);
            });
          };
          const check = () => {
            if (started !== null && isDone()) finish(performance.now() - started);
          };
          const observer = new MutationObserver(check);
          observer.observe(document.documentElement, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          const timer = setTimeout(() => {
            observer.disconnect();
            resolve(null);
          }, timeout);
          addEventListener(
            event,
            () => {
              started = performance.now();
              // A change that landed in the same task as the key (nothing to observe afterwards).
              queueMicrotask(check);
            },
            { capture: true, once: true },
          );
        },
      );
    },
    { done, timeout, event },
  );
  await press();
  return page.evaluate(() => (window as unknown as { __timing: Promise<Timed | null> }).__timing);
}

/**
 * Presses `key` in the search box and answers how long the page took to finish answering it. The clock starts at the
 * `keydown`; the answer is finished at the last of: the box holding `typed`, and the last change to the page that
 * follows it, once the page has been quiet for 60 ms. (The results can change in a later task than the input, and a
 * keystroke that leaves the same results changes nothing but the box.) `paint` is to the frame after that.
 */
async function timeTyping(page: Page, press: () => Promise<void>, typed: string): Promise<Timed | null> {
  await page.evaluate(
    ({ typed }) => {
      (window as unknown as { __timing: Promise<{ dom: number; paint: number } | null> }).__timing = new Promise(
        (resolve) => {
          let started: number | null = null;
          let last = 0;
          let paint = 0;
          let valueSeen = false;
          let quiet: ReturnType<typeof setTimeout> | undefined;
          const cleanup = () => {
            observer.disconnect();
            removeEventListener('input', touch, true);
            clearTimeout(timer);
          };
          const touch = () => {
            if (started === null) return;
            const input = document.querySelector<HTMLInputElement>('[data-command-menu] input[role=combobox]');
            if (input?.value === typed) valueSeen = true;
            if (!valueSeen) return;
            const now = performance.now();
            last = now;
            // The frame that shows this change.
            requestAnimationFrame(() => {
              const channel = new MessageChannel();
              channel.port1.onmessage = () => {
                paint = Math.max(paint, performance.now() - (started as number));
              };
              channel.port2.postMessage(0);
            });
            clearTimeout(quiet);
            quiet = setTimeout(() => {
              cleanup();
              resolve({ dom: last - (started as number), paint: Math.max(paint, last - (started as number)) });
            }, 80);
          };
          const observer = new MutationObserver(touch);
          observer.observe(document.documentElement, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          const timer = setTimeout(() => {
            cleanup();
            resolve(null);
          }, 3000);
          addEventListener('input', touch, true);
          addEventListener(
            'keydown',
            () => {
              started = performance.now();
            },
            { capture: true, once: true },
          );
        },
      );
    },
    { typed },
  );
  await press();
  return page.evaluate(() => (window as unknown as { __timing: Promise<Timed | null> }).__timing);
}

// ---------------------------------------------------------------------------------------------------- the scenarios

interface FirstSync {
  readonly firstRows: Stats;
  readonly pullRequest: Stats;
  readonly pullBytes: number;
  readonly pullBytesOnWire: number;
  readonly warmRows: Stats;
  readonly pullRows: number;
}

/** The rows of a first sync: one a line between the head and the `end` line (#622), or the `changes` of one JSON answer. */
function rowsOfFirstSync(body: string, type: string): number {
  if (type.startsWith('application/x-ndjson')) return body.trimEnd().split('\n').length - 2;
  return (JSON.parse(body) as { changes?: unknown[] }).changes?.length ?? 0;
}

async function firstSync(browser: Browser, profile: Profile): Promise<FirstSync> {
  const firstRows: number[] = [];
  const pullRequest: number[] = [];
  const warmRows: number[] = [];
  let pullBytes = 0;
  let pullBytesOnWire = 0;
  let pullRows = 0;
  const samples = Math.max(3, Math.round(8 * multiplier));
  for (let i = 0; i < samples; i++) {
    const { context, page } = await newPage(browser, profile);
    // The moment the first issue row is in the page, from the start of the navigation.
    await page.addInitScript(() => {
      const w = window as unknown as { __firstRow?: number };
      const look = () => {
        if (w.__firstRow === undefined && document.querySelector('[data-issue-id]')) {
          w.__firstRow = performance.now();
          observer.disconnect();
        }
      };
      const observer = new MutationObserver(look);
      document.addEventListener('DOMContentLoaded', () =>
        observer.observe(document.documentElement, { subtree: true, childList: true }),
      );
    });
    const pull = page.waitForResponse((r) => r.url().endsWith('/api/sync/pull') && r.request().method() === 'POST');
    await page.goto(projectUrl('APP'));
    await page.waitForSelector('[data-issue-id]');
    const response = await pull;
    const body = await response.body();
    const timing = response.request().timing();
    const sizes = await response.request().sizes();
    firstRows.push(await page.evaluate(() => (window as unknown as { __firstRow: number }).__firstRow));
    pullRequest.push(timing.responseEnd);
    pullBytes = body.length;
    pullBytesOnWire = sizes.responseBodySize;
    pullRows = rowsOfFirstSync(body.toString('utf8'), response.headers()['content-type'] ?? '');

    // The same page again with the local copy filled (IndexedDB): what a returning person waits for.
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForSelector('[data-issue-id]');
    warmRows.push(await page.evaluate(() => (window as unknown as { __firstRow: number }).__firstRow));
    await context.close();
  }
  return {
    firstRows: stats(firstRows),
    pullRequest: stats(pullRequest),
    pullBytes,
    pullBytesOnWire,
    warmRows: stats(warmRows),
    pullRows,
  };
}

interface Optimistic {
  readonly priority: Stats;
  readonly priorityPaint: Stats;
  readonly status: Stats;
  readonly statusPaint: Stats;
  readonly pickerOpen: Stats;
}

const PRIORITIES = ['Low', 'High', 'Medium', 'Urgent'];
const STATUSES = ['Todo', 'Done', 'In Review', 'Canceled'];

async function optimistic(browser: Browser, profile: Profile): Promise<Optimistic> {
  const { context, page } = await newPage(browser, profile);
  await openProject(page, 'APP');
  const priority: number[] = [];
  const priorityPaint: number[] = [];
  const status: number[] = [];
  const statusPaint: number[] = [];
  const pickerOpen: number[] = [];
  const samples = Math.max(4, Math.round(24 * multiplier));

  /** The selected row (selecting the first one with `J` when none is), and what it shows for `field`. */
  const selectedRow = async (field: 'Priority' | 'Status') => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const found = await page.evaluate((field) => {
        const row = document.querySelector('[data-issue-id][data-selected]');
        if (!row) return null;
        const label = row.querySelector(`button[aria-label^="${field}: "]`)?.getAttribute('aria-label') ?? '';
        return { id: row.getAttribute('data-issue-id') as string, current: label.slice(field.length + 2) };
      }, field);
      if (found) return found;
      await page.keyboard.press('j');
      await page.waitForTimeout(80);
    }
    throw new Error('No row could be selected with J');
  };

  // The selected row's priority and status are changed through the picker, as F8 describes: `P` or `S`, type to
  // filter, `Enter`. A status change moves the row to another group, so the next sample selects a row again.
  for (let i = 0; i < samples; i++) {
    const { id, current } = await selectedRow('Priority');
    const wanted = PRIORITIES.find((name, n) => name !== current && n >= i % 2) ?? 'Low';
    const open = await timeKey(page, () => page.keyboard.press('p'), {
      appears: '[role=dialog][aria-label="Change priority"] input',
    });
    if (open) pickerOpen.push(open.paint);
    await page.keyboard.type(wanted.toLowerCase());
    const applied = await timeKey(page, () => page.keyboard.press('Enter'), {
      appears: `[data-issue-id="${id}"] button[aria-label="Priority: ${wanted}"]`,
    });
    if (applied) {
      priority.push(applied.dom);
      priorityPaint.push(applied.paint);
    }
    await page.waitForTimeout(150);
  }
  for (let i = 0; i < samples; i++) {
    const { id, current } = await selectedRow('Status');
    const wanted = STATUSES.find((name, n) => name !== current && n >= i % 2) ?? 'Todo';
    const open = await timeKey(page, () => page.keyboard.press('s'), {
      appears: '[role=dialog][aria-label="Change status"] input',
    });
    if (open) pickerOpen.push(open.paint);
    await page.keyboard.type(wanted.toLowerCase());
    // The row shows the new status, or has moved to a group that is not in the window.
    const applied = await timeKey(page, () => page.keyboard.press('Enter'), {
      appears: `[data-issue-id="${id}"] button[aria-label="Status: ${wanted}"]`,
      gone: `[data-issue-id="${id}"]`,
    });
    if (applied) {
      status.push(applied.dom);
      statusPaint.push(applied.paint);
    }
    await page.waitForTimeout(200);
  }
  await context.close();
  return {
    priority: stats(priority),
    priorityPaint: stats(priorityPaint),
    status: stats(status),
    statusPaint: stats(statusPaint),
    pickerOpen: stats(pickerOpen),
  };
}

interface QuickCreate {
  readonly open: Stats;
  readonly submit: Stats;
  readonly submitPaint: Stats;
  readonly toast: Stats;
  readonly total: Stats;
  readonly typed: number;
}

async function quickCreate(browser: Browser, profile: Profile): Promise<QuickCreate> {
  const { context, page } = await newPage(browser, profile);
  await openProject(page, 'APP');
  const open: number[] = [];
  const submit: number[] = [];
  const submitPaint: number[] = [];
  const toast: number[] = [];
  const total: number[] = [];
  const samples = Math.max(4, Math.round(30 * multiplier));
  const title = 'Quick create timing check';
  // The counter of the project header ("57/181") grows by one when the issue is in the local copy.
  const counter = { leafTextChanges: '^\\d+/\\d+$' };
  for (let i = 0; i < samples; i++) {
    const toastSample = i % 2 === 1;
    // A toast of an earlier sample still on screen would hide the next one: wait until none is.
    if (toastSample) {
      await page
        .waitForFunction(
          () =>
            ![...document.querySelectorAll('span, div, p')].some(
              (element) => element.children.length === 0 && /^APP-\d+ created$/.test(element.textContent ?? ''),
            ),
          undefined,
          { timeout: 15_000 },
        )
        .catch(() => undefined);
    }
    await page.locator('body').click({ position: { x: 700, y: 20 } });
    const begin = performance.now();
    const opened = await timeKey(page, () => page.keyboard.press('c'), {
      appears: '[role=dialog] input[placeholder="Issue title"]',
    });
    if (opened) open.push(opened.paint);
    // A brisk typist: 25 ms a key. The typing is the person's time, not the app's: it is reported apart.
    await page.keyboard.type(`${title} ${i + 1}`, { delay: 25 });
    // Odd samples time the issue appearing in the project header (the local copy has it), even ones the toast with the
    // number the server gave it ("APP-201 created"), which waits for the answer.
    const created = await timeKey(
      page,
      () => page.keyboard.press('Enter'),
      toastSample ? { textAppears: '^APP-\\d+ created$' } : counter,
      5000,
    );
    if (created && toastSample) {
      toast.push(created.dom);
    } else if (created) {
      submit.push(created.dom);
      submitPaint.push(created.paint);
      total.push(performance.now() - begin);
    }
    await page.waitForTimeout(250);
  }
  await context.close();
  return {
    open: stats(open),
    submit: stats(submit),
    submitPaint: stats(submitPaint),
    toast: stats(toast),
    total: stats(total),
    typed: (title.length + 3) * 25,
  };
}

interface Search {
  readonly keystroke: Stats;
  readonly keystrokePaint: Stats;
  readonly open: Stats;
  readonly unsettled: number;
  readonly unsettledPrefixes: readonly string[];
  readonly found: boolean;
}

async function search(browser: Browser, profile: Profile): Promise<Search> {
  const { context, page } = await newPage(browser, profile);
  await openProject(page, 'APP');
  const keystroke: number[] = [];
  const keystrokePaint: number[] = [];
  const open: number[] = [];
  let unsettled = 0;
  const unsettledPrefixes: string[] = [];
  let found = true;
  const queries = ['keyboard shortcuts', 'filter panel', 'sync indicator', 'APP-1', 'the board fails', 'migrate'];
  const rounds = Math.max(1, Math.round(2 * multiplier));
  const results = '[role=listbox][aria-label="Search issues"]';
  for (let round = 0; round < rounds; round++) {
    for (const query of queries) {
      await page.locator('body').click({ position: { x: 700, y: 20 } });
      const opened = await timeKey(page, () => page.keyboard.press('/'), { appears: `[data-command-menu] ${results}` });
      if (opened) open.push(opened.paint);
      await page.waitForTimeout(250);
      for (const [index, char] of [...query].entries()) {
        const typed = query.slice(0, index + 1);
        // Done when the box holds the text so far and the page has finished answering the key.
        const after = await timeTyping(page, () => page.keyboard.press(char === ' ' ? 'Space' : char), typed);
        if (after) {
          keystroke.push(after.dom);
          keystrokePaint.push(after.paint);
        } else {
          unsettled++;
          unsettledPrefixes.push(
            `${typed} (box: ${await page
              .locator('[data-command-menu] input[role=combobox]')
              .inputValue()
              .catch(() => '?')})`,
          );
        }
        await page.waitForTimeout(90);
      }
      found &&= (await page.locator(`${results} [role=option]`).count()) > 0;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
  }
  await context.close();
  return {
    keystroke: stats(keystroke),
    keystrokePaint: stats(keystrokePaint),
    open: stats(open),
    unsettled,
    unsettledPrefixes,
    found,
  };
}

interface Scroll {
  readonly frame: Stats;
  readonly framesOver25: number;
  readonly framesOver50: number;
  readonly longTasks: number;
  readonly longTaskMs: number;
  readonly frames: number;
  readonly distance: number;
  /** The most any scrollable element moved, in px: proves the wheel scrolled something. */
  readonly moved: number;
}

/** Wheels over (`x`, `y`) in `steps` steps of (`dx`, `dy`) and records every frame the page produced meanwhile. */
async function scrollWith(page: Page, x: number, y: number, dx: number, dy: number, steps: number): Promise<Scroll> {
  await page.mouse.move(x, y);
  await page.evaluate(() => {
    const w = window as unknown as {
      __frames: number[];
      __long: number[];
      __stop: boolean;
      __before: Map<Element, [number, number]>;
    };
    w.__frames = [];
    w.__long = [];
    w.__stop = false;
    // Where every scrollable element is now, to check that the wheel really moved something.
    w.__before = new Map();
    for (const element of document.querySelectorAll('*')) {
      if (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1) {
        w.__before.set(element, [element.scrollTop, element.scrollLeft]);
      }
    }
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) w.__long.push(entry.duration);
    }).observe({ type: 'longtask', buffered: false });
    let last = performance.now();
    const loop = (time: number) => {
      w.__frames.push(time - last);
      last = time;
      if (!w.__stop) requestAnimationFrame(loop);
    };
    requestAnimationFrame((time) => {
      last = time;
      requestAnimationFrame(loop);
    });
  });
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(dx, dy);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(400);
  const result = await page.evaluate(() => {
    const w = window as unknown as {
      __frames: number[];
      __long: number[];
      __stop: boolean;
      __before: Map<Element, [number, number]>;
    };
    w.__stop = true;
    let moved = 0;
    for (const [element, [top, left]] of w.__before) {
      moved = Math.max(moved, Math.abs(element.scrollTop - top), Math.abs(element.scrollLeft - left));
    }
    return { frames: w.__frames, long: w.__long, moved };
  });
  // The first frames and the tail after the scroll ended are idle (a frame only comes when something changes in
  // headless Chromium): only the frames while the wheel was turning count.
  const active = result.frames.slice(1, Math.max(2, Math.round((steps * 16) / 16.7)));
  return {
    frame: stats(active),
    framesOver25: active.filter((frame) => frame > 25).length,
    framesOver50: active.filter((frame) => frame > 50).length,
    longTasks: result.long.length,
    longTaskMs: result.long.reduce((sum, value) => sum + value, 0),
    frames: active.length,
    distance: Math.abs(dy * steps) + Math.abs(dx * steps),
    moved: result.moved,
  };
}

/** The issue counter of the page header, "57/181": how many issues the list holds. */
const headerCount = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll('span')].find(
        (element) => element.children.length === 0 && /^\d+\/\d+$/.test(element.textContent ?? ''),
      )?.textContent ?? '?',
  );

async function listScroll(
  browser: Browser,
  profile: Profile,
): Promise<{ list: Scroll[]; team: Scroll[]; projectIssues: string; teamIssues: string }> {
  const { context, page } = await newPage(browser, profile);
  const list: Scroll[] = [];
  const team: Scroll[] = [];
  let teamIssues = '?';
  const runs = Math.max(3, Math.round(5 * multiplier));
  await openProject(page, 'APP');
  const projectIssues = await headerCount(page);
  for (let i = 0; i < runs; i++) {
    // Down about 6,000 px (180 issues of 36 px: the whole project), fast, like a flick; then back up.
    list.push(await scrollWith(page, 760, 450, 0, 100, 60));
    await scrollWith(page, 760, 450, 0, -100, 60);
  }
  // The whole workspace: every issue the owner sees (1,000) in one list (My issues is the owner's assigned ones, so
  // the team list of Web, the largest, stands for it).
  const teamLink = page.getByRole('link', { name: 'Web', exact: true }).first();
  if (await teamLink.count()) {
    await teamLink.click();
    await page.waitForSelector('[data-issue-id]');
    await page.waitForTimeout(500);
    teamIssues = await headerCount(page);
    // The long tasks of opening the list are not the scroll's: let the page settle first.
    await page.waitForTimeout(1500);
    for (let i = 0; i < runs; i++) {
      team.push(await scrollWith(page, 760, 450, 0, 100, 60));
      await scrollWith(page, 760, 450, 0, -100, 60);
    }
  }
  await context.close();
  return { list, team, projectIssues, teamIssues };
}

async function boardScroll(
  browser: Browser,
  profile: Profile,
): Promise<{ vertical: Scroll[]; horizontal: Scroll[]; cards: number }> {
  const { context, page } = await newPage(browser, profile);
  await openProject(page, 'APP');
  await page.getByText('Board', { exact: true }).first().click();
  await page.waitForSelector('[data-issue-id]');
  await page.waitForTimeout(500);
  const cards = await page.locator('[data-issue-id]').count();
  const vertical: Scroll[] = [];
  const horizontal: Scroll[] = [];
  const runs = Math.max(3, Math.round(5 * multiplier));
  // The tallest column in view: the one that scrolls (an empty or short column has nothing to scroll).
  const column = await page.evaluate(() => {
    const columns = [...document.querySelectorAll('main div')].filter((element) => {
      const style = getComputedStyle(element);
      return /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1;
    });
    const inView = columns.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth;
    });
    inView.sort((a, b) => b.scrollHeight - a.scrollHeight);
    const rect = inView[0]?.getBoundingClientRect();
    return rect
      ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, height: inView[0]?.scrollHeight ?? 0 }
      : null;
  });
  if (!column) throw new Error('No column of the board scrolls');
  for (let i = 0; i < runs; i++) {
    vertical.push(await scrollWith(page, column.x, column.y, 0, 100, 40));
    await scrollWith(page, column.x, column.y, 0, -100, 40);
    horizontal.push(await scrollWith(page, column.x, column.y, 100, 0, 30));
    await scrollWith(page, column.x, column.y, -100, 0, 30);
  }
  await context.close();
  return { vertical, horizontal, cards };
}

interface Navigation {
  readonly project: Stats;
  readonly projectPaint: Stats;
  readonly team: Stats;
  readonly teamPaint: Stats;
  readonly issue: Stats;
  readonly issuePaint: Stats;
}

/** Moving around with 1,000 issues in the local copy: another project, the team list, an issue. */
async function navigation(browser: Browser, profile: Profile): Promise<Navigation> {
  const { context, page } = await newPage(browser, profile);
  await openProject(page, 'APP');
  const project: number[] = [];
  const projectPaint: number[] = [];
  const team: number[] = [];
  const teamPaint: number[] = [];
  const issue: number[] = [];
  const issuePaint: number[] = [];
  const samples = Math.max(3, Math.round(8 * multiplier));
  const link = (name: string) => page.getByRole('link', { name, exact: true }).first();
  for (let i = 0; i < samples; i++) {
    // Another project (sidebar): its rows are in the window.
    let timed = await timeKey(
      page,
      () => link('Marketing site').click(),
      { appears: '[data-issue-id][aria-label^="MKT-"]' },
      5000,
      'click',
    );
    if (timed) {
      project.push(timed.dom);
      projectPaint.push(timed.paint);
    }
    await page.waitForTimeout(300);
    // The team list: rows of the team's other projects.
    timed = await timeKey(
      page,
      () => link('Web').click(),
      { appears: '[data-issue-id][aria-label^="WEB-"], [data-issue-id][aria-label^="DS-"]' },
      5000,
      'click',
    );
    if (timed) {
      team.push(timed.dom);
      teamPaint.push(timed.paint);
    }
    await page.waitForTimeout(300);
    // An issue: `J` selects the first row, `Enter` opens it.
    await page.keyboard.press('j');
    await page.waitForTimeout(100);
    timed = await timeKey(page, () => page.keyboard.press('Enter'), { textChanges: 'h1' }, 5000);
    if (timed) {
      issue.push(timed.dom);
      issuePaint.push(timed.paint);
    }
    await page.waitForTimeout(300);
    await page.goBack();
    await page.waitForSelector('[data-issue-id]');
    await link('Web app').click();
    await page.waitForSelector('[data-issue-id][aria-label^="APP-"]');
    await page.waitForTimeout(300);
  }
  await context.close();
  return {
    project: stats(project),
    projectPaint: stats(projectPaint),
    team: stats(team),
    teamPaint: stats(teamPaint),
    issue: stats(issue),
    issuePaint: stats(issuePaint),
  };
}

// ------------------------------------------------------------------------- the post-MVP screens (#459): filters, Inbox, cycles

/** Asks the database for one value: what the browser cannot tell (ids of teams, the issues that have relations). */
async function query<Row extends object>(text: string, values: unknown[] = []): Promise<Row[]> {
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return (await client.query<Row>(text, values)).rows;
  } finally {
    await client.end();
  }
}

interface Filters {
  /** One step is one click in the panel. The first two groups use the fields of the MVP, the others the new ones. */
  readonly mvp: Stats;
  readonly mvpPaint: Stats;
  readonly anyAll: Stats;
  readonly anyAllPaint: Stats;
  readonly newFields: Stats;
  readonly newFieldsPaint: Stats;
  readonly clear: Stats;
  readonly clearPaint: Stats;
  /** Clicks after which the list did not change within the wait (nothing to time). */
  readonly unchanged: number;
  readonly steps: number;
  readonly teamIssues: number;
}

/**
 * The filter panel on the team list of Web (about 410 issues, the largest list there is): a click on a value, on
 * "Match any" or on "Clear filters", to the first change of the list. Each pass is from an empty filter: the MVP fields
 * (status, priority), "Match any" and "Match all" over two conditions (#422), then the fields of #433 (cycle, due date,
 * created) with "Match any", then "Clear filters".
 */
async function filters(browser: Browser, profile: Profile): Promise<Filters> {
  const [web] = await query<{ id: string }>("select id from team where name = 'Web'");
  const { context, page } = await newPage(browser, profile);
  await page.goto(`${appUrl}/${workspace}/team/${web?.id}`);
  await page.waitForSelector('[data-issue-id]');
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'));
  await page.waitForTimeout(500);
  const [counted] = await query<{ count: string }>(
    'select count(*) from issue i join project p on p.id = i.project_id where p.team_id = $1',
    [web?.id],
  );
  const teamIssues = Number(counted?.count);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Filters' });
  await panel.waitFor();
  // The sections that start folded are opened once, outside the timing.
  for (const name of ['Priority', 'Cycle', 'Due date', 'Created']) await panel.getByRole('button', { name }).click();
  const groups = { mvp: [] as Timed[], anyAll: [] as Timed[], newFields: [] as Timed[], clear: [] as Timed[] };
  let unchanged = 0;
  let steps = 0;
  const click = async (group: keyof typeof groups, label: string) => {
    steps++;
    const option = panel.getByText(label, { exact: true }).first();
    const timed = await timeKey(page, () => option.click(), { listChanges: true }, 3000, 'click');
    if (timed) groups[group].push(timed);
    else unchanged++;
    await page.waitForTimeout(150);
  };
  const clear = async () => {
    steps++;
    const timed = await timeKey(
      page,
      () => panel.getByRole('button', { name: 'Clear filters' }).click(),
      { listChanges: true },
      3000,
      'click',
    );
    if (timed) groups.clear.push(timed);
    else unchanged++;
    await page.waitForTimeout(150);
  };
  const passes = Math.max(2, Math.round(6 * multiplier));
  for (let pass = 0; pass < passes; pass++) {
    await click('mvp', 'Todo');
    await click('mvp', 'Urgent');
    await click('anyAll', 'Match any');
    await click('anyAll', 'Match all');
    await clear();
    await click('newFields', 'Cycle 7');
    await click('newFields', 'Overdue');
    await click('anyAll', 'Match any');
    await click('newFields', 'Last 30 days');
    await clear();
  }
  await context.close();
  const dom = (timed: Timed[]) => stats(timed.map((t) => t.dom));
  const paint = (timed: Timed[]) => stats(timed.map((t) => t.paint));
  return {
    mvp: dom(groups.mvp),
    mvpPaint: paint(groups.mvp),
    anyAll: dom(groups.anyAll),
    anyAllPaint: paint(groups.anyAll),
    newFields: dom(groups.newFields),
    newFieldsPaint: paint(groups.newFields),
    clear: dom(groups.clear),
    clearPaint: paint(groups.clear),
    unchanged,
    steps,
    teamIssues,
  };
}

interface Inbox {
  readonly open: Stats;
  readonly openPaint: Stats;
  readonly rows: number;
  readonly total: number;
  readonly unread: number;
  readonly toggle: Stats;
  readonly togglePaint: Stats;
  readonly markAll: Stats;
  readonly markAllPaint: Stats;
  readonly scroll: Scroll[];
}

/**
 * The Inbox of the owner, who has 500 notifications (the seed): opening it from the sidebar, reading and unreading the
 * selected row with `U` (the count in the sidebar is the change that is timed), "Mark all as read", and a flick down
 * and up the list. The marks are put back afterwards, so a run leaves the data as it found it.
 */
async function inbox(browser: Browser, scrollBrowser: Browser, profile: Profile): Promise<Inbox> {
  const [ada] = await query<{ id: string }>('select id from "user" where email = $1', [owner]);
  const saved = await query<{ id: string; read_at: Date | null }>(
    'select id, read_at from notification where user_id = $1',
    [ada?.id],
  );
  const restore = () =>
    query(
      'update notification set read_at = saved.read_at from (select unnest($1::uuid[]) as id, unnest($2::timestamptz[]) as read_at) saved where notification.id = saved.id',
      [saved.map((row) => row.id), saved.map((row) => row.read_at)],
    );
  const inboxLink = 'a[href$="/inbox"]';
  const open: Timed[] = [];
  const toggle: Timed[] = [];
  const markAll: Timed[] = [];
  let rows = 0;
  let unread = 0;
  try {
    {
      const { context, page } = await newPage(browser, profile);
      await openProject(page, 'APP');
      await page.waitForTimeout(800);
      const samples = Math.max(3, Math.round(8 * multiplier));
      for (let i = 0; i < samples; i++) {
        const timed = await timeKey(
          page,
          () => page.locator(inboxLink).first().click(),
          { appears: '[data-notification-id]' },
          5000,
          'click',
        );
        if (timed) open.push(timed);
        await page.waitForTimeout(300);
        rows = await page.locator('[data-notification-id]').count();
        unread = Number(/\d+/.exec((await page.locator(inboxLink).first().textContent()) ?? '')?.[0] ?? 0);
        if (i === 0) {
          // `U` on the selected row: read, unread, read, ... The count next to Inbox in the sidebar is what changes.
          await page.keyboard.press('j');
          await page.waitForTimeout(150);
          const toggles = Math.max(6, Math.round(24 * multiplier));
          for (let n = 0; n < toggles; n++) {
            const timed = await timeKey(page, () => page.keyboard.press('u'), { textChanges: inboxLink }, 3000);
            if (timed) toggle.push(timed);
            await page.waitForTimeout(150);
          }
        }
        await page.getByRole('link', { name: 'Web app', exact: true }).first().click();
        await page.waitForSelector('[data-issue-id]');
        await page.waitForTimeout(300);
      }
      await context.close();
    }
    // "Mark all as read": a new device each time, with the marks put back before it.
    for (let i = 0; i < Math.max(3, Math.round(5 * multiplier)); i++) {
      await restore();
      const { context, page } = await newPage(browser, profile);
      await page.goto(`${appUrl}/${workspace}/inbox`);
      await page.waitForSelector('[data-notification-id]');
      await page.waitForTimeout(800);
      const timed = await timeKey(
        page,
        () => page.getByRole('button', { name: 'Mark all as read' }).click(),
        { textChanges: inboxLink },
        5000,
        'click',
      );
      if (timed) markAll.push(timed);
      await context.close();
    }
    await restore();
  } catch (error) {
    await restore();
    throw error;
  }
  // A flick down the whole list and back (500 rows, a window of about 30 in the DOM), in a window with the real GPU.
  const scroll: Scroll[] = [];
  const { context, page } = await newPage(scrollBrowser, profile);
  await page.goto(`${appUrl}/${workspace}/inbox`);
  await page.waitForSelector('[data-notification-id]');
  await page.waitForTimeout(1500);
  for (let i = 0; i < Math.max(3, Math.round(5 * multiplier)); i++) {
    scroll.push(await scrollWith(page, 760, 450, 0, 100, 60));
    await scrollWith(page, 760, 450, 0, -100, 60);
  }
  await context.close();
  const dom = (timed: Timed[]) => stats(timed.map((t) => t.dom));
  const paint = (timed: Timed[]) => stats(timed.map((t) => t.paint));
  return {
    open: dom(open),
    openPaint: paint(open),
    rows,
    total: saved.length,
    unread,
    toggle: dom(toggle),
    togglePaint: paint(toggle),
    markAll: dom(markAll),
    markAllPaint: paint(markAll),
    scroll,
  };
}

interface CycleRelations {
  readonly cycle: Stats;
  readonly cyclePaint: Stats;
  readonly issuesInCycle: number;
  readonly relation: Stats;
  readonly relationPaint: Stats;
}

/**
 * The cycle pages and the relations block, with the local copy filled: a cycle from the Cycles list of the Web team (its
 * issues as a list, with the progress), and an issue's page opened from the link of a relation on another issue.
 */
async function cycleRelations(browser: Browser, profile: Profile): Promise<CycleRelations> {
  const [web] = await query<{ id: string }>("select id from team where name = 'Web'");
  const pairs = await query<{ prefix: string; number: number }>(
    `select p.prefix, i.number from issue_relation r
       join issue i on i.id = r.issue_id join project p on p.id = i.project_id
      where r.type = 'blocks' and p.team_id = $1 order by i.created_at limit 12`,
    [web?.id],
  );
  const { context, page } = await newPage(browser, profile);
  await page.goto(`${appUrl}/${workspace}/team/${web?.id}/cycles`);
  await page
    .getByRole('link', { name: /^Cycle \d+/ })
    .first()
    .waitFor();
  await page.waitForTimeout(800);
  const cycle: Timed[] = [];
  let issuesInCycle = 0;
  const cycleSamples = Math.max(3, Math.round(8 * multiplier));
  const links = page.getByRole('link', { name: /^Cycle \d+/ });
  for (let i = 0; i < cycleSamples; i++) {
    const link = links.nth(i % Math.max(1, await links.count()));
    const timed = await timeKey(page, () => link.click(), { appears: '[data-issue-id]' }, 5000, 'click');
    if (timed) cycle.push(timed);
    await page.waitForTimeout(300);
    issuesInCycle = Math.max(issuesInCycle, await page.locator('[data-issue-id]').count());
    await page.goBack();
    await links.first().waitFor();
    await page.waitForTimeout(300);
  }
  const relation: Timed[] = [];
  for (const pair of pairs.slice(0, Math.max(3, Math.round(8 * multiplier)))) {
    await page.goto(`${appUrl}/${workspace}/issue/${pair.prefix}-${pair.number}`);
    const link = page.getByRole('region', { name: 'Relations' }).getByRole('link').first();
    await link.waitFor();
    await page.waitForTimeout(500);
    const timed = await timeKey(page, () => link.click(), { textChanges: 'h1' }, 5000, 'click');
    if (timed) relation.push(timed);
    await page.waitForTimeout(300);
  }
  await context.close();
  return {
    cycle: stats(cycle.map((t) => t.dom)),
    cyclePaint: stats(cycle.map((t) => t.paint)),
    issuesInCycle,
    relation: stats(relation.map((t) => t.dom)),
    relationPaint: stats(relation.map((t) => t.paint)),
  };
}

// --------------------------------------------------------------------------------------------------------- the run

const mergeScroll = (runs: readonly Scroll[]) => ({
  frame: stats(runs.flatMap((run) => (run.frames ? [run.frame.p95] : []))),
  p50: stats(runs.map((run) => run.frame.p50)),
  max: stats(runs.map((run) => run.frame.max)),
  over25: runs.reduce((sum, run) => sum + run.framesOver25, 0),
  over50: runs.reduce((sum, run) => sum + run.framesOver50, 0),
  frames: runs.reduce((sum, run) => sum + run.frames, 0),
  moved: stats(runs.map((run) => run.moved)),
  longTasks: runs.reduce((sum, run) => sum + run.longTasks, 0),
  longTaskMs: runs.reduce((sum, run) => sum + run.longTaskMs, 0),
});

function scrollLine(label: string, runs: readonly Scroll[]): string {
  const merged = mergeScroll(runs);
  return `| ${label} | ${merged.frames} | ${fmt(merged.p50.p50, 1)} | ${fmt(merged.frame.p50, 1)} | ${fmt(merged.max.max, 0)} | ${merged.over25} (${fmt((100 * merged.over25) / Math.max(1, merged.frames), 1)} %) | ${merged.over50} | ${merged.longTasks} (${fmt(merged.longTaskMs)} ms) | ${fmt(merged.moved.p50)} of ${fmt(runs[0]?.distance ?? 0)} |`;
}

// ------------------------------------------------------------------------------------------------------ the budgets

/**
 * The budgets of the post-MVP screens (#459, docs/guides/performance.md, "The screens after the MVP"): a limit for the
 * **p95 to the next paint** of one measurement, per profile, in ms. They were set from the run of 2026-12-16 as 1.5 times
 * its p95, rounded up to 5 ms, and never under 30 ms (one slow frame in 24 samples moved the `U` p95 from 3 to 17 ms between two runs): a number this loose catches a jump (a render that got twice as
 * slow), not a drift, and a run on a quiet machine passes with room. Change one only with a new run, and say why in the
 * guide. A scenario that was not run is not checked. The script exits with 1 when a limit is passed.
 */
interface Budget {
  readonly scenario: string;
  readonly key: string;
  readonly what: string;
  readonly desktop: number;
  readonly slow: number;
}

export const BUDGETS: readonly Budget[] = [
  { scenario: 'filter', key: 'mvpPaint', what: 'Filter: status or priority, click to paint', desktop: 75, slow: 310 },
  { scenario: 'filter', key: 'anyAllPaint', what: 'Filter: any or all, click to paint', desktop: 60, slow: 180 },
  { scenario: 'filter', key: 'newFieldsPaint', what: 'Filter: cycle, due date, created', desktop: 55, slow: 145 },
  { scenario: 'filter', key: 'clearPaint', what: 'Filter: Clear filters', desktop: 55, slow: 170 },
  { scenario: 'inbox', key: 'openPaint', what: 'Inbox: open to the first row', desktop: 85, slow: 365 },
  { scenario: 'inbox', key: 'togglePaint', what: 'Inbox: `U` read or unread', desktop: 30, slow: 35 },
  { scenario: 'inbox', key: 'markAllPaint', what: 'Inbox: Mark all as read', desktop: 60, slow: 120 },
  { scenario: 'cycleRelations', key: 'cyclePaint', what: 'Cycle page from the Cycles list', desktop: 120, slow: 615 },
  { scenario: 'cycleRelations', key: 'relationPaint', what: 'Issue from a relation link', desktop: 50, slow: 225 },
];

/** Scrolling the Inbox: no frame over 50 ms and no long task, as measured on both profiles. */
const INBOX_SCROLL_MAX = { over50: 0, longTasks: 0 };

/** The lines of the budget table for one profile, and how many limits were passed. */
function checkBudgets(profile: Profile, results: Record<string, unknown>): { lines: string[]; failures: number } {
  const lines: string[] = [];
  let failures = 0;
  for (const budget of BUDGETS) {
    const measured = (results[budget.scenario] as Record<string, Stats> | undefined)?.[budget.key];
    if (!measured) continue;
    const limit = profile.name === 'slow' ? budget.slow : budget.desktop;
    const over = !(measured.p95 <= limit);
    if (over) failures++;
    lines.push(`| ${budget.what} | ${fmt(measured.p95)} | ${limit} | ${over ? '**over**' : 'ok'} |`);
  }
  const scroll = (results.inbox as { scroll?: Scroll[] } | undefined)?.scroll;
  if (scroll) {
    const merged = mergeScroll(scroll);
    const over = merged.over50 > INBOX_SCROLL_MAX.over50 || merged.longTasks > INBOX_SCROLL_MAX.longTasks;
    if (over) failures++;
    lines.push(
      `| Inbox: scrolling, frames over 50 ms / long tasks | ${merged.over50} / ${merged.longTasks} | ${INBOX_SCROLL_MAX.over50} / ${INBOX_SCROLL_MAX.longTasks} | ${over ? '**over**' : 'ok'} |`,
    );
  }
  return { lines, failures };
}

async function main() {
  const wanted = (name: string) => only.size === 0 || only.has(name);
  const profileNames = (process.env.PROFILES ?? 'desktop,slow').split(',').filter(Boolean);
  const browser = await chromium.launch();
  // Scrolling is measured in a window with the real GPU: headless Chromium draws in software and drops every third
  // frame on a full-width list that a headed one draws without a miss. `SCROLL_HEADLESS=1` forces headless.
  const scrollBrowser = process.env.SCROLL_HEADLESS === '1' ? browser : await chromium.launch({ headless: false });
  const report: string[] = [];
  let budgetFailures = 0;
  // Each block is printed as soon as it is measured, so a run that fails late still shows what it measured.
  const emit = (...lines: string[]) => {
    report.push(...lines);
    console.log(lines.join('\n'));
  };
  const raw: Record<string, unknown> = {
    when: new Date().toISOString(),
    machine: `${os.cpus()[0]?.model ?? 'unknown cpu'} x${os.cpus().length}, ${os.platform()} ${os.release()}, node ${process.version}`,
    chromium: browser.version(),
    appUrl,
  };
  emit(`Measured ${raw.when}: ${raw.machine}, Chromium ${browser.version()}, ${appUrl}`);
  for (const profileName of profileNames) {
    const profile = profiles[profileName];
    if (!profile) throw new Error(`Unknown profile ${profileName}`);
    console.error(`== profile ${profile.name}: ${profile.description}`);
    emit('', `### Profile \`${profile.name}\` (${profile.description})`);
    const results: Record<string, unknown> = {};
    raw[profile.name] = results;
    const header = '| What | n | min | p50 | p95 | max |\n| --- | --- | --- | --- | --- | --- |';

    if (wanted('first-sync')) {
      console.error('first-sync');
      const r = await firstSync(browser, profile);
      results.firstSync = r;
      emit(
        '',
        'First sync (cold: nothing on the device; the owner, who sees all 1,000 issues):',
        header,
        row('Navigation to the first issue row', r.firstRows),
        row('Pull request, start to last byte', r.pullRequest),
        row('Reload with the local copy filled: to the first row', r.warmRows),
        '',
        `The pull answer: ${r.pullRows} rows, ${(r.pullBytes / 1024).toFixed(0)} kB as JSON, ${(r.pullBytesOnWire / 1024).toFixed(0)} kB on the wire.`,
      );
    }
    if (wanted('optimistic')) {
      console.error('optimistic');
      const r = await optimistic(browser, profile);
      results.optimistic = r;
      emit(
        '',
        'Optimistic update (key to the change in the row; `paint` is to the next frame):',
        header,
        row('Change priority: Enter to the row, DOM', r.priority),
        row('Change priority: Enter to the next paint', r.priorityPaint),
        row('Change status: Enter to the row, DOM', r.status),
        row('Change status: Enter to the next paint', r.statusPaint),
        row('Picker: key to the open picker, next paint', r.pickerOpen),
      );
    }
    if (wanted('quick-create')) {
      console.error('quick-create');
      const r = await quickCreate(browser, profile);
      results.quickCreate = r;
      emit(
        '',
        `Quick create (\`C\`, a 28-character title typed at 25 ms a key = ${r.typed} ms of typing, \`Enter\`):`,
        header,
        row('`C` to the open dialog, next paint', r.open),
        row('Enter to the issue counted in the project header, DOM', r.submit),
        row('Enter to the next paint', r.submitPaint),
        row('Enter to the toast with the number from the server ("APP-201 created")', r.toast),
        row('Whole flow: before `C` to the issue shown, typing included', r.total),
      );
    }
    if (wanted('search')) {
      console.error('search');
      const r = await search(browser, profile);
      results.search = r;
      emit(
        '',
        `Search as you type (\`/\`, six queries over all 1,000 issues; ${r.unsettled} keystrokes never finished answering within 3 s; results found: ${r.found}${r.unsettled ? `; unsettled after: ${r.unsettledPrefixes.join(' | ')}` : ''}):`,
        header,
        row('`/` to the open search, next paint', r.open),
        row('Keystroke to the last change of the page, DOM', r.keystroke),
        row('Keystroke to the next paint', r.keystrokePaint),
      );
    }
    if (wanted('navigation')) {
      console.error('navigation');
      const r = await navigation(browser, profile);
      results.navigation = r;
      emit(
        '',
        'Moving around (click or key to the new rows on screen; the local copy is filled):',
        header,
        row('Another project from the sidebar: DOM', r.project),
        row('Another project: next paint', r.projectPaint),
        row("The team list (all the team's projects): DOM", r.team),
        row('The team list: next paint', r.teamPaint),
        row('Open an issue (`Enter` on a row): DOM', r.issue),
        row('Open an issue: next paint', r.issuePaint),
      );
    }
    if (wanted('list-scroll')) {
      console.error('list-scroll');
      const r = await listScroll(scrollBrowser, profile);
      results.listScroll = r;
      const scrollHeader =
        '| What | frames | frame p50 (ms) | frame p95 (ms) | worst frame (ms) | frames over 25 ms | frames over 50 ms | long tasks | scrolled (px) |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
      emit(
        '',
        'List scrolling (a fast wheel flick of about 6,000 px, down and up, frames of the page while scrolling):',
        scrollHeader,
        scrollLine(`Project list of Web app (counter ${r.projectIssues})`, r.list),
        scrollLine('Team list of Web (4 projects)', r.team),
      );
    }
    if (wanted('filter')) {
      console.error('filter');
      const r = await filters(browser, profile);
      results.filter = r;
      emit(
        '',
        `Filters on the team list of Web (${r.teamIssues} issues; ${r.steps} clicks, ${r.unchanged} left the list as it was and are not timed):`,
        header,
        row('MVP fields (status, priority): click to the new list, DOM', r.mvp),
        row('MVP fields: next paint', r.mvpPaint),
        row('"Match any" and "Match all" (#422), and "Match any" over the new fields: DOM', r.anyAll),
        row('Any or all: next paint', r.anyAllPaint),
        row('New fields (cycle, due date, created, #433): DOM', r.newFields),
        row('New fields: next paint', r.newFieldsPaint),
        row('"Clear filters": DOM', r.clear),
        row('"Clear filters": next paint', r.clearPaint),
      );
    }
    if (wanted('inbox')) {
      console.error('inbox');
      const r = await inbox(browser, scrollBrowser, profile);
      results.inbox = r;
      const scrollHeader =
        '| What | frames | frame p50 (ms) | frame p95 (ms) | worst frame (ms) | frames over 25 ms | frames over 50 ms | long tasks | scrolled (px) |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
      emit(
        '',
        `Inbox (${r.total} notifications, ${r.unread} unread, ${r.rows} rows in the DOM):`,
        header,
        row('Open from the sidebar to the first row, DOM', r.open),
        row('Open: next paint', r.openPaint),
        row('`U` on the selected row to the count in the sidebar, DOM', r.toggle),
        row('`U`: next paint', r.togglePaint),
        row('"Mark all as read" to the count gone from the sidebar, DOM', r.markAll),
        row('"Mark all as read": next paint', r.markAllPaint),
        '',
        scrollHeader,
        scrollLine('Inbox flick', r.scroll),
      );
    }
    if (wanted('cycle-relations')) {
      console.error('cycle-relations');
      const r = await cycleRelations(browser, profile);
      results.cycleRelations = r;
      emit(
        '',
        `Cycle pages and relations (a cycle has up to ${r.issuesInCycle} issues in the window):`,
        header,
        row('A cycle from the Cycles list to its rows, DOM', r.cycle),
        row('A cycle: next paint', r.cyclePaint),
        row('An issue from a relation link: DOM', r.relation),
        row('An issue from a relation link: next paint', r.relationPaint),
      );
    }
    if (wanted('board-scroll')) {
      console.error('board-scroll');
      const r = await boardScroll(scrollBrowser, profile);
      results.boardScroll = r;
      const scrollHeader =
        '| What | frames | frame p50 (ms) | frame p95 (ms) | worst frame (ms) | frames over 25 ms | frames over 50 ms | long tasks | scrolled (px) |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |';
      emit(
        '',
        `Board scrolling (${r.cards} cards in the DOM):`,
        scrollHeader,
        scrollLine('Column, vertical', r.vertical),
        scrollLine('Board, horizontal', r.horizontal),
      );
    }
    const checked = checkBudgets(profile, results);
    if (checked.lines.length > 0) {
      budgetFailures += checked.failures;
      emit(
        '',
        `Budgets of the post-MVP screens, p95 to the next paint, in ms (\`${profile.name}\`):`,
        '| What | p95 | budget | |',
        '| --- | --- | --- | --- |',
        ...checked.lines,
      );
    }
  }
  await browser.close();
  if (scrollBrowser !== browser) await scrollBrowser.close();
  if (budgetFailures > 0) {
    console.error(`${budgetFailures} budget(s) passed: see the tables above.`);
    process.exitCode = 1;
  }
  const text = report.join('\n');
  if (process.env.OUT) {
    await writeFile(process.env.OUT, `${text}\n`);
    await writeFile(`${process.env.OUT}.json`, JSON.stringify(raw, null, 2));
  }
}

if (import.meta.main) await main();
