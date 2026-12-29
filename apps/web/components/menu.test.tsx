// @vitest-environment jsdom
import { IconCopy, IconLink } from '@tabler/icons-react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { description } from '../lib/testing/description';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { ContextMenu, DropdownMenu, type MenuItems, type MenuSection } from './menu';

function issueItems(onSelect: (id: string) => void): MenuSection[] {
  const item = (id: string, label: string, extra: object = {}) => ({
    id,
    label,
    onSelect: () => onSelect(id),
    ...extra,
  });
  return [
    {
      id: 'set',
      items: [
        item('status', 'Set status', { shortcut: 'issue.set-status' }),
        item('priority', 'Set priority', { shortcut: 'issue.set-priority' }),
        item('assign', 'Assign to…', { shortcut: 'issue.assign' }),
        item('me', 'Assign to me', {
          shortcut: 'issue.assign-to-me',
          disabled: true,
          disabledReason: 'Already assigned to you',
        }),
        item('labels', 'Add labels', { shortcut: 'issue.add-labels' }),
      ],
    },
    {
      id: 'move',
      items: [
        {
          id: 'move',
          label: 'Move to project',
          submenu: [item('triage', 'Triage'), item('web', 'Web app'), item('api', 'API')],
        },
      ],
    },
    {
      id: 'copy',
      label: 'Copy',
      items: [
        item('id', 'Copy issue ID', { icon: IconCopy }),
        item('link', 'Copy link', { icon: IconLink }),
        item('prompt', 'Copy prompt'),
      ],
    },
  ];
}

function renderDropdown(items?: MenuItems) {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(
    <>
      <DropdownMenu label="Issue actions" items={items ?? issueItems(onSelect)} trigger={<Button>More</Button>} />
      <button type="button">After</button>
    </>,
  );
  return { user, onSelect, trigger: screen.getByRole('button', { name: 'More' }) };
}

const menu = (name = 'Issue actions') => screen.getByRole('menu', { name });
const active = () => document.activeElement?.textContent;

/** Opens with a click: Base UI opens on mousedown, a frame later. */
async function openWithClick(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, name = 'Issue actions') {
  await user.click(trigger);
  await waitFor(() => expect(screen.getByRole('menu', { name })).toBeTruthy());
}

/** Opens from the keyboard and waits until Base UI has focused the first row (a tick after opening). */
async function openWithKeyboard(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement) {
  trigger.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(active()).toBe('Set statusS'));
}

/** Opened by a shortcut elsewhere, as the workspace menu will be. */
function Controlled() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Shortcut
      </button>
      <DropdownMenu
        label="Workspace"
        open={open}
        onOpenChange={setOpen}
        items={[{ id: 'members', label: 'Members' }]}
        trigger={<Button>Acme</Button>}
      />
    </>
  );
}

