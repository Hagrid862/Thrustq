// @vitest-environment jsdom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { BUG, DOCS, FEATURE, ISSUE } from '../lib/store/issue-fixture';
import { toast } from '../lib/toast';
import { fakeEngine, OFFLINE, openWithKeyboard, optionTexts, renderPicker } from './issue-picker-testing';
import { LabelsPicker } from './labels-picker';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const picker = (issueId: string) => <LabelsPicker issueId={issueId} trigger={<button type="button">Labels</button>} />;
const list = () => screen.getByRole('listbox', { name: 'Add labels' });
const said = () => getAnnouncements().map((entry) => entry.text);

describe('LabelsPicker', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('lists the labels of the workspace by name, multi-select, and checks the ones on the issue', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Labels');
    expect(optionTexts(list())).toEqual(['Bug', 'Docs', 'Feature']);
    expect(list().getAttribute('aria-multiselectable')).toBe('true');
    expect(screen.getByRole('option', { name: 'Bug' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: 'Docs' }).getAttribute('aria-selected')).toBe('false');
  });

  it('toggles a label on with the keyboard alone and stays open', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('feat{Enter}');
    expect(fake.mutate).toHaveBeenCalledTimes(1);
    expect(fake.mutate).toHaveBeenCalledWith('issue.add_label', { issue_id: ISSUE, label_id: FEATURE });
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('announces every label the issue has after a label is added, once', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('feat{Enter}');
    expect(said()).toEqual(['Labels: Bug, Feature']);
  });

  it('announces "Labels: none" after the last label is removed', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('bug{Enter}');
    expect(said()).toEqual(['Labels: none']);
  });

  it('toggles a label off, one removal and no replaced set', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('bug{Enter}');
    expect(fake.mutate).toHaveBeenCalledTimes(1);
    expect(fake.mutate).toHaveBeenCalledWith('issue.remove_label', { issue_id: ISSUE, label_id: BUG });
  });

  it('closes with Esc and gives focus back to its button', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Labels' }));
  });

  it('offers to create a label from the typed text, makes it, then puts it on the issue', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('Needs design');
    expect(optionTexts(list())).toEqual(['Create label “Needs design”']);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(fake.mutate).toHaveBeenCalledTimes(2));
    const [create, add] = fake.mutate.mock.calls;
    expect(create?.[0]).toBe('label.create');
    expect(create?.[1]).toMatchObject({ name: 'Needs design', color: 'orange' });
    const created = (create?.[1] as { id: string } | undefined)?.id;
    expect(created).toBeTruthy();
    expect(add).toEqual(['issue.add_label', { issue_id: ISSUE, label_id: created }]);
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('does not offer "Create label" while a label matches, so the existing one is picked', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('docs');
    expect(optionTexts(list())).toEqual(['Docs']);
    expect(DOCS).toBeTruthy();
  });

  it('disables "Create label" offline with "Needs a connection", and still applies existing labels', async () => {
    const fake = fakeEngine(undefined, OFFLINE);
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('Brand new');
    const row = screen.getByText('Create label “Brand new”').closest('[role="option"]');
    expect(row?.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Needs a connection')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(fake.mutate).not.toHaveBeenCalled();
    await user.clear(screen.getByRole('combobox'));
    await user.keyboard('feat{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.add_label', { issue_id: ISSUE, label_id: FEATURE });
  });

  it('disables "Create label" on a sync error too, as the indicator shows it as offline', async () => {
    const fake = fakeEngine(undefined, { ...OFFLINE, state: 'error' });
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('Brand new');
    const row = screen.getByText('Create label “Brand new”').closest('[role="option"]');
    expect(row?.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('Needs a connection')).toBeTruthy();
  });

  it('says so when the name is taken, and does not put anything on the issue', async () => {
    const fake = fakeEngine((name) =>
      name === 'label.create'
        ? { status: 'rejected', code: 'label_name_taken', message: 'taken' }
        : { status: 'applied', result: {} },
    );
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('Zebra{Enter}');
    await waitFor(() => expect(toast).toHaveBeenCalledWith('A label named “Zebra” already exists.'));
    expect(fake.mutate).toHaveBeenCalledTimes(1);
  });

  it('refuses a name over 80 characters without sending it', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Labels');
    await user.keyboard('x'.repeat(81));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Use 80 characters or fewer.'));
    expect(fake.mutate).not.toHaveBeenCalled();
  });
});
