// @vitest-environment jsdom

import { Dialog } from '@base-ui/react/dialog';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setViewportWidth } from '../lib/testing/viewport';
import { Picker, type PickerItem, type PickerProps, type PickerSection } from './picker';

const statuses: PickerItem[] = [
  { value: 'backlog', label: 'Backlog' },
  { value: 'todo', label: 'Todo' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'done', label: 'Done' },
  { value: 'canceled', label: 'Canceled', disabled: true },
];

const people: PickerSection[] = [
  { id: 'me', items: [{ value: 'me', label: 'Assign to me', shortcut: 'issue.assign-to-me' }] },
  { id: 'none', items: [{ value: 'none', label: 'Unassigned' }] },
  {
    id: 'people',
    items: [
      { value: 'ana', label: 'Ána Kowalska', keywords: ['ana@example.com'], leading: <span data-testid="avatar" /> },
      { value: 'ben', label: 'Ben Lee' },
    ],
  },
];

const labels: PickerItem[] = [
  { value: 'bug', label: 'Bug' },
  { value: 'feature', label: 'Feature' },
  { value: 'docs', label: 'Docs' },
];

const trigger = <button type="button">Status</button>;

function renderPicker(props: Partial<PickerProps> = {}) {
  const user = userEvent.setup();
  const view = render(
    <>
      <Picker
        label="Change status"
        placeholder="Change status…"
        items={statuses}
        trigger={trigger}
        {...(props as object)}
      />
      <button type="button">After</button>
    </>,
  );
  return { user, ...view };
}

/** Opens with a click and waits until Base UI has moved focus into the filter (a tick after opening). */
async function openPicker(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name }));
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
}

const input = () => screen.getByRole('combobox', { name: 'Change status' });
const listbox = () => screen.getByRole('listbox', { name: 'Change status' });
const options = () =>
  within(listbox())
    .queryAllByRole('option')
    .map((option) => option.textContent);
const active = () => {
  const id = input().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id)?.textContent : undefined;
};

function Controlled() {
  const [value, setValue] = useState<string | null>('todo');
  return (
    <>
      <output>{value}</output>
      <Picker label="Change status" items={statuses} trigger={trigger} value={value} onValueChange={setValue} />
    </>
  );
}

function Shortcut({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Press S
      </button>
      <Picker
        label="Change status"
        items={statuses}
        trigger={trigger}
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          setOpen(next);
        }}
      />
    </>
  );
}

