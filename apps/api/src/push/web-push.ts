import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';

// The two standards a web push needs (#704), with `node:crypto` and no dependency: RFC 8291 (the message is encrypted
// for one browser, `aes128gcm`) and RFC 8292 (VAPID: the request is signed with the server's own key pair).

const CURVE = 'prime256v1';
const POINT_BYTES = 65;
const SCALAR_BYTES = 32;
const AUTH_BYTES = 16;
/** One record holds the whole message: push services take 4096 bytes. */
const RECORD_SIZE = 4096;
/** How long the signature of one request is good for. RFC 8292 allows at most 24 hours. */
const TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;

export interface VapidKeys {
  /** The uncompressed point, base64url: what a browser subscribes with. */
  readonly publicKey: string;
  readonly privateKey: KeyObject;
  /** `mailto:` or `https:`: how a push service reaches whoever runs this server. */
  readonly subject: string;
}

/**
 * The key pair of `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (base64url, as `web-push generate-vapid-keys` prints
 * them), or null when the two are no P-256 pair.
 */
export function vapidKeys(publicKey: string, privateKey: string, subject: string): VapidKeys | null {
  const point = Buffer.from(publicKey, 'base64url');
  const scalar = Buffer.from(privateKey, 'base64url');
  if (point.length !== POINT_BYTES || scalar.length === 0 || scalar.length > SCALAR_BYTES) return null;
  // Node gives a scalar with leading zeros back shorter; a JWK wants all 32 bytes.
  const d = Buffer.concat([Buffer.alloc(SCALAR_BYTES - scalar.length), scalar]);
  try {
    const ecdh = createECDH(CURVE);
    ecdh.setPrivateKey(d);
    if (!ecdh.getPublicKey().equals(point)) return null;
  } catch {
    return null;
  }
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: d.toString('base64url'),
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    },
  });
  return { publicKey: point.toString('base64url'), privateKey: key, subject };
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The `Authorization` header of a request to `endpoint` (RFC 8292): a token for that push service's origin only. */
export function vapidAuthorization(keys: VapidKeys, endpoint: string, now: Date): string {
  const unsigned = `${json({ typ: 'JWT', alg: 'ES256' })}.${json({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + TOKEN_LIFETIME_SECONDS,
    sub: keys.subject,
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${signature.toString('base64url')}, k=${keys.publicKey}`;
}

const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
const ONE = Buffer.from([1]);

/** The browser's side of one subscription, base64url. */
export interface SubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

/** Whether these can be encrypted for: a point on the curve and a secret of the right length. */
export function usableSubscriptionKeys(keys: SubscriptionKeys): boolean {
  const point = Buffer.from(keys.p256dh, 'base64url');
  if (point.length !== POINT_BYTES || point[0] !== 4) return false;
  if (Buffer.from(keys.auth, 'base64url').length !== AUTH_BYTES) return false;
  try {
    const ecdh = createECDH(CURVE);
    ecdh.generateKeys();
    ecdh.computeSecret(point);
    return true;
  } catch {
    return false;
  }
}

/**
 * The request body for `message` (RFC 8291): encrypted so that only the subscribed browser reads it, not the push
 * service. `fixed` is for the test vector of the RFC; a real message has a new key pair and salt each time.
 */
export function encryptPushMessage(
  message: Buffer,
  keys: SubscriptionKeys,
  fixed?: { readonly privateKey: Buffer; readonly salt: Buffer },
): Buffer {
  const browserPublic = Buffer.from(keys.p256dh, 'base64url');
  const auth = Buffer.from(keys.auth, 'base64url');
  const ecdh = createECDH(CURVE);
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const serverPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(browserPublic);
  const salt = fixed?.salt ?? randomBytes(16);

  const info = Buffer.concat([Buffer.from('WebPush: info\0'), browserPublic, serverPublic, ONE]);
  const input = hmac(hmac(auth, shared), info);
  const prk = hmac(salt, input);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // 0x02: the last (and only) record.
  const sealed = Buffer.concat([
    cipher.update(Buffer.concat([message, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(serverPublic.length, 20);
  return Buffer.concat([header, serverPublic, sealed]);
}
