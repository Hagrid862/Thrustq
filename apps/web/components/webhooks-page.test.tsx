// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  WEBHOOK_EDITOR_NOT_OWNER_REASON,
  type Webhook,
  type WebhookDelivery,
  webhookEventSchema,
} from '@thrustq/shared';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ANA, BEN, sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { SyncStatusTracker } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { toast } from '../lib/toast';
import { DELIVERY_POLL_MS } from './webhook-deliveries';
import { WebhooksPage } from './webhooks-page';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const apiMock = vi.mocked(api) as unknown as ReturnType<typeof vi.fn>;
const WORKSPACE = id('w1');
const SECRET = `whsec_${'A'.repeat(43)}`;
const URL_A = 'https://hooks.example.test/thrustq';
const URL_B = 'https://other.example.test/in';

const webhook = (overrides: Partial<Webhook> = {}): Webhook => ({
  id: '0193f300-0000-7000-8000-000000000001',
  url: URL_A,
  format: 'json',
  includePrivate: false,
  events: ['issue.created', 'comment.created'],
  teamId: null,
  enabled: true,
  disabledReason: null,
  createdById: ANA,
  urlSetById: null,
  signingKeySetById: null,
  createdAt: '2026-12-16T10:00:00.000Z',
  updatedAt: '2026-12-16T10:00:00.000Z',
  ...overrides,
});

let deliveryCount = 0;
const delivery = (overrides: Partial<WebhookDelivery> = {}): WebhookDelivery => ({
  id: `0193f400-0000-7000-8000-00000000${String(++deliveryCount).padStart(4, '0')}`,
  eventId: '0193f500-0000-7000-8000-000000000001',
  eventType: 'issue.created',
  attempt: 1,
  origin: 'schedule',
  state: 'delivered',
  statusCode: 200,
  error: null,
  durationMs: 120,
  createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  attemptedAt: new Date(Date.now() - 3_600_000).toISOString(),
  nextAttemptAt: null,
  ...overrides,
});

type Options = {
  body?: Record<string, unknown>;
  path?: { webhookId?: string; deliveryId?: string };
};

