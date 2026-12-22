import { describe, expect, it } from 'vitest';
import { RequestIds } from './idempotency.js';

describe('RequestIds', () => {
  // The importers repeat this derivation to find what an earlier import made (`createdId` in
  // scripts/import-core/src/client.ts, with the same vector): a change here has to be made there too.
  it('gives a row the same id for the same person and key', () => {
    const ids = new RequestIds('01900000-0000-7000-8000-000000000001', 'gh-import-0123456789ab-i1');
    expect(ids.row('issue')).toBe('4816ca6f-4887-7602-bfb3-16f3a426babc');
    expect(ids.row('comment')).toBe('d09e7a64-34c1-7dcf-b356-b1b7720f0909');
  });
});
