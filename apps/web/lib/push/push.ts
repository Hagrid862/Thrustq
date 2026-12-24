/**
 * Web push in this browser (#704): turning it on and off, and keeping the server's copy of the subscription current.
 * The server sends (`apps/api/src/push`), the service worker shows (`lib/offline/worker.ts`). Plain TypeScript with no
 * React. Load it on demand: only the settings and a browser with push on need it.
 */
import { api } from '../api/client';
import { forgetPushOwner, pushOwner, rememberPushOwner } from './owner';

/**
 * - `hidden`: the server has no web push, or this browser has no service workers at all. Nothing to show.
 * - `unsupported`: this browser can't, as it runs now (an iPhone outside the home screen app, a development build).
 * - `blocked`: the person refused notifications for this site.
 */
export type PushStatus = 'hidden' | 'unsupported' | 'blocked' | 'off' | 'on';

export type PushState = { status: PushStatus; key: string | null };

/** How long a page waits for the worker that the first load is still registering. */
const WORKER_WAIT_MS = 3000;

const hasWorkers = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
const canPush = () => hasWorkers() && 'PushManager' in globalThis && 'Notification' in globalThis;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  const found = await navigator.serviceWorker.getRegistration('/');
  if (found?.active) return found;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), WORKER_WAIT_MS);
  });
  const ready = await Promise.race([navigator.serviceWorker.ready, late]);
  clearTimeout(timer);
  return ready;
}

const bytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (character) => character.charCodeAt(0));

/** Whether `subscription` was made with the server's current key: after a change of keys it takes no message. */
function madeWith(subscription: PushSubscription, key: string): boolean {
  const made = subscription.options.applicationServerKey;
  if (!made) return true;
  const current = bytes(key);
  const theirs = new Uint8Array(made);
  return theirs.length === current.length && theirs.every((byte, index) => byte === current[index]);
}

const serverKey = async () => (await api('get', '/api/push/config')).public_key;

/** Gives the server the subscription of this browser. */
async function send(subscription: PushSubscription): Promise<void> {
  const { endpoint, keys } = subscription.toJSON();
  await api('put', '/api/push/subscriptions', {
    body: { endpoint: endpoint ?? '', keys: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' } },
  });
}

async function subscribe(worker: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  let subscription = await worker.pushManager.getSubscription();
  if (subscription && !madeWith(subscription, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  // `userVisibleOnly`: every message shows a notification, which browsers require.
  return subscription ?? worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
}

/** What the settings show for `userId`. Rejects when the server can't be asked. */
export async function pushState(userId: string): Promise<PushState> {
  if (!hasWorkers()) return { status: 'hidden', key: null };
  const key = await serverKey();
  if (!key) return { status: 'hidden', key: null };
  if (!canPush()) return { status: 'unsupported', key };
  if (Notification.permission === 'denied') return { status: 'blocked', key };
  const worker = await registration();
  if (!worker) return { status: 'unsupported', key };
  const subscription = await worker.pushManager.getSubscription();
  const on = subscription !== null && pushOwner() === userId && madeWith(subscription, key);
  return { status: on && Notification.permission === 'granted' ? 'on' : 'off', key };
}

/**
 * Turns push on in this browser. Call it from the click itself: the permission prompt comes first, which Safari only
 * shows for one. `blocked` when the person said no, `off` when they closed the prompt.
 */
export async function enablePush(userId: string, key: string): Promise<'on' | 'off' | 'blocked'> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off';
  const worker = await registration();
  if (!worker) throw new Error('No service worker');
  await send(await subscribe(worker, key));
  rememberPushOwner(userId);
  return 'on';
}

/**
 * Turns push off in this browser. The browser lets go first: should the server not hear of it, the push service tells
 * it at the next message, and it forgets the subscription then.
 */
export async function disablePush(): Promise<void> {
  const worker = await registration();
  const subscription = await worker?.pushManager.getSubscription();
  forgetPushOwner();
  if (!subscription) return;
  await subscription.unsubscribe();
  await api('delete', '/api/push/subscriptions', { body: { endpoint: subscription.endpoint } }).catch(() => {});
}

/**
 * For a confirmed session in a browser that has push on: the server's subscription belongs to the session it was made
 * in, so a new sign-in hands it over again. One left behind by somebody else is dropped. Never rejects.
 */
export async function refreshPush(userId: string): Promise<void> {
  try {
    const owner = pushOwner();
    if (!owner || !canPush() || Notification.permission !== 'granted') return;
    const worker = await registration();
    if (!worker) return;
    if (owner !== userId) {
      await (await worker.pushManager.getSubscription())?.unsubscribe();
      forgetPushOwner();
      return;
    }
    const key = await serverKey();
    if (key) await send(await subscribe(worker, key));
  } catch {
    // Offline, or the browser refused: the next load tries again.
  }
}
