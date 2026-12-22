import { gunzipSync } from 'node:zlib';
import type { PullResponse } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { encodePullBody } from './pull-body.js';

const changes = (count: number): PullResponse => ({
  type: 'changes',
  cursor: '42',
  purge: { teams: [], projects: [] },
  bootstrap: { workspace: true, teams: [], projects: [] },
  changes: Array.from({ length: count }, (_, index) => ({
    entity: 'comment',
    id: `01939000-0000-7000-8000-${String(index).padStart(12, '0')}`,
    op: 'delete',
  })),
});

describe('the pull answer as bytes', () => {
  const answers: [string, PullResponse][] = [
    ['no changes', changes(0)],
    ['one', changes(1)],
    ['several parts', changes(2500)],
    ['a reset', { type: 'reset', reason: 'cursor_ahead' }],
  ];

  it.each(answers)('is the JSON of the response: %s', async (_, response) => {
    const plain = await encodePullBody(response, { gzip: false });
    expect(Buffer.concat(plain).toString()).toBe(JSON.stringify(response));
    const gzipped = await encodePullBody(response, { gzip: true });
    expect(gunzipSync(Buffer.concat(gzipped)).toString()).toBe(JSON.stringify(response));
  });
});
