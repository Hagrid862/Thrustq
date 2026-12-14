import { API_TOKEN_PATTERN } from '@thrustq/shared';

export type Config = {
  /** The address people open, without a trailing slash: `https://thrustq.example.com`. */
  baseUrl: string;
  token: string;
};

/** A setting that is missing or wrong. The message is for a person and holds no part of the token. */
export class ConfigError extends Error {}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Reads `THRUSTQ_URL` and `THRUSTQ_TOKEN`. Everything is checked before any request, so a typo never sends the token
 * anywhere: the address must be https (plain http only for this machine), with no user name or password in it.
 */
export function readConfig(env: Record<string, string | undefined>): Config {
  const rawUrl = env.THRUSTQ_URL?.trim();
  const token = env.THRUSTQ_TOKEN?.trim();
  if (!rawUrl) {
    throw new ConfigError(
      'THRUSTQ_URL is not set. Set it to the address of your Thrustq, for example https://thrustq.example.com.',
    );
  }
  if (!token) {
    throw new ConfigError(
      'THRUSTQ_TOKEN is not set. Make an API token in Thrustq (workspace menu, API tokens) and put it in THRUSTQ_TOKEN.',
    );
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError('THRUSTQ_URL is not a web address. Use something like https://thrustq.example.com.');
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new ConfigError(
      'THRUSTQ_URL must start with https:// so the token is not sent in clear text (http:// is only accepted for localhost).',
    );
  }
  if (url.username || url.password) {
    throw new ConfigError('THRUSTQ_URL must not contain a user name or password.');
  }
  if (!API_TOKEN_PATTERN.test(token)) {
    throw new ConfigError(
      'THRUSTQ_TOKEN is not a Thrustq API token. A token starts with tq_pat_ and is shown once, when you make it.',
    );
  }
  return { baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, token };
}
