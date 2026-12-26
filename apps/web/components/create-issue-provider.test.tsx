// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_TEAM_NOTICE, STILL_LOADING_NOTICE } from '../lib/issue/create-issue';
import { id, WEB } from '../lib/local-db/testing';
import { CURRENT, cyclePagesStore } from '../lib/store/cycle-pages-fixture';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, APPS, CAL, sidebarStore, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { RELOAD_TEXT } from '../lib/sync/connection-guard';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { askForUnsavedText } from '../lib/sync/upgrade';
import { NOT_READY_OFFLINE_TEXT, NOT_READY_TEXT } from '../lib/sync/use-not-ready';
import { clearToasts, getToasts } from '../lib/toast';
import { CreateIssueProvider, openProjectPrefix, useCreateIssue } from './create-issue-provider';
import { fakeEngine, IDLE } from './issue-picker-testing';

const navigation = vi.hoisted(() => ({ pathname: '/acme/my-issues', push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: navigation.push }),
}));

function Opener() {
  const { open } = useCreateIssue();
  return (
    <>
      <button type="button" onClick={() => open()}>
        Create issue button
      </button>
      <button type="button" onClick={() => open({ status: 'in_progress' })}>
        From a column
      </button>
      <button type="button" onClick={() => open({ projectId: WEBSITE })}>
        In Website
      </button>
      <button type="button" onClick={() => open({ projectId: WEB, cycleId: CURRENT })}>
        In a cycle
      </button>
      <button type="button" onClick={() => open({ projectId: APPS, cycleId: CURRENT })}>
        In a cycle of another team
      </button>
      <input aria-label="Some field" />
      <textarea aria-label="Some notes" />
      {/* biome-ignore lint/a11y/useSemanticElements: a contenteditable region is what the Markdown editor is. */}
      <div role="textbox" aria-label="Some editor" contentEditable suppressContentEditableWarning tabIndex={0} />
    </>
  );
}

const WORKSPACE = id('1');

function setup({
  userId = ANA,
  running = true,
  store = sidebarStore(),
  hasCopy = true,
  confirmed = true,
}: {
  userId?: string;
  running?: boolean;
  store?: Store;
  hasCopy?: boolean;
  /** `false`: no copy is open and the session check has not answered, so nobody is known. */
  confirmed?: boolean;
} = {}) {
  const user = userEvent.setup();
  const fake = fakeEngine(undefined, { ...IDLE, hasCopy });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={confirmed ? { userId, workspaceId: WORKSPACE } : null}>
        <SyncEngineProvider value={running ? fake.engine : null}>
          <CreateIssueProvider workspace="acme">
            <Opener />
          </CreateIssueProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, ...fake };
}

const dialog = () => screen.queryByRole('dialog', { name: 'Create issue' });
const chipName = () => screen.getByRole('button', { name: /^Project:/ }).getAttribute('aria-label');

describe('focus on close', () => {
  const opener = () => screen.getByRole('button', { name: 'Create issue button' });
  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
    vi.clearAllMocks();
  });

  it('goes back to what opened the form, on Esc', async () => {
    const { user } = setup();
    await user.click(opener());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(opener()));
  });

  it('goes back there after the discard question too', async () => {
    const { user } = setup();
    await user.click(opener());
    await user.keyboard('Half an idea{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Discard issue' }));
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener()));
  });
});

describe('openProjectPrefix', () => {
  it('reads the project from a project page or an issue address', () => {
    expect(openProjectPrefix('/acme/project/WEB', 'acme')).toBe('WEB');
    expect(openProjectPrefix('/acme/issue/web-42', 'acme')).toBe('WEB');
    expect(openProjectPrefix('/acme/issue/01939000-0000-7000-8000-0000000000d1', 'acme')).toBeNull();
  });

  it('is null elsewhere: other pages, settings below a project, another workspace, a broken address', () => {
    expect(openProjectPrefix('/acme/my-issues', 'acme')).toBeNull();
    expect(openProjectPrefix('/acme/project/WEB/settings', 'acme')).toBeNull();
    expect(openProjectPrefix('/other/project/WEB', 'acme')).toBeNull();
    expect(openProjectPrefix('/acme/project/%E0%A4%A', 'acme')).toBeNull();
    expect(openProjectPrefix(null, 'acme')).toBeNull();
  });
});

