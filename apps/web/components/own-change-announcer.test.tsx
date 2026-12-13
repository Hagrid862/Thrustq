// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { announce, resetAnnouncements } from '../lib/announce';
import { OwnChangeAnnouncer } from './own-change-announcer';

describe('OwnChangeAnnouncer', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('keeps one polite live region, empty until something is announced', () => {
    render(<OwnChangeAnnouncer />);
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('');
  });

  it('puts each announcement in the same region as its own line, even when the text repeats', () => {
    render(<OwnChangeAnnouncer />);
    const region = screen.getByRole('status');
    act(() => announce('Status set to Done'));
    act(() => announce('Status set to Done'));
    expect(screen.getByRole('status')).toBe(region);
    expect([...region.querySelectorAll('p')].map((line) => line.textContent)).toEqual([
      'Status set to Done',
      'Status set to Done',
    ]);
  });

  it('says a line raised before it mounted', () => {
    announce('Assigned to Ana');
    render(<OwnChangeAnnouncer />);
    expect(screen.getByRole('status').textContent).toBe('Assigned to Ana');
  });
});
