// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft } from '../lib/issue/create-issue';
import { id, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { clearToasts } from '../lib/toast';
import { CreateIssueDialog } from './create-issue-dialog';
import { fakeEngine } from './issue-picker-testing';

// #702: the due date, the parent and the relations of the create issue form, and "Create more".

function setup() {
  const fake = fakeEngine({ status: 'applied', result: { number: 43 } });
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  const store = issueStore();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <CreateIssueDialog open onOpenChange={onOpenChange} initial={emptyDraft(WEB)} onOpenIssue={vi.fn()} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { ...fake, user, onOpenChange, store };
}

const dialog = () => screen.getByRole('dialog', { name: 'Create issue' });
const chip = (name: RegExp | string) => within(dialog()).getByRole('button', { name });
const title = () => screen.getByRole('textbox', { name: 'Issue title' }) as HTMLInputElement;

async function full(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(title(), text);
  await user.click(chip(/^Add details/));
}

async function choose(user: ReturnType<typeof userEvent.setup>, button: RegExp, picker: string, typed: string) {
  await user.click(chip(button));
  await findPicker(picker);
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
  await user.keyboard(`${typed}{Enter}`);
}

describe('CreateIssueDialog: due date, parent, relations, create more', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 23, 12));
  });
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    clearToasts();
  });

  it('takes a typed due date and a parent into the new issue', async () => {
    const { user, mutate } = setup();
    await full(user, 'Plan');
    await choose(user, /^Due date: none/, 'Set due date', 'dec 31');
    expect(chip('Due date: Dec 31')).toBeTruthy();
    await choose(user, /^Parent: none/, 'Set parent', 'WEB-42');
    expect(chip(/^Parent: WEB-42/)).toBeTruthy();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        'issue.create',
        expect.objectContaining({ title: 'Plan', due_date: '2026-12-31', parent_id: ISSUE }),
      ),
    );
  });

  it('adds the relations once the issue exists, and gives a duplicate its status', async () => {
    const { user, mutate } = setup();
    await full(user, 'Same bug again');
    await user.click(chip('Relation'));
    await findPicker('Add relation');
    await user.keyboard('duplicate{Enter}');
    await findPicker('Duplicate of');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('WEB-42{Enter}');
    expect(chip('Duplicate of WEB-42, remove relation')).toBeTruthy();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    const [create, relation] = mutate.mock.calls;
    expect(create?.[1]).toMatchObject({ status: 'duplicate' });
    expect(relation).toEqual([
      'issue_relation.add',
      { issue_id: create?.[1].id, related_issue_id: ISSUE, type: 'duplicate_of' },
    ]);
  });

  it('takes a relation off again by its chip', async () => {
    const { user, mutate } = setup();
    await full(user, 'Related');
    await user.click(chip('Relation'));
    await findPicker('Add relation');
    await user.keyboard('relate{Enter}');
    await findPicker('Related to');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('WEB-42{Enter}');
    await user.click(chip('Related to WEB-42, remove relation'));
    await user.click(chip(/^Create issue/));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  });

  it('says that a parent which got a parent of its own meanwhile is taken off, before anything is sent', async () => {
    const { user, mutate, store } = setup();
    await full(user, 'Child');
    await choose(user, /^Parent: none/, 'Set parent', 'WEB-42');
    const parent = store.row('issue', ISSUE);
    if (!parent) throw new Error('no parent');
    act(() => store.batch((tx) => tx.putConfirmed('issue', { ...parent, parent_id: id('998') })));
    await user.click(chip(/^Create issue/));
    expect(within(dialog()).getByText(/The parent was removed/)).toBeTruthy();
    expect(chip('Parent: none')).toBeTruthy();
    expect(title().value).toBe('Child');
    expect(mutate).not.toHaveBeenCalled();
    await user.click(chip(/^Create issue/));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(mutate.mock.calls[0]?.[1]).not.toHaveProperty('parent_id');
  });

  it('stays open with "Create more", keeping the properties and clearing what was that issue', async () => {
    const { user, mutate, onOpenChange } = setup();
    await full(user, 'First');
    await choose(user, /^Due date: none/, 'Set due date', 'tomorrow');
    await user.click(within(dialog()).getByRole('switch', { name: 'Create more' }));
    await user.click(chip(/^Create issue/));
    await waitFor(() => expect(title().value).toBe(''));
    expect(document.activeElement).toBe(title());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(chip('Due date: Dec 24')).toBeTruthy();
    await user.type(title(), 'Second{Control>}{Enter}{/Control}');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls[1]?.[1]).toMatchObject({ title: 'Second', due_date: '2026-12-24' });
  });
});
