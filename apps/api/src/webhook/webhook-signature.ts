import { createHmac, timingSafeEqual } from 'node:crypto';

// The signature of a webhook request (#443, P13), the scheme the guide documents for receivers:
//
//   Thrustq-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
//
// - The key is the webhook's secret as shown to the owner, the whole `whsec_…` string, as UTF-8.
// - `t` is the time this attempt was sent, so every attempt has a new signature and a receiver can refuse a request
//   that is too old (a replay). The body is the exact bytes of the request: a receiver signs what it received, never
//   a re-serialised parse of it.
// - `v1` is the version of the scheme: a later scheme adds `v2=` to the same header and old receivers keep working.

export const SIGNATURE_HEADER = 'Thrustq-Signature';

/** The hex HMAC-SHA256, with the secret as key, of `<timestamp>.<body>`. */
export function signatureOf(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(body, 'utf8').digest('hex');
}

/** The value of the `Thrustq-Signature` header for a request sent at `timestamp` (unix seconds). */
export function signatureHeader(secret: string, timestamp: number, body: string): string {
  return `t=${timestamp},v1=${signatureOf(secret, timestamp, body)}`;
}

/**
 * What a receiver does, for the tests and as the reference the guide's Node example follows: the header has the form,
 * `t` is within `toleranceSeconds` of `nowSeconds`, and one of its `v1` values equals the signature of the body,
 * compared in constant time.
 */
export function verifySignature(
  secret: string,
  header: string,
  body: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): boolean {
  const parts = header.split(',').map((part) => part.trim().split('=', 2) as [string, string | undefined]);
  const timestamp = Number(parts.find(([name]) => name === 't')?.[1]);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = Buffer.from(signatureOf(secret, timestamp, body), 'hex');
  return parts
    .filter(([name]) => name === 'v1')
    .some(([, value]) => {
      const given = Buffer.from(value ?? '', 'hex');
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}
