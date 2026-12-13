// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id } from '../lib/local-db/testing';
import { ISSUE, SECURITY_ISSUE } from '../lib/store/issue-fixture';
import { ANA, BEN, CAL } from '../lib/store/sidebar-fixture';
import { AssigneePicker } from './assignee-picker';
import { fakeEngine, openWithKeyboard, optionTexts, renderPicker } from './issue-picker-testing';

const picker = (issueId: string) => (
  <AssigneePicker issueId={issueId} trigger={<button type="button">Assignee</button>} />
);
const list = () => screen.getByRole('listbox', { name: 'Assign to' });
const said = () => getAnnouncements().map((entry) => entry.text);

describe('AssigneePicker', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('lists "Assign to me" first, then Unassigned, then the people who can see the project, by name', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Assignee');
    // Cal is in no team and Dee left: neither can see Triage.
    expect(optionTexts(list())).toEqual(['Assign to me', 'Unassigned', 'Ana', 'Ben']);
    expect(screen.getByRole('option', { name: 'Ben' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option', { name: 'Ana' }).getAttribute('aria-selected')).toBe('false');
  });

  it('lists only the people who can see a private project', async () => {
    const { user } = renderPicker(picker, { issueId: SECURITY_ISSUE });
    await openWithKeyboard(user, 'Assignee');
    // Owners and the project's members who are in the team; Dee is a member row but left.
    expect(optionTexts(list())).toEqual(['Assign to me', 'Unassigned', 'Ana', 'Ben']);
    expect(screen.queryByRole('option', { name: 'Cal' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Dee' })).toBeNull();
  });

  it('assigns to me with the keyboard alone', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, issueId: SECURITY_ISSUE });
    await openWithKeyboard(user, 'Assignee');
    await user.keyboard('assign{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: SECURITY_ISSUE, assignee_id: ANA });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Assignee' }));
  });

  it('filters by name or email and assigns that person', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, issueId: SECURITY_ISSUE });
    await openWithKeyboard(user, 'Assignee');
    await user.keyboard('ben@');
    expect(optionTexts(list())).toEqual(['Ben']);
    await user.keyboard('{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: SECURITY_ISSUE, assignee_id: BEN });
  });

  it('unassigns with Unassigned', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Assignee');
    await user.keyboard('unas{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: null });
  });

  it('announces who the issue is assigned to', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, issueId: SECURITY_ISSUE });
    await openWithKeyboard(user, 'Assignee');
    await user.keyboard('ana{Enter}');
    expect(said()).toEqual(['Assigned to Ana']);
  });

  it('announces "Unassigned" when the assignee is taken off', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Assignee');
    await user.keyboard('unas{Enter}');
    expect(said()).toEqual(['Unassigned']);
  });

  it('sends nothing when the current assignee is picked again', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Assignee');
    await user.keyboard('ben{Enter}');
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('checks Unassigned for an issue nobody has', async () => {
    const { user } = renderPicker(picker, { issueId: SECURITY_ISSUE });
    await openWithKeyboard(user, 'Assignee');
    expect(screen.getByRole('option', { name: 'Unassigned' }).getAttribute('aria-selected')).toBe('true');
  });

  it('disables "Assign to me" when the issue is already yours', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine, userId: BEN });
    await openWithKeyboard(user, 'Assignee');
    expect(screen.getByRole('option', { name: /Assign to me/ }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('option', { name: 'Ben' }).getAttribute('aria-selected')).toBe('true');
  });

  it('leaves out "Assign to me" for someone who cannot see the project', async () => {
    const { user } = renderPicker(picker, { userId: CAL });
    await openWithKeyboard(user, 'Assignee');
    expect(optionTexts(list())).toEqual(['Unassigned', 'Ana', 'Ben']);
    expect(id('a3')).toBe(CAL);
  });
});
