// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { ISSUE } from '../lib/store/issue-fixture';
import { fakeEngine, openWithKeyboard, optionTexts, renderPicker } from './issue-picker-testing';
import { PriorityPicker } from './priority-picker';

const picker = (issueId: string) => (
  <PriorityPicker issueId={issueId} trigger={<button type="button">Priority</button>} />
);
const list = () => screen.getByRole('listbox', { name: 'Change priority' });
const said = () => getAnnouncements().map((entry) => entry.text);

describe('PriorityPicker', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('lists Urgent to No priority and checks the current one', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Priority');
    expect(optionTexts(list())).toEqual(['Urgent', 'High', 'Medium', 'Low', 'No priority']);
    expect(screen.getByRole('option', { name: 'Medium' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: 'Low' }).getAttribute('aria-selected')).toBe('false');
  });

  it('opens, filters and commits with the keyboard alone', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Priority');
    await user.keyboard('urg');
    expect(optionTexts(list())).toEqual(['Urgent']);
    await user.keyboard('{Enter}');
    expect(fake.mutate).toHaveBeenCalledTimes(1);
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_priority', { issue_id: ISSUE, priority: 'urgent' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Priority' }));
  });

  it('announces the accepted change politely', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Priority');
    await user.keyboard('high{Enter}');
    expect(said()).toEqual(['Priority set to High']);
  });

  it('moves with the arrows and commits the highlighted priority', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Priority');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_priority', { issue_id: ISSUE, priority: 'none' });
  });

  it('sends nothing when the current priority is picked again', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Priority');
    await user.keyboard('medium{Enter}');
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('shows "No results" for a filter nothing matches', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Priority');
    await user.keyboard('zzz');
    expect(screen.getByRole('status').textContent).toBe('No results');
  });

  it('does not open while sync is not running (the copy is read-only)', async () => {
    const { user } = renderPicker(picker, { engine: null });
    await user.click(screen.getByRole('button', { name: 'Priority' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('renders only its trigger for an issue the local copy does not hold', () => {
    renderPicker(picker, { issueId: 'missing' });
    expect(screen.getByRole('button', { name: 'Priority' })).toBeTruthy();
  });
});
