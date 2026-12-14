// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { resetCollapsedForTests } from '../lib/filters/panel-sections';
import { id, rows, TEAM } from '../lib/local-db/testing';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { LOGIN, listStore } from '../lib/store/list-fixture';
import { ANA, BEN, OTHER_TEAM } from '../lib/store/sidebar-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';
import { MyIssuesView } from './my-issues-view';
import { ProjectView } from './project-view';
import { TeamView } from './team-view';

vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));
vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

/** Ben's Login issue carries the Bug label, so a label filter has something to find. */
const store = () =>
  listStore({ label: issueRows.label, issue_label: [{ ...rows.issueLabel(id('f2'), LOGIN), label_id: BUG }] });

function open(view: 'team' | 'project' | 'mine', { userId = BEN, teamId = TEAM } = {}) {
  render(
    <ListProviders store={store()} userId={userId} engine={fakeEngine(pulled)}>
      {view === 'team' ? (
        <TeamView workspace="acme" teamId={teamId} />
      ) : view === 'project' ? (
        <ProjectView workspace="acme" prefix="WEB" />
      ) : (
        <MyIssuesView workspace="acme" />
      )}
    </ListProviders>,
  );
  return userEvent.setup();
}

const toggle = () => within(screen.getByRole('banner')).getByRole('button', { name: /^Filter/ });
// The bar: the list of chips and what sits beside it, "+n" and "+ Filter".
const bar = () => within(screen.getByRole('list', { name: 'Filters' }).parentElement as HTMLElement);
const panel = () => screen.getByRole('complementary', { name: 'Filters' });
const header = (name: string) => within(panel()).getByRole('button', { name });
const rowTitles = () =>
  within(screen.getByRole('main'))
    .queryAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => {
  window.history.replaceState(null, '', '/acme/team');
  window.localStorage.clear();
  resetCollapsedForTests();
  resetAnnouncements();
  setViewportWidth(1440);
});
afterEach(cleanup);

