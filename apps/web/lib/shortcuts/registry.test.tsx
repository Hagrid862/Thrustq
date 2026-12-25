// @vitest-environment jsdom
import { IconDots } from '@tabler/icons-react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { IconButton } from '../../components/icon-button';
import { DropdownMenu } from '../../components/menu';
import { Picker } from '../../components/picker';
import { Popover } from '../../components/popover';
import { type ShortcutId, shortcutDefinition, shortcuts } from './definitions';
import { useEscape, useShortcut } from './hooks';
import { setSingleKeyShortcuts } from './preference';
import { registerEscape, registerShortcut, SEQUENCE_TIMEOUT_MS } from './registry';

const cleanups: (() => void)[] = [];
const bind = (id: ShortcutId, handler = vi.fn(), options?: Parameters<typeof registerShortcut>[2]) => {
  cleanups.push(registerShortcut(id, handler, options));
  return handler;
};
const escapeStep = (handler = vi.fn(), options?: Parameters<typeof registerEscape>[1]) => {
  cleanups.push(registerEscape(handler, options));
  return handler;
};

afterEach(() => {
  for (const unbind of cleanups.splice(0)) unbind();
  cleanup();
});

/** Every shortcut that is one character: what a person types into a field. */
const characterShortcuts = (Object.keys(shortcuts) as ShortcutId[]).filter((id) =>
  shortcuts[id].keys.some((chord) => !('mod' in chord) && chord.key.length === 1),
);

function Binding() {
  useShortcut('list.next', () => {});
  return null;
}

function Step({ name, calls }: { name: string; calls: string[] }) {
  useEscape(() => void calls.push(name));
  return null;
}

describe('the single-key shortcuts switch (WCAG 2.1.4)', () => {
  const press = (key: string, code: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document.body, { key, code, ...init });

  afterEach(() => setSingleKeyShortcuts(true));

  it('leaves them on by default', () => {
    window.localStorage.clear();
    const create = bind('create-issue');
    press('c', 'KeyC');
    expect(create).toHaveBeenCalledOnce();
  });

  it('turns off the keys without a modifier, Shift+letter too, and nothing else', () => {
    const create = bind('create-issue');
    const extend = bind('list.extend-down');
    const next = bind('list.next');
    const menu = bind('command-menu');
    setSingleKeyShortcuts(false);
    press('c', 'KeyC');
    press('J', 'KeyJ', { shiftKey: true });
    press('j', 'KeyJ');
    expect([create, extend, next].map((handler) => handler.mock.calls.length)).toEqual([0, 0, 0]);
    press('ArrowDown', 'ArrowDown');
    press('k', 'KeyK', { ctrlKey: true });
    expect(next).toHaveBeenCalledOnce();
    expect(menu).toHaveBeenCalledOnce();
  });

  it('takes effect at once, without binding again', () => {
    const create = bind('create-issue');
    setSingleKeyShortcuts(false);
    press('c', 'KeyC');
    setSingleKeyShortcuts(true);
    press('c', 'KeyC');
    expect(create).toHaveBeenCalledOnce();
  });
});

describe('double registration', () => {
  it('fails for the same shortcut twice', () => {
    bind('create-issue');
    expect(() => registerShortcut('create-issue', vi.fn())).toThrow('already bound in scope "global"');
  });

  it('fails for a second component binding the same key', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() =>
      render(
        <>
          <Binding />
          <Binding />
        </>,
      ),
    ).toThrow('already bound in scope "list"');
    vi.restoreAllMocks();
  });

  it('only logs it in production, and keeps the first binding', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = bind('create-issue');
    const second = vi.fn();
    const unbindSecond = registerShortcut('create-issue', second);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('already bound in scope "global"'));

    fireEvent.keyDown(document.body, { key: 'c', code: 'KeyC' });
    unbindSecond();
    fireEvent.keyDown(document.body, { key: 'c', code: 'KeyC' });
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('allows it again once the first is gone, and the same key in another scope', () => {
    registerShortcut('list.open', vi.fn())();
    bind('list.open');
    expect(() => bind('board.open')).not.toThrow();
  });

  it('fails for a second "back"', () => {
    escapeStep(vi.fn(), { level: 'back' });
    expect(() => registerEscape(vi.fn(), { level: 'back' })).toThrow('one "back"');
  });

  it('keeps "close" to the Esc order', () => {
    expect(() => registerShortcut('close', vi.fn())).toThrow('registerEscape');
  });
});

