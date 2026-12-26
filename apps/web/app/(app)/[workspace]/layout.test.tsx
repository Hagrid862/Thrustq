// @vitest-environment jsdom
// Without IndexedDB the shell gives way to the notice that the local copy can't be opened (#580).
import 'fake-indexeddb/auto';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIDEBAR_COLLAPSED_COOKIE, SIDEBAR_WIDTH_COOKIE } from '../../../lib/sidebar-state';
import { setViewportWidth } from '../../../lib/testing/viewport';
import RouteError from '../../error';
import UnknownPage from './[...rest]/page';
import IssuePage from './issue/[issue]/page';
import WorkspaceLayout from './layout';
import WorkspaceNotFound from './not-found';
import WorkspacePage from './page';
import ProjectPage from './project/[prefix]/page';
import TeamPage from './team/[teamId]/page';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/acme/unknown',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));

// The issue view reads the store, which this test has none of (its own test covers it): only the address matters here.
vi.mock('../../../components/issue-view', () => ({
  IssueView: ({ issueRef }: { issueRef: string }) => <p>Issue {issueRef}</p>,
}));

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }),
}));

const params = <T,>(value: T) => ({ params: Promise.resolve(value) });

async function renderLayout(workspace: string, children: React.ReactNode) {
  const layout = await WorkspaceLayout({ children, ...params({ workspace }) } as LayoutProps<'/[workspace]'>);
  return render(layout);
}

describe('workspace routes', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    jar.clear();
  });

  it('renders Not found inside the shell', async () => {
    await renderLayout('acme', <WorkspaceNotFound />);
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'Not found' })).toBeDefined();
    expect(screen.getByRole('main').textContent).toContain('Not found');
    expect(screen.getByRole('link', { name: 'Go to My issues' }).getAttribute('href')).toBe('/acme/my-issues');
  });

  it('renders the sidebar collapsed and at the width remembered in the cookies', async () => {
    jar.set(SIDEBAR_COLLAPSED_COOKIE, '1');
    jar.set(SIDEBAR_WIDTH_COOKIE, '280');
    await renderLayout('acme', <WorkspaceNotFound />);
    const panel = document.getElementById('sidebar-panel') as HTMLElement;
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(panel.parentElement?.style.getPropertyValue('--sidebar-width')).toBe('280px');
  });

  it('announces offline from the shell while the sidebar is collapsed and inert', async () => {
    jar.set(SIDEBAR_COLLAPSED_COOKIE, '1');
    await renderLayout('acme', <WorkspaceNotFound />);
    expect(document.getElementById('sidebar-panel')?.hasAttribute('inert')).toBe(true);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    try {
      const regions = screen
        .getAllByRole('status')
        .filter((region) => region.textContent === 'Offline, changes will sync');
      expect(regions).toHaveLength(1);
      expect(regions[0]?.closest('[inert]')).toBeNull();
    } finally {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    }
  });

  it('sends an unclaimed address to that Not found', () => {
    expect(() => UnknownPage()).toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('is Not found outside the shell when the segment cannot be a workspace', async () => {
    await expect(renderLayout('Not a slug', null)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    await expect(renderLayout('sign-in', null)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('opens My issues from the workspace root', async () => {
    await expect(WorkspacePage(params({ workspace: 'acme' }) as PageProps<'/[workspace]'>)).rejects.toThrow(
      'NEXT_REDIRECT',
    );
  });

  it('is Not found for an issue, project or team address that cannot be valid', async () => {
    await expect(
      TeamPage(params({ workspace: 'acme', teamId: 'team' }) as PageProps<'/[workspace]/team/[teamId]'>),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    await expect(
      IssuePage(params({ workspace: 'acme', issue: 'nope' }) as PageProps<'/[workspace]/issue/[issue]'>),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    await expect(
      ProjectPage(params({ workspace: 'acme', prefix: 'web' }) as PageProps<'/[workspace]/project/[prefix]'>),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    render(await IssuePage(params({ workspace: 'acme', issue: 'WEB-42' }) as PageProps<'/[workspace]/issue/[issue]'>));
    expect(screen.getByText('Issue WEB-42')).toBeDefined();
  });
});

describe('error boundary', () => {
  afterEach(cleanup);

  it('has none inside the signed-in routes, so an error replaces the whole window', () => {
    const files = readdirSync(path.join(import.meta.dirname, '..'), { recursive: true }).map(String);
    expect(files.filter((file) => path.basename(file).startsWith('error.'))).toEqual([]);
    expect(existsSync(path.join(import.meta.dirname, '../../error.tsx'))).toBe(true);
  });

  it('shows Something went wrong with Reload from the root boundary', () => {
    render(<RouteError />);
    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeDefined();
    expect(screen.queryByRole('navigation')).toBeNull();
  });
});
