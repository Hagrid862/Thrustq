import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** The origin the browser opens. It must equal `PUBLIC_APP_URL` in `compose.e2e.yaml`: the API checks `Origin`. */
export const appUrl = `http://localhost:${process.env.E2E_PORT ?? '3200'}`;

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const composeFiles = ['-f', 'compose.smoke.yaml', '-f', 'compose.e2e.yaml'];

/** Runs `docker compose` on the production images, from the repository root, and answers what it printed. */
export async function compose(args: string[], options: { input?: string } = {}): Promise<string> {
  const child = run('docker', ['compose', ...composeFiles, ...args], {
    cwd: repoRoot,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (options.input !== undefined) child.child.stdin?.end(options.input);
  return (await child).stdout;
}

/** Builds and starts the images and waits until every healthcheck passes. Cached layers make a second call quick. */
export async function startStack(): Promise<void> {
  await compose(['up', '-d', '--build', '--wait']);
}

/** Stops the images and deletes the database. */
export async function stopStack(): Promise<void> {
  await compose(['down', '--volumes', '--timeout', '5']);
}

/** The API's log, which is where the local mail transport writes every email. */
export async function apiLog(): Promise<string> {
  return compose(['logs', 'api', '--no-color', '--no-log-prefix']);
}

// Every table the app owns is in `public`. Drizzle's migration table and pg-boss live in their own schemas, and stay.
const emptyTables = `
DO $$
DECLARE tables text;
BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO tables FROM pg_tables WHERE schemaname = 'public';
  EXECUTE 'TRUNCATE ' || tables || ' RESTART IDENTITY CASCADE';
END $$;`;

/**
 * Deletes every row of the app, so each test starts as a fresh install: no users, so the first address to sign in
 * creates the workspace (D17). The tests run one at a time, which this needs.
 */
export async function resetDatabase(): Promise<void> {
  await compose(['exec', '-T', 'db', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], { input: emptyTables });
}
