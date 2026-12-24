import { createHmac, timingSafeEqual } from 'node:crypto';

// GitLab does not sign a delivery: it sends the "Secret token" of the webhook as it is, in `X-Gitlab-Token`. So GitLab
// gets a token of its own, derived from the integration's secret: it needs no column, it rotates with the secret, and
// whoever learns it from a GitLab server can't sign a GitHub delivery.

/** The header GitLab sends the token in. */
export const GITLAB_TOKEN_HEADER = 'x-gitlab-token';

export const gitlabToken = (secret: string): string =>
  `gltok_${createHmac('sha256', secret).update('thrustq:gitlab-webhook-token').digest('base64url')}`;

/** Whether `header` is the token of `secret`, compared in constant time. */
export function verifyGitlabToken(secret: string, header: string | undefined): boolean {
  const expected = Buffer.from(gitlabToken(secret));
  const given = Buffer.from(header ?? '');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
