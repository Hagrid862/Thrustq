// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasMovedAway, restoreLostFocus } from './focus';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const page = (html: string) => {
  document.body.innerHTML = html;
  return (id: string) => document.getElementById(id) as HTMLElement;
};

describe('restoreLostFocus', () => {
  it('runs once focus is on the body', () => {
    const restore = vi.fn();
    restoreLostFocus(restore);
    vi.runAllTimers();
    expect(restore).toHaveBeenCalledOnce();
  });

  it('leaves focus where the person or a popup has put it', () => {
    page('<button id="other">Other</button>')('other').focus();
    const restore = vi.fn();
    restoreLostFocus(restore);
    vi.runAllTimers();
    expect(restore).not.toHaveBeenCalled();
  });

  it('runs when focus is still in a row that is folding away', () => {
    const element = page('<ul><li id="row"><a id="link" href="/x">Row</a></li></ul>');
    element('link').focus();
    element('row').setAttribute('inert', '');
    const restore = vi.fn();
    restoreLostFocus(restore);
    vi.runAllTimers();
    expect(restore).toHaveBeenCalledOnce();
  });

  it.each(['dialog', 'alertdialog', 'menu'])('waits until the %s is gone', (role) => {
    const element = page(`<div id="up" role="${role}"></div>`);
    const restore = vi.fn();
    restoreLostFocus(restore);
    vi.advanceTimersByTime(500);
    expect(restore).not.toHaveBeenCalled();
    element('up').remove();
    vi.advanceTimersByTime(100);
    expect(restore).toHaveBeenCalledOnce();
  });
});

describe('hasMovedAway', () => {
  const blur = () => {
    const element = page(
      '<div id="row"><button id="cell">Cell</button></div><button id="away">Away</button><div role="menu"><button id="item">Item</button></div>',
    );
    const moved: boolean[] = [];
    element('row').addEventListener('focusout', (event) => moved.push(hasMovedAway(event, element('row'))));
    element('cell').focus();
    return { element, moved };
  };

  it('is true for blank space and for another control, false for a menu of the row and for the row itself', () => {
    const cases: [to: string | null, away: boolean][] = [
      [null, true],
      ['away', true],
      ['item', false],
    ];
    for (const [to, away] of cases) {
      const { element, moved } = blur();
      if (to) element(to).focus();
      else element('cell').blur();
      expect([to, moved]).toEqual([to, [away]]);
    }
  });

  it('is false when the window loses focus: the element keeps it', () => {
    const { element, moved } = blur();
    element('cell').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(moved).toEqual([false]);
  });
});
