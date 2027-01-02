import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type Http2Server, type IncomingHttpHeaders, type ServerHttp2Stream } from 'node:http2';
import { type AddressInfo, createServer as createTcpServer } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config/config.js';
import { apnsKey, createApnsSender } from './apns.js';
import { createFcmSender, FCM_TOKEN_URL, fcmAccount } from './fcm.js';
import { createNativePush, type NativeDevice, type NativeMessage } from './native-push.js';

// Keys made here and thrown away: nothing was registered with Apple or Google.
const apple = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const applePem = apple.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = JSON.stringify({
  project_id: 'thrustq-test',
  client_email: 'push@thrustq-test.iam.gserviceaccount.com',
  private_key: google.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
});

const message: NativeMessage = {
  title: 'WEB-1 A title',
  body: 'Ada commented',
  tag: 'thrustq-0199',
  data: { workspace_id: 'ws', path: '/issues/WEB-1' },
};
const now = new Date('2027-01-02T12:00:00Z');
const part = (jwt: string, index: number) =>
  JSON.parse(Buffer.from(jwt.split('.')[index] ?? '', 'base64url').toString());
const signed = (jwt: string, key: Parameters<typeof verify>[2]) => {
  const [header, claims, signature] = jwt.split('.');
  return verify('sha256', Buffer.from(`${header}.${claims}`), key, Buffer.from(signature ?? '', 'base64url'));
};

describe('what turns device push on', () => {
  const platforms = (environment: Record<string, string>) => createNativePush(loadConfig(environment)).platforms;
  const apns = { APNS_PRIVATE_KEY: applePem, APNS_KEY_ID: 'ABC123DEF4', APNS_TEAM_ID: 'TEAM123456' };

  it('is off without keys, and each platform is on with its own', () => {
    expect(platforms({})).toEqual([]);
    expect(platforms({ APNS_PRIVATE_KEY: '', FCM_SERVICE_ACCOUNT: '' })).toEqual([]);
    expect(platforms(apns)).toEqual(['ios']);
    expect(platforms({ FCM_SERVICE_ACCOUNT: account })).toEqual(['android']);
    expect(platforms({ FCM_SERVICE_ACCOUNT: Buffer.from(account).toString('base64') })).toEqual(['android']);
    expect(platforms({ ...apns, APNS_PRIVATE_KEY: applePem.replaceAll('\n', '\\n') })).toEqual(['ios']);
  });

  it('refuses at start half a set and keys that are none, without quoting them', () => {
    for (const environment of [
      { APNS_KEY_ID: 'ABC123DEF4' },
      { ...apns, APNS_PRIVATE_KEY: 'not-a-key' },
      { ...apns, APNS_TEAM_ID: 'short' },
      { FCM_SERVICE_ACCOUNT: '{"project_id":"x"}' },
      { FCM_SERVICE_ACCOUNT: 'not-a-key' },
    ]) {
      expect(() => loadConfig(environment)).toThrow(/APNS_|FCM_/);
      expect(() => loadConfig(environment)).not.toThrow(/not-a-key/);
    }
  });
});

