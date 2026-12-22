// The JavaScript bundle budget of the web app (#221, docs/guides/performance.md).
//   node scripts/bundle-size.ts          measures `.next` (run `next build` first) and fails over the budget
//   node scripts/bundle-size.ts --json   prints the measurements as JSON, and still checks
// The budget is `bundle-budget.json`. Sizes are gzip level 9 bytes of the files the browser downloads, so they do not
// depend on the machine. Run by CI after the build and by `pnpm check`.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';

const root = path.join(import.meta.dirname, '..');

export interface Budget {
  /** Gzip bytes of the files every page loads: the runtime, polyfills and the main chunks. */
  readonly shared: number;
  /** Gzip bytes of the JavaScript one route loads on a first visit, the shared files included. Every route. */
  readonly route: number;
  /** Gzip bytes of all the client JavaScript of the build (`.next/static/chunks`), less what only `/dev/*` loads. */
  readonly total: number;
  /** Gzip bytes of the largest single chunk. */
  readonly chunk: number;
}

export interface Measurement extends Budget {
  /** Per route (its path, such as `/[workspace]/my-issues`): gzip bytes of its first load. */
  readonly routes: Readonly<Record<string, number>>;
  /** The largest chunk's file name. */
  readonly largestChunk: string;
}

const gzipSize = (content: Buffer) => gzipSync(content, { level: 9 }).length;

async function walk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory() ? walk(path.join(directory, entry.name)) : [path.join(directory, entry.name)],
    ),
  );
  return nested.flat();
}

/** The pages that are only for development (the design catalogue, the test boards): nobody else loads them. */
const isDevPage = (route: string) => route.startsWith('/dev/');

/** Routes left out of the route budget: the budget is about the screens people open. */
const isLeftOutRoute = (route: string) => isDevPage(route) || route === '/_not-found' || route === '/_global-error';

