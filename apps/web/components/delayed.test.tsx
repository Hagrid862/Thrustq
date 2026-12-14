// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Delayed } from './delayed';

const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('Delayed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders nothing before 150 ms and the children from then on', () => {
    render(<Delayed>Loading</Delayed>);
    pass(149);
    expect(screen.queryByText('Loading')).toBeNull();
    pass(1);
    expect(screen.getByText('Loading')).toBeDefined();
  });

  it('never renders them when it is unmounted first', () => {
    const { unmount } = render(<Delayed>Loading</Delayed>);
    pass(100);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('takes another delay', () => {
    render(<Delayed ms={400}>Loading</Delayed>);
    pass(399);
    expect(screen.queryByText('Loading')).toBeNull();
    pass(1);
    expect(screen.getByText('Loading')).toBeDefined();
  });
});