describe('the Apple sender', () => {
  const received: { headers: IncomingHttpHeaders; body: string }[] = [];
  let answer: { status: number; reason?: string };
  let server: Http2Server;
  let origin: string;

  beforeAll(async () => {
    server = createServer();
    server.on('stream', (stream: ServerHttp2Stream, headers) => {
      let body = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        body += chunk;
      });
      stream.on('end', () => {
        received.push({ headers, body });
        stream.respond({ ':status': answer.status });
        stream.end(answer.reason ? JSON.stringify({ reason: answer.reason }) : '');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });
  beforeEach(() => {
    received.length = 0;
    answer = { status: 200 };
  });

  const device: NativeDevice = { platform: 'ios', token: 'ab'.repeat(32), apnsEnvironment: 'development' };
  const key = apnsKey(applePem, 'ABC123DEF4', 'TEAM123456', 'com.example.app');
  const sender = (origins = { development: origin, production: 'http://127.0.0.1:1' }) => {
    if (!key) throw new Error('The test key was not read');
    return createApnsSender(key, origins).open();
  };

  it('posts the notification with a signed provider token', async () => {
    const connection = sender();
    expect(await connection.send(device, message, now)).toEqual({ outcome: 'sent' });
    await connection.send(device, message, new Date(now.getTime() + 60_000));
    connection.close();

    const [first, second] = received;
    expect(first?.headers).toMatchObject({
      ':method': 'POST',
      ':path': `/3/device/${device.token}`,
      'apns-topic': 'com.example.app',
      'apns-push-type': 'alert',
      'apns-collapse-id': message.tag,
    });
    const jwt = String(first?.headers.authorization).replace('bearer ', '');
    expect(part(jwt, 0)).toEqual({ alg: 'ES256', kid: 'ABC123DEF4' });
    expect(part(jwt, 1)).toEqual({ iss: 'TEAM123456', iat: now.getTime() / 1000 });
    expect(signed(jwt, { key: apple.publicKey, dsaEncoding: 'ieee-p1363' })).toBe(true);
    // The same token again: Apple refuses one made anew this often.
    expect(second?.headers.authorization).toBe(first?.headers.authorization);
    expect(JSON.parse(first?.body ?? '')).toEqual({
      aps: { alert: { title: message.title, body: message.body }, sound: 'default', 'thread-id': 'ws' },
      body: message.data,
    });
  });

  it('gives up on a peer that never answers, connected or still connecting', async () => {
    const silent = createTcpServer(() => undefined);
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const { port } = silent.address() as AddressInfo;
    // Over TLS the handshake never ends; without it the connection is up and the request is never answered.
    for (const url of [`https://127.0.0.1:${port}`, `http://127.0.0.1:${port}`]) {
      if (!key) throw new Error('The test key was not read');
      const connection = createApnsSender(key, { development: url, production: url }, 200).open();
      expect(await connection.send(device, message, now), url).toEqual({ outcome: 'unreachable' });
      connection.close();
    }
    silent.close();
  });

  it('tells a token that is gone from a refusal and from silence', async () => {
    const connection = sender();
    answer = { status: 410, reason: 'Unregistered' };
    expect(await connection.send(device, message, now)).toEqual({ outcome: 'gone', reason: 'Unregistered' });
    answer = { status: 400, reason: 'BadDeviceToken' };
    expect(await connection.send(device, message, now)).toEqual({ outcome: 'gone', reason: 'BadDeviceToken' });
    answer = { status: 403, reason: 'InvalidProviderToken' };
    expect(await connection.send(device, message, now)).toEqual({ outcome: 'failed', reason: 'InvalidProviderToken' });
    // A production token goes to the other gateway, where nobody answers.
    expect(await connection.send({ ...device, apnsEnvironment: 'production' }, message, now)).toEqual({
      outcome: 'unreachable',
    });
    connection.close();
  });
});

describe('the Google sender', () => {
  const device: NativeDevice = { platform: 'android', token: 'device-token:APA91b', apnsEnvironment: null };
  const parsed = fcmAccount(account);

  function gateway() {
    const requests: { url: string; init: RequestInit }[] = [];
    const state = { tokenStatus: 200, status: 200, body: {} as object, silent: false };
    const fetcher = (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      if (state.silent) throw new Error('timeout');
      if (url === FCM_TOKEN_URL) return Response.json({ access_token: 'access' }, { status: state.tokenStatus });
      return Response.json(state.body, { status: state.status });
    }) as typeof fetch;
    if (!parsed) throw new Error('The test account was not read');
    return { requests, state, sender: createFcmSender(parsed, fetcher) };
  }

  it('asks for one access token with a signed assertion, and sends with it', async () => {
    const { requests, sender } = gateway();
    const results = await Promise.all([sender.send(device, message, now), sender.send(device, message, now)]);
    expect(results).toEqual([{ outcome: 'sent' }, { outcome: 'sent' }]);
    expect(requests.map((r) => r.url)).toEqual([
      FCM_TOKEN_URL,
      'https://fcm.googleapis.com/v1/projects/thrustq-test/messages:send',
      'https://fcm.googleapis.com/v1/projects/thrustq-test/messages:send',
    ]);
    const assertion = new URLSearchParams(String(requests[0]?.init.body)).get('assertion') ?? '';
    expect(part(assertion, 1)).toMatchObject({
      iss: 'push@thrustq-test.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: FCM_TOKEN_URL,
    });
    expect(signed(assertion, google.publicKey)).toBe(true);
    expect(requests[1]?.init.headers).toMatchObject({ Authorization: 'Bearer access' });
    expect(JSON.parse(String(requests[1]?.init.body)).message).toMatchObject({
      token: device.token,
      notification: { title: message.title, body: message.body },
      data: { body: JSON.stringify(message.data), tag: message.tag },
      android: { priority: 'high', notification: { tag: message.tag, channel_id: 'inbox' } },
    });
  });

  it('tells a token that is gone from a refusal and from silence', async () => {
    const { state, sender } = gateway();
    state.status = 404;
    state.body = { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } };
    expect(await sender.send(device, message, now)).toEqual({ outcome: 'gone', reason: 'UNREGISTERED' });
    state.status = 400;
    state.body = { error: { status: 'INVALID_ARGUMENT' } };
    expect(await sender.send(device, message, now)).toEqual({ outcome: 'failed', reason: 'INVALID_ARGUMENT' });
    state.silent = true;
    expect(await sender.send(device, message, now)).toEqual({ outcome: 'unreachable' });
  });

  it('asks again for an access token after a refused one', async () => {
    const { requests, state, sender } = gateway();
    state.tokenStatus = 400;
    expect(await sender.send(device, message, now)).toEqual({ outcome: 'failed', reason: 'access_token_refused' });
    state.tokenStatus = 200;
    expect(await sender.send(device, message, now)).toEqual({ outcome: 'sent' });
    expect(requests.filter((r) => r.url === FCM_TOKEN_URL)).toHaveLength(2);
  });
});
