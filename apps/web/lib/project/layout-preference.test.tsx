// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseLayout, readLayout, useProjectLayout, writeLayout } from './layout-preference';

const WEB = '01939000-0000-7000-0003-000000000001';
const OPS = '01939000-0000-7000-0003-000000000002';

function Probe({ projectId }: { projectId: string | undefined }) {
  const [layout, setLayout] = useProjectLayout(projectId);
  return (
    <button type="button" onClick={() => setLayout(layout === 'board' ? 'list' : 'board')}>
      {layout}
    </button>
  );
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('parseLayout', () => {
  it('reads board, and anything else as the list', () => {
    expect(parseLayout('board')).toBe('board');
    expect(parseLayout('list')).toBe('list');
    expect(parseLayout('kanban')).toBe('list');
    expect(parseLayout(null)).toBe('list');
    expect(parseLayout(undefined)).toBe('list');
  });
});

describe('readLayout and writeLayout', () => {
  it('start on the list', () => {
    expect(readLayout(WEB)).toBe('list');
  });

  it('remember a project apart from the others', () => {
    writeLayout(WEB, 'board');
    expect(readLayout(WEB)).toBe('board');
    expect(readLayout(OPS)).toBe('list');
  });

  it('read the list when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readLayout(WEB)).toBe('list');
  });

  it('keep the choice for the page when storage cannot be written', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    writeLayout(WEB, 'board');
    const { unmount } = render(<Probe projectId={WEB} />);
    expect(screen.getByRole('button').textContent).toBe('board');
    unmount();
    // A later successful write takes over again.
    vi.restoreAllMocks();
    writeLayout(WEB, 'list');
    render(<Probe projectId={WEB} />);
    expect(screen.getByRole('button').textContent).toBe('list');
  });
});

describe('useProjectLayout', () => {
  it('shows the remembered layout', () => {
    window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
    render(<Probe projectId={WEB} />);
    expect(screen.getByRole('button').textContent).toBe('board');
  });

  it('changes and remembers the layout', () => {
    render(<Probe projectId={WEB} />);
    act(() => screen.getByRole('button').click());
    expect(screen.getByRole('button').textContent).toBe('board');
    expect(window.localStorage.getItem(`thrustq:project-layout:${WEB}`)).toBe('board');
  });

  it('follows a change made in another tab', () => {
    render(<Probe projectId={WEB} />);
    act(() => {
      window.localStorage.setItem(`thrustq:project-layout:${WEB}`, 'board');
      window.dispatchEvent(new StorageEvent('storage', { key: `thrustq:project-layout:${WEB}` }));
    });
    expect(screen.getByRole('button').textContent).toBe('board');
  });

  it('is the list, and writes nothing, without a project', () => {
    render(<Probe projectId={undefined} />);
    act(() => screen.getByRole('button').click());
    expect(screen.getByRole('button').textContent).toBe('list');
    expect(window.localStorage.length).toBe(0);
  });
});
