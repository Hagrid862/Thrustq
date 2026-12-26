// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id } from '../lib/local-db/testing';
import { ISSUE, SECURITY_ISSUE } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { CommentComposer } from './comment-composer';
import { IssueComment } from './issue-comment';
import { pickCommentAction } from './issue-comment-testing';
import { IssueDescription } from './issue-description';
import { renderPicker } from './issue-picker-testing';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

// P8, #438: the `@` picker lists only the people who can see the issue, the same people as the assignee picker.
// The fixture: Ana (owner) and Ben (in the team) see both projects' issues the way the assignee tests say; Cal is in no
// team and Dee has left, so neither is on the list of either; the private project has Ben as a member.
const names = () =>
  screen.queryAllByRole('option').map((option) => {
    const copy = option.cloneNode(true) as HTMLElement;
    for (const hidden of copy.querySelectorAll('[aria-hidden]')) hidden.remove();
    return copy.querySelector('span')?.textContent;
  });

describe('the @ picker on an issue', () => {
  afterEach(() => {
    cleanup();
    // The comment box keeps its text as a draft between tests.
    localStorage.clear();
  });

  it('in the comment box: lists who can see the issue, and writes the mention for the one chosen', async () => {
    const { user } = renderPicker((issueId) => <CommentComposer issueId={issueId} />, { issueId: ISSUE });
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    await user.type(box, 'Hello @');
    expect(names()).toEqual(['Ana', 'Ben']);
    await user.keyboard('{ArrowDown}{Enter}');
    expect((box as HTMLTextAreaElement).value).toBe(`Hello [@Ben](mention:${BEN}) `);
  });

  it('offers nobody outside a private project: not the team member who is not in it, not a person who left', async () => {
    const { user } = renderPicker((issueId) => <CommentComposer issueId={issueId} />, { issueId: SECURITY_ISSUE });
    await user.type(screen.getByRole('textbox', { name: 'Add a comment' }), '@');
    expect(names()).toEqual(['Ana', 'Ben']);
    await user.keyboard('cal');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('{Backspace}{Backspace}{Backspace}dee');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('follows the project: a person taken out of a private project is no longer offered', async () => {
    const { user, store } = renderPicker((issueId) => <CommentComposer issueId={issueId} />, {
      issueId: SECURITY_ISSUE,
    });
    const box = screen.getByRole('textbox', { name: 'Add a comment' });
    await user.type(box, '@b');
    expect(names()).toEqual(['Ben']);
    act(() => store.batch((tx) => tx.deleteConfirmed('project_member', id('c11'))));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('in the description and in a comment being edited', async () => {
    const description = renderPicker(
      (issueId) => <IssueDescription issue={{ id: issueId, description: 'Text', description_version: 1 }} />,
      { issueId: SECURITY_ISSUE },
    );
    await description.user.click(screen.getByText('Text'));
    const box = await screen.findByRole('textbox', { name: 'Description' });
    await description.user.type(box, ' @');
    expect(names()).toEqual(['Ana', 'Ben']);
    cleanup();

    const comment = renderPicker(
      (issueId) => (
        <IssueComment
          comment={
            {
              id: id('e1'),
              issue_id: issueId,
              author_id: ANA,
              body: 'Hi',
              created_at: '2026-12-10T10:00:00.000Z',
              updated_at: '2026-12-10T10:00:00.000Z',
            } as never
          }
          myId={ANA}
          open
        />
      ),
      { issueId: SECURITY_ISSUE },
    );
    await pickCommentAction(comment.user, screen.getByRole('article'), 'Edit comment');
    await comment.user.type(await screen.findByRole('textbox', { name: 'Edit comment' }), ' @');
    expect(names()).toEqual(['Ana', 'Ben']);
  });
});
