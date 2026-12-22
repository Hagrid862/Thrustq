// @vitest-environment jsdom
/**
 * The issue title field against a name that changes under it (#579): what nobody typed is never saved over a newer name
 * from a pull.
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore } from '../lib/store/issue-fixture';
import { SyncEngineProvider } from '../lib/sync/provider';
import { fakeEngine } from './issue-picker-testing';
import { IssueTitle } from './issue-title';

function setup() {
  const { engine, mutate } = fakeEngine();
  const store = issueStore();
  const user = userEvent.setup();
  const tree = (title: string) => (
    <StoreProvider store={store}>
      <SyncEngineProvider value={engine}>
        <IssueTitle issueId={ISSUE} title={title} />
      </SyncEngineProvider>
    </StoreProvider>
  );
  const view = render(tree('Old name'));
  const field = () => screen.getByRole('textbox', { name: 'Title' }) as HTMLTextAreaElement;
  return { user, mutate, field, pull: (title: string) => view.rerender(tree(title)) };
}

describe('IssueTitle', () => {
  afterEach(cleanup);

  it('saves nothing when an untouched field is left, and shows the name a pull brought meanwhile', async () => {
    const { user, mutate, field, pull } = setup();
    await user.click(field());
    pull('Renamed elsewhere');
    await user.tab();
    expect(mutate).not.toHaveBeenCalled();
    expect(field().value).toBe('Renamed elsewhere');
  });

  it('saves nothing when the text is typed back to what the field had', async () => {
    const { user, mutate, field, pull } = setup();
    await user.click(field());
    pull('Renamed elsewhere');
    await user.type(field(), '!{Backspace}{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    expect(field().value).toBe('Renamed elsewhere');
  });

  it('saves nothing when only a space was added, which the title does not keep', async () => {
    const { user, mutate, field, pull } = setup();
    await user.click(field());
    pull('Renamed elsewhere');
    await user.type(field(), ' {Enter}');
    expect(mutate).not.toHaveBeenCalled();
    expect(field().value).toBe('Renamed elsewhere');
  });

  it('saves what the person typed, also over a newer name', async () => {
    const { user, mutate, field, pull } = setup();
    await user.click(field());
    pull('Renamed elsewhere');
    await user.clear(field());
    await user.type(field(), 'Mine{Enter}');
    expect(mutate).toHaveBeenCalledExactlyOnceWith('issue.set_title', { issue_id: ISSUE, title: 'Mine' });
  });
});
