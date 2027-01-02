// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { IssueGitLinks } from './issue-git-links';

const link = (n: number, values: Partial<SyncRow<'issue_git_link'>>): SyncRow<'issue_git_link'> => ({
  id: id(`9${n}`),
  workspace_id: id('1'),
  issue_id: ISSUE,
  kind: 'pull_request',
  relation: 'closes',
  repository: 'acme/app',
  number: n,
  sha: null,
  title: `Change ${n}`,
  url: `https://github.com/acme/app/pull/${n}`,
  state: 'open',
  author: 'kim',
  branch: 'web-42',
  review: null,
  checks: null,
  created_at: `2026-12-0${n}T00:00:00.000Z`,
  updated_at: `2026-12-0${n}T00:00:00.000Z`,
  ...values,
});

function setup(links: SyncRow<'issue_git_link'>[]) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue_git_link: links });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <IssueGitLinks issueId={ISSUE} />
    </StoreProvider>,
  );
  return store;
}

afterEach(cleanup);

describe('IssueGitLinks', () => {
  it('lists pull requests before commits, each with its state and a link to GitHub', () => {
    const commit = { kind: 'commit' as const, number: null, sha: 'abcdef0123456', state: 'pushed' as const };
    setup([
      link(1, { ...commit, title: 'fixes WEB-42', url: 'https://github.com/acme/app/commit/abcdef0123456' }),
      link(2, { state: 'in_review', relation: 'contributes' }),
    ]);
    const rows = within(screen.getByRole('region', { name: 'Pull requests and commits' })).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Change 2Part of · acme/app#2 · kimIn review',
      'fixes WEB-42acme/app@abcdef0 · kimPushed',
    ]);
    const anchor = screen.getByRole('link', { name: 'Change 2' });
    expect(anchor.getAttribute('href')).toBe('https://github.com/acme/app/pull/2');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('gives no link to an address that is not a web address', () => {
    setup([link(1, { url: 'javascript:alert(1)' })]);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Change 1').getAttribute('href')).toBeNull();
  });

  it('shows nothing without links, and what a pull brings', () => {
    const store = setup([]);
    expect(screen.queryByRole('region')).toBeNull();
    act(() => {
      store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue_git_link: [link(1, { state: 'merged' })] }));
    });
    expect(screen.getByText('Merged')).toBeTruthy();
  });
});
