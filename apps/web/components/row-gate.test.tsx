// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowGate } from './row-gate';

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);
vi.mock('next/navigation', () => ({ notFound }));

describe('RowGate', () => {
  afterEach(() => {
    cleanup();
    notFound.mockClear();
  });

  it('renders the page while its row is there', () => {
    const { container } = render(<RowGate presence="found">Issue</RowGate>);
    expect(container.textContent).toBe('Issue');
  });

  it('shows the loading content while the row may still come', () => {
    const { container } = render(
      <RowGate presence="loading" loading="Loading">
        Issue
      </RowGate>,
    );
    expect(container.textContent).toBe('Loading');
    expect(notFound).not.toHaveBeenCalled();
  });

  it('ends in Not found when the row is missing or was purged', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<RowGate presence="missing">Issue</RowGate>)).toThrow('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
