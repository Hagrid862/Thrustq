// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadIssueBoard } from '../../../components/lazy-issue-board';
import BoardPage from './page';

// The command menu can leave the page (deleting and duplicating an issue), so it asks for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

describe('development board page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('draws the board of generated issues, 1,000 by default', async () => {
    render(await BoardPage({ searchParams: Promise.resolve({}) }));
    // 1,000 issues over eight status slots, three of them Todo: 375.
    expect(screen.getByRole('group', { name: 'Todo 375 issues' })).toBeDefined();
    expect(screen.getAllByRole('group')).toHaveLength(6);
  });

  it('takes the number of issues from the address', async () => {
    render(await BoardPage({ searchParams: Promise.resolve({ n: '8' }) }));
    expect(screen.getByRole('group', { name: 'Todo 3 issues' })).toBeDefined();
  });

  it('does not exist in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(BoardPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
