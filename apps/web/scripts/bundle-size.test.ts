import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Budget, measure, overBudget, readBudget, report } from './bundle-size';

// A made-up `.next` directory: files of known content, so the sizes can be compared with each other (gzip of random
// bytes is about their length; of repeated text it is tiny).
let directory = '';

const random = (length: number) =>
  Buffer.concat(
    Array.from({ length: Math.ceil(length / 32) }, (_, i) => createHash('sha256').update(String(i)).digest()),
  ).subarray(0, length);

async function write(file: string, content: string | Buffer) {
  await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
  await writeFile(path.join(directory, file), content);
}

function pageManifest(route: string, entries: Record<string, string[]>, clientChunks: string[] = []) {
  const manifest = {
    entryJSFiles: entries,
    clientModules: { component: { chunks: clientChunks.map((file) => `/_next/${file}`) } },
  };
  return `globalThis.__RSC_MANIFEST ??= {};\nglobalThis.__RSC_MANIFEST[${JSON.stringify(route)}] = ${JSON.stringify(manifest)};\n`;
}

/** The loader of a dynamic `import()`, as the build writes it: the files to fetch, by name. */
const loader = (...files: string[]) => `load(${JSON.stringify(files)});`;

/** What the files of the made-up build add up to, as the script counts them. */
async function sizeOfChunks(...names: string[]) {
  let sum = 0;
  for (const name of names) {
    sum += gzipSync(await readFile(path.join(directory, 'static/chunks', name)), { level: 9 }).length;
  }
  return sum;
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'bundle-size-'));
  await write('static/chunks/runtime.js', random(4000));
  await write('static/chunks/main.js', random(6000));
  await write('static/chunks/layout.js', random(2000));
  await write('static/chunks/issues.js', random(10_000));
  await write('static/chunks/dev-only.js', random(30_000));
  // Loaded on demand by a `/dev` page only.
  await write('static/chunks/dev-loader.js', loader('static/chunks/dev-lazy.js', 'static/chunks/lazy.js'));
  await write('static/chunks/dev-lazy.js', random(7000));
  // A `/dev` page loads these too, and so can a real page: in its first load, as a client component, or on demand.
  await write('static/chunks/both.js', random(1000));
  await write('static/chunks/component.js', random(1100));
  await write('static/chunks/loader.js', loader('static/chunks/lazy.js'));
  await write('static/chunks/lazy.js', loader('static/chunks/lazier.js'));
  await write('static/chunks/lazier.js', random(1200));
  // Named by no page.
  await write('static/chunks/unnamed.js', random(1300));
  await write('static/chunks/map.js.map', random(50_000));
  await write(
    'build-manifest.json',
    JSON.stringify({ polyfillFiles: ['static/chunks/runtime.js'], rootMainFiles: ['static/chunks/main.js'] }),
  );
  await write(
    'server/app/(app)/[workspace]/my-issues/page_client-reference-manifest.js',
    pageManifest(
      '/(app)/[workspace]/my-issues/page',
      {
        '[project]/apps/web/app/layout': ['static/chunks/layout.js'],
        '[project]/apps/web/app/(app)/[workspace]/my-issues/page': [
          'static/chunks/layout.js',
          'static/chunks/issues.js',
          'static/chunks/both.js',
          'static/chunks/loader.js',
        ],
      },
      ['static/chunks/component.js'],
    ),
  );
  await write(
    'server/app/page_client-reference-manifest.js',
    pageManifest('/page', {
      '[project]/apps/web/app/layout': ['static/chunks/layout.js'],
      '[project]/apps/web/app/page': ['static/chunks/layout.js'],
    }),
  );
  await write(
    'server/app/dev/board/page_client-reference-manifest.js',
    pageManifest(
      '/dev/board/page',
      {
        '[project]/apps/web/app/dev/board/page': [
          'static/chunks/dev-only.js',
          'static/chunks/dev-loader.js',
          'static/chunks/both.js',
        ],
      },
      ['static/chunks/component.js'],
    ),
  );
});

afterAll(() => rm(directory, { recursive: true, force: true }));

describe('measure', () => {
  it('adds up the shared files and each route, and leaves out source maps and /dev routes', async () => {
    const result = await measure(directory);
    expect(Object.keys(result.routes).sort()).toEqual(['/', '/[workspace]/my-issues']);
    // A route loads the shared files, the layout and its own chunk, each once.
    expect(result.routes['/[workspace]/my-issues']).toBeGreaterThan(result.shared + 9000);
    expect(result.routes['/[workspace]/my-issues']).toBeLessThan(result.shared + 14_000);
    expect(result.routes['/']).toBeLessThan(result.routes['/[workspace]/my-issues'] as number);
    expect(result.route).toBe(result.routes['/[workspace]/my-issues']);
    expect(result.largestChunk).toBe('static/chunks/dev-only.js');
  });

  it('counts in the total every client chunk except those only /dev pages can load', async () => {
    const result = await measure(directory);
    // Not `dev-only`, `dev-loader` or `dev-lazy`, and no `.map` file.
    expect(result.total).toBe(
      await sizeOfChunks(
        'runtime.js',
        'main.js',
        'layout.js',
        'issues.js',
        'both.js',
        'component.js',
        'loader.js',
        'lazy.js',
        'lazier.js',
        'unnamed.js',
      ),
    );
  });

  it('fails clearly when there is no build', async () => {
    await expect(measure(path.join(directory, 'missing'))).rejects.toThrow(/next build/);
  });
});

describe('overBudget', () => {
  it('is empty within the budget and names each number over it', async () => {
    const result = await measure(directory);
    const within: Budget = { shared: result.shared, route: result.route, total: result.total, chunk: result.chunk };
    expect(overBudget(result, within)).toEqual([]);
    const problems = overBudget(result, { ...within, shared: result.shared - 1, route: result.route - 1 });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/every page loads/);
    expect(problems.join('\n')).toMatch(/first load of \/\[workspace\]\/my-issues/);
    expect(report(result, within)).toMatch(/\/\[workspace\]\/my-issues/);
  });
});

describe('the committed budget', () => {
  it('is a set of positive whole numbers', async () => {
    const budget = await readBudget();
    expect(budget.route).toBeGreaterThan(budget.shared);
    expect(budget.total).toBeGreaterThan(budget.route);
  });

  it('rejects a missing or bad number', async () => {
    await write('bad-budget.json', JSON.stringify({ shared: 1, route: 'big', total: 3, chunk: 4 }));
    await expect(readBudget(path.join(directory, 'bad-budget.json'))).rejects.toThrow(/"route"/);
  });
});
