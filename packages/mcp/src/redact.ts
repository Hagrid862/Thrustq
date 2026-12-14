import { API_TOKEN_PREFIX } from '@thrustq/shared';

/** Any Thrustq token, also one that is not ours: a secret scanner's pattern, `tq_pat_` and the characters after it. */
const ANY_TOKEN = new RegExp(`${API_TOKEN_PREFIX}[A-Za-z0-9_-]{8,}`, 'g');

/**
 * Takes the secret out of any text that leaves this process: a log line, a tool result, an error. The configured token
 * is replaced wherever it is (also inside a longer string, or after `Bearer`), and so is anything that looks like a
 * Thrustq token. It is the last line of defence: nothing here is meant to hold the token in the first place.
 */
export function makeRedactor(token: string): (text: string) => string {
  return (text) => text.split(token).join('[token]').replace(ANY_TOKEN, '[token]');
}
