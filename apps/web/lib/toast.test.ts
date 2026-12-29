// No DOM here on purpose: the store must work outside React and the page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearToasts,
  dismissToast,
  getToasts,
  subscribeToToasts,
  TOAST_OUT_MS,
  TOAST_SHOWN_ACTION_MS,
  TOAST_SHOWN_MS,
  toast,
} from './toast';

const texts = () => getToasts().map((entry) => entry.text);

describe('toast store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    clearToasts();
    vi.useRealTimers();
  });

  it('reads its timings from the motion tokens', () => {
    expect([TOAST_SHOWN_MS, TOAST_SHOWN_ACTION_MS, TOAST_OUT_MS]).toEqual([4000, 6000, 200]);
  });

  it('is a plain message unless told otherwise', () => {
    const id = toast('Link copied');
    expect(getToasts()).toEqual([{ id, text: 'Link copied', kind: 'message', action: undefined, leaving: false }]);
  });

  it('keeps the newest first and at most three', () => {
    for (const text of ['one', 'two', 'three', 'four']) toast(text);
    expect(getToasts().map((entry) => entry.leaving)).toEqual([false, false, false, true]);
    vi.advanceTimersByTime(TOAST_OUT_MS);
    expect(texts()).toEqual(['four', 'three', 'two']);
  });

  it('fades a dismissed toast out, then removes it', () => {
    const id = toast('Link copied');
    dismissToast(id);
    expect(getToasts()[0]?.leaving).toBe(true);
    vi.advanceTimersByTime(TOAST_OUT_MS);
    expect(getToasts()).toEqual([]);
  });

  it('does not let a fading toast push out one that stays', () => {
    toast('one');
    toast('two');
    dismissToast(toast('three'));
    toast('four');
    vi.advanceTimersByTime(TOAST_OUT_MS);
    expect(texts()).toEqual(['four', 'two', 'one']);
  });

  it('tells subscribers about changes only', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToToasts(listener);
    const id = toast('Link copied');
    expect(listener).toHaveBeenCalledTimes(1);
    dismissToast('toast-unknown');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    dismissToast(id);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
