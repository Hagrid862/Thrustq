// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announceSignOut } from '../lib/auth/sign-out-state';
import { forgetCreateDraft, readKeptCreateDraft } from '../lib/issue/create-issue';
import { clearKeptForms, readKeptForm } from '../lib/kept-forms';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { askToKeepForms } from '../lib/sync/upgrade';
import { CreateTeamDialog } from './create-team-dialog';
import { pickCommentAction } from './issue-comment-testing';
import { IssueComments } from './issue-comments';
import { fakeEngine } from './issue-picker-testing';
import { KeptDialogs } from './kept-dialogs';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const WORKSPACE = id('1');
const ana = { userId: ANA, workspaceId: WORKSPACE };
const ben = { userId: BEN, workspaceId: WORKSPACE };

function makeStore() {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      comment: [{ ...rows.comment(id('c2'), ISSUE), author_id: ANA, body: 'I will fix it' }],
    });
    tx.setStatus('ready');
  });
  return store;
}

function tree(children: React.ReactNode, userId = ANA) {
  const fake = fakeEngine();
  return (
    <StoreProvider store={makeStore()}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fake.engine}>{children}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
}

const comments = <IssueComments issue={{ id: ISSUE, project_id: issueRows.issue[0]?.project_id as string }} />;
const teamDialog = <CreateTeamDialog open onOpenChange={() => {}} onCreated={() => {}} />;
const editField = () => screen.queryByRole('textbox', { name: 'Edit comment' }) as HTMLTextAreaElement | null;
const teamName = () => screen.queryByRole('textbox', { name: 'Team name' }) as HTMLInputElement | null;

/** What the app does before it loads the page again. */
const keepForms = () => act(() => askToKeepForms());

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe('forms across a load the app makes', () => {
  async function editComment() {
    const user = userEvent.setup();
    render(tree(comments));
    await pickCommentAction(user, screen.getByRole('article', { name: 'Comment by Ana' }), 'Edit comment');
    await user.type(editField() as HTMLTextAreaElement, ' today');
    return user;
  }

  it('opens a comment edit again with its text', async () => {
    await editComment();
    keepForms();
    cleanup();
    render(tree(comments));
    await waitFor(() => expect(editField()?.value).toBe('I will fix it today'));
  });

  it('keeps nothing of a comment edit that was cancelled', async () => {
    const user = await editComment();
    keepForms();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    cleanup();
    render(tree(comments));
    expect(editField()).toBeNull();
  });

  it('opens the create team form again, for the same person only', async () => {
    const user = userEvent.setup();
    render(tree(teamDialog));
    await user.type(teamName() as HTMLInputElement, 'Design');
    keepForms();
    cleanup();

    render(tree(<KeptDialogs workspace="acme" />, BEN));
    expect(teamName()).toBeNull();
    cleanup();

    render(tree(<KeptDialogs workspace="acme" />));
    await waitFor(() => expect(teamName()?.value).toBe('Design'));
  });

  it('forgets a form that is closed', async () => {
    const user = userEvent.setup();
    render(tree(teamDialog));
    await user.type(teamName() as HTMLInputElement, 'Design');
    keepForms();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(readKeptForm(ana, 'team')).toBeNull();
  });

  it('gives back nothing that was opened before a sign-out', async () => {
    const user = userEvent.setup();
    render(tree(teamDialog));
    await user.type(teamName() as HTMLInputElement, 'Design');
    announceSignOut();
    keepForms();
    expect(readKeptForm(ana, 'team')).toBeNull();
  });

  it('gives back a create issue form the build before kept, and forgets it like its own', () => {
    const owner = { userId: ANA, workspaceId: WORKSPACE };
    const key = `thrustq:create-issue:${ANA}:${WORKSPACE}`;
    const earlier = () =>
      window.sessionStorage.setItem(
        key,
        JSON.stringify({ title: 'Ship', description: '', projectId: 'p', labelIds: [] }),
      );
    earlier();
    expect(readKeptCreateDraft(owner)?.title).toBe('Ship');
    forgetCreateDraft(owner);
    expect(readKeptCreateDraft(owner)).toBeNull();

    earlier();
    clearKeptForms([owner]);
    expect(readKeptCreateDraft(owner)?.title).toBe('Ship');
    clearKeptForms([ben]);
    expect(window.sessionStorage.getItem(key)).toBeNull();

    earlier();
    clearKeptForms();
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });

  it('clears the forms of everyone but the person kept', () => {
    window.sessionStorage.setItem(`thrustq:kept:${ANA}:${WORKSPACE}:team`, '{"since":null,"value":{}}');
    window.sessionStorage.setItem(`thrustq:kept:${BEN}:${WORKSPACE}:team`, '{"since":null,"value":{}}');
    clearKeptForms([ben]);
    expect(readKeptForm(ana, 'team')).toBeNull();
    expect(readKeptForm(ben, 'team')).not.toBeNull();
  });
});
