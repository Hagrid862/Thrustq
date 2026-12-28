// @vitest-environment node
import { ATTACHMENT_MAX_BYTES } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import config from './next.config';

describe('the body the proxy passes on', () => {
  it('has room for the largest upload, which it would otherwise cut off without an error', () => {
    const limit = /^(\d+)mb$/.exec(String(config.experimental?.proxyClientMaxBodySize));
    expect(Number(limit?.[1]) * 1024 * 1024).toBeGreaterThan(ATTACHMENT_MAX_BYTES);
  });
});
