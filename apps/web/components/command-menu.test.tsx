// @vitest-environment jsdom
import { IconCopy } from '@tabler/icons-react';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode, StrictMode, useMemo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Command, CommandSource } from '../lib/command-menu/commands';
import { STILL_LOADING_NOTICE } from '../lib/issue/create-issue';
import type { SyncEngine } from '../lib/sync/engine';
import { SyncEngineProvider } from '../lib/sync/provider';
import { rowText } from '../lib/testing/command-menu';
import { CommandMenuProvider, useCommandMenu, useRegisterCommands } from './command-menu-provider';

const command = (id: string, title: string, extra: Partial<Command> = {}): Command => ({
  id,
  title,
  group: 'actions',
  run: ({ close }) => close(),
  ...extra,
});

/** Registers one more command while mounted. */
function Extra() {
  const extra = useMemo(() => ({ id: 'extra', commands: [command('e', 'Extra command')] }), []);
  useRegisterCommands(extra);
  return null;
}

/** A command that closes the menu, queues `after` and opens it again at once: `⌘K` while the last one fades out. */
function Again({ after }: { after: () => void }) {
  const { open: reopen } = useCommandMenu();
  const again = useMemo(
    () => ({
      id: 'again',
      commands: [
        command('again', 'Again', {
          run: ({ close, afterClose }) => {
            close();
            afterClose(after);
            reopen();
          },
        }),
      ],
    }),
    [after, reopen],
  );
  useRegisterCommands(again);
  return null;
}

/** A page that registers `source` while it is mounted. */
function Page({ source }: { source: CommandSource | null }) {
  useRegisterCommands(source);
  return <button type="button">Page</button>;
}

function setup(source: CommandSource | null, extra?: ReactNode) {
  const user = userEvent.setup();
  const view = render(
    <CommandMenuProvider>
      <Page source={source} />
      {extra}
    </CommandMenuProvider>,
  );
  return { user, ...view };
}

const menu = () => screen.getByRole('dialog', { name: 'Command menu' });
const input = () => screen.getByRole('combobox');
const options = () => within(menu()).getAllByRole('option');
const activeOption = () =>
  within(menu())
    .getAllByRole('option')
    .find((option) => option.hasAttribute('data-highlighted'));
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  // Base UI moves focus into the dialog a moment after it appears.
  await waitFor(() => expect(document.activeElement).toBe(input()));
};

const projects: Command[] = [
  command('p1', 'Triage', { group: 'projects', description: 'Web' }),
  command('p2', 'Security', { group: 'projects', description: 'Web' }),
];
const moveStep = () => ({ title: 'Move to project', placeholder: 'Find a project…', commands: projects });

const source: CommandSource = {
  id: 'test',
  commands: [
    command('create', 'Create issue', { shortcut: 'create-issue' }),
    command('copy', 'Copy link', { icon: IconCopy }),
    command('move', 'Move to project', { opensStep: true, run: moveStep }),
    command('go', 'Go to My issues', { group: 'navigation' }),
  ],
};