describe('DropdownMenu', () => {
  afterEach(() => {
    cleanup();
    setSingleKeyShortcuts(true);
  });

  it('has a menu button trigger and opens a named menu of menu items', async () => {
    const { user, trigger } = renderDropdown();
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await openWithClick(user, trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const items = within(menu()).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Set statusS',
      'Set priorityP',
      'Assign to…A',
      'Assign to meAlready assigned to youI',
      'Add labelsL',
      'Move to project',
      'Copy issue ID',
      'Copy link',
      'Copy prompt',
    ]);
    expect(within(menu()).getAllByRole('separator')).toHaveLength(2);
    expect(within(menu()).getByRole('group', { name: 'Copy' })).toBeTruthy();
  });

  it('shows the shortcut as a keycap and exposes it as aria-keyshortcuts', async () => {
    const { user, trigger } = renderDropdown();
    await openWithClick(user, trigger);
    const status = screen.getByRole('menuitem', { name: 'Set status' });
    expect(status.getAttribute('aria-keyshortcuts')).toBe('S');
    expect(within(status).getByText('S').tagName).toBe('KBD');
  });

  it('moves with the arrows and with J / K, and stops on the disabled item', async () => {
    const { user, trigger } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('Set priorityP');
    await user.keyboard('j');
    expect(active()).toBe('Assign to…A');
    // The disabled item is a stop, so its reason can be heard.
    await user.keyboard('j');
    expect(active()).toBe('Assign to meAlready assigned to youI');
    await user.keyboard('j');
    expect(active()).toBe('Add labelsL');
    await user.keyboard('kk');
    expect(active()).toBe('Assign to…A');
    await user.keyboard('{ArrowUp}');
    expect(active()).toBe('Set priorityP');
  });

  it('leaves J and K alone and shows no letter keycaps with the single-key shortcuts off', async () => {
    setSingleKeyShortcuts(false);
    const { user, trigger } = renderDropdown();
    trigger.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(active()).toBe('Set status'));
    await user.keyboard('{ArrowDown}');
    await user.keyboard('j');
    expect(active()).toBe('Set priority');
    await user.keyboard('k');
    expect(active()).toBe('Set priority');
    expect(screen.getByRole('menuitem', { name: 'Set priority' }).getAttribute('aria-keyshortcuts')).toBeNull();
    act(() => setSingleKeyShortcuts(true));
    await user.keyboard('j');
    expect(active()).toBe('Assign to…A');
  });

  it('marks the disabled item aria-disabled, with its reason, and never runs it', async () => {
    const { user, trigger, onSelect } = renderDropdown();
    await openWithClick(user, trigger);
    const me = screen.getByRole('menuitem', { name: 'Assign to me' });
    expect(me.getAttribute('aria-disabled')).toBe('true');
    expect(description(me)).toBe('Already assigned to you');
    await user.click(me);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it.each([
    ['with a reason', 'Already assigned to you'],
    ['without a reason', undefined],
  ])('stays open, with the keyboard still in it, when a disabled item %s is clicked', async (_, disabledReason) => {
    const { user, trigger } = renderDropdown([
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
      { id: 'c', label: 'Gamma', disabled: true, disabledReason },
      { id: 'd', label: 'Delta' },
    ]);
    trigger.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(active()).toBe('Alpha'));
    await user.keyboard('{ArrowDown}');
    await user.click(screen.getByRole('menuitem', { name: 'Gamma' }));
    expect(active()).toContain('Gamma');
    await user.keyboard('{ArrowDown}');
    expect(active()).toBe('Delta');
  });

  it('jumps by type-ahead', async () => {
    const { user, trigger } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('c');
    expect(active()).toBe('Copy issue ID');
    // A new search starts after a pause.
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    await user.keyboard('m');
    expect(active()).toBe('Move to project');
  });

  it('type-ahead reaches the disabled item, for its reason', async () => {
    const { user, trigger } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('assign to m');
    expect(active()).toBe('Assign to meAlready assigned to youI');
  });

  it('runs the item on Enter, closes and returns focus to the trigger', async () => {
    const { user, trigger, onSelect } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith('priority');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('runs the item on click', async () => {
    const { user, trigger, onSelect } = renderDropdown();
    await openWithClick(user, trigger);
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
    expect(onSelect).toHaveBeenCalledWith('link');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('closes on Esc and returns focus to the trigger', async () => {
    const { user, trigger, onSelect } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('closes on a click outside', async () => {
    const { user, trigger } = renderDropdown();
    await openWithClick(user, trigger);
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('opens a submenu with → and Enter, closes it with ← back on its trigger', async () => {
    const { user, trigger, onSelect } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('m');
    const move = screen.getByRole('menuitem', { name: 'Move to project' });
    expect(move.getAttribute('aria-haspopup')).toBe('menu');
    expect(move.getAttribute('aria-expanded')).toBe('false');

    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(active()).toBe('Triage'));
    expect(screen.getByRole('menu', { name: 'Move to project' })).toBeTruthy();
    expect(move.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('j');
    expect(active()).toBe('Web app');

    await user.keyboard('{ArrowLeft}');
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Move to project' })).toBeNull());
    expect(document.activeElement).toBe(move);

    await user.keyboard('{Enter}');
    await waitFor(() => expect(active()).toBe('Triage'));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith('api');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('Esc in a submenu closes only the submenu', async () => {
    const { user, trigger } = renderDropdown();
    await openWithKeyboard(user, trigger);
    await user.keyboard('m{ArrowRight}');
    await waitFor(() => expect(active()).toBe('Triage'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Move to project' })).toBeNull());
    expect(menu()).toBeTruthy();
    expect(active()).toBe('Move to project');
  });

  it('puts a danger item in the danger color', async () => {
    const { user, trigger } = renderDropdown([
      { id: 'members', label: 'Members' },
      { id: 'out', label: 'Sign out', tone: 'danger' },
    ]);
    await openWithClick(user, trigger);
    expect(screen.getByRole('menuitem', { name: 'Sign out' }).className).toMatch(/(^| )text-danger( |$)/);
    expect(screen.getByRole('menuitem', { name: 'Members' }).className).not.toMatch(/(^| )text-danger( |$)/);
  });

  it('opens from a controlled prop', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    await user.click(screen.getByRole('button', { name: 'Shortcut' }));
    expect(screen.getByRole('menu', { name: 'Workspace' })).toBeTruthy();
  });
});

/** A member row with a "More" menu whose destructive item opens the confirm dialog. */
function MemberMenu({ onRemove }: { onRemove: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu
        label="Ana Kowalska"
        trigger={<Button ref={moreRef}>More</Button>}
        items={[
          { id: 'role', items: [{ id: 'role', label: 'Change role', submenu: [{ id: 'admin', label: 'Admin' }] }] },
          {
            id: 'remove',
            items: [{ id: 'remove', label: 'Remove Ana', tone: 'danger', onSelect: () => setConfirming(true) }],
          },
        ]}
      />
      <ConfirmDialog
        tone="danger"
        open={confirming}
        onOpenChange={setConfirming}
        returnFocus={moreRef}
        title="Remove Ana?"
        confirmLabel="Remove Ana"
        onConfirm={onRemove}
      >
        Ana will lose access to 3 private projects.
      </ConfirmDialog>
    </>
  );
}

describe('a destructive item', () => {
  afterEach(cleanup);

  it('opens the confirm dialog on Cancel, and focus goes back to the menu trigger', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(<MemberMenu onRemove={onRemove} />);
    const more = screen.getByRole('button', { name: 'More' });
    more.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(active()).toBe('Change role'));
    await user.keyboard('{ArrowDown}{Enter}');

    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Ana?' });
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
    expect(screen.queryByRole('menu')).toBeNull();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(more));
    expect(onRemove).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    await waitFor(() => expect(active()).toBe('Change role'));
    await user.keyboard('{ArrowDown}{Enter}');
    await screen.findByRole('alertdialog');
    await user.click(screen.getByRole('button', { name: 'Remove Ana' }));
    expect(onRemove).toHaveBeenCalledOnce();
    await waitFor(() => expect(document.activeElement).toBe(more));
  });
});

describe('ContextMenu', () => {
  afterEach(cleanup);

  function renderContext() {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ContextMenu label="Issue actions" items={issueItems(onSelect)}>
        <a href="/issue/WEB-42">WEB-42 Fix the sync</a>
      </ContextMenu>,
    );
    return { user, onSelect, row: screen.getByRole('link', { name: 'WEB-42 Fix the sync' }) };
  }

  it('opens on right-click and runs an item', async () => {
    const { user, row, onSelect } = renderContext();
    await user.pointer({ keys: '[MouseRight]', target: row });
    expect(menu()).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
    expect(onSelect).toHaveBeenCalledWith('link');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it.each([
    ['Shift+F10', '{Shift>}{F10}{/Shift}'],
    ['the ContextMenu key', '{ContextMenu}'],
  ])('opens from the keyboard with %s, moves, and Esc returns focus to the row', async (_name, keys) => {
    const { user, row } = renderContext();
    row.focus();
    await user.keyboard(keys);
    await waitFor(() => expect(menu()).toBeTruthy());
    await waitFor(() => expect(active()).toBe('Set statusS'));
    await user.keyboard('j');
    expect(active()).toBe('Set priorityP');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(row);
  });

  it('does not open while disabled', async () => {
    const user = userEvent.setup();
    render(
      <ContextMenu disabled items={[{ id: 'a', label: 'A' }]}>
        <button type="button">Row</button>
      </ContextMenu>,
    );
    const row = screen.getByRole('button', { name: 'Row' });
    await user.pointer({ keys: '[MouseRight]', target: row });
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
