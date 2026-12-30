// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import IssueListPage from './page';

// The command menu can leave the page (deleting and duplicating an issue), so it asks for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe('development issue list page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('draws the list of generated issues, 1,000 by default', async () => {
    render(await IssueListPage({ searchParams: Promise.resolve({}) }));
    // 1,000 issues over eight statuses: In Progress holds 125.
    expect(screen.getByRole('button', { name: 'In Progress 125 issues' })).toBeDefined();
  });

  it('takes the number of issues from the address', async () => {
    render(await IssueListPage({ searchParams: Promise.resolve({ n: '8' }) }));
    expect(screen.getByRole('button', { name: 'In Progress 1 issue' })).toBeDefined();
  });

  it('does not exist in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(IssueListPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
