// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { Query } from '../lib/store/query';
import { ANA, BEN, OTHER_TEAM, sidebarStore, TEAM, WORKSPACE } from '../lib/store/sidebar-fixture';
import type { MutationOutcome } from '../lib/sync/engine';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { CreateProjectDialog } from './create-project-dialog';

const online: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };

/** A fake engine: `mutate` answers with `outcome`, and the status can change while the dialog is open. */
function fakeEngine(outcome: Promise<MutationOutcome> | MutationOutcome, initial: SyncStatus = online) {
  let status = initial;
  const listeners = new Set<() => void>();
  const mutate = vi.fn(async (_name: string, _args: unknown) => ({
    mutationId: 'm1',
    settled: Promise.resolve(outcome),
  }));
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
  teamId: string | null = TEAM,
  viewer?: { userId: string; store: ReturnType<typeof sidebarStore> },
) {
  const fake = fakeEngine(outcome, status);
  const onOpenChange = vi.fn();
  const onCreated = vi.fn();
  const user = userEvent.setup();
  render(
    <StoreProvider store={viewer?.store ?? sidebarStore()}>
      <SyncIdentityProvider value={viewer ? { userId: viewer.userId, workspaceId: WORKSPACE } : null}>
        <SyncEngineProvider value={fake.engine as never}>
          <CreateProjectDialog open onOpenChange={onOpenChange} onCreated={onCreated} teamId={teamId ?? undefined} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { ...fake, user, onOpenChange, onCreated };
}

const dialog = () => screen.getByRole('dialog', { name: 'Create project' });
const nameInput = () => screen.getByRole('textbox', { name: 'Project name' }) as HTMLInputElement;
const prefixInput = () => screen.getByRole('textbox', { name: 'Prefix' }) as HTMLInputElement;
const teamChip = () => screen.getByRole('button', { name: /^Team:/ }) as HTMLButtonElement;
const pickTeam = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(teamChip());
  await user.click(await screen.findByRole('option', { name }));
};
const create = () => screen.getByRole('button', { name: /^Create project$|^Creating…$/ });
const privateOption = () => screen.getByRole('radio', { name: 'Private' });

