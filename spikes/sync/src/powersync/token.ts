// In the product the backend signs this (RS256 or EdDSA with a JWKS endpoint).
import { createHmac } from 'node:crypto';

export function token(userId: string) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${enc({ alg: 'HS256', kid: 'spike', typ: 'JWT' })}.${enc({ sub: userId, aud: 'powersync-spike', iat: now, exp: now + 600 })}`;
  return `${body}.${createHmac('sha256', 'spike-only-secret-spike-only-secret').update(body).digest('base64url')}`;
}
