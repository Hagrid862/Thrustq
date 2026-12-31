import { describe, expect, it, vi } from 'vitest';
import { GithubSource } from './github-source.js';
import { buildPreview } from './import-plan.js';
import { type Fetch, send } from './source-http.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('a request to a source', () => {
  it('waits out a secondary rate limit of GitHub that says so only in its message', async () => {
    const fetch = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(json({ message: 'You have exceeded a secondary rate limit.' }, 403))
      .mockResolvedValueOnce(json([{ full_name: 'acme/web' }]));
    const sleep = vi.fn(async () => {});
    const source = new GithubSource('token', { fetch, maxWaitMs: 120_000, sleep });

    await expect(source.containers()).resolves.toEqual([{ id: 'acme/web', name: 'acme/web', private: false }]);
    expect(sleep).toHaveBeenCalledOnce();
  });

  it('keeps a 403 without a rate limit as no access', async () => {
    const fetch = vi.fn<Fetch>().mockResolvedValue(json({ message: 'Resource not accessible' }, 403));
    await expect(new GithubSource('token', { fetch, maxWaitMs: 0 }).containers()).rejects.toMatchObject({
      code: 'no_access',
    });
  });

  it('stops waiting for a rate limit when the job is stopped', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<Fetch>(async () => {
      setTimeout(() => controller.abort(), 10);
      return new Response('', { status: 429, headers: { 'retry-after': '600' } });
    });

    await expect(
      send('https://api.github.com/x', {}, { fetch, maxWaitMs: 900_000, signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('a preview', () => {
  it('holds no text the database refuses', () => {
    const preview = buildPreview(
      {
        states: [{ key: 'open', name: 'Op\u0000en', suggested: 'todo' }],
        labels: [{ key: 'bug', name: 'b\ud800ug', color: 'red' }],
        people: [{ key: 'p', name: 'Mo\u0000na' }],
        issues: [
          {
            externalId: '1',
            ref: '#1',
            url: 'https://github.com/a/b/issues/1',
            title: 'Bro\u0000ken \udc00',
            body: '',
            facts: [],
            createdAt: '2025-01-01T00:00:00Z',
            stateKey: 'open',
            labelKeys: ['bug'],
            assigneeKey: 'p',
            priority: null,
            estimate: null,
            dueDate: null,
            parentExternalId: null,
            comments: [],
          },
        ],
        relations: [],
        pullRequests: 0,
      },
      [],
      new Set(),
    );
    expect(JSON.stringify(preview)).not.toMatch(/\\u0000|\\ud[89a-f]/i);
    expect(preview.sample[0]?.title).toBe('Broken \uFFFD');
  });
});