describe('sequences (#699)', () => {
  const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) =>
    fireEvent.keyDown(target, { key, ...init });

  afterEach(() => {
    vi.useRealTimers();
    setSingleKeyShortcuts(true);
  });

  it('runs on the second key, and not on either key alone', () => {
    const inbox = bind('go.inbox');
    press('i');
    expect(inbox).not.toHaveBeenCalled();
    expect(press('g')).toBe(false);
    expect(inbox).not.toHaveBeenCalled();
    press('i');
    expect(inbox).toHaveBeenCalledOnce();
    press('i');
    expect(inbox).toHaveBeenCalledOnce();
  });

  it('tells the two leaders apart, and takes the second key from a page shortcut', () => {
    const create = bind('create-issue');
    const cycles = bind('go.cycles');
    const issue = bind('open.issue');
    press('g');
    press('c');
    expect(cycles).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
    press('o');
    press('i');
    expect(issue).toHaveBeenCalledOnce();
  });

  it('does nothing for a second key that names nothing', () => {
    const create = bind('create-issue');
    bind('open.issue');
    press('o');
    expect(press('c')).toBe(false);
    expect(create).not.toHaveBeenCalled();
    // The sequence is over: the same key is its own again.
    press('c');
    expect(create).toHaveBeenCalledOnce();
  });

  it('keeps waiting over a modifier key', () => {
    const inbox = bind('go.inbox');
    press('g');
    press('Shift', { shiftKey: true });
    press('i');
    expect(inbox).toHaveBeenCalledOnce();
  });

  it('ends after the wait, on Esc and on a click', () => {
    vi.useFakeTimers();
    const inbox = bind('go.inbox');
    const step = escapeStep();
    press('g');
    vi.advanceTimersByTime(SEQUENCE_TIMEOUT_MS);
    press('i');
    press('g');
    press('Escape');
    press('i');
    press('g');
    fireEvent.pointerDown(document.body);
    press('i');
    expect(inbox).not.toHaveBeenCalled();
    // The `Esc` that ended the sequence did only that.
    expect(step).not.toHaveBeenCalled();
  });

  it('does not start with single-key shortcuts turned off', () => {
    const inbox = bind('go.inbox');
    setSingleKeyShortcuts(false);
    expect(press('g')).toBe(true);
    press('i');
    expect(inbox).not.toHaveBeenCalled();
  });

  it('does not start when nothing that follows the key is bound', () => {
    bind('create-issue');
    expect(press('g')).toBe(true);
  });
});

