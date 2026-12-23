import { createHmac, timingSafeEqual } from 'node:crypto';

/** The header GitHub signs a delivery with. */
export const GITHUB_SIGNATURE_HEADER = 'x-hub-signature-256';

/** Whether `header` is `sha256=<HMAC-SHA256 of the body>` with `secret` as the key, compared in constant time. */
export function verifyGithubSignature(secret: string, body: Buffer, header: string | undefined): boolean {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(header ?? '')?.[1];
  if (!given) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(Buffer.from(given, 'hex'), expected);
}
