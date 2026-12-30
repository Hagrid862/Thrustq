// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows } from '../lib/local-db/testing';
import { LOGIN, listRows, listStore } from '../lib/store/list-fixture';
import { BEN, CAL } from '../lib/store/sidebar-fixture';
import { isChecked } from '../lib/testing/checked';
import { setViewportWidth } from '../lib/testing/viewport';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { MyIssuesView } from './my-issues-view';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

// #704: the "Created", "Subscribed" and "Activity" tabs.

function open(userId = BEN, store = listStore()) {
  render(
    <ListProviders store={store} userId={userId} engine={fakeEngine(pulled)}>
      <CommandMenuProvider>
        <MyIssuesView workspace="acme" />
      </CommandMenuProvider>
    </ListProviders>,
  );
  return userEvent.setup();
}

const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);
const tab = (name: string) => screen.getByRole('radio', { name });

const created = () =>
  listStore({ issue: listRows.issue.map((issue) => (issue.id === LOGIN ? { ...issue, creator_id: CAL } : issue)) });

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/acme/my-issues');
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the tabs of My issues (#704)', () => {
  it('starts on Assigned and names another one in the address, keeping the rest of it', async () => {
    window.history.replaceState(null, '', '/acme/my-issues?priority=urgent');
    const user = open(CAL, created());
    expect(isChecked(tab('Assigned'))).toBe(true);
    await user.click(tab('Created'));
    expect(window.location.search).toBe('?priority=urgent&tab=created');
    await user.click(tab('Assigned'));
    expect(window.location.search).toBe('?priority=urgent');
  });

  it('lists what the person created on the tab the address names', () => {
    window.history.replaceState(null, '', '/acme/my-issues?tab=created');
    open(CAL, created());
    expect(isChecked(tab('Created'))).toBe(true);
    expect(rowTitles()).toEqual(['Fix the login']);
  });

  it('says what each empty tab is for', async () => {
    // Ben made nothing, and here has nothing assigned either.
    const user = open(BEN, listStore({ issue: listRows.issue.map((issue) => ({ ...issue, assignee_id: null })) }));
    await user.click(tab('Created'));
    expect(screen.getByText('You haven’t created an issue yet.')).toBeTruthy();
    await user.click(tab('Subscribed'));
    expect(screen.getByText('You aren’t subscribed to any issue.')).toBeTruthy();
    await user.click(tab('Activity'));
    expect(screen.getByText('Issues you change or comment on show here.')).toBeTruthy();
  });

  it('lists under Activity what the person commented on', async () => {
    const user = open(CAL, listStore({ comment: [{ ...rows.comment(id('c1'), LOGIN), author_id: CAL }] }));
    await user.click(tab('Activity'));
    expect(rowTitles()).toEqual(['Fix the login']);
  });
});