/** The chunk files a text names: a manifest's lists, or the loader of a dynamic `import()`. */
const chunksNamedIn = (text: string): string[] => text.match(/static\/chunks\/[^"'`\\\s?#]+\.js/g) ?? [];

/**
 * A page's client reference manifest (a script that fills `__RSC_MANIFEST`): the chunks of its first load, and every
 * chunk it names at all.
 */
function readManifest(source: string): { route: string; chunks: string[]; named: string[] } | null {
  const context: {
    globalThis?: unknown;
    __RSC_MANIFEST?: Record<string, { entryJSFiles?: Record<string, string[]> }>;
  } = {};
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  const [route, manifest] = Object.entries(context.__RSC_MANIFEST ?? {})[0] ?? [];
  if (!route || !manifest?.entryJSFiles) return null;
  const named = chunksNamedIn(JSON.stringify(manifest));
  // The root layout's chunks and the page's own entry (which already lists its layouts' chunks).
  const entries = manifest.entryJSFiles;
  const page = Object.entries(entries).find(([key]) => key.endsWith('/page'));
  const layout = Object.entries(entries).find(([key]) => key.endsWith('/app/layout'));
  return { route, chunks: [...(layout?.[1] ?? []), ...(page?.[1] ?? [])], named };
}

/** `/(app)/[workspace]/my-issues/page` is the route `/[workspace]/my-issues`. */
const routeOf = (manifestRoute: string) =>
  manifestRoute
    .replace(/\/page$/, '')
    .split('/')
    .filter((segment) => !(segment.startsWith('(') && segment.endsWith(')')))
    .join('/') || '/';

/** Measures a finished `next build` in `buildDirectory` (`.next`). */
export async function measure(buildDirectory: string): Promise<Measurement> {
  const sizes = new Map<string, number>();
  const sizeOf = async (file: string): Promise<number> => {
    const known = sizes.get(file);
    if (known !== undefined) return known;
    const size = gzipSize(await readFile(path.join(buildDirectory, file)));
    sizes.set(file, size);
    return size;
  };
  const sumOf = async (files: Iterable<string>) => {
    let sum = 0;
    for (const file of new Set(files)) sum += await sizeOf(file);
    return sum;
  };

  const chunks = (await walk(path.join(buildDirectory, 'static/chunks')))
    .map((file) => path.relative(buildDirectory, file).split(path.sep).join('/'))
    .filter((file) => file.endsWith('.js'));
  if (chunks.length === 0) throw new Error(`No client JavaScript in ${buildDirectory}: run \`next build\` first`);
  let largestChunk = '';
  let chunk = 0;
  for (const file of chunks) {
    const size = await sizeOf(file);
    if (size > chunk) [chunk, largestChunk] = [size, file];
  }

  const buildManifest = await readFile(path.join(buildDirectory, 'build-manifest.json'), 'utf8');
  const build = JSON.parse(buildManifest) as {
    polyfillFiles?: string[];
    rootMainFiles?: string[];
  };
  const sharedFiles = [...(build.polyfillFiles ?? []), ...(build.rootMainFiles ?? [])];
  const shared = await sumOf(sharedFiles);

  const routes: Record<string, number> = {};
  // What each side can load, for `total`: the build's own files are for everyone.
  const forPeople = chunksNamedIn(buildManifest);
  const forDevPages: string[] = [];
  for (const file of (await walk(path.join(buildDirectory, 'server/app'))).filter((name) =>
    name.endsWith('page_client-reference-manifest.js'),
  )) {
    const manifest = readManifest(await readFile(file, 'utf8'));
    if (!manifest) continue;
    const route = routeOf(manifest.route);
    (isDevPage(route) ? forDevPages : forPeople).push(...manifest.named);
    if (isLeftOutRoute(route)) continue;
    routes[route] = await sumOf([...sharedFiles, ...manifest.chunks]);
  }
  const route = Math.max(0, ...Object.values(routes));

  /** `files` and every chunk they lead to: a chunk that can load another one names it. */
  const reachedFrom = async (files: readonly string[]) => {
    const built = new Set(chunks);
    const reached = new Set(files.filter((file) => built.has(file)));
    // A `Set` also visits what is added while it is walked.
    for (const file of reached) {
      for (const name of chunksNamedIn(await readFile(path.join(buildDirectory, file), 'utf8'))) {
        if (built.has(name)) reached.add(name);
      }
    }
    return reached;
  };
  // Left out of `total`: what only the `/dev/*` pages load. A chunk a real page can load too is counted, and so is one
  // nothing here names.
  const [people, developers] = await Promise.all([reachedFrom(forPeople), reachedFrom(forDevPages)]);
  const total = await sumOf(chunks.filter((file) => people.has(file) || !developers.has(file)));
  return { shared, route, total, chunk, routes, largestChunk };
}

/** What is over its limit, one sentence each. Empty when the build is within the budget. */
export function overBudget(measurement: Measurement, budget: Budget): string[] {
  const problems: string[] = [];
  const check = (name: string, label: string, value: number, limit: number) => {
    if (value > limit) problems.push(`${label} is ${kb(value)}, over its budget of ${kb(limit)} (${name})`);
  };
  check('shared', 'The JavaScript every page loads', measurement.shared, budget.shared);
  check('total', 'All client JavaScript', measurement.total, budget.total);
  check('chunk', `The largest chunk (${measurement.largestChunk})`, measurement.chunk, budget.chunk);
  for (const [route, size] of Object.entries(measurement.routes)) {
    check('route', `The first load of ${route}`, size, budget.route);
  }
  return problems;
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} kB`;

/** The table printed by the command and pasted into the performance guide. */
export function report(measurement: Measurement, budget: Budget): string {
  const lines = [
    `Client JavaScript, gzip (budget in bundle-budget.json)`,
    `  shared by every page   ${kb(measurement.shared).padStart(10)}   budget ${kb(budget.shared).padStart(10)}`,
    `  largest chunk          ${kb(measurement.chunk).padStart(10)}   budget ${kb(budget.chunk).padStart(10)}`,
    `  all client JavaScript  ${kb(measurement.total).padStart(10)}   budget ${kb(budget.total).padStart(10)}`,
    `  first load of a route, budget ${kb(budget.route)} each:`,
  ];
  for (const [route, size] of Object.entries(measurement.routes).sort(([, a], [, b]) => b - a)) {
    lines.push(`    ${route.padEnd(42)} ${kb(size).padStart(10)}`);
  }
  return lines.join('\n');
}

export async function readBudget(file = path.join(root, 'bundle-budget.json')): Promise<Budget> {
  const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<Budget>;
  for (const key of ['shared', 'route', 'total', 'chunk'] as const) {
    if (!Number.isInteger(parsed[key]) || (parsed[key] as number) <= 0) {
      throw new Error(`bundle-budget.json: "${key}" must be a positive whole number of bytes`);
    }
  }
  return parsed as Budget;
}

async function main(json: boolean) {
  const budget = await readBudget();
  const measurement = await measure(path.join(root, '.next'));
  console.log(json ? JSON.stringify(measurement, null, 2) : report(measurement, budget));
  const problems = overBudget(measurement, budget);
  if (problems.length > 0) {
    console.error(
      `\nThe JavaScript bundle is over its budget:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`,
    );
    console.error(
      'Find what grew (a new dependency, a component that should load lazily), or raise the budget on purpose:',
    );
    console.error('see docs/guides/performance.md, "Bundle budget".');
    process.exitCode = 1;
  }
}

if (import.meta.main) await main(process.argv.includes('--json'));