/** The server's side: the webhooks and the log it holds, and what each call does. */
function server(initial: Webhook[] = [], deliveries: WebhookDelivery[] = []) {
  let webhooks = [...initial];
  let log = [...deliveries];
  apiMock.mockImplementation(async (method: string, path: string, options?: Options) => {
    const target = options?.path?.webhookId;
    if (method === 'get' && path === '/api/webhooks') return { webhooks };
    if (method === 'post' && path === '/api/webhooks') {
      const made = webhook({
        id: `0193f300-0000-7000-8000-00000000010${webhooks.length}`,
        url: String(options?.body?.url),
        events: options?.body?.events as Webhook['events'],
        teamId: (options?.body?.teamId as string | null) ?? null,
        format: (options?.body?.format as Webhook['format'] | undefined) ?? 'json',
        includePrivate: options?.body?.includePrivate === true,
      });
      webhooks = [made, ...webhooks];
      return { webhook: made, secret: SECRET };
    }
    if (method === 'patch') {
      const current = webhooks.find((entry) => entry.id === target);
      const next = { ...current, ...options?.body } as Webhook;
      webhooks = webhooks.map((entry) => (entry.id === target ? next : entry));
      return next;
    }
    if (method === 'delete') {
      const gone = webhooks.find((entry) => entry.id === target);
      webhooks = webhooks.filter((entry) => entry !== gone);
      return gone;
    }
    if (path.endsWith('/rotate-secret'))
      return { webhook: webhooks.find((entry) => entry.id === target), secret: SECRET };
    if (path.endsWith('/take-over')) {
      const next = { ...webhooks.find((entry) => entry.id === target), createdById: ANA } as Webhook;
      webhooks = webhooks.map((entry) => (entry.id === target ? next : entry));
      return next;
    }
    if (path.endsWith('/deliveries')) return { deliveries: log };
    if (path.endsWith('/ping')) {
      const queued = delivery({
        eventType: 'ping',
        origin: 'ping',
        state: 'waiting',
        statusCode: null,
        createdAt: new Date().toISOString(),
        attemptedAt: null,
        durationMs: null,
      });
      log = [queued, ...log];
      return queued;
    }
    if (path.endsWith('/redeliver')) {
      const queued = delivery({
        origin: 'redeliver',
        attempt: 2,
        state: 'waiting',
        statusCode: null,
        createdAt: new Date().toISOString(),
        attemptedAt: null,
        durationMs: null,
      });
      log = [queued, ...log];
      return queued;
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
  return {
    setLog: (next: WebhookDelivery[]) => {
      log = next;
    },
  };
}

type Setup = {
  userId?: string;
  webhooks?: Webhook[];
  deliveries?: WebhookDelivery[];
  hasCopy?: boolean;
  store?: Store;
};

function setup({ userId = ANA, webhooks = [], deliveries = [], hasCopy = true, store = sidebarStore() }: Setup = {}) {
  const handle = server(webhooks, deliveries);
  const tracker = new SyncStatusTracker({ online: true, hasCopy, catchingUp: false });
  const engine = {
    getStatus: () => tracker.get(),
    subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
  };
  const wrap = (children: ReactNode) => (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine as never}>{children}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const user = userEvent.setup();
  const writeText = vi.fn(async (_text: string) => undefined);
  // After `userEvent.setup()`, which installs a clipboard of its own.
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const view = render(wrap(<WebhooksPage />));
  return { user, writeText, view, ...handle };
}

const loaded = () => waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
const list = () => screen.findByRole('list', { name: 'Webhooks' });
const headerCreate = () => within(screen.getByRole('banner')).getByRole('button', { name: 'Create webhook' });
const dialog = () => screen.findByRole('dialog');
/** Opens a webhook's "…" menu and picks an item. */
const pick = async (user: User, url: string | RegExp, item: string) => {
  await user.click(await screen.findByRole('button', { name: typeof url === 'string' ? `More for ${url}` : url }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
};
const calls = (method: string) => apiMock.mock.calls.filter(([m]) => m === method);

type User = ReturnType<typeof userEvent.setup>;

async function openCreate(user: User) {
  await loaded();
  await user.click(headerCreate());
  return await dialog();
}

/** Fills the create form and sends it; waits for the secret. */
async function create(user: User, url: string, events: string[]) {
  const box = await openCreate(user);
  await user.type(within(box).getByRole('textbox', { name: 'URL' }), url);
  for (const event of events) await user.click(within(box).getByRole('checkbox', { name: new RegExp(`^${event}`) }));
  await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
  await within(box).findByRole('textbox', { name: 'Signing secret' });
  return box;
}

describe('WebhooksPage', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  describe('what needs attention is in view', () => {
    let seen: (string | null)[];
    beforeEach(() => {
      seen = [];
      Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
        seen.push(this.textContent);
      };
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('scrolls to the team select when the person picks "One team"', async () => {
      setup();
      const user = userEvent.setup();
      const box = await openCreate(user);
      expect(seen).toEqual([]);
      await user.click(within(box).getByRole('radio', { name: 'One team' }));
      expect(seen).toEqual([expect.stringContaining('Team')]);
      expect(within(box).getByRole('combobox', { name: 'Team' })).toBeDefined();
    });

    it('scrolls to the message when no event is chosen', async () => {
      setup();
      const user = userEvent.setup();
      const box = await openCreate(user);
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_A);
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      expect(seen).toEqual(['Choose at least one event.']);
    });
  });

  describe('who sees it', () => {
    it('shows an owner the page, under the title Webhooks', async () => {
      setup();
      expect(screen.getByRole('heading', { level: 1, name: 'Webhooks' })).toBeDefined();
      await loaded();
    });

    it('is Not found for a member, as for a page that does not exist, and asks the API for nothing', () => {
      setup({ userId: BEN });
      expect(screen.getByRole('main').textContent).toContain('Not found');
      expect(apiMock).not.toHaveBeenCalled();
    });

    it('waits, with the skeleton, while the copy has not said who the person is', () => {
      setup({ userId: id('a9'), hasCopy: false });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
      expect(screen.getByRole('main').textContent).not.toContain('Not found');
      expect(apiMock).not.toHaveBeenCalled();
    });

    it('waits while the local copy is loading', () => {
      setup({ store: new Store() });
      expect(screen.getByRole('main').querySelector('[aria-busy="true"]')).not.toBeNull();
      expect(apiMock).not.toHaveBeenCalled();
    });
  });

  describe('the list', () => {
    it('says there are no webhooks, offers Create webhook and a link to the guide', async () => {
      const { user } = setup();
      expect(await screen.findByText(/No webhooks yet/)).toBeDefined();
      const guide = screen.getByRole('link', { name: 'How webhooks work' });
      expect(guide.getAttribute('href')).toContain('docs/guides/webhooks.md');
      expect(guide.getAttribute('rel')).toContain('noopener');
      const inList = screen
        .getAllByRole('button', { name: 'Create webhook' })
        .find((button) => !screen.getByRole('banner').contains(button));
      await user.click(inList as HTMLElement);
      expect(await dialog()).toBeDefined();
    });

    it('shows the address, the scope, the events, whether it is on and who made it', async () => {
      setup({
        webhooks: [
          webhook(),
          webhook({
            id: '0193f300-0000-7000-8000-000000000002',
            url: URL_B,
            teamId: TEAM,
            events: ['issue.moved'],
            enabled: false,
            disabledReason: 'The person who made this webhook is no longer an owner of the workspace.',
            createdById: BEN,
          }),
        ],
      });
      const items = within(await list()).getAllByRole('listitem');
      expect(items).toHaveLength(2);
      expect(items[0]?.textContent).toContain(URL_A);
      expect(items[0]?.textContent).toContain('Whole workspace · Issue created, Comment created');
      expect(items[0]?.textContent).toContain('On · Made by you');
      expect(items[1]?.textContent).toContain('Team Web · Issue moved');
      expect(items[1]?.textContent).toContain('Off · Made by Ben');
      expect(items[1]?.textContent).toContain('no longer an owner');
    });

    it('names only the first few of many events and counts the rest', async () => {
      setup({ webhooks: [webhook({ events: [...webhookEventSchema.options] })] });
      expect((await list()).textContent).toContain(
        `Issue created, Issue updated, Issue moved, Issue deleted, Comment created and ${webhookEventSchema.options.length - 5} more`,
      );
    });

    it('says it could not load, and loads again on Try again', async () => {
      server([webhook()]);
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { code: 'internal_error', status: 500 }));
      const user = userEvent.setup();
      const tracker = new SyncStatusTracker({ online: true, hasCopy: true, catchingUp: false });
      const engine = {
        getStatus: () => tracker.get(),
        subscribeStatus: (listener: () => void) => tracker.subscribe(listener),
      };
      render(
        <StoreProvider store={sidebarStore()}>
          <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
            <SyncEngineProvider value={engine as never}>
              <WebhooksPage />
            </SyncEngineProvider>
          </SyncIdentityProvider>
        </StoreProvider>,
      );
      expect(await screen.findByText(/Couldn’t load the webhooks/)).toBeDefined();
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await list()).toBeDefined();
    });
  });

  describe('creating', () => {
    it('sends the address, the events in the order of the form and the whole workspace, then shows the secret once with Copy', async () => {
      const { user, writeText } = setup();
      const box = await create(user, `  ${URL_A}  `, ['Comment created', 'Issue created']);
      expect(calls('post')[0]).toEqual([
        'post',
        '/api/webhooks',
        { body: { url: URL_A, events: ['issue.created', 'comment.created'], teamId: null } },
      ]);
      const field = within(box).getByRole('textbox', { name: 'Signing secret' }) as HTMLInputElement;
      expect(field.value).toBe(SECRET);
      expect(within(box).getByText(/won’t be able to see it again/)).toBeDefined();
      await user.click(within(box).getByRole('button', { name: 'Copy' }));
      expect(writeText).toHaveBeenCalledWith(SECRET);
      expect(await within(box).findByRole('button', { name: 'Copied' })).toBeDefined();
      // The row is already in the list behind the dialog.
      expect(screen.getByText(URL_A, { selector: 'h3' })).toBeDefined();
    });

    it('groups the events by what they are about, and sends those of other things too', async () => {
      const { user } = setup();
      const box = await create(user, URL_A, ['Document created', 'Milestone deleted', 'Issue deleted']);
      expect(calls('post')[0]?.[2]).toEqual({
        body: { url: URL_A, events: ['issue.deleted', 'milestone.deleted', 'document.created'], teamId: null },
      });
      expect(box).toBeDefined();
      await user.click(screen.getByRole('button', { name: 'Done' }));
      await user.click(headerCreate());
      const groups = within(await dialog()).getAllByRole('group');
      expect(groups.flatMap((group) => group.querySelector(':scope > legend')?.textContent ?? [])).toEqual([
        'Events',
        'Issues',
        'Comments',
        'Projects',
        'Initiatives',
        'Documents',
        'Cycles',
      ]);
    });

    it('keeps the secret open on Escape, and only Done closes it and leaves the secret nowhere', async () => {
      const { user } = setup();
      await create(user, URL_A, ['Issue created']);
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeNull();
      await user.click(screen.getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.body.textContent).not.toContain(SECRET);
      expect(document.body.querySelector('input')?.getAttribute('value') ?? '').not.toContain('whsec_');
      // Focus goes back to the button that opened it.
      expect(document.activeElement).toBe(headerCreate());
    });

    it('keeps the dialog open on Escape while the request is on its way, so the secret that answers is not lost', async () => {
      const { user } = setup();
      const real = apiMock.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      apiMock.mockImplementation(async (...args: unknown[]) => {
        if (args[0] === 'post' && args[1] === '/api/webhooks') await held;
        return real(...args);
      });
      const box = await openCreate(user);
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_A);
      await user.click(within(box).getByRole('checkbox', { name: /^Issue created/ }));
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeNull();
      release();
      const field = await within(box).findByRole('textbox', { name: 'Signing secret' });
      expect((field as HTMLInputElement).value).toBe(SECRET);
    });

    it('sends a team when One team is chosen', async () => {
      const { user } = setup();
      const box = await openCreate(user);
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_A);
      await user.click(within(box).getByRole('checkbox', { name: /^Issue moved/ }));
      await user.click(within(box).getByRole('radio', { name: 'One team' }));
      await user.selectOptions(within(box).getByRole('combobox', { name: 'Team' }), 'Apps');
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      await within(box).findByRole('textbox', { name: 'Signing secret' });
      expect(calls('post')[0]?.[2]).toMatchObject({ body: { teamId: id('b2') } });
    });

    it('asks for an address and for an event before it sends anything', async () => {
      const { user } = setup();
      const box = await openCreate(user);
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      expect(within(box).getByText('Enter the address that should receive the requests.')).toBeDefined();
      expect(document.activeElement).toBe(within(box).getByRole('textbox', { name: 'URL' }));
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_A);
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      expect(within(box).getByRole('alert').textContent).toBe('Choose at least one event.');
      expect(calls('post')).toHaveLength(0);
    });

    it('shows the server’s reason under the address and keeps the dialog open', async () => {
      const { user } = setup();
      const box = await openCreate(user);
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('Bad', {
          code: 'validation_failed',
          status: 400,
          issues: [{ path: ['url'], message: 'Must not contain a username or a password' }],
        }),
      );
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), 'https://u:p@hooks.example.test/');
      await user.click(within(box).getByRole('checkbox', { name: /^Issue created/ }));
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      expect(await within(box).findByText('Must not contain a username or a password')).toBeDefined();
      expect(within(box).getByRole('textbox', { name: 'URL' }).getAttribute('aria-invalid')).toBe('true');
    });

    it('says it needs a connection offline, and keeps what was typed', async () => {
      const { user } = setup();
      const box = await openCreate(user);
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_A);
      await user.click(within(box).getByRole('checkbox', { name: /^Issue created/ }));
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { code: 'network_error', status: 0 }));
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      expect((await within(box).findByRole('alert')).textContent).toBe('Needs a connection');
      expect((within(box).getByRole('textbox', { name: 'URL' }) as HTMLInputElement).value).toBe(URL_A);
    });
  });

  describe('a chat channel', () => {
    it('sends the format and the choice of private projects, and shows no secret', async () => {
      const { user } = setup();
      const box = await openCreate(user);
      await user.click(within(box).getByRole('radio', { name: 'Slack' }));
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_A);
      await user.click(within(box).getByRole('checkbox', { name: /^Issue created/ }));
      await user.click(within(box).getByRole('checkbox', { name: /^Include private projects/ }));
      await user.click(within(box).getByRole('button', { name: 'Create webhook' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(calls('post')[0]?.[2]).toMatchObject({ body: { format: 'slack', includePrivate: true, url: URL_A } });
      await user.click(screen.getByRole('button', { name: `More for ${URL_A}` }));
      await screen.findByRole('menuitem', { name: 'Edit…' });
      expect(screen.queryByRole('menuitem', { name: /^Rotate secret/ })).toBeNull();
    });

    it('keeps the address when an edit leaves it empty', async () => {
      const { user } = setup({ webhooks: [webhook({ format: 'slack', url: 'https://hooks.slack.test/…1234' })] });
      await pick(user, /^More for /, 'Edit…');
      const box = await dialog();
      expect((within(box).getByRole('textbox', { name: 'URL' }) as HTMLInputElement).value).toBe('');
      await user.click(within(box).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(calls('patch')).toHaveLength(1));
      expect(calls('patch')[0]?.[2]).not.toHaveProperty('body.url');
    });
  });

  describe('editing', () => {
    it('opens with the current values and saves them as they are now', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await loaded();
      await pick(user, URL_A, 'Edit…');
      const box = await dialog();
      expect((within(box).getByRole('textbox', { name: 'URL' }) as HTMLInputElement).value).toBe(URL_A);
      expect((within(box).getByRole('checkbox', { name: /^Issue created/ }) as HTMLInputElement).checked).toBe(true);
      expect((within(box).getByRole('checkbox', { name: /^Issue moved/ }) as HTMLInputElement).checked).toBe(false);
      await user.clear(within(box).getByRole('textbox', { name: 'URL' }));
      await user.type(within(box).getByRole('textbox', { name: 'URL' }), URL_B);
      await user.click(within(box).getByRole('checkbox', { name: /^Issue moved/ }));
      await user.click(within(box).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(calls('patch')[0]?.[2]).toMatchObject({
        body: { url: URL_B, events: ['issue.created', 'issue.moved', 'comment.created'], teamId: null },
      });
      expect(toast).toHaveBeenCalledWith('Webhook saved');
      expect(screen.getByText(URL_B, { selector: 'h3' })).toBeDefined();
    });
  });

  describe('rotating the secret', () => {
    it('asks first, says the old secret stops at once, then shows the new one once', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await loaded();
      await pick(user, URL_A, 'Rotate secret…');
      const box = await dialog();
      expect(within(box).getByText(/stops signing at once/)).toBeDefined();
      expect(calls('post')).toHaveLength(0);
      await user.click(within(box).getByRole('button', { name: 'Rotate secret' }));
      expect(((await within(box).findByRole('textbox', { name: 'Signing secret' })) as HTMLInputElement).value).toBe(
        SECRET,
      );
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeNull();
      await user.click(within(box).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.body.textContent).not.toContain(SECRET);
    });

    it('does nothing when Cancel is chosen', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await loaded();
      await pick(user, URL_A, 'Rotate secret…');
      await user.click(within(await dialog()).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(calls('post')).toHaveLength(0);
    });
  });

  describe('turning it on and off', () => {
    it('turns an enabled webhook off and back on', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await pick(user, URL_A, 'Turn off');
      expect(calls('patch')[0]?.[2]).toMatchObject({ body: { enabled: false } });
      expect(await screen.findByRole('button', { name: `Turn on ${URL_A}` })).toBeDefined();
      expect(screen.getByRole('listitem').textContent).toContain('Off');
      await user.click(screen.getByRole('button', { name: `Turn on ${URL_A}` }));
      await waitFor(() => expect(screen.queryByRole('button', { name: `Turn on ${URL_A}` })).toBeNull());
    });

    it('shows the server’s sentence when it refuses, and leaves the webhook as it was', async () => {
      const { user } = setup({ webhooks: [webhook({ enabled: false })] });
      await loaded();
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('This webhook can’t be turned on.', { code: 'conflict', status: 409 }),
      );
      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_A}` }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('This webhook can’t be turned on.'));
      expect(screen.getByRole('button', { name: `Turn on ${URL_A}` })).toBeDefined();
    });

    it('asks first when turning it on would make the owner its maker (#527)', async () => {
      // Whose maker is not an owner of this workspace any more.
      const { user } = setup({ webhooks: [webhook({ enabled: false, createdById: BEN })] });
      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_A}` }));
      const box = await dialog();
      expect(within(box).getByText(/you become its maker/)).toBeDefined();
      expect(calls('patch')).toHaveLength(0);
      await user.click(within(box).getByRole('button', { name: 'Turn on' }));
      await waitFor(() =>
        expect(calls('patch')[0]?.[2]).toMatchObject({ body: { enabled: true, confirmedUrl: URL_A } }),
      );
    });

    it('reads the list again when the server wants it confirmed, and then asks about the address it has', async () => {
      const { user } = setup({ webhooks: [webhook({ enabled: false })] });
      await loaded();
      const real = apiMock.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
      // Someone changed the address and lost the role since the page read the list.
      apiMock.mockImplementation(async (...args: unknown[]) => {
        if (args[0] === 'patch') {
          throw new ApiRequestError('Check the address, then confirm.', { code: 'conflict', status: 409 });
        }
        if (args[0] === 'get' && args[1] === '/api/webhooks') {
          return { webhooks: [webhook({ enabled: false, url: URL_B, urlSetById: BEN })] };
        }
        return real(...args);
      });
      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_A}` }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Check the address, then confirm.'));
      // The page had nothing to ask about, so it did not say it had asked.
      expect(calls('patch')[0]?.[2]).toEqual({ path: expect.anything(), body: { enabled: true } });

      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_B}` }));
      expect(within(await dialog()).getByText(/A former owner set its address or secret/)).toBeDefined();
    });
  });

  describe('turning on after a former owner changed it', () => {
    it('asks first, even for the owner who made it', async () => {
      const off = webhook({ enabled: false, disabledReason: WEBHOOK_EDITOR_NOT_OWNER_REASON });
      const { user } = setup({ webhooks: [off] });
      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_A}` }));
      const box = await dialog();
      expect(within(box).getByText(/A former owner set its address or secret/)).toBeDefined();
      expect(calls('patch')).toHaveLength(0);
    });
  });

  describe('turning on a paused webhook a former owner had changed', () => {
    it.each(['urlSetById', 'signingKeySetById'] as const)('asks first (%s)', async (field) => {
      const { user } = setup({ webhooks: [webhook({ enabled: false, [field]: BEN })] });
      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_A}` }));
      const box = await dialog();
      expect(within(box).getByText(/A former owner set its address or secret/)).toBeDefined();
      expect(calls('patch')).toHaveLength(0);
    });
  });

  describe('turning on a stale page', () => {
    it('does not say the owner made it when another had taken it over (#527)', async () => {
      const { user } = setup({ webhooks: [webhook({ enabled: false, createdById: BEN })] });
      await user.click(await screen.findByRole('button', { name: `Turn on ${URL_A}` }));
      const box = await dialog();
      // The server's answer: on, and made by a third owner who took it over after this page loaded.
      apiMock.mockResolvedValueOnce(webhook({ createdById: '0193f300-0000-7000-8000-0000000000cc' }));
      await user.click(within(box).getByRole('button', { name: 'Turn on' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: `Turn on ${URL_A}` })).toBeNull());
      expect(toast).not.toHaveBeenCalledWith('Turned on. You made this webhook now.');
    });
  });

  describe('taking over', () => {
    it('is offered for a webhook someone else made, not for one the owner made', async () => {
      const { user } = setup({
        webhooks: [webhook({ createdById: BEN }), webhook({ id: '0193f300-0000-7000-8000-000000000002', url: URL_B })],
      });
      await list();
      await user.click(screen.getByRole('button', { name: `More for ${URL_A}` }));
      expect(await screen.findByRole('menuitem', { name: 'Take over…' })).toBeDefined();
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: `More for ${URL_B}` }));
      await screen.findByRole('menuitem', { name: 'Edit…' });
      expect(screen.queryByRole('menuitem', { name: 'Take over…' })).toBeNull();
    });

    it('asks first, then makes the owner the creator and leaves the webhook as it was', async () => {
      const { user } = setup({ webhooks: [webhook({ createdById: BEN, enabled: false })] });
      await pick(user, URL_A, 'Take over…');
      const box = await screen.findByRole('alertdialog').catch(() => screen.findByRole('dialog'));
      expect(within(box).getByText(/act with your visibility/)).toBeDefined();
      await user.click(within(box).getByRole('button', { name: 'Take over' }));
      await waitFor(() => expect(screen.getByRole('listitem').textContent).toContain('Made by you'));
      expect(calls('post')[0]?.[1]).toBe('/api/webhooks/{webhookId}/take-over');
      expect(screen.getByRole('listitem').textContent).toContain('Off');
      await user.click(screen.getByRole('button', { name: `More for ${URL_A}` }));
      await screen.findByRole('menuitem', { name: 'Edit…' });
      expect(screen.queryByRole('menuitem', { name: 'Take over…' })).toBeNull();
    });
  });

  describe('deleting', () => {
    it('asks first, names the address, and deletes only on the confirmation', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await pick(user, URL_A, 'Delete…');
      const box = await screen.findByRole('alertdialog');
      expect(within(box).getByText(/delivery log is deleted/)).toBeDefined();
      expect(calls('delete')).toHaveLength(0);
      await user.click(within(box).getByRole('button', { name: 'Delete webhook' }));
      await waitFor(() => expect(screen.queryByRole('list', { name: 'Webhooks' })).toBeNull());
      expect(calls('delete')[0]).toEqual([
        'delete',
        '/api/webhooks/{webhookId}',
        { path: { webhookId: webhook().id } },
      ]);
      expect(toast).toHaveBeenCalledWith('Webhook deleted');
    });

    it('puts focus on the next webhook once the deleted one is gone, not on the body', async () => {
      const second = webhook({ id: '0193f300-0000-7000-8000-000000000002', url: URL_B });
      const { user } = setup({ webhooks: [webhook(), second] });
      await pick(user, URL_A, 'Delete…');
      const box = await screen.findByRole('alertdialog');
      await user.click(within(box).getByRole('button', { name: 'Delete webhook' }));
      await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
      await waitFor(() => expect(document.activeElement?.closest('li')?.getAttribute('data-row')).toBe(second.id));
    });

    it('still puts focus on the next webhook when Tab wrapped inside the dialog before confirming', async () => {
      const second = webhook({ id: '0193f300-0000-7000-8000-000000000002', url: URL_B });
      const { user } = setup({ webhooks: [webhook(), second] });
      await pick(user, URL_A, 'Delete…');
      const box = await screen.findByRole('alertdialog');
      await waitFor(() => expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Cancel' })));
      // Back from the first button: past the dialog's focus guard and round to the last.
      await user.tab({ shift: true });
      await waitFor(() =>
        expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Close dialog' })),
      );
      await user.tab({ shift: true });
      await waitFor(() =>
        expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Delete webhook' })),
      );
      await user.keyboard('{Enter}');
      await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
      await waitFor(() => expect(document.activeElement?.closest('li')?.getAttribute('data-row')).toBe(second.id));
    });

    it('keeps the webhook and the dialog when the server fails', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await pick(user, URL_A, 'Delete…');
      const box = await screen.findByRole('alertdialog');
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { code: 'internal_error', status: 500 }));
      await user.click(within(box).getByRole('button', { name: 'Delete webhook' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Couldn’t delete the webhook. Try again.'));
      expect(screen.queryByRole('alertdialog')).not.toBeNull();
    });
  });

  describe('the delivery log', () => {
    const sent = [
      delivery({
        eventType: 'comment.created',
        durationMs: 1400,
        state: 'failed',
        statusCode: 500,
        error: 'http_500',
        attempt: 3,
      }),
      delivery({ eventType: 'issue.created' }),
      delivery({
        eventType: 'issue.updated',
        state: 'failed',
        statusCode: null,
        error: 'blocked:address_not_allowed',
        durationMs: 4,
      }),
      delivery({ eventType: 'ping', origin: 'ping', durationMs: 80 }),
    ];

    async function openLog(user: User) {
      await user.click(await screen.findByRole('button', { name: `Deliveries of ${URL_A}` }));
      return await screen.findByRole('table', { name: `Deliveries of ${URL_A}` });
    }

    it('opens under the webhook with the event, the result, the duration and the time of each attempt', async () => {
      const { user } = setup({ webhooks: [webhook()], deliveries: sent });
      const button = await screen.findByRole('button', { name: `Deliveries of ${URL_A}` });
      expect(button.getAttribute('aria-expanded')).toBe('false');
      const table = await openLog(user);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((cell) => cell.textContent),
      ).toEqual(['Event', 'Result', 'Duration', 'Time', 'Actions']);
      const rows = within(table).getAllByRole('row').slice(1);
      expect(rows[0]?.textContent).toContain('Comment created');
      expect(rows[0]?.textContent).toContain('Attempt 3');
      expect(rows[0]?.textContent).toContain('Failed: status 500');
      expect(rows[0]?.textContent).toContain('1.4 s');
      expect(rows[1]?.textContent).toContain('Delivered (200)');
      expect(rows[1]?.textContent).toContain('120 ms');
      expect(rows[2]?.textContent).toContain('Failed: address not allowed');
      expect(rows[3]?.textContent).toContain('Test event');
      expect(calls('get').some(([, path]) => path === '/api/webhooks/{webhookId}/deliveries')).toBe(true);
    });

    it('says nothing has been sent yet when the log is empty', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await user.click(await screen.findByRole('button', { name: `Deliveries of ${URL_A}` }));
      expect(await screen.findByText(/Nothing has been sent yet\./)).toBeDefined();
    });

    it('queues a test event, opens the log and shows the entry as waiting', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await user.click(await screen.findByRole('button', { name: `Send test event to ${URL_A}` }));
      expect(calls('post')[0]?.[1]).toBe('/api/webhooks/{webhookId}/ping');
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Test event queued. It is sent within a few seconds.'));
      const table = await screen.findByRole('table', { name: `Deliveries of ${URL_A}` });
      expect(await within(table).findByText('Waiting')).toBeDefined();
      expect(within(table).getByText('Test event')).toBeDefined();
      // No Redeliver on a test event, and none while it has not been sent.
      expect(within(table).queryByRole('button', { name: /^Redeliver/ })).toBeNull();
    });

    it('says why a test event was refused, in the server’s words, and does not open the log', async () => {
      const { user } = setup({ webhooks: [webhook({ enabled: false })] });
      await loaded();
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('This webhook is turned off. Turn it on first.', { code: 'conflict', status: 409 }),
      );
      await user.click(await screen.findByRole('button', { name: `Send test event to ${URL_A}` }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('This webhook is turned off. Turn it on first.'));
      expect(screen.queryByRole('table')).toBeNull();
    });

    it('says to wait when the limit is reached', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await loaded();
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('x', { code: 'rate_limited', status: 429, retryAfterSeconds: 30 }),
      );
      await user.click(await screen.findByRole('button', { name: `Send test event to ${URL_A}` }));
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith(
          'Too many test events and redeliveries for this webhook. Try again in a minute.',
        ),
      );
    });

    it('redelivers the event of an entry, and reads the log again to show the new one', async () => {
      const entry = delivery({ eventType: 'comment.created', state: 'failed', statusCode: 500, error: 'http_500' });
      const { user } = setup({ webhooks: [webhook()], deliveries: [entry] });
      const table = await openLog(user);
      await user.click(within(table).getByRole('button', { name: /^Redeliver Comment created/ }));
      expect(calls('post')[0]).toEqual([
        'post',
        '/api/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver',
        { path: { webhookId: webhook().id, deliveryId: entry.id } },
      ]);
      expect(toast).toHaveBeenCalledWith('Queued. It is sent within a few seconds.');
      expect(await within(table).findByText('Redelivery')).toBeDefined();
      expect(within(table).getByText('Waiting')).toBeDefined();
    });

    it('shows the refusal of a redelivery of an event that is still being tried', async () => {
      const entry = delivery({ state: 'failed', statusCode: 500, error: 'http_500' });
      const { user } = setup({ webhooks: [webhook()], deliveries: [entry] });
      const table = await openLog(user);
      apiMock.mockRejectedValueOnce(
        new ApiRequestError('This event is still being delivered. Wait for it to finish.', {
          code: 'conflict',
          status: 409,
        }),
      );
      await user.click(within(table).getByRole('button', { name: /^Redeliver/ }));
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith('This event is still being delivered. Wait for it to finish.'),
      );
    });

    it('reads the log again every few seconds while a recent entry waits, and stops when nothing does', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const waiting = delivery({
        eventType: 'ping',
        origin: 'ping',
        state: 'waiting',
        statusCode: null,
        durationMs: null,
        attemptedAt: null,
        createdAt: new Date().toISOString(),
      });
      const { user, setLog } = setup({ webhooks: [webhook()], deliveries: [waiting] });
      const table = await openLog(user);
      expect(within(table).getByText('Waiting')).toBeDefined();
      const reads = () => calls('get').filter(([, path]) => path === '/api/webhooks/{webhookId}/deliveries').length;
      const before = reads();

      setLog([
        { ...waiting, state: 'delivered', statusCode: 200, durationMs: 90, attemptedAt: new Date().toISOString() },
      ]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DELIVERY_POLL_MS + 100);
      });
      await waitFor(() => expect(within(screen.getByRole('table')).getByText('Delivered (200)')).toBeDefined());
      expect(reads()).toBeGreaterThan(before);

      const after = reads();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DELIVERY_POLL_MS * 3);
      });
      expect(reads()).toBe(after);
    });

    it('says that a waiting entry waits because the receiver asked to slow down', async () => {
      const limited = delivery({ state: 'waiting', statusCode: 429, error: 'http_429' });
      const { user } = setup({ webhooks: [webhook()], deliveries: [limited] });
      const table = await openLog(user);
      expect(within(table).getByText('Waiting: the receiver asked to slow down')).toBeDefined();
    });

    it('does not poll for a retry that is due later, and Refresh reads it on demand', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const later = delivery({
        attempt: 2,
        state: 'waiting',
        statusCode: null,
        durationMs: null,
        attemptedAt: null,
        createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        nextAttemptAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      });
      const { user } = setup({ webhooks: [webhook()], deliveries: [later] });
      await openLog(user);
      const reads = () => calls('get').filter(([, path]) => path === '/api/webhooks/{webhookId}/deliveries').length;
      const before = reads();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DELIVERY_POLL_MS * 3);
      });
      expect(reads()).toBe(before);
      await user.click(screen.getByRole('button', { name: `Refresh the deliveries of ${URL_A}` }));
      await waitFor(() => expect(reads()).toBe(before + 1));
    });

    it('says it could not load the log, and shows nothing of the secret or a body in it', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      await loaded();
      apiMock.mockRejectedValueOnce(new ApiRequestError('x', { code: 'internal_error', status: 500 }));
      await user.click(await screen.findByRole('button', { name: `Deliveries of ${URL_A}` }));
      expect(await screen.findByText(/Couldn’t load the deliveries/)).toBeDefined();
      expect(document.body.textContent).not.toContain('whsec_');
    });
  });

  describe('with the keyboard only', () => {
    it('creates a webhook from the first Tab to the secret with Enter and Space', async () => {
      const { user } = setup();
      await loaded();
      headerCreate().focus();
      await user.keyboard('{Enter}');
      const box = await dialog();
      // The address has focus (autoFocus).
      expect(document.activeElement).toBe(within(box).getByRole('textbox', { name: 'URL' }));
      await user.keyboard(URL_A);
      await user.tab();
      expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Select all issues events' }));
      await user.tab();
      expect(document.activeElement).toBe(within(box).getByRole('checkbox', { name: /^Issue created/ }));
      await user.keyboard(' ');
      expect((document.activeElement as HTMLInputElement).checked).toBe(true);
      await user.keyboard('{Enter}');
      expect(await within(box).findByRole('textbox', { name: 'Signing secret' })).toBeDefined();
      expect(document.activeElement).toBe(within(box).getByRole('textbox', { name: 'Signing secret' }));
    });

    it('opens and closes the log with Enter', async () => {
      const { user } = setup({ webhooks: [webhook()] });
      const button = await screen.findByRole('button', { name: `Deliveries of ${URL_A}` });
      button.focus();
      await user.keyboard('{Enter}');
      expect(button.getAttribute('aria-expanded')).toBe('true');
      await user.keyboard('{Enter}');
      expect(button.getAttribute('aria-expanded')).toBe('false');
    });
  });
});