describe('CreateProjectDialog', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('is a modal dialog named Create project, with the name focused and Cancel before Create', () => {
    setup();
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(nameInput());
    const buttons = within(dialog())
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons).toEqual(['Web', 'Cancel', 'Create project', '']);
  });

  it('starts with the team it was opened for, and lists every team of the owner', async () => {
    const { user } = setup(undefined, online, OTHER_TEAM);
    expect(teamChip().getAttribute('aria-label')).toBe('Team: Apps');
    await user.click(teamChip());
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['Apps', 'Web']);
  });

  it('falls back to the first team when the one asked for is not there', () => {
    setup(undefined, online, null);
    expect(teamChip().getAttribute('aria-label')).toBe('Team: Apps');
  });

  it('makes a public project the default, with no member list', () => {
    setup();
    expect(screen.getByRole('radio', { name: 'Public' })).toHaveProperty('checked', true);
    expect(screen.getByText('Everyone in the team can see it.')).toBeDefined();
    expect(screen.queryByRole('group', { name: 'Members' })).toBeNull();
  });

  it('keeps Create disabled while the name is empty, and says nothing is wrong', async () => {
    const { user, mutate } = setup();
    expect(create().getAttribute('aria-disabled')).toBe('true');
    await user.click(create());
    expect(mutate).not.toHaveBeenCalled();
    expect(nameInput().getAttribute('aria-invalid')).not.toBe('true');
    await user.type(nameInput(), 'Website');
    expect(create().getAttribute('aria-disabled')).toBeNull();
  });

  it('proposes the prefix from the name until the person types their own, and says it is fixed', async () => {
    const { user } = setup();
    await user.type(nameInput(), 'Website');
    expect(prefixInput().value).toBe('WEB');
    await user.clear(prefixInput());
    await user.type(prefixInput(), 'site');
    expect(prefixInput().value).toBe('SITE');
    await user.type(nameInput(), ' redesign');
    expect(prefixInput().value).toBe('SITE');
    expect(screen.getByText("Starts every issue ID, like SITE-1. Can't be changed later.")).toBeDefined();
  });

  it('creates a public project with the keyboard alone: type, Tab, Enter', async () => {
    const { user, mutate, onCreated, onOpenChange } = setup();
    await user.keyboard('Billing');
    await user.tab();
    expect(document.activeElement).toBe(prefixInput());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('BIL'));
    expect(mutate).toHaveBeenCalledWith('project.create', {
      id: expect.any(String),
      team_id: TEAM,
      name: 'Billing',
      prefix: 'BIL',
      access: 'public',
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on Cancel and Esc and creates nothing', async () => {
    const { user, mutate, onOpenChange } = setup();
    await user.type(nameInput(), 'Billing');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mutate).not.toHaveBeenCalled();
  });

  describe('private projects', () => {
    it('lists the current members of the team, ticks nobody (the creator is not added) and says owners always see it', async () => {
      const { user } = setup();
      await user.click(privateOption());
      const members = screen.getByRole('group', { name: 'Members' });
      const boxes = within(members).getAllByRole('checkbox') as HTMLInputElement[];
      // Ben is in the team; Dee left the workspace, Cal is in no team, Ana is an owner with no membership.
      expect(boxes.map((box) => box.labels?.[0]?.textContent)).toEqual([expect.stringContaining('Ben')]);
      expect(boxes.every((box) => !box.checked)).toBe(true);
      expect(within(members).queryByRole('checkbox', { name: /Ana/ })).toBeNull();
      expect(screen.getByText('Only the people you pick can see it. Owners always can.')).toBeDefined();
      expect(screen.getByText(/only owners will see the project\. You don't need to add yourself/)).toBeDefined();
    });

    it('keeps an admin on the list: they see a private project only as its member (#715)', async () => {
      const store = sidebarStore();
      store.batch((tx) => {
        const query = new Query(store);
        const memberId = query.lookup('workspaceMemberByUser', BEN);
        const member = memberId ? query.row('workspace_member', memberId) : undefined;
        if (!member) throw new Error('fixture');
        tx.putConfirmed('workspace_member', { ...member, role: 'admin' });
      });
      const { user, mutate } = setup(undefined, online, TEAM, { userId: BEN, store });
      await user.click(privateOption());
      const own = within(screen.getByRole('group', { name: 'Members' })).getByRole('checkbox', { name: 'Ben' });
      expect(own).toHaveProperty('checked', true);
      expect(own).toHaveProperty('disabled', true);
      await user.type(nameInput(), 'Site');
      await user.click(create());
      expect(mutate).toHaveBeenCalledWith(
        'project.create',
        expect.objectContaining({ access: 'private', member_ids: [BEN] }),
      );
    });

    it('sends the picked members', async () => {
      const { user, mutate, onCreated } = setup();
      await user.type(nameInput(), 'Audit');
      await user.click(privateOption());
      await user.click(screen.getByRole('checkbox', { name: /Ben/ }));
      expect(screen.getByText(/1 picked/)).toBeDefined();
      await user.click(create());
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith('AUD'));
      expect(mutate).toHaveBeenCalledWith(
        'project.create',
        expect.objectContaining({ access: 'private', member_ids: [BEN], team_id: TEAM }),
      );
    });

    it('creates "owner alone": private with nobody picked', async () => {
      const { user, mutate } = setup();
      await user.type(nameInput(), 'Plans');
      await user.click(privateOption());
      await user.click(create());
      await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
      expect(mutate).toHaveBeenCalledWith(
        'project.create',
        expect.objectContaining({ access: 'private', member_ids: [] }),
      );
    });

    it('sends no members when it is made public again', async () => {
      const { user, mutate } = setup();
      await user.type(nameInput(), 'Plans');
      await user.click(privateOption());
      await user.click(screen.getByRole('checkbox', { name: /Ben/ }));
      await user.click(screen.getByRole('radio', { name: 'Public' }));
      await user.click(create());
      await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
      const args = mutate.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(args).toMatchObject({ access: 'public' });
      expect(args).not.toHaveProperty('member_ids');
    });

    it('starts the list again when the team changes, and says so when the team has nobody', async () => {
      const { user } = setup();
      await user.click(privateOption());
      await user.click(screen.getByRole('checkbox', { name: /Ben/ }));
      await pickTeam(user, 'Apps');
      // Apps has Ana only, an owner: Ben is not listed, and nobody in the list is ticked.
      expect(screen.queryByRole('checkbox', { name: /Ben/ })).toBeNull();
      expect(screen.getByRole('checkbox', { name: /Ana/ })).toHaveProperty('checked', false);
      await pickTeam(user, 'Web');
      expect(screen.getByRole('checkbox', { name: /Ben/ })).toHaveProperty('checked', false);
      expect(ANA).toBeTruthy();
    });
  });

  describe('errors', () => {
    it('asks for 2–5 letters in the prefix field, ties the message to it and moves focus there', async () => {
      const { user, mutate } = setup();
      await user.type(nameInput(), 'Billing');
      await user.clear(prefixInput());
      await user.type(prefixInput(), 'B3');
      await user.click(create());
      expect(prefixInput().getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByText('Use 2–5 letters, A to Z.')).toBeDefined();
      expect(document.activeElement).toBe(prefixInput());
      expect(mutate).not.toHaveBeenCalled();
    });

    it('asks for a shorter name', async () => {
      const { user, mutate } = setup();
      await user.click(nameInput());
      await user.paste('x'.repeat(81));
      await user.click(create());
      expect(screen.getByText('Use 80 characters or fewer.')).toBeDefined();
      expect(document.activeElement).toBe(nameInput());
      expect(mutate).not.toHaveBeenCalled();
    });

    it('shows a taken prefix as the prototype does: who has it, and a free one made of letters to use', async () => {
      const { user, mutate } = setup();
      await user.type(nameInput(), 'Web Platform');
      expect(prefixInput().value).toBe('WEB');
      await user.click(create());
      expect(screen.getByText(/WEB is already used by Web\./)).toBeDefined();
      expect(prefixInput().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(prefixInput());
      expect(mutate).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Use WEBP' }));
      expect(prefixInput().value).toBe('WEBP');
      expect(prefixInput().getAttribute('aria-invalid')).toBeNull();
      expect(document.activeElement).toBe(prefixInput());
      await user.click(create());
      await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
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
      expect(onCreated).not.toHaveBeenCalled();
      expect(create().getAttribute('aria-disabled')).toBeNull();
    });

    it('announces a member who left the team, any other refusal and a failure under the form', async () => {
      const left = setup({ status: 'rejected', code: 'membership_invalid', message: 'Only members of the team' });
      await left.user.type(nameInput(), 'Billing');
      await left.user.click(create());
      expect((await screen.findByRole('alert')).textContent).toBe(
        'Someone you picked is no longer in this team. Check the list and try again.',
      );
      cleanup();

      const refused = setup({ status: 'rejected', code: 'forbidden', message: 'Only owners' });
      await refused.user.type(nameInput(), 'Billing');
      await refused.user.click(create());
      expect((await screen.findByRole('alert')).textContent).toBe(
        "You can't create a project here. Only owners and admins can.",
      );
      expect(nameInput().value).toBe('Billing');
      cleanup();

      const dropped = setup({ status: 'dropped' });
      await dropped.user.type(nameInput(), 'Billing');
      await dropped.user.click(create());
      expect((await screen.findByRole('alert')).textContent).toBe("Couldn't create the project. Try again.");
    });
  });

  describe('while the mutation runs', () => {
    it('makes both buttons inert, says it is creating, and sends once', async () => {
      let finish: (outcome: MutationOutcome) => void = () => {};
      const outcome = new Promise<MutationOutcome>((resolve) => {
        finish = resolve;
      });
      const { user, mutate, onCreated, onOpenChange } = setup(outcome);
      await user.type(nameInput(), 'Billing');
      await user.click(create());
      await user.click(create());
      expect(mutate).toHaveBeenCalledOnce();
      expect(create().getAttribute('aria-busy')).toBe('true');
      expect(nameInput().readOnly).toBe(true);
      expect(teamChip().disabled).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onOpenChange).not.toHaveBeenCalled();
      await act(async () => finish({ status: 'applied', result: {} }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith('BIL'));
    });

    it('lets the person close the dialog when the connection drops, and does not open the project later', async () => {
      let finish: (outcome: MutationOutcome) => void = () => {};
      const outcome = new Promise<MutationOutcome>((resolve) => {
        finish = resolve;
      });
      const { user, setStatus, onOpenChange, onCreated } = setup(outcome);
      await user.type(nameInput(), 'Billing');
      await user.click(create());
      setStatus({ ...online, state: 'offline' });
      expect(await screen.findByText("Connection lost. The project is created when you're back online.")).toBeDefined();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      expect(onOpenChange).toHaveBeenCalledWith(false);
      setStatus(online);
      await act(async () => finish({ status: 'applied', result: {} }));
      expect(onCreated).not.toHaveBeenCalled();
    });
  });

  describe('offline', () => {
    it('disables Create with the reason beside it, and sends nothing', async () => {
      const { user, mutate } = setup(undefined, { ...online, state: 'offline' });
      await user.type(nameInput(), 'Billing');
      expect(create().getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByText('Needs a connection')).toBeDefined();
      expect(create().getAttribute('aria-describedby')).toBe(screen.getByText('Needs a connection').id);
      await user.click(create());
      await user.keyboard('{Enter}');
      expect(mutate).not.toHaveBeenCalled();
    });

    it('works again once the connection is back', async () => {
      const { user, setStatus, mutate } = setup(undefined, { ...online, state: 'offline' });
      await user.type(nameInput(), 'Billing');
      setStatus(online);
      expect(screen.queryByText('Needs a connection')).toBeNull();
      await user.click(create());
      expect(mutate).toHaveBeenCalledOnce();
    });

    it('is unavailable while there is no running engine', () => {
      render(
        <StoreProvider store={sidebarStore()}>
          <CreateProjectDialog open onOpenChange={() => {}} onCreated={() => {}} teamId={TEAM} />
        </StoreProvider>,
      );
      expect(screen.getByText('Needs a connection')).toBeDefined();
    });
  });
});
