// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SidebarProvider } from '../../../../../components/sidebar-provider';
import { setViewportWidth } from '../../../../../lib/testing/viewport';
import ProjectPage from './page';

async function open(searchParams: Record<string, string>) {
  const page = await ProjectPage({
    params: Promise.resolve({ workspace: 'acme', prefix: 'ACM' }),
    searchParams: Promise.resolve(searchParams),
  });
  render(
    <SidebarProvider initialCollapsed={false} initialWidth={null}>
      {page}
    </SidebarProvider>,
  );
}

describe('the project page', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(cleanup);

  it('shows the first-run empty state with both hints right after the workspace was created', async () => {
    await open({ 'first-run': '' });
    expect(screen.getByRole('heading', { level: 1, name: 'ACM' })).toBeTruthy();
    expect(screen.getByText('No issues yet.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create issue' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeTruthy();
  });

  it('is the placeholder otherwise, until the list is built', async () => {
    await open({});
    expect(screen.queryByText('No issues yet.')).toBeNull();
  });
});
