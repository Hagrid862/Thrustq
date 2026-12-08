import { describe, expect, inject, it } from 'vitest';
import { createPool } from './postgres.js';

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
});
