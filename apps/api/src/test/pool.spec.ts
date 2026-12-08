import { once } from 'node:events';
import { describe, expect, inject, it } from 'vitest';
import { createPool, withAdminConnection } from './postgres.js';

const config = inject('testDatabase');

describe.runIf(config)('createPool', () => {
  it('closes: every connection has ended when `close` resolves', async () => {
    const { pool, close } = createPool(config?.adminUrl ?? '', 4);
    let ended = 0;
    pool.on('connect', (client) => client.once('end', () => ended++));
    await Promise.all(Array.from({ length: 4 }, () => pool.query('select pg_sleep(0.05)')));

    await close();
    expect(ended).toBe(4);
  });

  it('ignores an idle connection the server was told to terminate', async () => {
    const adminUrl = config?.adminUrl ?? '';
    const { pool, close } = createPool(adminUrl, 1);
    const { rows } = await pool.query('select pg_backend_pid() as pid');
    const failed = once(pool, 'error');
    await withAdminConnection(adminUrl, (client) => client.query('select pg_terminate_backend($1)', [rows[0].pid]));

    expect((await failed)[0]).toMatchObject({ code: '57P01' });
    await expect(close()).resolves.toBeUndefined();
  });

  it('rethrows any other connection error from `close`', async () => {
    const { pool, close } = createPool(config?.adminUrl ?? '', 1);
    const failed = once(pool, 'error');
    await pool.query("set idle_session_timeout = '50ms'");
    await failed;

    await expect(close()).rejects.toMatchObject({ code: '57P05' });
  });
});
