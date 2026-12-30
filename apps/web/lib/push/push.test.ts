// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { pushOwner, rememberPushOwner } from './owner';
import { disablePush, enablePush, pushState, refreshPush } from './push';

// #704: the browser's side of web push, against a fake of the browser's push manager.
vi.mock('../api/client', () => ({ api: vi.fn() }));

const KEY = 'BP8_-wQ';
const bytesOf = (values: number[]) => new Uint8Array(values).buffer;
const KEY_BYTES = [4, 255, 63, 251, 4];

function fakeSubscription(key = KEY_BYTES) {
  return {
    endpoint: 'https://push.example.com/send/1',
    options: { applicationServerKey: bytesOf(key) },
    toJSON: () => ({ endpoint: 'https://push.example.com/send/1', keys: { p256dh: 'P', auth: 'A' } }),
    unsubscribe: vi.fn(async () => true),
  };
}

let subscription: ReturnType<typeof fakeSubscription> | null;
let permission: NotificationPermission;
const subscribe = vi.fn(async () => {
  subscription = fakeSubscription();
  return subscription;
});

beforeEach(() => {
  localStorage.clear();
  subscription = null;
  permission = 'granted';
  subscribe.mockClear();
  const registration = { active: {}, pushManager: { getSubscription: async () => subscription, subscribe } };
  vi.stubGlobal('navigator', {
    serviceWorker: { getRegistration: async () => registration, ready: Promise.resolve(registration) },
  });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    get permission() {
      return permission;
    },
    requestPermission: async () => permission,
  });
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (method: string) =>
    method === 'get' ? { public_key: KEY } : { status: 'ok' }) as unknown as typeof api);
});

const sent = () => vi.mocked(api).mock.calls.filter(([method]) => method !== 'get');

describe('web push in the browser', () => {
  it('subscribes with the server’s key, tells the server and remembers whose it is', async () => {
    expect(await pushState('u1')).toEqual({ status: 'off', key: KEY });
    expect(await enablePush('u1', KEY)).toBe('on');
    expect(subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array(KEY_BYTES),
    });
    expect(sent()).toEqual([
      [
        'put',
        '/api/push/subscriptions',
        { body: { endpoint: 'https://push.example.com/send/1', keys: { p256dh: 'P', auth: 'A' } } },
      ],
    ]);
    expect(pushOwner()).toBe('u1');
    expect((await pushState('u1')).status).toBe('on');
    expect((await pushState('u2')).status).toBe('off');
  });

  it('does nothing when the person refuses', async () => {
    permission = 'denied';
    expect(await enablePush('u1', KEY)).toBe('blocked');
    expect(subscribe).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect((await pushState('u1')).status).toBe('blocked');
  });

  it('unsubscribes the browser and then tells the server, which may be out of reach', async () => {
    await enablePush('u1', KEY);
    const held = subscription;
    vi.mocked(api).mockRejectedValue(new Error('offline'));
    await disablePush();
    expect(held?.unsubscribe).toHaveBeenCalled();
    expect(sent().at(-1)).toEqual(['delete', '/api/push/subscriptions', { body: { endpoint: held?.endpoint } }]);
    expect(pushOwner()).toBeNull();
  });

  it('hands the subscription to a new session, and renews one made with another key', async () => {
    rememberPushOwner('u1');
    subscription = fakeSubscription([4, 1, 2, 3, 4]);
    const old = subscription;
    await refreshPush('u1');
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveLength(1);
  });

  it('drops the subscription somebody else left here, and leaves a browser without push alone', async () => {
    await refreshPush('u1');
    expect(api).not.toHaveBeenCalled();
    rememberPushOwner('u1');
    subscription = fakeSubscription();
    const theirs = subscription;
    await refreshPush('u2');
    expect(theirs.unsubscribe).toHaveBeenCalled();
    expect(sent()).toEqual([]);
    expect(pushOwner()).toBeNull();
  });
});
