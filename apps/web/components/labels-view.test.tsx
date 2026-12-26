// @vitest-environment jsdom
/** The labels page of #697: groups, counts, and who may make, edit, merge and delete. */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, DOCS, FEATURE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncStatus } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeEngine, OFFLINE, optionTexts, renderPicker } from './issue-picker-testing';
import { LabelsPicker } from './labels-picker';
import { LabelsView } from './labels-view';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const GROUP = id('c9');
const groupRow = (): SyncRow<'label'> => ({
  ...(issueRows.label[0] as SyncRow<'label'>),
  id: GROUP,
  name: 'Type',
  color: 'purple',
  is_group: true,
});

function show({
  userId = ANA,
  status,
  answer,
}: {
  userId?: string;
  status?: SyncStatus;
  answer?: MutationOutcome;
} = {}) {
  const { engine, mutate } = fakeEngine(answer, status);
  const store = new Store();
  store.batch((tx) => {
    const label = issueRows.label.map((row) => (row.id === BUG ? { ...row, parent_id: GROUP } : row));
    const group = groupRow();
    tx.replaceConfirmed({ ...issueRows, label: [...label, group] });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <LabelsView />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user: userEvent.setup(), mutate };
}

const menuOf = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  return screen.findByRole('menu');
};

const itemNames = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent);

afterEach(cleanup);

describe('a label group in the labels picker', () => {
  it('has no row of its own, and its labels carry its name', async () => {
    const store = new Store();
    store.batch((tx) => {
      const label = issueRows.label.map((row) => (row.id === DOCS ? { ...row, parent_id: GROUP } : row));
      const group = groupRow();
      tx.replaceConfirmed({ ...issueRows, label: [...label, group] });
      tx.setStatus('ready');
    });
    const { user } = renderPicker(
      (issueId) => <LabelsPicker issueId={issueId} trigger={<button type="button">Labels</button>} />,
      { store },
    );
    await user.click(screen.getByRole('button', { name: 'Labels' }));
    expect(optionTexts(await screen.findByRole('listbox'))).toEqual(['Bug', 'Feature', 'Type / Docs']);
  });
});

describe('the labels page', () => {
  it('lists a group with its labels and how many issues have each', () => {
    show();
    const group = screen.getByRole('region', { name: 'Group Type' });
    expect(within(group).getByRole('listitem').textContent).toContain('Bug');
    expect(within(group).getByRole('listitem').textContent).toContain('1 issue');
    const others = screen.getByRole('list', { name: 'Labels in no group' });
    expect(within(others).getAllByRole('listitem')).toHaveLength(2);
    expect(others.textContent).toContain('0 issues');
  });

  it('gives an owner merge and delete, and a member only edit', async () => {
    const owner = show();
    expect(itemNames(await menuOf(owner.user, 'Docs'))).toEqual(['Edit…', 'Merge into…', 'Delete…']);
    cleanup();
    const member = show({ userId: BEN });
    expect(itemNames(await menuOf(member.user, 'Docs'))).toEqual(['Edit…']);
  });

  it('makes a label and a group', async () => {
    const { user, mutate } = show();
    await user.click(screen.getByRole('button', { name: 'New label' }));
    const dialog = await screen.findByRole('dialog', { name: 'New label' });
    await user.type(within(dialog).getByLabelText('Name'), '  Perf ');
    await user.click(within(dialog).getByRole('button', { name: 'Create label' }));
    expect(mutate).toHaveBeenLastCalledWith('label.create', expect.objectContaining({ name: 'Perf' }));

    await user.click(screen.getByRole('button', { name: 'New group' }));
    const groupDialog = await screen.findByRole('dialog', { name: 'New group' });
    await user.type(within(groupDialog).getByLabelText('Name'), 'Area');
    await user.click(within(groupDialog).getByRole('button', { name: 'Create group' }));
    expect(mutate).toHaveBeenLastCalledWith('label.create', expect.objectContaining({ name: 'Area', is_group: true }));
  });

  it('sends only what was changed, and keeps the dialog open with the reason when refused', async () => {
    const { user, mutate } = show({ answer: { status: 'rejected', code: 'label_name_taken' } as MutationOutcome });
    await user.click(within(await menuOf(user, 'Docs')).getByRole('menuitem', { name: 'Edit…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit label' });
    const name = within(dialog).getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Feature');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(mutate).toHaveBeenCalledWith('label.update', { label_id: DOCS, name: 'Feature' });
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'A label or group with this name already exists.',
    );
  });

  it('merges one label into another', async () => {
    const { user, mutate } = show();
    await user.click(within(await menuOf(user, 'Docs')).getByRole('menuitem', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Merge “Docs”' });
    await user.click(within(dialog).getByRole('button', { name: 'Into: choose a label' }));
    const list = await screen.findByRole('listbox');
    expect(within(list).getAllByRole('option')).toHaveLength(2);
    await user.click(within(list).getByRole('option', { name: 'Feature' }));
    await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
    expect(mutate).toHaveBeenCalledWith('label.merge', { label_id: DOCS, into_label_id: FEATURE });
  });

  it('asks before deleting', async () => {
    const { user, mutate } = show();
    await user.click(within(await menuOf(user, 'Docs')).getByRole('menuitem', { name: 'Delete…' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete “Docs”?' });
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete label' }));
    expect(mutate).toHaveBeenCalledWith('label.delete', { label_id: DOCS });
  });

  it.each(['Edit…', 'Delete…'])('gives focus back to the row’s "⋯" after Cancel on %s', async (item) => {
    const { user } = show();
    await user.click(within(await menuOf(user, 'Docs')).getByRole('menuitem', { name: item }));
    const dialog = await screen.findByRole(item === 'Delete…' ? 'alertdialog' : 'dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Actions for Docs' })));
  });

  it('changes nothing without a connection', async () => {
    const { user, mutate } = show({ status: OFFLINE });
    await user.click(screen.getByRole('button', { name: 'New label' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const menu = await menuOf(user, 'Docs');
    for (const item of within(menu).getAllByRole('menuitem')) expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe('the labels page by role (#715)', () => {
  const showAs = (role: 'admin' | 'guest') => {
    const { engine } = fakeEngine();
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        workspace_member: issueRows.workspace_member.map((row) => (row.user_id === BEN ? { ...row, role } : row)),
      });
      tx.setStatus('ready');
    });
    render(
      <StoreProvider store={store}>
        <SyncIdentityProvider value={{ userId: BEN, workspaceId: id('1') }}>
          <SyncEngineProvider value={engine}>
            <LabelsView />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
    return userEvent.setup();
  };

  it('lets an admin merge and delete', async () => {
    const user = showAs('admin');
    const [first] = screen.getAllByRole('button', { name: /^Actions for/ });
    await user.click(first as HTMLElement);
    expect(itemNames(await screen.findByRole('menu'))).toEqual(['Edit…', 'Merge into…', 'Delete…']);
  });

  it('gives a guest the list and nothing to change it with', () => {
    showAs('guest');
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New label' })).toBeNull();
  });
});
