import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { endSession } from './end-session';

describe('endSession', () => {
  it('POSTs the sign-out and says it worked', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ status: 'signed_out' }));
    expect(await endSession(createApiClient({ fetch }))).toBe(true);
    expect(fetch).toHaveBeenCalledWith('/api/auth/sign-out', expect.objectContaining({ method: 'POST' }));
  });

  it('says it did not when the API cannot be reached', async () => {
    const send = createApiClient({ fetch: () => Promise.reject(new TypeError('offline')) });
    expect(await endSession(send)).toBe(false);
  });
});