describe('CreateIssueProvider', () => {
  beforeEach(() => {
    navigation.pathname = '/acme/my-issues';
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    clearToasts();
    vi.clearAllMocks();
  });

  it('opens on C outside a field, in the first team’s Triage project', async () => {
    const { user } = setup();
    expect(dialog()).toBeNull();
    await user.keyboard('c');
    await waitFor(() => expect(dialog()).not.toBeNull());
    // Ana owns Apps and Web; Apps comes first by name.
    expect(chipName()).toBe('Project: Mobile');
  });

  it('does not open on C while typing in a field', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('textbox', { name: 'Some field' }));
    await user.keyboard('c');
    expect(dialog()).toBeNull();
  });

  it.each([
    ['a text field', 'Some field'],
    ['a text area', 'Some notes'],
    ['the editor', 'Some editor'],
  ])('does not open on C in %s', async (_name, label) => {
    const { user } = setup();
    await user.click(screen.getByRole('textbox', { name: label }));
    await user.keyboard('c');
    expect(dialog()).toBeNull();
    expect(getToasts()).toHaveLength(0);
  });

  it('does not open on a chord that only contains C (copy)', async () => {
    const { user } = setup();
    await user.keyboard('{Control>}c{/Control}{Meta>}c{/Meta}');
    expect(dialog()).toBeNull();
  });

  it('opens from the button, in the project that is open', async () => {
    navigation.pathname = '/acme/project/SITE';
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Create issue button' }));
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(chipName()).toBe('Project: Website');
  });

  it('uses the last project when none is open, and falls back when it is gone', async () => {
    window.localStorage.setItem(`thrustq:last-issue-project:${WORKSPACE}`, WEBSITE);
    const first = setup();
    await first.user.click(screen.getByRole('button', { name: 'Create issue button' }));
    await waitFor(() => expect(chipName()).toBe('Project: Website'));
    cleanup();

    window.localStorage.setItem(`thrustq:last-issue-project:${WORKSPACE}`, id('c99'));
    const second = setup();
    await second.user.click(screen.getByRole('button', { name: 'Create issue button' }));
    await waitFor(() => expect(chipName()).toBe('Project: Mobile'));
  });

  it('starts in the status and project the opener asks for', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'In Website' }));
    await waitFor(() => expect(chipName()).toBe('Project: Website'));
    cleanup();
    const again = setup();
    await again.user.click(screen.getByRole('button', { name: 'From a column' }));
    await waitFor(() => expect(dialog()).not.toBeNull());
    await again.user.keyboard('x{Shift>}{Enter}{/Shift}');
    expect(await screen.findByRole('button', { name: 'Status: In Progress' })).toBeTruthy();
  });

  it('starts in the cycle the opener asks for, if it is one of the project’s team (#427)', async () => {
    const { user } = setup({ store: cyclePagesStore() });
    await user.click(screen.getByRole('button', { name: 'In a cycle' }));
    await user.click(await screen.findByRole('button', { name: 'Add details' }));
    expect(await screen.findByRole('button', { name: /^Cycle: Cycle 2/ })).toBeTruthy();
    cleanup();
    // The Apps team's project can't take a cycle of Web (P2): the form opens with none.
    const other = setup({ store: cyclePagesStore() });
    await other.user.click(screen.getByRole('button', { name: 'In a cycle of another team' }));
    await other.user.click(await screen.findByRole('button', { name: 'Add details' }));
    expect(await screen.findByRole('button', { name: /^Project: Mobile/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Cycle: Cycle/ })).toBeNull();
  });

  it('tells someone in no team why there is nothing to create (F7), and opens nothing', async () => {
    const { user } = setup({ userId: CAL });
    await user.click(screen.getByRole('button', { name: 'Create issue button' }));
    expect(getToasts()[0]?.text).toBe(NO_TEAM_NOTICE);
    await user.keyboard('c');
    expect(dialog()).toBeNull();
  });

  it('raises a refusal once, however often it is asked for (#689)', async () => {
    const { user } = setup({ running: false });
    await user.keyboard('ccc');
    expect(getToasts()).toHaveLength(1);
  });

  it('does not call it "no team" while the first sync has not brought the workspace', async () => {
    const { user } = setup({ store: new Store(), hasCopy: false });
    await user.keyboard('c');
    expect(getToasts()[0]?.text).toBe(STILL_LOADING_NOTICE);
    expect(dialog()).toBeNull();
  });

  it('says so while sync is not running (the copy is read-only)', async () => {
    const { user } = setup({ running: false });
    await user.click(screen.getByRole('button', { name: 'Create issue button' }));
    expect(getToasts()[0]?.text).toBe(NOT_READY_TEXT);
    expect(dialog()).toBeNull();
  });

  it('says it is not ready while nobody is known yet (#680)', async () => {
    const { user } = setup({ confirmed: false, running: false, store: new Store(), hasCopy: false });
    await user.click(screen.getByRole('button', { name: 'Create issue button' }));
    await user.keyboard('c');
    expect(getToasts().map((toast) => toast.text)).toContain(NOT_READY_TEXT);
    expect(dialog()).toBeNull();
  });

  it('says it waits for the connection when nobody is known yet and there is none (#680)', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { user } = setup({ confirmed: false, running: false, store: new Store(), hasCopy: false });
    await user.keyboard('c');
    expect(getToasts()[0]?.text).toBe(NOT_READY_OFFLINE_TEXT);
    online.mockRestore();
  });

  it('says why the open form can’t be sent once sync has stopped (#671)', async () => {
    const { user, engine } = setup();
    await user.click(screen.getByRole('button', { name: 'Create issue button' }));
    vi.spyOn(engine, 'getStatus').mockReturnValue({ ...IDLE, hasCopy: true, stopped: 'client_error' });
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Too late');
    const create = screen.getByRole('button', { name: /^Create issue(?! button)/ });
    const reason = document.getElementById(create.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe(RELOAD_TEXT);
  });

  it('creates, closes, and the toast’s Open goes to the issue by its ID', async () => {
    const { user, mutate } = setup();
    await user.keyboard('c');
    await waitFor(() => expect(dialog()).not.toBeNull());
    await user.keyboard('A title{Enter}');
    expect(mutate).toHaveBeenCalledWith(
      'issue.create',
      expect.objectContaining({ project_id: APPS, title: 'A title' }),
    );
    await waitFor(() => expect(dialog()).toBeNull());
    expect(window.localStorage.getItem(`thrustq:last-issue-project:${WORKSPACE}`)).toBe(APPS);
    await waitFor(() => expect(getToasts()[0]?.text).toMatch(/^APP-(\d+|\?) created$/));
    getToasts()[0]?.action?.onClick();
    expect(navigation.push).toHaveBeenCalledTimes(1);
    expect(navigation.push.mock.calls[0]?.[0]).toMatch(/^\/acme\/issue\//);
  });

  it('opens a new empty form each time, not the last draft', async () => {
    const { user } = setup();
    await user.keyboard('c');
    await waitFor(() => expect(dialog()).not.toBeNull());
    await user.keyboard('Half');
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Discard issue' }));
    await waitFor(() => expect(dialog()).toBeNull());
    await user.keyboard('c');
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect((screen.getByRole('textbox', { name: 'Issue title' }) as HTMLInputElement).value).toBe('');
  });

  describe('a reload for a newer build (#601)', () => {
    const titleField = () => screen.getByRole('textbox', { name: 'Issue title' }) as HTMLInputElement;
    const handOver = () =>
      act(() => {
        askForUnsavedText();
      });

    /** Fills the form in Website, then leaves the page the way the reload does. */
    async function reloadWithForm() {
      const first = setup();
      await first.user.click(screen.getByRole('button', { name: 'In Website' }));
      await first.user.type(titleField(), 'Half written');
      await first.user.click(screen.getByRole('button', { name: /Add details/ }));
      await first.user.type(screen.getByRole('textbox', { name: 'Description' }), 'With details');
      handOver();
      cleanup();
    }

    it('opens the form again with what it held', async () => {
      await reloadWithForm();
      setup();
      await waitFor(() => expect(dialog()).not.toBeNull());
      expect(titleField().value).toBe('Half written');
      expect((screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement).value).toBe('With details');
      expect(chipName()).toBe('Project: Website');
    });

    it('waits for a copy to show it from', async () => {
      await reloadWithForm();
      setup({ hasCopy: false });
      expect(dialog()).toBeNull();
      cleanup();
      setup();
      await waitFor(() => expect(dialog()).not.toBeNull());
    });

    it('keeps nothing of an untouched form, or of one that was closed since', async () => {
      const first = setup();
      await first.user.click(screen.getByRole('button', { name: 'Create issue button' }));
      handOver();
      expect(window.sessionStorage.length).toBe(0);
      await first.user.type(titleField(), 'Created anyway{Enter}');
      await waitFor(() => expect(dialog()).toBeNull());
      handOver();
      expect(window.sessionStorage.length).toBe(0);
    });

    it('forgets a kept form once the person has emptied it (#671)', async () => {
      const { user } = setup();
      await user.click(screen.getByRole('button', { name: 'Create issue button' }));
      await user.type(titleField(), 'Kept, then deleted');
      handOver();
      await user.clear(titleField());
      handOver();
      expect(window.sessionStorage.length).toBe(0);
    });

    it('forgets a kept form when the person closes it, after a reload that never came', async () => {
      const { user } = setup();
      await user.click(screen.getByRole('button', { name: 'Create issue button' }));
      await user.type(titleField(), 'Kept, then discarded');
      handOver();
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'Discard issue' }));
      expect(window.sessionStorage.length).toBe(0);
    });
  });
});
