// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SkeletonList } from './skeleton-list';

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const rows = (container: HTMLElement) => container.querySelectorAll('.h-row');

describe('SkeletonList', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is busy at once but shows its rows only after 150 ms', () => {
    const { container } = render(<SkeletonList rows={5} />);
    expect(container.firstElementChild?.getAttribute('aria-busy')).toBe('true');
    expect(rows(container)).toHaveLength(0);
    pass(149);
    expect(rows(container)).toHaveLength(0);
    pass(1);
    expect(rows(container)).toHaveLength(5);
  });

  it('announces nothing', () => {
    const { container } = render(<SkeletonList />);
    pass(150);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.querySelector('[aria-live]')).toBeNull();
    expect(container.textContent).toBe('');
  });
});
