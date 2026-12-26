// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarStore } from '../lib/store/sidebar-fixture';
import type { MutationOutcome } from '../lib/sync/engine';
import { SyncEngineProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { CreateTeamDialog } from './create-team-dialog';

const online: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

/** A fake engine: `mutate` answers with `outcome`, and the status can change while the dialog is open. */
function fakeEngine(outcome: Promise<MutationOutcome> | MutationOutcome, initial: SyncStatus = online) {
  let status = initial;
  const listeners = new Set<() => void>();
  const mutate = vi.fn(async () => ({ mutationId: 'm1', settled: Promise.resolve(outcome) }));
  return {
    engine: {
      mutate,
      getStatus: () => status,
      subscribeStatus: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    mutate,
    setStatus(next: SyncStatus) {
      status = next;
      act(() => {
        for (const listener of listeners) listener();
      });
    },
  };
}

function setup(
  outcome: Promise<MutationOutcome> | MutationOutcome = { status: 'applied', result: {} },
  status = online,
) {
  const fake = fakeEngine(outcome, status);
  const onOpenChange = vi.fn();
  const onCreated = vi.fn();
  const user = userEvent.setup();
  const wrap = (children: ReactNode) => (
    <StoreProvider store={sidebarStore()}>
      <SyncEngineProvider value={fake.engine as never}>{children}</SyncEngineProvider>
    </StoreProvider>
  );
  render(
    wrap(
      <>
        <button type="button">Elsewhere</button>
        <CreateTeamDialog open onOpenChange={onOpenChange} onCreated={onCreated} />
      </>,
    ),
  );
  return { ...fake, user, onOpenChange, onCreated };
}

const dialog = () => screen.getByRole('dialog', { name: 'Create team' });
const nameInput = () => screen.getByRole('textbox', { name: 'Team name' }) as HTMLInputElement;
const prefixInput = () => screen.getByRole('textbox', { name: 'Prefix' }) as HTMLInputElement;
const create = () => screen.getByRole('button', { name: /^Create team$|^Creating…$/ });

describe('CreateTeamDialog', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('is a modal dialog named Create team, with the name focused and Cancel before Create', () => {
    setup();
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(nameInput());
    const buttons = within(dialog()).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(['Cancel', 'Create team', '']);
  });

  it('keeps Create disabled while the name is empty, and says nothing is wrong', async () => {
    const { user, mutate } = setup();
    expect(create().getAttribute('aria-disabled')).toBe('true');
    await user.click(create());
    await user.type(nameInput(), '{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')?.textContent ?? '').toBe('');
    await user.type(nameInput(), '  ');
    expect(create().getAttribute('aria-disabled')).toBe('true');
    await user.type(nameInput(), 'Ops');
    expect(create().getAttribute('aria-disabled')).toBeNull();
  });

  it('proposes the prefix from the name until the person types their own', async () => {
    const { user } = setup();
    await user.type(nameInput(), 'Web');
    expect(prefixInput().value).toBe('WEB');
    await user.type(nameInput(), ' Platform');
    expect(prefixInput().value).toBe('WEB');
    await user.clear(prefixInput());
    await user.type(prefixInput(), 'plat');
    expect(prefixInput().value).toBe('PLAT');
    await user.type(nameInput(), ' Team');
    expect(prefixInput().value).toBe('PLAT');
    expect(
      screen.getByText("Starts every issue ID in the Triage project, like PLAT-1. Can't be changed later."),
    ).toBeDefined();
  });

  it('creates the team with the keyboard alone: type, Tab, Enter', async () => {
    const { user, mutate, onCreated, onOpenChange } = setup();
    await user.keyboard('Design');
    await user.tab();
    expect(document.activeElement).toBe(prefixInput());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('DES'));
    expect(mutate).toHaveBeenCalledWith('team.create', expect.objectContaining({ name: 'Design', member_ids: [] }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('tabs through name, prefix, access, Cancel and Create, and Esc closes', async () => {
    const { user, onOpenChange } = setup();
    await user.type(nameInput(), 'Design');
    await user.tab();
    await user.tab();
    // Access is one tab stop, on the chosen side.
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Private' }));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await user.tab();
    expect(document.activeElement).toBe(create());
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on Cancel and creates nothing', async () => {
    const { user, mutate, onOpenChange } = setup();
    await user.type(nameInput(), 'Design');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mutate).not.toHaveBeenCalled();
  });

  describe('errors', () => {
    it('asks for 2–5 letters in the prefix field, ties the message to it and moves focus there', async () => {
      const { user, mutate } = setup();
      await user.type(nameInput(), 'Design');
      await user.clear(prefixInput());
      await user.type(prefixInput(), 'D3');
      await user.click(create());
      expect(prefixInput().getAttribute('aria-invalid')).toBe('true');
      expect(prefixInput().getAttribute('aria-describedby')).toBeTruthy();
      expect(screen.getByText('Use 2–5 letters, A to Z.')).toBeDefined();
      expect(document.activeElement).toBe(prefixInput());
      expect(mutate).not.toHaveBeenCalled();
      await user.type(prefixInput(), '{Backspace}X');
      expect(prefixInput().getAttribute('aria-invalid')).toBeNull();
    });

    it('asks for a shorter name', async () => {
      const { user, mutate } = setup();
      await user.click(nameInput());
      await user.paste('x'.repeat(81));
      await user.click(create());
      expect(screen.getByText('Use 80 characters or fewer.')).toBeDefined();
      expect(nameInput().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(nameInput());
      expect(mutate).not.toHaveBeenCalled();
    });

    it('shows a prefix taken in the workspace as the prototype does: who has it, and a free one to use', async () => {
      const { user, mutate } = setup();
      await user.type(nameInput(), 'Web Platform');
      expect(prefixInput().value).toBe('WEB');
      await user.click(create());
      expect(screen.getByText(/WEB is already used by Web\./)).toBeDefined();
      expect(prefixInput().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(prefixInput());
      expect(mutate).not.toHaveBeenCalled();
      expect(dialog()).toBeDefined();

      await user.click(screen.getByRole('button', { name: 'Use WEBP' }));
      expect(prefixInput().value).toBe('WEBP');
      expect(prefixInput().getAttribute('aria-invalid')).toBeNull();
      expect(document.activeElement).toBe(prefixInput());
    });

    it('shows the same error when the server finds the prefix taken after all', async () => {
      const { user, onCreated } = setup({
        status: 'rejected',
        code: 'prefix_taken',
        message: 'ZZZ is already used by Zeta',
      });
      await user.type(nameInput(), 'Zzz');
      await user.click(create());
      expect(await screen.findByText(/ZZZ is already used by Zeta\./)).toBeDefined();
      expect(prefixInput().getAttribute('aria-invalid')).toBe('true');
      expect(onCreated).not.toHaveBeenCalled();
      expect(create().getAttribute('aria-disabled')).toBeNull();
    });

    it('announces any other refusal under the form and keeps what was typed', async () => {
      const { user, onCreated } = setup({ status: 'rejected', code: 'forbidden', message: 'Only owners' });
      await user.type(nameInput(), 'Design');
      await user.click(create());
      expect((await screen.findByRole('alert')).textContent).toBe(
        "You can't create a team here. Only owners and admins can.",
      );
      expect(nameInput().value).toBe('Design');
      expect(onCreated).not.toHaveBeenCalled();
    });

    it('announces a failed mutation and lets the person try again', async () => {
      const { user } = setup({ status: 'dropped' });
      await user.type(nameInput(), 'Design');
      await user.click(create());
      expect((await screen.findByRole('alert')).textContent).toBe("Couldn't create the team. Try again.");
      expect(create().getAttribute('aria-disabled')).toBeNull();
    });
  });

  describe('while the mutation runs', () => {
    it('makes both buttons inert, says it is creating, and sends once', async () => {
      let finish: (outcome: MutationOutcome) => void = () => {};
      const outcome = new Promise<MutationOutcome>((resolve) => {
        finish = resolve;
      });
      const { user, mutate, onCreated, onOpenChange } = setup(outcome);
      await user.type(nameInput(), 'Design');
      await user.click(create());
      await user.click(create());
      expect(mutate).toHaveBeenCalledOnce();
      expect(create().getAttribute('aria-busy')).toBe('true');
      expect(create().getAttribute('aria-disabled')).toBe('true');
      expect(nameInput().readOnly).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onOpenChange).not.toHaveBeenCalled();
      await act(async () => finish({ status: 'applied', result: {} }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith('DES'));
    });

    it('lets the person close the dialog when the connection drops, and says the team follows', async () => {
      const outcome = new Promise<MutationOutcome>(() => {});
      const { user, setStatus, onOpenChange } = setup(outcome);
      await user.type(nameInput(), 'Design');
      await user.click(create());
      setStatus({ ...online, state: 'offline' });
      expect(await screen.findByText("Connection lost. The team is created when you're back online.")).toBeDefined();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it('does not open the team when the person closed the dialog meanwhile and the answer comes later', async () => {
    let finish: (outcome: MutationOutcome) => void = () => {};
    const outcome = new Promise<MutationOutcome>((resolve) => {
      finish = resolve;
    });
    const { user, setStatus, onCreated } = setup(outcome);
    await user.type(nameInput(), 'Design');
    await user.click(create());
    setStatus({ ...online, state: 'offline' });
    await user.click(await screen.findByRole('button', { name: 'Close' }));
    setStatus(online);
    await act(async () => finish({ status: 'applied', result: {} }));
    expect(onCreated).not.toHaveBeenCalled();
  });

  describe('offline', () => {
    it('disables Create with the reason beside it, and sends nothing', async () => {
      const { user, mutate } = setup(undefined, { ...online, state: 'offline' });
      await user.type(nameInput(), 'Design');
      expect(create().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByText('Needs a connection')).toBeDefined();
      expect(create().getAttribute('aria-describedby')).toBe(screen.getByText('Needs a connection').id);
      await user.click(create());
      await user.keyboard('{Enter}');
      expect(mutate).not.toHaveBeenCalled();
    });

    it('stays focusable, and works again once the connection is back', async () => {
      const { user, setStatus, mutate } = setup(undefined, { ...online, state: 'offline' });
      await user.type(nameInput(), 'Design');
      create().focus();
      expect(document.activeElement).toBe(create());
      setStatus(online);
      expect(screen.queryByText('Needs a connection')).toBeNull();
      await user.click(create());
      expect(mutate).toHaveBeenCalledOnce();
    });

    it('treats a failing sync like being offline', () => {
      setup(undefined, { ...online, state: 'error' });
      expect(screen.getByText('Needs a connection')).toBeDefined();
    });

    it('is unavailable while there is no running engine', () => {
      render(
        <StoreProvider store={sidebarStore()}>
          <CreateTeamDialog open onOpenChange={() => {}} onCreated={() => {}} />
        </StoreProvider>,
      );
      expect(screen.getByText('Needs a connection')).toBeDefined();
      cleanup();
    });
  });
});

describe('CreateTeamDialog, access (#715)', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('makes a public team when Public is chosen', async () => {
    const { user, mutate } = setup();
    await user.type(nameInput(), 'Design');
    await user.click(screen.getByRole('radio', { name: 'Public' }));
    await user.click(create());
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith('team.create', expect.objectContaining({ access: 'public' })),
    );
  });
});
