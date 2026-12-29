// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { ISSUE } from '../lib/store/issue-fixture';
import { fakeEngine, openWithKeyboard, optionTexts, renderPicker } from './issue-picker-testing';
import { StatusPicker } from './status-picker';

const picker = (issueId: string) => <StatusPicker issueId={issueId} trigger={<button type="button">Status</button>} />;
const list = () => screen.getByRole('listbox', { name: 'Change status' });
const said = () => getAnnouncements().map((entry) => entry.text);

describe('StatusPicker', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('lists the six statuses in workflow order and checks the current one', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Status');
    expect(optionTexts(list())).toEqual(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled']);
    expect(within(screen.getByRole('option', { name: 'Todo' })).getByRole('img', { hidden: true })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Todo' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: 'Done' }).getAttribute('aria-selected')).toBe('false');
  });

  it('opens, filters and commits with the keyboard alone', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Status');
    await user.keyboard('prog');
    expect(optionTexts(list())).toEqual(['In Progress']);
    await user.keyboard('{Enter}');
    expect(fake.mutate).toHaveBeenCalledTimes(1);
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: ISSUE, status: 'in_progress' });
    // It closes on a pick and gives focus back to its button.
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Status' }));
  });

  it('announces the accepted change politely', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Status');
    await user.keyboard('done{Enter}');
    expect(said()).toEqual(['Status set to Done']);
  });

  it('announces nothing for a pick that changes nothing', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Status');
    await user.keyboard('todo{Enter}');
    expect(said()).toEqual([]);
  });

  it('announces nothing when the change was not sent', async () => {
    const { user } = renderPicker(picker, { engine: null });
    await user.click(screen.getByRole('button', { name: 'Status' }));
    expect(said()).toEqual([]);
  });

  it('moves with the arrows and commits the highlighted status', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Status');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: ISSUE, status: 'in_review' });
  });

  it('sends nothing when the current status is picked again', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Status');
    await user.keyboard('todo{Enter}');
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('shows "No results" for a filter nothing matches', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Status');
    await user.keyboard('zzz');
    expect(screen.getByRole('status').textContent).toBe('No results');
  });

  it('does not open while sync is not running (the copy is read-only)', async () => {
    const { user } = renderPicker(picker, { engine: null });
    await user.click(screen.getByRole('button', { name: 'Status' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('renders only its trigger for an issue the local copy does not hold', () => {
    renderPicker(picker, { issueId: 'missing' });
    expect(screen.getByRole('button', { name: 'Status' })).toBeTruthy();
  });
});