describe('any or all, "is not" and "No label" in the panel', () => {
  const group = (name: string) => within(panel()).getByRole('group', { name });
  const box = (section: string, name: string) =>
    within(group(section)).getByRole('checkbox', { name }) as HTMLInputElement;
  const radio = (name: string) => within(panel()).getByRole('radio', { name }) as HTMLInputElement;
  const sectionRadio = (section: string, name: 'is' | 'is not') =>
    within(group(section)).getByRole('radio', { name }) as HTMLInputElement;
  const chips = () =>
    within(screen.getByRole('list', { name: 'Filters' }))
      .queryAllByRole('listitem')
      .map((li) => li.querySelector('button')?.textContent);
  const search = () => decodeURIComponent(window.location.search);
  const said = () => getAnnouncements().map((line) => line.text);

  it('matches all by default, and "Match any" widens the result: any condition is enough', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(radio('Match all').checked).toBe(true);
    await user.click(box('Status', 'Todo'));
    const todo = rowTitles();
    await user.click(header('Assignee'));
    await user.click(box('Assignee', 'No assignee'));
    // All of them: a Todo issue nobody has.
    expect(rowTitles()).toEqual(todo.filter((title) => title === 'Pick a font'));
    await user.click(radio('Match any'));
    expect(window.location.search).toContain('match=any');
    expect(rowTitles().sort()).toEqual([...new Set([...todo, 'Pick a font'])].sort());
    await user.click(radio('Match all'));
    expect(window.location.search).not.toContain('match');
    expect(rowTitles()).toEqual(todo.filter((title) => title === 'Pick a font'));
  });

  it('is operable by keyboard: Match any with the arrow keys, then a status with Space', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(document.activeElement).toBe(header('Status'));
    // The switch is the stop before the first header: Shift+Tab reaches the chosen segment.
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(radio('Match all'));
    await user.keyboard('{ArrowRight}');
    expect(radio('Match any').checked).toBe(true);
    expect(window.location.search).toBe('?match=any');
    // No condition yet: the switch stays set, and is still there when conditions arrive.
    await user.tab();
    expect(document.activeElement).toBe(header('Status'));
    await user.tab();
    expect(document.activeElement).toBe(sectionRadio('Status', 'is'));
    await user.tab();
    expect(document.activeElement).toBe(box('Status', 'Backlog'));
    await user.keyboard(' ');
    expect(search()).toBe('?status=backlog&match=any');
  });

  it('switches a section to "is not" with the arrow keys: the chip reads "Status is not Done"', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.tab();
    expect(document.activeElement).toBe(sectionRadio('Status', 'is'));
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(sectionRadio('Status', 'is not'));
    // No value yet: nothing is filtered, and the switch keeps "is not".
    expect(window.location.search).toBe('');
    await user.click(box('Status', 'Todo'));
    expect(search()).toBe('?f=status:nin:todo');
    expect(chips()).toEqual(['Status is not Todo']);
    expect(sectionRadio('Status', 'is not').checked).toBe(true);
    expect(rowTitles().length).toBeLessThan(5);
  });

  it('turns a section’s checked values to "is not" and back, without losing them', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(box('Status', 'Todo'));
    await user.click(box('Status', 'Done'));
    const before = rowTitles();
    await user.click(sectionRadio('Status', 'is not'));
    expect(search()).toBe('?f=status:nin:todo,done');
    expect(box('Status', 'Todo').checked).toBe(true);
    expect(box('Status', 'Done').checked).toBe(true);
    expect(chips()).toEqual(['Status is not Todo, Done']);
    expect(rowTitles().sort()).not.toEqual([...before].sort());
    await user.click(sectionRadio('Status', 'is'));
    expect(search()).toBe('?status=todo,done');
    expect(rowTitles()).toEqual(before);
  });

  it('keeps "is not" when the last value is unchecked, and applies it to the next one', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(sectionRadio('Status', 'is not'));
    await user.click(box('Status', 'Done'));
    await user.click(box('Status', 'Done'));
    expect(window.location.search).toBe('');
    expect(sectionRadio('Status', 'is not').checked).toBe(true);
    await user.click(box('Status', 'Canceled'));
    expect(search()).toBe('?f=status:nin:canceled');
  });

  it('offers "No label" first: it filters the issues with no label, and "is not" the ones that have one', async () => {
    const user = open('team');
    await user.click(toggle());
    expect(within(group('Label')).getAllByRole('checkbox')[0]).toBe(box('Label', 'No label'));
    await user.click(box('Label', 'No label'));
    expect(search()).toBe('?f=label:empty');
    expect(chips()).toEqual(['Label: No label']);
    expect(rowTitles()).not.toContain('Fix the login');
    await user.click(sectionRadio('Label', 'is not'));
    expect(search()).toBe('?f=label:set');
    expect(chips()).toEqual(['Label is not No label']);
    expect(rowTitles()).toEqual(['Fix the login']);
  });

  it('keeps "No label" apart from the labels, and says so', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(box('Label', 'Bug'));
    await user.click(box('Label', 'No label'));
    expect(box('Label', 'Bug').checked).toBe(false);
    expect(box('Label', 'No label').checked).toBe(true);
    expect(said()).toContain('No label selected, labels cleared');
    await user.click(box('Label', 'Bug'));
    expect(box('Label', 'No label').checked).toBe(false);
    expect(search()).toBe(`?label=${BUG}`);
    expect(said()).toContain('No label cleared');
  });

  it('turns "No assignee" to "is not": the issues somebody has', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(header('Assignee'));
    await user.click(box('Assignee', 'No assignee'));
    await user.click(sectionRadio('Assignee', 'is not'));
    expect(search()).toBe('?f=assignee:nin:none');
    expect(chips()).toEqual(['Assignee is not No assignee']);
    expect(rowTitles()).not.toContain('Pick a font');
    expect(rowTitles()).toHaveLength(4);
  });

  it('puts the switches back with "Clear filters"', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(radio('Match any'));
    await user.click(sectionRadio('Status', 'is not'));
    await user.click(box('Status', 'Done'));
    await user.click(within(panel()).getByRole('button', { name: 'Clear filters' }));
    expect(window.location.search).toBe('');
    expect(radio('Match all').checked).toBe(true);
    expect(sectionRadio('Status', 'is').checked).toBe(true);
  });

  it('comes back from the address as it was set: the same switches, checkmarks and chips', async () => {
    const user = open('team');
    await user.click(toggle());
    await user.click(radio('Match any'));
    await user.click(sectionRadio('Status', 'is not'));
    await user.click(box('Status', 'Done'));
    await user.click(box('Label', 'No label'));
    await user.click(header('Assignee'));
    await user.click(box('Assignee', 'Ben'));
    const address = window.location.search;
    const titles = rowTitles();
    const bar = chips();
    const written = new URLSearchParams(address);
    expect(written.get('assignee')).toBe(BEN);
    expect(written.getAll('f').sort()).toEqual(['label:empty', 'status:nin:done']);
    expect(written.get('match')).toBe('any');

    cleanup();
    resetCollapsedForTests();
    window.history.replaceState(null, '', `/acme/team${address}`);
    const again = open('team');
    expect(chips()).toEqual(bar);
    expect(rowTitles()).toEqual(titles);
    await again.click(toggle());
    expect(radio('Match any').checked).toBe(true);
    expect(sectionRadio('Status', 'is not').checked).toBe(true);
    expect(box('Status', 'Done').checked).toBe(true);
    expect(box('Label', 'No label').checked).toBe(true);
    // The Assignee section was opened before the reload, and the browser remembers that.
    expect(box('Assignee', 'Ben').checked).toBe(true);
    // The page writes the same address again after a change and its undo.
    await again.click(box('Assignee', 'Ana'));
    await again.click(box('Assignee', 'Ana'));
    expect(window.location.search).toBe(address);
  });
});
