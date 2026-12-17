// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SelectionColumns } from './selection';
import { useSelection } from './use-selection';

type Props = {
  columns: SelectionColumns;
  kind?: 'list' | 'board';
  onOpen?: (id: string) => void;
  memoryKey?: string;
};

function Issues({ columns, kind = 'list', onOpen, memoryKey }: Props) {
  const { selectedId, itemProps } = useSelection({ kind, columns, onOpen, memoryKey });
  return (
    <>
      <input aria-label="Search" />
      <button type="button">Filter</button>
      <div role="listbox" aria-label="Issues">
        {columns.flat().map((id) => (
          // biome-ignore lint/a11y/useFocusableInteractive: `itemProps` carries the roving `tabIndex`.
          <div key={id} role="option" aria-selected={id === selectedId} {...itemProps(id)}>
            {id}
          </div>
        ))}
      </div>
    </>
  );
}

/** Rows with a popup rendered outside the row's DOM (a portal), as the pickers are. */
function PortalRows({ onPick }: { onPick: () => void }) {
  const { itemProps } = useSelection({ kind: 'list', columns: [['a', 'b', 'c']], multi: true });
  return (
    <div role="listbox" aria-label="Issues">
      {['a', 'b', 'c'].map((id) => (
        // biome-ignore lint/a11y/useFocusableInteractive: `itemProps` carries the roving `tabIndex`.
        <div key={id} role="option" aria-selected={false} {...itemProps(id)}>
          {id}
          {id === 'b'
            ? createPortal(
                // Not a button: the handler already skips those, so only the row-contains check can pass this click.
                <div role="menuitem" tabIndex={-1} ref={(element) => element?.addEventListener('click', onPick)}>
                  pick
                </div>,
                document.body,
              )
            : null}
        </div>
      ))}
    </div>
  );
}

const list: SelectionColumns = [['a', 'b', 'c']];
const selected = () => screen.queryByRole('option', { selected: true })?.textContent ?? null;
const focused = () => document.activeElement?.textContent;
const tabStops = () => screen.getAllByRole('option').map((option) => option.tabIndex);

describe('useSelection', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('keeps the page and the first list’s keys when a second list mounts in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = vi.fn();
    const second = vi.fn();
    render(<Issues columns={list} onOpen={first} />);
    const other = render(<Issues columns={[['x', 'y']]} onOpen={second} />);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('already bound in scope "list"'));

    const user = userEvent.setup();
    await user.keyboard('j{Enter}');
    other.unmount();
    await user.keyboard('j{Enter}');
    expect(first.mock.calls).toEqual([['a'], ['b']]);
    expect(second).not.toHaveBeenCalled();
  });

  it('moves with J / K and the arrows, and the selected row holds focus', async () => {
    render(<Issues columns={list} />);
    const user = userEvent.setup();
    expect(selected()).toBeNull();
    expect(tabStops()).toEqual([0, -1, -1]);

    await user.keyboard('j');
    expect([selected(), focused()]).toEqual(['a', 'a']);
    await user.keyboard('{ArrowDown}j');
    expect([selected(), focused()]).toEqual(['c', 'c']);
    expect(tabStops()).toEqual([-1, -1, 0]);
    await user.keyboard('k{ArrowUp}');
    expect([selected(), focused()]).toEqual(['a', 'a']);
  });

  it('selects the row that gets focus', async () => {
    render(<Issues columns={list} />);
    await userEvent.setup().click(screen.getByRole('option', { name: 'b' }));
    expect(selected()).toBe('b');
  });

  it('keeps the selection while focus is elsewhere, and ignores J typed in a field', async () => {
    render(<Issues columns={list} />);
    const user = userEvent.setup();
    await user.keyboard('j');
    await user.click(screen.getByRole('textbox'));
    await user.keyboard('jk');
    expect(selected()).toBe('a');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('jk');
  });

  it('opens the selected item with Enter, but not from another button', async () => {
    const onOpen = vi.fn();
    render(<Issues columns={list} onOpen={onOpen} />);
    const user = userEvent.setup();
    await user.keyboard('{Enter}');
    expect(onOpen).not.toHaveBeenCalled();
    await user.keyboard('j{Enter}');
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('a');
    screen.getByRole('button').focus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it('moves across a board with the arrows', async () => {
    render(<Issues kind="board" columns={[['a', 'b'], [], ['c']]} />);
    const user = userEvent.setup();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}');
    expect(selected()).toBe('c');
    await user.keyboard('{ArrowLeft}');
    expect(selected()).toBe('a');
  });

  it('hands the selection and focus to the neighbor when the item goes', async () => {
    const { rerender } = render(<Issues columns={list} />);
    await userEvent.setup().keyboard('jj');
    rerender(<Issues columns={[['a', 'c']]} />);
    expect([selected(), focused()]).toEqual(['c', 'c']);
  });

  it('comes back as it was left, also through an empty first render (F9)', async () => {
    const first = render(<Issues columns={list} memoryKey="web" />);
    await userEvent.setup().keyboard('jj');
    first.unmount();

    const second = render(<Issues columns={[[]]} memoryKey="web" />);
    second.rerender(<Issues columns={list} memoryKey="web" />);
    expect([selected(), focused()]).toEqual(['b', 'b']);
    second.unmount();

    render(<Issues columns={list} memoryKey="api" />);
    expect(selected()).toBeNull();
  });

  it('leaves a Shift+click inside a popup of the row to the popup, and marks the row for a Shift+click on it', async () => {
    const picked = vi.fn();
    render(<PortalRows onPick={picked} />);
    const user = userEvent.setup();
    await user.keyboard('{Shift>}');
    // The popup is rendered outside the row's DOM, but its events reach the row through the React tree.
    await user.click(screen.getByRole('menuitem', { name: 'pick' }));
    expect(picked).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('[data-marked]')).toHaveLength(0);
    await user.click(screen.getByRole('option', { name: /^c/ }));
    await user.keyboard('{/Shift}');
    expect(document.querySelectorAll('[data-marked]').length).toBeGreaterThan(0);
  });
});