describe('Picker', () => {
  afterEach(cleanup);

  it('opens from its trigger with focus in the filter combobox (accessibility.md, Pickers)', async () => {
    const { user } = renderPicker();
    const button = screen.getByRole('button', { name: 'Status' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Change status' })).toBeTruthy();
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(input().getAttribute('placeholder')).toBe('Change status…');
    expect(input().getAttribute('aria-controls')).toBe(listbox().id);
    expect(options()).toEqual(['Backlog', 'Todo', 'In Progress', 'Done', 'Canceled']);
    // The first item is active.
    expect(active()).toBe('Backlog');
  });

  it('opens with the keyboard (Enter on the trigger)', async () => {
    const { user } = renderPicker();
    await user.tab();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(input()));
  });

  it('filters as you type, case and accent insensitive, and makes the first match active', async () => {
    const { user } = renderPicker();
    await openPicker(user, 'Status');
    await user.keyboard('O');
    expect(options()).toEqual(['Backlog', 'Todo', 'In Progress', 'Done']);
    await user.keyboard('n');
    expect(options()).toEqual(['Done']);
    expect(active()).toBe('Done');
  });

  it('matches keywords and accents, and keeps the dividers between non-empty sections only', async () => {
    const user = userEvent.setup();
    render(<Picker label="Assign to" items={people} trigger={<button type="button">Assignee</button>} />);
    await openPicker(user, 'Assignee');
    const list = screen.getByRole('listbox', { name: 'Assign to' });
    expect(within(list).getAllByRole('group')).toHaveLength(3);
    // The dividers are decorative.
    expect(list.querySelectorAll('[role="presentation"]')).toHaveLength(2);

    await user.keyboard('ana');
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Ána Kowalska']);
    expect(list.querySelectorAll('[role="presentation"]')).toHaveLength(0);
    await user.clear(screen.getByRole('combobox', { name: 'Assign to' }));
    await user.keyboard('example.com');
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Ána Kowalska']);
  });

  it('shows the shortcut keycap and a decorative leading slot; the label names the option', async () => {
    const user = userEvent.setup();
    render(<Picker label="Assign to" items={people} trigger={<button type="button">Assignee</button>} />);
    await openPicker(user, 'Assignee');
    const me = screen.getByRole('option', { name: 'Assign to me' });
    expect(me.getAttribute('aria-keyshortcuts')).toBe('I');
    expect(me.querySelector('kbd')?.getAttribute('aria-hidden')).toBe('true');
    const ana = screen.getByRole('option', { name: 'Ána Kowalska' });
    expect(within(ana).getByTestId('avatar').parentElement?.getAttribute('aria-hidden')).toBe('true');
  });

  it('says "No results" in a polite live region when nothing matches', async () => {
    const { user } = renderPicker();
    await openPicker(user, 'Status');
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
    await user.keyboard('zzz');
    expect(options()).toEqual([]);
    expect(status.textContent).toBe('No results');
  });

  describe('single selection', () => {
    it('marks the current value with aria-selected and the check icon, and makes it active', async () => {
      const { user } = renderPicker({ defaultValue: 'todo' });
      await openPicker(user, 'Status');
      const todo = screen.getByRole('option', { name: 'Todo' });
      expect(todo.getAttribute('aria-selected')).toBe('true');
      expect(todo.querySelector('.tabler-icon-check')).toBeTruthy();
      expect(screen.getByRole('option', { name: 'Done' }).getAttribute('aria-selected')).toBe('false');
      expect(screen.getByRole('option', { name: 'Done' }).querySelector('.tabler-icon-check')).toBeNull();
      expect(listbox().getAttribute('aria-multiselectable')).toBeNull();
      expect(active()).toBe('Todo');
    });

    it('picks with arrows and Enter, closes and returns focus to the trigger', async () => {
      const onValueChange = vi.fn();
      const { user } = renderPicker({ defaultValue: 'todo', onValueChange });
      const button = screen.getByRole('button', { name: 'Status' });
      await user.click(button);
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
      await user.keyboard('{ArrowDown}');
      expect(active()).toBe('In Progress');
      await user.keyboard('{ArrowDown}{ArrowUp}{ArrowDown}');
      expect(active()).toBe('Done');
      await user.keyboard('{Enter}');

      expect(onValueChange).toHaveBeenCalledExactlyOnceWith('done');
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(document.activeElement).toBe(button);
      expect(button.getAttribute('aria-expanded')).toBe('false');

      // The next open shows the new value checked and an empty query.
      await user.click(button);
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
      expect(screen.getByRole('option', { name: 'Done' }).getAttribute('aria-selected')).toBe('true');
      expect(input()).toHaveProperty('value', '');
    });

    it('picking the checked option again keeps it and closes', async () => {
      const onValueChange = vi.fn();
      const { user } = renderPicker({ defaultValue: 'todo', onValueChange });
      await openPicker(user, 'Status');
      await user.keyboard('{Enter}');
      expect(onValueChange.mock.calls.flat().every((value) => value === 'todo')).toBe(true);
      expect(screen.queryByRole('listbox')).toBeNull();
      await openPicker(user, 'Status');
      expect(screen.getByRole('option', { name: 'Todo' }).getAttribute('aria-selected')).toBe('true');
    });

    it('picks by typing and Enter', async () => {
      const onValueChange = vi.fn();
      const { user } = renderPicker({ onValueChange });
      await openPicker(user, 'Status');
      await user.keyboard('progress{Enter}');
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith('in_progress');
    });

    it('picks with a click', async () => {
      const onValueChange = vi.fn();
      const { user } = renderPicker({ onValueChange });
      await openPicker(user, 'Status');
      await user.click(screen.getByRole('option', { name: 'Backlog' }));
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith('backlog');
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('follows a controlled value', async () => {
      const user = userEvent.setup();
      render(<Controlled />);
      await openPicker(user, 'Status');
      await user.click(screen.getByRole('option', { name: 'Done' }));
      expect(document.querySelector('output')?.textContent).toBe('done');
    });
  });

  describe('multiple selection', () => {
    function renderLabels(props: Partial<PickerProps> = {}) {
      const user = userEvent.setup();
      const onValueChange = vi.fn();
      render(
        <Picker
          multiple
          label="Change labels"
          items={labels}
          defaultValue={['bug']}
          onValueChange={onValueChange}
          trigger={<button type="button">Labels</button>}
          {...(props as object)}
        />,
      );
      return { user, onValueChange };
    }

    it('is multiselectable, toggles checks with Enter and stays open', async () => {
      const { user, onValueChange } = renderLabels();
      await openPicker(user, 'Labels');
      const list = screen.getByRole('listbox', { name: 'Change labels' });
      expect(list.getAttribute('aria-multiselectable')).toBe('true');
      expect(screen.getByRole('option', { name: 'Bug' }).getAttribute('aria-selected')).toBe('true');

      await user.keyboard('{ArrowDown}{Enter}');
      expect(onValueChange).toHaveBeenLastCalledWith(['bug', 'feature']);
      expect(screen.getByRole('option', { name: 'Feature' }).getAttribute('aria-selected')).toBe('true');
      expect(screen.getByRole('listbox')).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Change labels' }));

      await user.keyboard('{ArrowUp}{Enter}');
      expect(onValueChange).toHaveBeenLastCalledWith(['feature']);
      expect(screen.getByRole('option', { name: 'Bug' }).getAttribute('aria-selected')).toBe('false');
    });

    it('toggles with clicks while filtered', async () => {
      const { user, onValueChange } = renderLabels();
      await openPicker(user, 'Labels');
      await user.keyboard('doc');
      await user.click(screen.getByRole('option', { name: 'Docs' }));
      expect(onValueChange).toHaveBeenLastCalledWith(['bug', 'docs']);
    });

    it('closes with Esc and returns focus to the trigger', async () => {
      const { user } = renderLabels();
      const button = screen.getByRole('button', { name: 'Labels' });
      await user.click(button);
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
      await user.keyboard('{Enter}{Escape}');
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(document.activeElement).toBe(button);
    });
  });

  describe('create row', () => {
    const create = (onCreate = vi.fn(), unavailable?: string) => ({
      label: (query: string) => `Create label “${query}”`,
      onCreate,
      unavailable,
    });

    it('is offered only when the query matches nothing, instead of "No results"', async () => {
      const user = userEvent.setup();
      render(<Picker multiple label="Change labels" items={labels} create={create()} trigger={trigger} />);
      await openPicker(user, 'Status');
      expect(screen.queryByRole('option', { name: /Create label/ })).toBeNull();
      await user.keyboard('bu');
      expect(screen.queryByRole('option', { name: /Create label/ })).toBeNull();
      await user.keyboard('ild ');
      const row = screen.getByRole('option', { name: 'Create label “build”' });
      expect(screen.getAllByRole('option')).toEqual([row]);
      expect(screen.getByRole('status').textContent).toBe('');
    });

    it('creates from the trimmed query with Enter, clears the query and keeps the selection', async () => {
      const onCreate = vi.fn();
      const onValueChange = vi.fn();
      const user = userEvent.setup();
      render(
        <Picker
          multiple
          label="Change labels"
          items={labels}
          defaultValue={['bug']}
          onValueChange={onValueChange}
          create={create(onCreate)}
          trigger={trigger}
        />,
      );
      await openPicker(user, 'Status');
      // Not a leading space: on an empty filter `Space` toggles the active option (Base UI 1.10).
      await user.keyboard('Build  {Enter}');
      expect(onCreate).toHaveBeenCalledExactlyOnceWith('Build');
      expect(onValueChange).not.toHaveBeenCalled();
      expect(screen.getByRole('combobox', { name: 'Change labels' })).toHaveProperty('value', '');
      expect(screen.getByRole('option', { name: 'Bug' }).getAttribute('aria-selected')).toBe('true');
    });

    it('creates with a click in a single picker', async () => {
      const onCreate = vi.fn();
      const onValueChange = vi.fn();
      const user = userEvent.setup();
      render(
        <Picker
          label="Change project"
          items={labels}
          onValueChange={onValueChange}
          create={create(onCreate)}
          trigger={trigger}
        />,
      );
      await openPicker(user, 'Status');
      await user.keyboard('API');
      await user.click(screen.getByRole('option', { name: 'Create label “API”' }));
      expect(onCreate).toHaveBeenCalledExactlyOnceWith('API');
      expect(onValueChange).not.toHaveBeenCalled();
    });

    it('offline: disabled with the reason below, and Enter does nothing', async () => {
      const onCreate = vi.fn();
      const user = userEvent.setup();
      render(
        <Picker
          multiple
          label="Change labels"
          items={labels}
          create={create(onCreate, 'Needs a connection')}
          trigger={trigger}
        />,
      );
      await openPicker(user, 'Status');
      await user.keyboard('build');
      const row = screen.getByRole('option', { name: 'Create label “build”' });
      expect(row.getAttribute('aria-disabled')).toBe('true');
      const reason = document.getElementById(row.getAttribute('aria-describedby') ?? '');
      expect(reason?.textContent).toBe('Needs a connection');
      await user.keyboard('{ArrowDown}{Enter}');
      await user.click(row);
      expect(onCreate).not.toHaveBeenCalled();
    });
  });

  describe('keyboard and focus', () => {
    it('skips disabled options with the arrows and does not pick them', async () => {
      const onValueChange = vi.fn();
      const { user } = renderPicker({ defaultValue: 'done', onValueChange });
      await openPicker(user, 'Status');
      expect(screen.getByRole('option', { name: 'Canceled' }).getAttribute('aria-disabled')).toBe('true');
      expect(active()).toBe('Done');
      // Canceled is skipped and the arrows wrap around.
      await user.keyboard('{ArrowDown}');
      expect(active()).toBe('Backlog');
      await user.keyboard('{ArrowUp}');
      expect(active()).toBe('Done');
      await user.click(screen.getByRole('option', { name: 'Canceled' }));
      expect(onValueChange).not.toHaveBeenCalled();
    });

    it('Esc closes without picking and returns focus to the trigger', async () => {
      const onValueChange = vi.fn();
      const { user } = renderPicker({ onValueChange });
      const button = screen.getByRole('button', { name: 'Status' });
      await user.click(button);
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
      await user.keyboard('do{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(button);
      expect(onValueChange).not.toHaveBeenCalled();
      // The query is gone on the next open.
      await user.click(button);
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
      expect(input()).toHaveProperty('value', '');
      expect(options()).toHaveLength(5);
    });

    it('Tab and Shift+Tab stay in the popover', async () => {
      const { user } = renderPicker();
      await openPicker(user, 'Status');
      await user.tab();
      expect(document.activeElement).toBe(input());
      await user.tab({ shift: true });
      expect(document.activeElement).toBe(input());
      expect(screen.getByRole('listbox')).toBeTruthy();
    });

    it('a click outside closes it', async () => {
      const { user } = renderPicker();
      await openPicker(user, 'Status');
      await user.click(document.body);
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('can be opened from outside (the S / P / A / L shortcuts)', async () => {
      const onOpenChange = vi.fn();
      const user = userEvent.setup();
      render(<Shortcut onOpenChange={onOpenChange} />);
      await user.click(screen.getByRole('button', { name: 'Press S' }));
      expect(screen.getByRole('listbox')).toBeTruthy();
      await act(async () => {
        await user.keyboard('{Escape}');
      });
      expect(onOpenChange).toHaveBeenLastCalledWith(false);
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('a disabled picker does not open', async () => {
      const { user } = renderPicker({ disabled: true });
      await user.click(screen.getByRole('button', { name: 'Status' }));
      expect(screen.queryByRole('listbox')).toBeNull();
    });
  });

  it('draws the level-3 surface and the picker/item states with tokens', async () => {
    const { user } = renderPicker({ defaultValue: 'todo' });
    await openPicker(user, 'Status');
    const dialog = screen.getByRole('dialog');
    for (const token of ['bg-surface-overlay', 'border-border-strong', 'rounded-8', 'shadow-overlay', 'w-60', 'p-1']) {
      expect(dialog.classList.contains(token)).toBe(true);
    }
    expect(dialog.className).toContain('data-starting-style:opacity-0');
    const todo = screen.getByRole('option', { name: 'Todo' });
    expect(todo.classList.contains('h-menu-item')).toBe(true);
    expect(todo.className).toContain('data-highlighted:outline-accent-focus');
    expect(todo.hasAttribute('data-highlighted')).toBe(true);
    expect(todo.querySelector('.text-accent-text')).toBeTruthy();
  });

  it('shows a footnote under the list', async () => {
    const { user } = renderPicker({ footnote: 'Needs a connection' });
    await openPicker(user, 'Status');
    expect(within(screen.getByRole('dialog')).getByText('Needs a connection')).toBeTruthy();
  });
});

describe('Picker on a phone', () => {
  afterEach(() => {
    cleanup();
    setViewportWidth(1440);
  });

  it('opens as a floating bottom sheet on the scrim: 8 px from the edges, radius 12, 44 px rows, no keycaps', async () => {
    setViewportWidth(390);
    const { user } = renderPicker({ items: people });
    await openPicker(user, 'Status');
    const sheet = screen.getByRole('dialog', { name: 'Change status' });
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    for (const token of ['fixed', 'inset-x-2', 'bottom-2', 'rounded-12', 'bg-surface-overlay', 'shadow-overlay']) {
      expect(sheet.classList.contains(token)).toBe(true);
    }
    expect(sheet.classList.contains('w-60')).toBe(false);
    expect(document.querySelector('[class*="bg-overlay-scrim"]')).toBeTruthy();
    const row = screen.getByRole('option', { name: /Unassigned/ });
    expect(row.className).toContain('max-md:h-11');
    // The keycap of "Assign to me" is there for a keyboard, and hidden with the CSS below 768 px.
    expect(screen.getByRole('option', { name: /Assign to me/ }).querySelector('kbd')?.className).toContain(
      'max-md:hidden',
    );
  });

  it('picks with a tap, closes the sheet and returns focus to the trigger', async () => {
    setViewportWidth(390);
    const onValueChange = vi.fn();
    const { user } = renderPicker({ onValueChange });
    await openPicker(user, 'Status');
    await user.click(screen.getByRole('option', { name: 'Todo' }));
    expect(onValueChange).toHaveBeenCalledWith('todo');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Status' }));
  });

  it('closes with Esc or a tap on the scrim', async () => {
    setViewportWidth(390);
    const { user } = renderPicker();
    await openPicker(user, 'Status');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openPicker(user, 'Status');
    await user.click(document.querySelector('[class*="bg-overlay-scrim"]') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('inside another dialog it has its own scrim: a tap there closes only the sheet', async () => {
    setViewportWidth(390);
    const user = userEvent.setup();
    render(
      <Dialog.Root open>
        <Dialog.Portal>
          <Dialog.Backdrop />
          <Dialog.Popup aria-label="Create issue">
            <Picker label="Change status" items={statuses} trigger={trigger} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>,
    );
    await user.click(screen.getByRole('button', { name: 'Status' }));
    await screen.findByRole('dialog', { name: 'Change status' });
    const scrims = document.querySelectorAll('[class*="bg-overlay-scrim"]');
    expect(scrims).toHaveLength(1);
    await user.click(scrims[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Change status' })).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Create issue' })).toBeTruthy();
  });

  it('stays a popover on a wide window', async () => {
    const { user } = renderPicker();
    await openPicker(user, 'Status');
    expect(screen.getByRole('dialog').classList.contains('w-60')).toBe(true);
    expect(document.querySelector('[class*="bg-overlay-scrim"]')).toBeNull();
  });
});