describe('while typing', () => {
  const fields: [string, ReactElement][] = [
    ['text input', <input key="i" data-testid="field" />],
    ['search input', <input key="s" type="search" data-testid="field" />],
    ['textarea', <textarea key="t" data-testid="field" />],
    ['editor', <div key="e" contentEditable suppressContentEditableWarning data-testid="field" />],
    [
      'node inside the editor',
      <div key="n" contentEditable suppressContentEditableWarning>
        <p data-testid="field">text</p>
      </div>,
    ],
    [
      'combobox',
      <div key="c" role="combobox" aria-expanded="false" aria-controls="x" tabIndex={0} data-testid="field" />,
    ],
  ];

  it.each(fields)('no single-character shortcut fires in a %s', (_name, field) => {
    expect(characterShortcuts.length).toBeGreaterThan(5);
    render(field);
    for (const id of characterShortcuts) {
      const handler = vi.fn();
      const unbind = registerShortcut(id, handler);
      for (const chord of shortcuts[id].keys) {
        if (chord.key.length !== 1) continue;
        // `Shift+J` is the capital `J` with Shift held, as a keyboard sends it.
        const press = { key: chord.shift ? chord.key.toUpperCase() : chord.key, shiftKey: Boolean(chord.shift) };
        // A sequence (`G` then `I`) starts with its leader, which a field keeps too.
        const { after } = shortcutDefinition(id);
        if (after) {
          expect(fireEvent.keyDown(screen.getByTestId('field'), { key: after.key }), `${id} leader`).toBe(true);
        }
        const notPrevented = fireEvent.keyDown(screen.getByTestId('field'), press);
        expect(notPrevented, `${id} swallowed "${chord.key}"`).toBe(true);
        // The same press on the page does fire, so the test can't pass by accident.
        if (after) fireEvent.keyDown(document.body, { key: after.key });
        fireEvent.keyDown(document.body, press);
      }
      expect(handler, id).toHaveBeenCalledTimes(shortcuts[id].keys.filter((chord) => chord.key.length === 1).length);
      unbind();
    }
  });

  it('lets a ⌘ / Ctrl shortcut marked for fields through', () => {
    const handler = bind('command-menu');
    render(<textarea data-testid="field" />);
    fireEvent.keyDown(screen.getByTestId('field'), { key: 'k', ctrlKey: true });
    expect(handler).toHaveBeenCalledOnce();
  });

  it('fires from a checkbox, which types nothing', () => {
    const handler = bind('create-issue');
    render(<input type="checkbox" data-testid="box" />);
    fireEvent.keyDown(screen.getByTestId('box'), { key: 'c' });
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe('dispatch', () => {
  it('prevents the default only when a handler takes the key', () => {
    bind('search', vi.fn().mockReturnValue(false));
    expect(fireEvent.keyDown(document.body, { key: '/' })).toBe(true);
    bind('create-issue');
    expect(fireEvent.keyDown(document.body, { key: 'c' })).toBe(false);
  });

  it('leaves a key something nearer has taken, and one an input method is composing', () => {
    const handler = bind('create-issue');
    render(<button type="button" onKeyDown={(event) => event.preventDefault()} />);
    fireEvent.keyDown(screen.getByRole('button'), { key: 'c' });
    fireEvent.keyDown(document.body, { key: 'c', isComposing: true });
    fireEvent.keyDown(document.body, { key: 'c', keyCode: 229 });
    expect(handler).not.toHaveBeenCalled();
  });

  it('repeats only movement while a key is held', () => {
    const create = bind('create-issue');
    const next = bind('list.next');
    expect(fireEvent.keyDown(document.body, { key: 'c', repeat: true })).toBe(false);
    fireEvent.keyDown(document.body, { key: 'j', repeat: true });
    expect(create).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });

  it('leaves Enter to a focused button or link, and arrows to a radio', () => {
    const open = bind('list.open');
    const next = bind('list.next');
    render(
      <>
        <button type="button">Filter</button>
        <a href="/x">Open settings</a>
        <input type="radio" aria-label="View" />
        <div role="option" aria-selected data-selection-item="" tabIndex={0}>
          Row
        </div>
      </>,
    );
    expect(fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByRole('link'), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByRole('radio'), { key: 'ArrowDown' })).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('option'), { key: 'Enter' });
    expect(open).toHaveBeenCalledOnce();
  });
});

describe('overlays come first', () => {
  const item = { id: 'a', label: 'Alpha' };
  const trigger = <IconButton icon={IconDots} label="More" />;
  const overlays: [string, ReactElement][] = [
    ['menu', <DropdownMenu key="m" trigger={trigger} items={[item]} />],
    [
      'popover',
      <Popover key="p" trigger={trigger} label="Filters">
        <button type="button">Inside</button>
      </Popover>,
    ],
    ['picker', <Picker key="k" trigger={trigger} label="Change status" items={[{ value: 'a', label: 'Alpha' }]} />],
    [
      'dialog',
      <ConfirmDialog key="d" trigger={trigger} title="Remove Ana?" confirmLabel="Remove Ana" onConfirm={() => {}}>
        Body
      </ConfirmDialog>,
    ],
  ];

  it.each(overlays)('an open %s keeps page shortcuts quiet and takes Esc itself', async (_name, overlay) => {
    const create = bind('create-issue');
    const toggle = bind('toggle-sidebar');
    const back = escapeStep(vi.fn(), { level: 'back' });
    render(overlay);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    const open = () => document.querySelector('[role="menu"], [role="dialog"]:not([data-closed])');
    await waitFor(() => expect(open()).not.toBeNull());

    await user.keyboard('c');
    await user.keyboard('{Control>}\\{/Control}');
    expect(create).not.toHaveBeenCalled();
    expect(toggle).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(open()).toBeNull());
    expect(back).not.toHaveBeenCalled();
  });

  it('runs dialog shortcuts, and a page one that accepts that overlay', () => {
    const submit = bind('submit');
    const toggle = bind('toggle-sidebar', vi.fn(), { inOverlay: (overlay) => overlay.id === 'drawer' });
    render(
      <div role="dialog" aria-label="Drawer" id="drawer">
        <textarea data-testid="field" />
      </div>,
    );
    fireEvent.keyDown(screen.getByTestId('field'), { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(screen.getByTestId('field'), { key: '\\', ctrlKey: true });
    expect(submit).toHaveBeenCalledOnce();
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('ignores an overlay that is closing', () => {
    const create = bind('create-issue');
    render(<div role="dialog" aria-label="Closing" data-closed="" />);
    fireEvent.keyDown(document.body, { key: 'c' });
    expect(create).toHaveBeenCalledOnce();
  });
});

describe('the Esc order', () => {
  it('closes the newest layer first and goes back last', () => {
    const calls: string[] = [];
    escapeStep(
      vi.fn(() => void calls.push('back')),
      { level: 'back' },
    );
    escapeStep(vi.fn(() => void calls.push('older')));
    const newer = vi.fn(() => void calls.push('newer'));
    const unbind = registerEscape(newer);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    unbind();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(calls).toEqual(['newer', 'older']);
  });

  it('passes on from a step that declines', () => {
    const back = escapeStep(vi.fn(), { level: 'back' });
    escapeStep(vi.fn().mockReturnValue(false));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(back).toHaveBeenCalledOnce();
  });

  it('leaves Esc to the field being typed in', () => {
    const back = escapeStep(vi.fn(), { level: 'back' });
    render(<input aria-label="Title" />);
    expect(fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })).toBe(true);
    expect(back).not.toHaveBeenCalled();
  });

  it('hides a tooltip before anything else', async () => {
    const back = escapeStep(vi.fn(), { level: 'back' });
    render(<IconButton icon={IconDots} label="More" />);
    const user = userEvent.setup();
    await user.tab();
    await screen.findByRole('tooltip');
    await user.keyboard('{Escape}');
    expect(back).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    await user.keyboard('{Escape}');
    expect(back).toHaveBeenCalledOnce();
  });

  it('keeps the order when a step re-renders with a new handler', () => {
    const calls: string[] = [];
    const { rerender } = render(<Step name="first" calls={calls} />);
    escapeStep(vi.fn(() => void calls.push('second')));
    rerender(<Step name="first, again" calls={calls} />);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(calls).toEqual(['second']);
  });
});
