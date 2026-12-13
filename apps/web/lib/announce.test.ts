import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANNOUNCEMENT_LIMIT,
  ANNOUNCEMENT_SHOWN_MS,
  announce,
  getAnnouncements,
  madeRecentChange,
  noteOwnChange,
  OWN_CHANGE_WINDOW_MS,
  resetAnnouncements,
  subscribeToAnnouncements,
} from './announce';

const texts = () => getAnnouncements().map((entry) => entry.text);

describe('announce', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    resetAnnouncements();
    vi.useRealTimers();
  });

  it('adds a line per call, so the same text twice is said twice', () => {
    announce('Status set to Done');
    announce('Status set to Done');
    expect(texts()).toEqual(['Status set to Done', 'Status set to Done']);
    const [first, second] = getAnnouncements();
    expect(first?.id).not.toBe(second?.id);
  });

  it('keeps the newest few and drops each line after it has been read', () => {
    for (let n = 1; n <= ANNOUNCEMENT_LIMIT + 1; n += 1) announce(`line ${n}`);
    expect(texts()).toEqual(['line 2', 'line 3', 'line 4']);
    vi.advanceTimersByTime(ANNOUNCEMENT_SHOWN_MS);
    expect(texts()).toEqual([]);
  });

  it('tells subscribers and returns the same array until something changes', () => {
    const listener = vi.fn();
    const stop = subscribeToAnnouncements(listener);
    const before = getAnnouncements();
    expect(getAnnouncements()).toBe(before);
    announce('Priority set to High');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getAnnouncements()).not.toBe(before);
    stop();
    announce('Unassigned');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('remembers an own change of an issue for a moment', () => {
    expect(madeRecentChange('a')).toBe(false);
    noteOwnChange('a');
    expect(madeRecentChange('a')).toBe(true);
    expect(madeRecentChange('b')).toBe(false);
    vi.advanceTimersByTime(OWN_CHANGE_WINDOW_MS);
    expect(madeRecentChange('a')).toBe(false);
  });
});
