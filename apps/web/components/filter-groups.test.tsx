// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { id, rows, TEAM } from '../lib/local-db/testing';
import { KEYS, LOGIN, listStore } from '../lib/store/list-fixture';
import { BEN } from '../lib/store/sidebar-fixture';
import { chooseOption, typeDay } from '../lib/testing/fields';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { TeamView } from './team-view';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

/** "Rotate keys" blocks "Fix the login". */
const store = () => listStore({ issue_relation: [rows.issueRelation(id('e9'), KEYS, LOGIN)] });

function open(search = '') {
  window.history.replaceState(null, '', `/acme/team${search}`);
  render(
    <ListProviders store={store()} userId={BEN} engine={fakeEngine(pulled)}>
      <TeamView workspace="acme" teamId={TEAM} />
    </ListProviders>,
  );
  return userEvent.setup();
}

const toggle = () => within(screen.getByRole('banner')).getByRole('button', { name: /^Filter/ });
const panel = () => screen.getByRole('complementary', { name: 'Filters' });
const dialog = () => screen.getByRole('dialog', { name: 'Filter groups' });
const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent ?? '');
const titles = (...wanted: string[]) =>
  expect(rowTitles().map((text) => wanted.find((title) => text.includes(title)) ?? text)).toEqual(wanted);
/** Ticks `value` in the values popover of one condition. */
async function choose(user: ReturnType<typeof userEvent.setup>, field: RegExp, value: string) {
  await chooseOption(user, within(dialog()).getByRole('combobox', { name: field }), value);
  await user.keyboard('{Escape}');
}

beforeEach(() => {
  window.localStorage.clear();
  resetCollapsedForTests();
  resetAnnouncements();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('the filter groups dialog', () => {
  it('builds "A or B", narrows the list, shows a chip for it and takes it out again', async () => {
    const user = open();
    await user.click(toggle());
    await user.click(within(panel()).getByRole('button', { name: 'Add filter group' }));
    await screen.findByRole('dialog', { name: 'Filter groups' }); // The dialog's code is loaded on first use.
    await choose(user, /^Status values/, 'In Progress');
    await user.click(within(dialog()).getByRole('button', { name: 'Add condition' }));
    await chooseOption(
      user,
      within(dialog()).getByRole('combobox', { name: 'Group 1, condition 2: field' }),
      'Relation',
    );
    await choose(user, /^Relation values/, 'Blocking');
    await user.click(within(dialog()).getByRole('button', { name: 'Apply' }));

    titles('Fix the login', 'Rotate keys');
    expect(new URLSearchParams(window.location.search).getAll('g')).toHaveLength(1);
    expect(screen.getByRole('list', { name: 'Filters' }).textContent).toContain('Status: In Progress or');
    expect(within(panel()).getByRole('button', { name: 'Edit filter groups (1)' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Remove Group filter' }));
    expect(window.location.search).toBe('');
    expect(rowTitles().length).toBeGreaterThan(2);
  });

  it('keeps the text typed for “Contains” when the field is left without Enter', async () => {
    const user = open();
    await user.click(toggle());
    await user.click(within(panel()).getByRole('button', { name: 'Add filter group' }));
    await screen.findByRole('dialog', { name: 'Filter groups' });
    await chooseOption(
      user,
      within(dialog()).getByRole('combobox', { name: 'Group 1, condition 1: field' }),
      'Content',
    );
    const type = (text: string) =>
      user.type(within(dialog()).getByRole('textbox', { name: 'Title or description contains' }), text);
    await type('rotate');
    await user.tab();
    expect(within(dialog()).getByRole('button', { name: 'Remove rotate' })).toBeTruthy();
    // Straight to “Apply”, with the text still in the field.
    await type('login');
    await user.click(within(dialog()).getByRole('button', { name: 'Apply' }));
    expect(new URLSearchParams(window.location.search).get('g')).toContain('["rotate","login"]');
  });

  it('opens with the groups of the address, and Cancel keeps them', async () => {
    const group = {
      match: 'all',
      conditions: [{ field: 'relation', op: 'is_any_of', values: ['blocked'] }],
      groups: [{ match: 'any', conditions: [{ field: 'status', op: 'is_any_of', values: ['in_progress'] }] }],
    };
    const user = open(`?g=${encodeURIComponent(JSON.stringify(group))}`);
    titles('Fix the login');
    await user.click(toggle());
    await user.click(within(panel()).getByRole('button', { name: 'Edit filter groups (1)' }));
    await screen.findByRole('dialog', { name: 'Filter groups' });
    expect(within(dialog()).getByRole('combobox', { name: 'Relation values' }).textContent).toContain('Blocked');
    expect(within(dialog()).getByRole('combobox', { name: 'Status values' }).textContent).toContain('In Progress');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove group 1' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    titles('Fix the login');
  });

  it('moves focus to the group left over when the first one is removed', async () => {
    const group = (status: string) =>
      encodeURIComponent(
        JSON.stringify({ match: 'all', conditions: [{ field: 'status', op: 'is_any_of', values: [status] }] }),
      );
    const user = open(`?g=${group('in_progress')}&g=${group('todo')}&match=any`);
    const [first] = screen.getAllByRole('button', { name: 'Remove Group filter' });
    await user.click(first as HTMLElement);

    expect(new URLSearchParams(window.location.search).getAll('g')).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Group filter' }));
  });

  it('takes a custom range of dates in a section of the panel', async () => {
    const user = open();
    await user.click(toggle());
    await user.click(within(panel()).getByRole('button', { name: 'Created' }));
    await typeDay(user, within(panel()).getByRole('combobox', { name: 'Created from' }), 'January 1, 2999');
    expect(rowTitles()).toEqual([]);
    expect(new URLSearchParams(window.location.search).get('f')).toBe('created:in:2999-01-01..');
    await typeDay(user, within(panel()).getByRole('combobox', { name: 'Created to' }), 'January 1, 2000');
    expect(within(panel()).getByText('“To” is before “From”.')).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get('f')).toBe('created:in:2999-01-01..');
    await typeDay(user, within(panel()).getByRole('combobox', { name: 'Created from' }), '');
    expect(new URLSearchParams(window.location.search).get('f')).toBe('created:in:..2000-01-01');
  });
});