describe('CommandMenu', () => {
  afterEach(cleanup);

  it('opens on ⌘K or Ctrl K and shows the commands in groups with the shortcut from the table', async () => {
    const { user } = setup(source);
    expect(screen.queryByRole('dialog')).toBeNull();
    await open(user);
    expect(menu().getAttribute('aria-modal')).toBe('true');
    expect(within(menu()).getByRole('group', { name: 'Commands' })).toBeTruthy();
    expect(within(menu()).getByRole('group', { name: 'Go to' })).toBeTruthy();
    expect(options().map(rowText)).toEqual([
      expect.stringContaining('Create issue'),
      expect.stringContaining('Copy link'),
      expect.stringContaining('Move to project'),
      expect.stringContaining('Go to My issues'),
    ]);
    const create = options()[0] as HTMLElement;
    // The keycap is a part of the row's name, so a screen reader hears it too.
    expect(within(create).getByText('C')).toBeTruthy();
    expect(within(menu()).getByRole('option', { name: /^Create issue ?C/ })).toBe(create);
    expect(document.activeElement).toBe(input());
  });

  it('is a combobox over a listbox, with the first row active and named by aria-activedescendant', async () => {
    const { user } = setup(source);
    await open(user);
    expect(input().getAttribute('aria-controls')).toBe(screen.getByRole('listbox').id);
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0]?.id);
    expect(activeOption()).toBe(options()[0]);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(activeOption()).toBe(options()[2]);
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[2]?.id);
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(activeOption()).toBe(options()[0]);
    await user.keyboard('{ArrowUp}');
    expect(activeOption()).toBe(options()[3]);
  });

  it('closes with ⌘K again and with Esc, and gives focus back', async () => {
    const { user } = setup(source);
    screen.getByRole('button', { name: 'Page' }).focus();
    await open(user);
    await user.keyboard('{Control>}k{/Control}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page' }));

    await open(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page' }));
  });

  it('leaves focus on the page when what had it is gone by the time the menu closes', async () => {
    // A row the command takes away, in a list with a button that stays.
    const list = document.body.appendChild(document.createElement('div'));
    list.append(document.createElement('button'));
    const row = list.appendChild(document.createElement('div'));
    row.tabIndex = -1;
    const leave = command('leave', 'Leave the page', {
      run: ({ close }) => {
        row.remove();
        close();
      },
    });
    const { user } = setup({ id: 'a', commands: [leave] });
    row.focus();
    await open(user);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Not the next control there happens to be.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.activeElement).toBe(document.body);
    list.remove();
  });

  it('opens while typing in a field', async () => {
    const { user } = setup(source, <input aria-label="Notes" />);
    await user.click(screen.getByRole('textbox', { name: 'Notes' }));
    await open(user);
    expect(menu()).toBeTruthy();
  });

  it('narrows the list as you type, makes the first match active and runs it with Enter', async () => {
    const run = vi.fn(({ close }) => close());
    const { user } = setup({
      id: 'a',
      commands: [command('copy', 'Copy link', { run }), command('make', 'Create issue')],
    });
    await open(user);
    await user.keyboard('copy');
    expect(options().map(rowText)).toEqual(['Copy link']);
    expect(activeOption()).toBe(options()[0]);
    await user.keyboard('{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('runs a row on click and moves the active row with the pointer', async () => {
    const run = vi.fn(({ close }) => close());
    const { user } = setup({ id: 'a', commands: [command('one', 'One'), command('two', 'Two', { run })] });
    await open(user);
    await user.hover(options()[1] as HTMLElement);
    expect(activeOption()).toBe(options()[1]);
    await user.click(options()[1] as HTMLElement);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('lists a command with a disabled reason as aria-disabled, says why, and does nothing when picked', async () => {
    const run = vi.fn(({ close }) => close());
    const { user } = setup({
      id: 'a',
      commands: [command('move', 'Move to project', { opensStep: true, disabledReason: 'Needs a connection', run })],
    });
    await open(user);
    const row = options()[0] as HTMLElement;
    expect(row.getAttribute('aria-disabled')).toBe('true');
    expect(row.textContent).toContain('Needs a connection');
    await user.keyboard('{Enter}');
    await user.click(row);
    expect(run).not.toHaveBeenCalled();
    // The menu stays open.
    expect(screen.getByRole('dialog', { name: 'Command menu' })).toBeTruthy();
  });

  it('says "No results" in a polite live region, with no list', async () => {
    const { user } = setup(source);
    await open(user);
    const status = within(menu()).getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
    await user.keyboard('zzzz');
    expect(status.textContent).toBe('No results');
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(input().getAttribute('aria-activedescendant')).toBeNull();
    await user.keyboard('{Enter}');
    expect(menu()).toBeTruthy();
  });

  it('says the workspace is loading, not "No results", while the first pull has not arrived', async () => {
    const status = { state: 'syncing', pending: 0, stopped: null, hasCopy: false };
    const engine = { subscribeStatus: () => () => {}, getStatus: () => status } as unknown as SyncEngine;
    const user = userEvent.setup();
    render(
      <SyncEngineProvider value={engine}>
        <CommandMenuProvider>
          <Page source={source} />
        </CommandMenuProvider>
      </SyncEngineProvider>,
    );
    await open(user);
    await user.keyboard('zzzz');
    expect(within(menu()).getByRole('status').textContent).toBe(STILL_LOADING_NOTICE);
  });

  it('says how many results there are for what was typed, and nothing before that', async () => {
    const { user } = setup(source);
    await open(user);
    const status = within(menu()).getByRole('status');
    expect(status.textContent).toBe('');
    await user.keyboard('o');
    const count = options().length;
    expect(status.textContent).toBe(`${count} ${count === 1 ? 'result' : 'results'}`);
  });

  describe('nested steps', () => {
    const enterStep = async () => {
      const view = setup(source);
      await open(view.user);
      await view.user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      return view;
    };

    it('replaces the list with the step, puts a chip in the input and renames the input', async () => {
      await enterStep();
      expect(options().map(rowText)).toEqual(['TriageWeb', 'SecurityWeb']);
      const chip = within(menu()).getByRole('button', { name: /, back$/ });
      expect(chip.textContent).toBe('Move to project');
      expect(chip.getAttribute('aria-label')).toBe('Move to project, back');
      expect(input().getAttribute('placeholder')).toBe('Find a project…');
      expect(input().getAttribute('aria-label')).toBe('Move to project, Find a project…');
      expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Move to project');
      expect(input().getAttribute('value')).toBe('');
      expect(within(menu()).getByText('Back')).toBeTruthy();
    });

    it('starts a step, and the level it goes back to, at the first row', async () => {
      const { user } = await enterStep();
      // The command that opened the step was the third row, and the step has fewer: not the place, the first one.
      await waitFor(() => expect(activeOption()).toBe(options()[0]));
      await user.keyboard('{ArrowDown}{Escape}');
      await waitFor(() => expect(activeOption()).toBe(options()[0]));
    });

    it('keeps the menu open on the step, filters inside it and runs a pick', async () => {
      const run = vi.fn(({ close }) => close());
      const { user } = setup({
        id: 'a',
        commands: [
          command('move', 'Move to project', {
            run: () => ({
              title: 'Move to project',
              placeholder: 'Find a project…',
              commands: [command('p', 'Security', { run })],
            }),
          }),
        ],
      });
      await open(user);
      await user.keyboard('{Enter}');
      await user.keyboard('sec{Enter}');
      expect(run).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('goes back one step with Esc, with Backspace on an empty query and with the chip, then Esc closes', async () => {
      const { user } = await enterStep();
      await user.keyboard('{Escape}');
      expect(within(menu()).queryByRole('button', { name: /, back$/ })).toBeNull();
      expect(options()).toHaveLength(4);

      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}x');
      // Backspace first deletes the text, and only an empty query goes back.
      await user.keyboard('{Backspace}');
      expect(within(menu()).getByRole('button', { name: /, back$/ })).toBeTruthy();
      await user.keyboard('{Backspace}');
      expect(within(menu()).queryByRole('button', { name: /, back$/ })).toBeNull();

      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      await user.click(within(menu()).getByRole('button', { name: /, back$/ }));
      expect(options()).toHaveLength(4);
      expect(document.activeElement).toBe(input());

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('gives focus back to the input when Esc is pressed on the step chip', async () => {
      const { user } = await enterStep();
      within(menu())
        .getByRole('button', { name: /, back$/ })
        .focus();
      await user.keyboard('{Escape}');
      expect(within(menu()).queryByRole('button', { name: /, back$/ })).toBeNull();
      expect(document.activeElement).toBe(input());
    });

    it('shows the chevron of a command that opens a step, and Close or Back in the footer', async () => {
      const { user } = await enterStep();
      await user.keyboard('{Escape}');
      expect(within(menu()).getByText('Close')).toBeTruthy();
      expect(
        within(options()[2] as HTMLElement)
          .getByText('Move to project')
          .closest('[role="option"]')
          ?.querySelector('[data-step-mark]'),
      ).toBeTruthy();
    });
  });

  it('has a button that closes it, named after its key', async () => {
    const { user } = setup(source);
    await open(user);
    await user.click(screen.getByRole('button', { name: 'Close, esc' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('closes on a click on the scrim', async () => {
    const { user } = setup(source);
    await open(user);
    await user.click(document.querySelector('[data-open][class*="fixed"]:not([role])') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('starts at the first level with an empty query at every opening', async () => {
    const { user } = setup(source);
    await open(user);
    await user.keyboard('copy');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await open(user);
    expect(input().getAttribute('value')).toBe('');
    expect(options()).toHaveLength(4);
  });

  it('runs what a command queued for after the menu has closed', async () => {
    const after = vi.fn();
    const { user } = setup({
      id: 'a',
      commands: [
        command('x', 'Do it', {
          run: ({ close, afterClose }) => {
            close();
            afterClose(after);
          },
        }),
      ],
    });
    await open(user);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(after).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('drops what a command queued, and still gives focus back, when it is opened again before it has gone', async () => {
    const after = vi.fn();
    const { user } = setup(null, <Again after={after} />);
    screen.getByRole('button', { name: 'Page' }).focus();
    await open(user);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(input()));
    await new Promise((resolve) => setTimeout(resolve, 100));
    // It would act over the menu that is open now.
    expect(after).not.toHaveBeenCalled();
    expect(menu()).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page' })));
  });

  it('runs what a command queued once in strict mode, which detaches the panel as it opens', async () => {
    const after = vi.fn();
    const user = userEvent.setup();
    const queue = command('x', 'Do it', {
      run: ({ close, afterClose }) => {
        close();
        afterClose(after);
      },
    });
    const strict = { id: 'a', commands: [queue] };
    render(
      <StrictMode>
        <CommandMenuProvider>
          <Page source={strict} />
        </CommandMenuProvider>
      </StrictMode>,
    );
    await open(user);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(after).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('follows sources that come and go while it is open', async () => {
    const first = setup(source);
    await open(first.user);
    expect(options()).toHaveLength(4);
    act(() => {
      first.rerender(
        <CommandMenuProvider>
          <Page source={source} />
          <Extra />
        </CommandMenuProvider>,
      );
    });
    expect(options()).toHaveLength(5);
    expect(within(menu()).getByRole('option', { name: 'Extra command' })).toBeTruthy();
  });

  it('does not open over another dialog', async () => {
    const { user } = setup(source, <div role="dialog" aria-label="Other" />);
    await user.keyboard('{Control>}k{/Control}');
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
  });
});
