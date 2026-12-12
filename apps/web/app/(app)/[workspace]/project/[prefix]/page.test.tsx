import { describe, expect, it, vi } from 'vitest';
import { ProjectView } from '../../../../../components/project-view';
import ProjectPage from './page';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

async function open(prefix: string, searchParams: Record<string, string>) {
  return ProjectPage({
    params: Promise.resolve({ workspace: 'acme', prefix }),
    searchParams: Promise.resolve(searchParams),
  });
}

describe('the project page', () => {
  it('is the project view of the address, which reads the local copy', async () => {
    const page = await open('ACM', {});
    expect(page.type).toBe(ProjectView);
    expect(page.props).toEqual({ workspace: 'acme', prefix: 'ACM', firstRun: false });
  });

  it('tells the view it is the first run right after the workspace was created', async () => {
    const page = await open('ACM', { 'first-run': '' });
    expect(page.props).toMatchObject({ firstRun: true });
  });

  it('is Not found for a prefix that can not be one', async () => {
    await expect(open('acm-1', {})).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
