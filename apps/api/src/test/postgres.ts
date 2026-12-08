import pg from 'pg';

/** The same server and credentials as `url`, pointing at the database `name`. */
export function databaseUrl(url: string, name: string): string {
  const result = new URL(url);
  result.pathname = `/${name}`;
  return result.toString();
}

/**
 * A pool for tests, and a `close` that resolves only when its connections are closed. `pool.end()` alone resolves
 * before that, so a following `drop database … with (force)` would kill them and fail the run. `close` rejects with
 * the first error an idle connection had, unless the server was told to terminate it.
 */
export function createPool(url: string, max: number) {
  const pool = new pg.Pool({ connectionString: url, max });
  // A connection that drops while idle must not crash the process, but only a termination (57P01) is expected.
  let failure: Error | undefined;
  pool.on('error', (error: Error & { code?: string }) => {
    if (error.code !== '57P01') failure ??= error;
  });
  const closed: Promise<unknown>[] = [];
  pool.on('connect', (client) => closed.push(new Promise((resolve) => client.once('end', resolve))));
  return {
    pool,
    async close() {
      if (!pool.ending) await pool.end();
      await Promise.all(closed);
      if (failure) throw failure;
    },
  };
}

/** Runs `work` on one short-lived connection, for `create database` and `drop database`. */
export async function withAdminConnection<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
